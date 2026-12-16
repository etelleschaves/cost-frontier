import {
  nearestGridSample,
  type Destination,
  type RoadGridIsocostModel,
} from '../isocost/model';
import {
  DRAYAGE_BASE_USD,
  LINEHAUL_USD_PER_MILE,
  type CityQuoteFloor,
  type GatewayCode,
  type OpService,
  type SailingCityOption,
} from './types';

export const GATEWAY_INDEX: Record<GatewayCode, number> = {
  USLAX: 0,
  USSAV: 1,
  USNYC: 2,
};

export const GATEWAY_CODE_BY_INDEX: GatewayCode[] = ['USLAX', 'USSAV', 'USNYC'];

export const SAILING_BUY_COST_LEVELS = [
  0, 7000, 8000, 9000, 9500, 10000, 10500, 11000, 11500, 12000, 13000, 14500, 16000,
];

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function checkSailingEligibility(
  service: OpService,
  asOfDay: number,
  asOfIso: string,
): { eligible: boolean; reason: string | null } {
  if (service.originPort !== 'CNSHA') {
    return { eligible: false, reason: `Origin ${service.originPort} outside CNSHA lane` };
  }
  if (service.status !== 'OPEN' && service.status !== 'DISRUPTED') {
    return { eligible: false, reason: `Service status is ${service.status}` };
  }
  const remaining = service.totalCapacityFeu - service.allocatedFeu;
  if (remaining < 1) {
    return { eligible: false, reason: 'Sold out (0 FEU remaining)' };
  }
  if (asOfDay > service.bookingCutoffDay) {
    return { eligible: false, reason: `Past booking cutoff (Day ${service.bookingCutoffDay})` };
  }
  if (service.serviceType === 'SPOT_OFFER') {
    if (!service.expiresAtIso || Date.parse(service.expiresAtIso) <= Date.parse(asOfIso)) {
      return { eligible: false, reason: 'Spot offer expired' };
    }
  } else if (service.serviceType !== 'CONTRACT') {
    return { eligible: false, reason: `Unsupported service type ${service.serviceType}` };
  }
  return { eligible: true, reason: null };
}

/** Pure buy-cost formula: ocean + gateway drayage + $2.10 * road miles. Never uses legacy inlandFreight. */
export function computeSailingBuyCost(
  service: OpService,
  inlandMiles: number,
): { oceanBuyUsd: number; drayageUsd: number; linehaulUsd: number; totalBuyCostUsd: number } {
  const oceanBuyUsd = service.oceanBuyRatePerFeu;
  const drayageUsd = DRAYAGE_BASE_USD[service.gatewayPort];
  const linehaulUsd = roundCents(LINEHAUL_USD_PER_MILE * inlandMiles);
  return {
    oceanBuyUsd,
    drayageUsd,
    linehaulUsd,
    totalBuyCostUsd: roundCents(oceanBuyUsd + drayageUsd + linehaulUsd),
  };
}

function rankCityOptions(
  model: RoadGridIsocostModel,
  gridIndex: number,
  services: OpService[],
  options: { asOfDay: number; asOfIso: string; deadlineDay: number; targetMarginPct: number },
): SailingCityOption[] {
  const marginFactor = Math.max(0.05, 1 - options.targetMarginPct / 100);
  const rows: SailingCityOption[] = [];
  for (const service of services) {
    const g = GATEWAY_INDEX[service.gatewayPort];
    if (g === undefined) continue;
    const gateway = model.gateways[g];
    const miles = model.dense.inlandMiles[g][gridIndex];
    const days = model.dense.inlandDays[g][gridIndex];
    const status = model.dense.status[g][gridIndex];
    if (status !== 'routed' || miles === null || days === null) continue;
    const { eligible: serviceOpen, reason } = checkSailingEligibility(service, options.asOfDay, options.asOfIso);
    const arrivalDay = roundCents(service.cargoAvailableDay + days);
    const withinDeadline = arrivalDay <= options.deadlineDay;
    const eligible = serviceOpen && withinDeadline;
    const ineligibleReason = !serviceOpen
      ? reason
      : !withinDeadline
        ? `Arrives Day ${arrivalDay.toFixed(1)} (exceeds Day ${options.deadlineDay} limit)`
        : null;
    const cost = computeSailingBuyCost(service, miles);
    const recommendedQuoteFloorUsd = roundCents(cost.totalBuyCostUsd / marginFactor);
    rows.push({
      serviceId: service.serviceId,
      vesselVoyage: service.vesselVoyage,
      carrier: service.carrier,
      serviceType: service.serviceType,
      gatewayPort: service.gatewayPort,
      gatewayId: gateway.id,
      remainingFeu: Math.max(0, service.totalCapacityFeu - service.allocatedFeu),
      totalCapacityFeu: service.totalCapacityFeu,
      allocatedFeu: service.allocatedFeu,
      eligible,
      ineligibleReason,
      arrivalDay,
      withinDeadline,
      inlandMiles: miles,
      inlandDays: days,
      ...cost,
      recommendedQuoteFloorUsd,
    });
  }
  rows.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (a.totalBuyCostUsd !== b.totalBuyCostUsd) return a.totalBuyCostUsd - b.totalBuyCostUsd;
    return a.serviceId.localeCompare(b.serviceId);
  });
  return rows;
}

export function evaluateCityQuoteFloor(
  model: RoadGridIsocostModel,
  destination: Destination,
  services: OpService[],
  baselineServices: OpService[],
  options: { asOfDay: number; asOfIso: string; deadlineDay: number; targetMarginPct: number },
): CityQuoteFloor {
  const { index: gridIndex } = nearestGridSample(model, destination);
  const currentOptions = rankCityOptions(model, gridIndex, services, options);
  const baselineOptions = rankCityOptions(model, gridIndex, baselineServices, options);
  const winning = currentOptions.find(option => option.eligible) ?? null;
  const baselineWinning = baselineOptions.find(option => option.eligible) ?? null;
  const flippedGateway = Boolean(winning && baselineWinning && winning.gatewayPort !== baselineWinning.gatewayPort);
  const flippedService = Boolean(winning && baselineWinning && winning.serviceId !== baselineWinning.serviceId);
  const buyCostDeltaUsd =
    winning && baselineWinning ? roundCents(winning.totalBuyCostUsd - baselineWinning.totalBuyCostUsd) : null;
  return {
    cityName: destination.name,
    gridIndex,
    deadlineDay: options.deadlineDay,
    targetMarginPct: options.targetMarginPct,
    winning,
    baselineWinning,
    options: currentOptions,
    flippedGateway,
    flippedService,
    buyCostDeltaUsd,
  };
}
