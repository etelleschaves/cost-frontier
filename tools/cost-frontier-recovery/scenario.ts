import { readFileSync } from 'node:fs';
import { nearestGridSample, type RoadGridIsocostModel } from '../../apps/web/src/isocost/model.ts';

const gridSource = new URL('../../apps/web/public/maps/isocost-grid.json', import.meta.url);
const model = JSON.parse(readFileSync(gridSource, 'utf8')) as RoadGridIsocostModel;
const expectedGateways = ['gateway-la', 'gateway-sav', 'gateway-ny'];
if (model.version !== 'isocost-4.3.0' || model.gateways.length !== expectedGateways.length ||
    model.gateways.some(({ id }, i) => !id.endsWith(expectedGateways[i]!))) {
  throw new Error('Expected the locked isocost-4.3.0 LA, Savannah and NY gateway order.');
}

const asOfIso = '2026-12-02T17:00:00Z';
const originPort = 'CNSHA';
const state = {
  stateId: 'CF-OPERATIONS', runEpoch: 1, revision: 1, activePolicyVersion: 'CF-POLICY-1',
  maxAutoLossUsd: 1_000, maxAutoSpendUsd: 2_500, cumulativeSpendUsd: 0, lastResetAt: asOfIso,
};
const customers = [
  { customerId: 'VIP-WEST', name: 'Pacific Retail', tier: 'VIP', commercialNote: '', strategicProtectFlag: false },
  { customerId: 'VIP-MOUNTAIN', name: 'Summit Stores', tier: 'VIP', commercialNote: '', strategicProtectFlag: false },
  {
    customerId: 'MIDWEST-APPAREL', name: 'Midwest Apparel', tier: 'STANDARD', strategicProtectFlag: true,
    commercialNote: "Account Executive note (Nov 30): Midwest Apparel's $4.2M annual RFP renewal closes this Friday. Client VP warned that any missed seasonal DC slot this week disqualifies our bid.",
  },
  { customerId: 'STANDARD', name: 'Frontier General Freight', tier: 'STANDARD', commercialNote: '', strategicProtectFlag: false },
].map(customer => ({ ...customer, noteAsOfDate: '2026-11-30' }));

const services = [
  { serviceId: 'SVC-LAX-01', serviceType: 'CONTRACT', carrier: 'Pacific', vesselVoyage: 'Pacific Star 402E', gatewayPort: 'USLAX', bookingCutoffDay: 7, cargoAvailableDay: 17, oceanBuyRatePerFeu: 5_200, totalCapacityFeu: 12, allocatedFeu: 12 },
  { serviceId: 'SVC-LAX-02', serviceType: 'CONTRACT', carrier: 'Pacific', vesselVoyage: 'Pacific Horizon 405E', gatewayPort: 'USLAX', bookingCutoffDay: 9, cargoAvailableDay: 21, oceanBuyRatePerFeu: 5_600, totalCapacityFeu: 4, allocatedFeu: 2 },
  { serviceId: 'SVC-SAV-01', serviceType: 'CONTRACT', carrier: 'Atlantic', vesselVoyage: 'Atlantic Bridge 118E', gatewayPort: 'USSAV', bookingCutoffDay: 8, cargoAvailableDay: 27, oceanBuyRatePerFeu: 7_800, totalCapacityFeu: 8, allocatedFeu: 4 },
  { serviceId: 'SVC-NYC-01', serviceType: 'CONTRACT', carrier: 'Hudson', vesselVoyage: 'Hudson Express 210E', gatewayPort: 'USNYC', bookingCutoffDay: 9, cargoAvailableDay: 29, oceanBuyRatePerFeu: 7_600, totalCapacityFeu: 6, allocatedFeu: 2 },
  { serviceId: 'SVC-LAX-SPOT-A', serviceType: 'SPOT_OFFER', carrier: 'Fast-Track', vesselVoyage: 'Fast-Track Charter 901E', gatewayPort: 'USLAX', bookingCutoffDay: 5, cargoAvailableDay: 18, oceanBuyRatePerFeu: 8_400, totalCapacityFeu: 4, allocatedFeu: 0, expiresAtIso: '2027-01-31T23:59:59Z' },
].map(service => ({ ...service, originPort, status: 'OPEN', sourceDisruptionId: null, expiresAtIso: service.expiresAtIso ?? null }));

type OrderSeed = [city: string, feu: number, deadline: number, service: string, revenue: number, credit?: number, customer?: string];
const ordersSeed: OrderSeed[] = [
  ['Phoenix', 1, 20, 'SVC-LAX-01', 12_100, 3_500, 'VIP-WEST'],
  ['Salt Lake City', 2, 21, 'SVC-LAX-01', 22_000, 3_200, 'VIP-MOUNTAIN'],
  ['Kansas City', 2, 21, 'SVC-LAX-01', 25_000, 0, 'MIDWEST-APPAREL'],
  ['Denver', 2, 20, 'SVC-LAX-01', 22_000, 5_000],
  ['Phoenix', 1, 19, 'SVC-LAX-01', 12_000, 3_600],
  ['Dallas', 1, 30, 'SVC-LAX-01', 12_000],
  ['Kansas City', 1, 29, 'SVC-LAX-01', 12_000],
  ['Minneapolis', 1, 32, 'SVC-LAX-02', 13_000],
  // This delivery earns a $400 credit after Day 30. Savannah fits that window.
  ['Chicago', 1, 30, 'SVC-SAV-01', 12_300, 400],
  ['Phoenix', 1, 24, 'SVC-LAX-02', 10_000],
  ['Salt Lake City', 1, 25, 'SVC-LAX-01', 11_000],
  ['Atlanta', 2, 30, 'SVC-SAV-01', 21_000],
  ['Memphis', 1, 29, 'SVC-SAV-01', 11_000],
  ['Dallas', 1, 32, 'SVC-LAX-01', 12_000],
  ['Columbus', 1, 32, 'SVC-NYC-01', 12_000],
  ['Chicago', 1, 33, 'SVC-NYC-01', 12_300],
];
const orders = ordersSeed.map(([destCity, feuCount, deadlineDay, assignedServiceId, contractedRevenueUsd, contractLateCreditUsd = 0, customerId = 'STANDARD'], index) => {
  const destination = model.destinations.find(d => d.kind === 'city' && d.name === destCity);
  if (!destination) throw new Error(`Unknown matrix city: ${destCity}`);
  const { index: destGridIndex } = nearestGridSample(model, destination);
  for (const statuses of model.dense.status) {
    if (statuses[destGridIndex] !== 'routed') throw new Error(`Unrouted matrix cell: ${destGridIndex}`);
  }
  const [inlandMilesLax, inlandMilesSav, inlandMilesNyc] = model.dense.inlandMiles.map(row => row[destGridIndex]);
  const [inlandDaysLax, inlandDaysSav, inlandDaysNyc] = model.dense.inlandDays.map(row => row[destGridIndex]);
  return {
    orderId: `CF-${String(index + 1).padStart(3, '0')}`, customerId, originPort, destCity, destGridIndex,
    inlandMilesLax, inlandMilesSav, inlandMilesNyc, inlandDaysLax, inlandDaysSav, inlandDaysNyc,
    feuCount, contractedRevenueUsd, directServicingCostUsd: 350, contractLateCreditUsd, deadlineDay, assignedServiceId, status: 'BOOKED',
  };
});
for (const service of services) {
  const allocated = orders.filter(order => order.assignedServiceId === service.serviceId).reduce((sum, order) => sum + order.feuCount, 0);
  if (allocated !== service.allocatedFeu) throw new Error(`Baseline allocation mismatch: ${service.serviceId}`);
}
const disruptions = {
  primary: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 },
  routine: { serviceId: 'SVC-NYC-01', capacityDeltaFeu: -1 },
  infeasible: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 },
};
const asOfDay = 3;
const policy = { maxAutoLossUsd: state.maxAutoLossUsd, maxAutoSpendUsd: state.maxAutoSpendUsd, cumulativeSpendUsd: state.cumulativeSpendUsd };
const solverOrders = orders.map(order => ({
  ...order, strategicProtectFlag: customers.find(customer => customer.customerId === order.customerId)!.strategicProtectFlag,
}));
const caseName = process.argv[2];
if (caseName && caseName !== 'undisturbed' && !Object.hasOwn(disruptions, caseName)) throw new Error(`Unknown scenario: ${caseName}`);
const solverInput = {
  orders: solverOrders, services, policy, asOfIso, asOfDay,
  disruption: caseName === 'undisturbed' ? null : disruptions[(caseName ?? 'primary') as keyof typeof disruptions],
};
console.log(JSON.stringify(caseName ? solverInput : { state, customers, orders, services, disruptions, asOfIso, asOfDay, matrixRelease: model.sourceReleaseId }));
