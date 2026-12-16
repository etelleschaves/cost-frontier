import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RoadGridIsocostModel } from '../apps/web/src/isocost/model';
import { buildSailingSurface } from '../apps/web/src/isocost/surface';
import { checkSailingEligibility, evaluateCityQuoteFloor } from '../apps/web/src/operations/frontier';
import { BASELINE_SEED, SCENARIO_AS_OF_DAY, SCENARIO_AS_OF_ISO, type OpService } from '../apps/web/src/operations/types';
import {
  applyAiSolverPatch,
  buildScenarioContextJson,
  parseNaturalLanguageDirective,
} from '../apps/web/src/operations/whatIf';

const model = JSON.parse(
  readFileSync(new URL('../apps/web/public/maps/isocost-grid.json', import.meta.url), 'utf8'),
) as RoadGridIsocostModel;

const postStrategyBServices: OpService[] = BASELINE_SEED.services.map(service => {
  const allocated: Record<string, number> = {
    'SVC-LAX-01': 7,
    'SVC-LAX-02': 4,
    'SVC-SAV-01': 5,
    'SVC-NYC-01': 3,
    'SVC-LAX-SPOT-A': 1,
  };
  return {
    ...service,
    totalCapacityFeu: service.serviceId === 'SVC-LAX-01' ? 7 : service.totalCapacityFeu,
    allocatedFeu: allocated[service.serviceId] ?? service.allocatedFeu,
    status: service.serviceId === 'SVC-LAX-01' ? 'DISRUPTED' : service.status,
  };
});

describe('Sailing-aware 400x240 US economic shockwave & quote-floor math', () => {
  it('computes exact baseline and post-Strategy-B watershed shift across 96,000 cells', () => {
    const pre = buildSailingSurface(model, {
      services: BASELINE_SEED.services,
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay: 35,
      budgetUsd: 15_000,
      revisionTag: 'test-pre',
    });
    const post = buildSailingSurface(model, {
      services: postStrategyBServices,
      baselineServices: BASELINE_SEED.services,
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay: 35,
      budgetUsd: 15_000,
      revisionTag: 'test-post',
    });

    expect(pre.sailingStats?.gatewayCells).toEqual({ USLAX: 32806, USSAV: 7082, USNYC: 8172 });
    expect(pre.sailingStats?.serviceCells).toEqual({ 'SVC-LAX-02': 32806, 'SVC-SAV-01': 7082, 'SVC-NYC-01': 8172 });

    expect(post.sailingStats?.gatewayCells).toEqual({ USLAX: 17694, USSAV: 15041, USNYC: 15325 });
    expect(post.sailingStats?.serviceCells).toEqual({
      'SVC-LAX-SPOT-A': 17694,
      'SVC-SAV-01': 15041,
      'SVC-NYC-01': 15325,
    });
    expect(post.sailingStats!.gatewayCells.USLAX - pre.sailingStats!.gatewayCells.USLAX).toBe(-15112);
    expect(post.sailingStats?.flippedGatewayCells).toBe(15112);
    expect(post.sailingStats?.laToEastCells).toBe(15112);
    expect(post.sailingStats?.savToNycCells).toBe(0);
    expect(post.sailingStats?.spotSurgeCells).toBe(17694);
    expect(post.sailingStats?.spotMinDeltaUsd).toBe(2800);
    expect(post.shockwaveRegions?.features.length).toBeGreaterThan(0);
    expect(post.shockwaveFrontier?.features.length).toBeGreaterThan(0);
    expect(post.baselineGatewayFrontier?.features.length).toBeGreaterThan(0);
  });

  it('parses natural-language Plan C and infeasible emergency directives into auditable solver patches', () => {
    const emergency = parseNaturalLanguageDirective(
      'Charter 6 emergency fast LA containers at $8,800 and relax Denver deadline by 4 days',
      BASELINE_SEED.orders,
      BASELINE_SEED.customers,
      BASELINE_SEED.services,
      { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 },
    );
    const charter = emergency.modifiedServices.find(s => s.serviceId === 'SVC-CHARTER-C');
    expect(charter?.totalCapacityFeu).toBe(6);
    expect(charter?.oceanBuyRatePerFeu).toBe(8800);
    const denver = emergency.modifiedOrders.find(o => o.destCity === 'Denver')!;
    expect(denver.deadlineDay).toBe(24);
    expect(emergency.chips.length).toBe(2);
  });

  it('applies arbitrary AIP Logic structured solverPatch cleanly onto orders and services', () => {
    const patched = applyAiSolverPatch({
      prompt: 'Ban spot, add 3 backup LA containers at $6,400, extend CF-007 +4d and waive penalty',
      protectStrategic: true,
      patch: {
        addServices: [
          {
            serviceId: 'SVC-CHARTER-C',
            vesselVoyage: 'Pacific Backup 99E',
            gatewayPort: 'USLAX',
            capacityFeu: 3,
            oceanBuyRatePerFeu: 6400,
            cargoAvailableDay: 18,
          },
        ],
        serviceCapacityOverrides: [{ serviceId: 'SVC-LAX-SPOT-A', totalCapacityFeu: 0 }],
        orderDeadlineShifts: [{ orderId: 'CF-007', deltaDays: 4 }],
        latePenaltyOverrides: [{ orderId: 'CF-007', contractLateCreditUsd: 0 }],
      },
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      disruption: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 },
    });
    expect(patched.modifiedServices.find(s => s.serviceId === 'SVC-CHARTER-C')?.totalCapacityFeu).toBe(3);
    expect(patched.modifiedServices.find(s => s.serviceId === 'SVC-LAX-SPOT-A')?.totalCapacityFeu).toBe(0);
    const baseCf007 = BASELINE_SEED.orders.find(o => o.orderId === 'CF-007')!;
    const cf007 = patched.modifiedOrders.find(o => o.orderId === 'CF-007')!;
    expect(cf007.deadlineDay).toBe(baseCf007.deadlineDay + 4);
    expect(cf007.contractLateCreditUsd).toBe(0);

    // Closing a pre-booked non-disrupted sailing (SVC-SAV-01, 4 pre-booked FEU) sets status CLOSED without violating pre_capacity >= allocatedFeu
    const closedSav = applyAiSolverPatch({
      prompt: 'Fully close Savannah',
      protectStrategic: true,
      patch: { serviceCapacityOverrides: [{ serviceId: 'SVC-SAV-01', totalCapacityFeu: 0 }] },
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      disruption: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 },
    });
    const savSvc = closedSav.modifiedServices.find(s => s.serviceId === 'SVC-SAV-01')!;
    expect(savSvc.status).toBe('CLOSED');
    expect(savSvc.totalCapacityFeu).toBeGreaterThanOrEqual(savSvc.allocatedFeu);

    const ctx = JSON.parse(
      buildScenarioContextJson({
        disruption: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 },
        presetLabel: 'Full Cancellation (12→0)',
        services: BASELINE_SEED.services,
        orders: BASELINE_SEED.orders,
        customers: BASELINE_SEED.customers,
        isInfeasibleContext: true,
      }),
    );
    expect(ctx.orders.length).toBe(16);
    expect(ctx.services.length).toBe(5);
    expect(ctx.infeasibleUnderCurrentFleet).toBe(true);
  });

  it('flips Kansas City, Dallas, and Minneapolis east and jumps Denver +$2,800 onto spot', () => {
    const city = (name: string) => model.destinations.find(d => d.kind === 'city' && d.name === name)!;
    const opts = { asOfDay: SCENARIO_AS_OF_DAY, asOfIso: SCENARIO_AS_OF_ISO, deadlineDay: 35, targetMarginPct: 18 };

    const kc = evaluateCityQuoteFloor(model, city('Kansas City'), postStrategyBServices, BASELINE_SEED.services, opts);
    expect(kc.flippedGateway).toBe(true);
    expect(kc.baselineWinning?.serviceId).toBe('SVC-LAX-02');
    expect(kc.winning?.serviceId).toBe('SVC-SAV-01');
    expect(kc.winning?.gatewayPort).toBe('USSAV');
    expect(kc.buyCostDeltaUsd).toBeCloseTo(754.36, 2);

    const dal = evaluateCityQuoteFloor(model, city('Dallas'), postStrategyBServices, BASELINE_SEED.services, opts);
    expect(dal.flippedGateway).toBe(true);
    expect(dal.winning?.gatewayPort).toBe('USSAV');
    expect(dal.buyCostDeltaUsd).toBeCloseTo(1001.48, 2);

    const msp = evaluateCityQuoteFloor(model, city('Minneapolis'), postStrategyBServices, BASELINE_SEED.services, opts);
    expect(msp.flippedGateway).toBe(true);
    expect(msp.winning?.gatewayPort).toBe('USNYC');
    expect(msp.buyCostDeltaUsd).toBeCloseTo(363.4, 2);

    const den = evaluateCityQuoteFloor(model, city('Denver'), postStrategyBServices, BASELINE_SEED.services, opts);
    expect(den.flippedGateway).toBe(false);
    expect(den.flippedService).toBe(true);
    expect(den.winning?.serviceId).toBe('SVC-LAX-SPOT-A');
    expect(den.buyCostDeltaUsd).toBeCloseTo(2800, 2);
  });

  it('never reads legacy inlandFreight when deriving buy costs', () => {
    const poisoned: RoadGridIsocostModel = {
      ...model,
      dense: {
        ...model.dense,
        inlandFreight: model.dense.inlandFreight.map(row => row.map(() => 999_999)),
      },
    };
    const kcDest = model.destinations.find(d => d.kind === 'city' && d.name === 'Kansas City')!;
    const clean = evaluateCityQuoteFloor(model, kcDest, postStrategyBServices, BASELINE_SEED.services, {
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay: 35,
      targetMarginPct: 18,
    });
    const fromPoisoned = evaluateCityQuoteFloor(poisoned, kcDest, postStrategyBServices, BASELINE_SEED.services, {
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay: 35,
      targetMarginPct: 18,
    });
    expect(fromPoisoned.winning?.totalBuyCostUsd).toBe(clean.winning?.totalBuyCostUsd);
    expect(fromPoisoned.winning?.recommendedQuoteFloorUsd).toBe(clean.winning?.recommendedQuoteFloorUsd);
  });

  it('rejects sold-out, past-cutoff, and expired spot sailings', () => {
    const soldOut = BASELINE_SEED.services.find(s => s.serviceId === 'SVC-LAX-01')!;
    expect(checkSailingEligibility(soldOut, 3, SCENARIO_AS_OF_ISO).eligible).toBe(false);

    const spot = BASELINE_SEED.services.find(s => s.serviceId === 'SVC-LAX-SPOT-A')!;
    expect(checkSailingEligibility(spot, 3, SCENARIO_AS_OF_ISO).eligible).toBe(true);
    expect(checkSailingEligibility(spot, 6, SCENARIO_AS_OF_ISO).eligible).toBe(false);
    expect(checkSailingEligibility(spot, 3, '2027-02-01T00:00:00Z').eligible).toBe(false);
  });
});
