import { z } from 'zod';

export const SCHEMA_VERSION = '1.0.0';
export const MODEL_VERSION = '1.0.0';
export const ENGINE_VERSION = '1.0.0';
export const centsSchema = z.number().int().safe();
const nonnegativeCents = centsSchema.nonnegative();
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const monthSchema = z.string().regex(/^\d{4}-\d{2}$/);
const id = z.string().min(1);
const validity = { validFrom: dateSchema, validTo: dateSchema };

export const sourceSchema = z.object({
  id, title: z.string(), classification: z.enum(['public_observed', 'derived_estimate', 'synthetic']),
  url: z.string().optional(), description: z.string(), retrievedAt: dateSchema.optional(),
});
export const locationSchema = z.object({
  id, name: z.string(), kind: z.enum(['origin', 'gateway', 'destination']),
  longitude: z.number().min(-180).max(180), latitude: z.number().min(-90).max(90),
  region: z.string().optional(), sourceId: id,
});
export const routeSchema = z.object({
  id, name: z.string(), originId: id, gatewayId: id, destinationId: id,
  inlandMode: z.enum(['truck', 'rail']), oceanDays: z.number().int().nonnegative(),
  dwellDays: z.number().int().nonnegative(), inlandDays: z.number().int().nonnegative(),
  available: z.boolean(), unavailableReason: z.string().optional(),
  equipment: z.literal('40ft-dry'), serviceScope: z.literal('origin-port-to-warehouse'), sourceId: id,
});
export const rateComponentSchema = z.object({
  id, routeId: id, code: z.string(), label: z.string(), amountCents: nonnegativeCents.nullable(),
  required: z.boolean(), missingReason: z.string().optional(), ...validity, sourceId: id,
});
export const customerSchema = z.object({
  id, name: z.string(), segment: z.string(), destinationId: id, baselineRouteId: id,
  inventoryValueCents: nonnegativeCents, annualCapitalRate: z.number().min(0).max(1),
  maxTransitDays: z.number().int().positive(), inventoryHoldingDays: z.number().int().nonnegative(),
  collectionDays: z.number().int().nonnegative(), supplierPaymentOffsetDays: z.number().int(),
  financingEligible: z.boolean(), financingEligibilityReason: z.string(),
  demoCohort: z.boolean(), sourceId: id,
});
export const customerOfferSchema = z.object({
  id, customerId: id, routeId: id, priceCents: nonnegativeCents, ...validity, sourceId: id,
});
export const servicingAssumptionSchema = z.object({
  id, customerId: id, routeId: id, costCents: nonnegativeCents, ...validity, sourceId: id,
});
export const forecastCohortSchema = z.object({
  id, customerId: id, baselineRouteId: id, departureDate: dateSchema,
  baselineCompletionDate: dateSchema, adoptionPeriod: monthSchema,
  containers: z.number().int().nonnegative(), eligibleContainers: z.number().int().nonnegative(),
  locked: z.boolean(), sourceId: id,
});
export const capacitySchema = z.object({
  id, gatewayId: id, period: monthSchema,
  dateBasis: z.enum(['departure', 'gateway_arrival', 'completion']),
  headroomContainers: z.number().int().nonnegative(), sourceId: id,
});
export const financingTermsSchema = z.object({
  id, name: z.string(), advanceFraction: z.number().min(0).max(1),
  annualBorrowingRate: z.number().min(0).max(1), originationFeeBps: z.number().int().nonnegative(),
  fixedFeeCents: nonnegativeCents, retainedFeeShare: z.number().min(0).max(1),
  retainedInterestShare: z.number().min(0).max(1), fundingCostBorne: z.boolean(),
  annualFundingRate: z.number().min(0).max(1), servicingCostCents: nonnegativeCents,
  annualProbabilityOfDefault: z.number().min(0).max(1), lossGivenDefault: z.number().min(0).max(1),
  retainedLossShare: z.number().min(0).max(1), sourceId: id,
});
export const shipmentSchema = z.object({
  id, customerId: id, routeId: id, departureDate: dateSchema, completionDate: dateSchema,
  containerCount: z.number().int().positive(), status: z.enum(['completed', 'in_transit']), sourceId: id,
});
export const shipmentChargeSchema = z.object({
  id, shipmentId: id, classification: z.enum(['revenue', 'purchased_cost', 'direct_service']),
  label: z.string(), expectedCents: nonnegativeCents, invoicedCents: nonnegativeCents.nullable(),
  bookedAccrualCents: nonnegativeCents, sourceId: id,
});
export const manifestSchema = z.object({
  snapshotId: id, releaseId: id, schemaVersion: z.literal(SCHEMA_VERSION),
  modelVersion: z.literal(MODEL_VERSION), engineVersion: z.literal(ENGINE_VERSION),
  sourceAsOfDate: dateSchema, exportedAt: z.string(),
  provenance: z.enum(['seeded-development', 'foundry-osdk-export']),
  seed: z.number().int(), currency: z.literal('USD'), equipment: z.literal('40ft-dry'),
  forecastMonths: z.array(monthSchema).length(3), leadInMonths: z.array(monthSchema),
  historyMonths: z.array(monthSchema), sourceDescription: z.string(),
});
export const snapshotSchema = z.object({
  manifest: manifestSchema, locations: z.array(locationSchema), routes: z.array(routeSchema),
  rateComponents: z.array(rateComponentSchema), customers: z.array(customerSchema),
  customerOffers: z.array(customerOfferSchema), servicingAssumptions: z.array(servicingAssumptionSchema),
  forecastCohorts: z.array(forecastCohortSchema), capacity: z.array(capacitySchema),
  financingTerms: z.array(financingTermsSchema), shipments: z.array(shipmentSchema),
  shipmentCharges: z.array(shipmentChargeSchema), sources: z.array(sourceSchema),
});
export const scenarioSchema = z.object({
  id, name: z.string(), snapshotId: id, schemaVersion: z.literal(SCHEMA_VERSION),
  modelVersion: z.literal(MODEL_VERSION), engineVersion: z.literal(ENGINE_VERSION),
  revision: z.number().int().nonnegative(), selectedCustomerIds: z.array(id),
  routeByCustomer: z.record(z.string(), z.string()), adoptionByMonth: z.record(z.string(), z.number().min(0).max(1)),
  procurementShockPct: z.number().min(-0.9).max(3), transitDelayDays: z.number().int().min(0).max(90),
  concessionCents: nonnegativeCents.nullable(), inventoryValueCents: nonnegativeCents.nullable(),
  annualCapitalRate: z.number().min(0).max(1).nullable(),
  cashPolicy: z.enum(['collection_shifts_with_arrival', 'collection_fixed']),
  financingMode: z.enum(['opportunity_cost', 'explicit_debt']), financingTermsId: z.string().nullable(),
  annualBorrowingRate: z.number().min(0).max(1).nullable(),
  minimumCustomerSavingsCents: nonnegativeCents, minimumIncrementalContributionCents: centsSchema,
  implementationCostCents: nonnegativeCents, implementationMonth: monthSchema,
  launched: z.boolean(), enforceCapacity: z.boolean(),
});

export type Snapshot = z.infer<typeof snapshotSchema>;
export type ScenarioInput = z.infer<typeof scenarioSchema>;
export type Customer = z.infer<typeof customerSchema>;
export type Route = z.infer<typeof routeSchema>;
export type Location = z.infer<typeof locationSchema>;
export type ForecastCohort = z.infer<typeof forecastCohortSchema>;
export type CashTimeline = { supplierPaymentDate: string; departureDate: string; arrivalDate: string; saleDate: string; collectionDate: string; repaymentDate: string | null; capitalDays: number; debtDays: number };
export type RouteEvaluation = {
  customerId: string; routeId: string; gatewayId: string; departureDate: string;
  feasible: boolean; eligible: boolean; status: 'baseline' | 'recommended' | 'insufficient_savings' | 'not_suitable'; reasons: string[];
  transitDays: number; completionDate: string; inventoryValueCents: number;
  priceCents: number | null; purchasedCostCents: number | null; directServiceCostCents: number | null;
  grossProfitCents: number | null; contributionCents: number | null;
  capitalCostCents: number | null; customerEconomicCostCents: number | null;
  customerSavingsCents: number | null; incrementalContributionCents: number | null;
  debtInterestCents: number; financingFeeCents: number; unfundedCapitalCostCents: number;
  financedPrincipalCents: number; retainedFinancingContributionCents: number;
  expectedCreditLossCents: number; timeline: CashTimeline;
  costBreakdown: { label: string; amountCents: number | null }[];
};
export type FinancialTotals = {
  containers: number; revenueCents: number; purchasedCostCents: number; directServiceCostCents: number;
  grossProfitCents: number; freightContributionCents: number; financingContributionCents: number;
  implementationCostCents: number; contributionCents: number;
};
export type ForecastMonthResult = { month: string; baseline: FinancialTotals; proposed: FinancialTotals; requestedContainers: number; adoptedContainers: number; deltaContributionCents: number };
export type BridgeItem = { key: 'timing' | 'price' | 'procurement' | 'servicing' | 'financing' | 'implementation'; label: string; amountCents: number };
export type CohortAllocation = { cohortId: string; customerId: string; routeId: string; adoptionPeriod: string; requestedContainers: number; adoptedContainers: number; reason: string | null; baselineMonth: string; proposedMonth: string };
export type CustomerResult = { customerId: string; recommendedRouteId: string | null; baseline: RouteEvaluation; alternatives: RouteEvaluation[]; requestedContainers: number; adoptedContainers: number; incrementalContributionCents: number };
export type CostException = { shipmentId: string; customerId: string; label: string; expectedCostCents: number; bookedCostCents: number; proposedAdjustmentCents: number; reportedContributionCents: number; adjustedContributionCents: number };
export type EvaluationResult = {
  snapshotId: string; modelVersion: string; engineVersion: string; scenarioRevision: number; inputHash: string;
  routeEvaluations: RouteEvaluation[]; customers: CustomerResult[]; months: ForecastMonthResult[];
  outsideHorizon: ForecastMonthResult[]; baseline: FinancialTotals; proposed: FinancialTotals;
  bridge: BridgeItem[]; deltaContributionCents: number; bridgeResidualCents: number;
  requestedContainers: number; adoptedContainers: number; eligibleCustomers: number;
  totalCustomerSavingsCents: number; allocations: CohortAllocation[]; exceptions: CostException[];
  warnings: string[];
};

export function validateSnapshot(snapshot: Snapshot): string[] {
  const errors: string[] = [];
  const collections: [string, { id: string; sourceId?: string }[]][] = [
    ['locations', snapshot.locations], ['routes', snapshot.routes], ['rateComponents', snapshot.rateComponents],
    ['customers', snapshot.customers], ['customerOffers', snapshot.customerOffers], ['servicingAssumptions', snapshot.servicingAssumptions],
    ['forecastCohorts', snapshot.forecastCohorts], ['capacity', snapshot.capacity], ['financingTerms', snapshot.financingTerms],
    ['shipments', snapshot.shipments], ['shipmentCharges', snapshot.shipmentCharges], ['sources', snapshot.sources],
  ];
  const sourceIds = new Set(snapshot.sources.map(s => s.id));
  for (const [name, rows] of collections) {
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.id)) errors.push(`Duplicate ${name} key: ${row.id}`);
      seen.add(row.id);
      if (row.sourceId && !sourceIds.has(row.sourceId)) errors.push(`Unknown source on ${name}/${row.id}`);
    }
  }
  const locations = new Set(snapshot.locations.map(l => l.id));
  const routes = new Map(snapshot.routes.map(r => [r.id, r]));
  const customers = new Map(snapshot.customers.map(c => [c.id, c]));
  const shipments = new Set(snapshot.shipments.map(s => s.id));
  const checkDate = (value: string) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) errors.push(`Invalid calendar date: ${value}`);
  };
  checkDate(snapshot.manifest.sourceAsOfDate);
  for (const route of snapshot.routes) {
    for (const locationId of [route.originId, route.gatewayId, route.destinationId]) if (!locations.has(locationId)) errors.push(`Unknown location ${locationId} on route ${route.id}`);
  }
  for (const customer of snapshot.customers) {
    if (!locations.has(customer.destinationId)) errors.push(`Unknown destination on ${customer.id}`);
    const route = routes.get(customer.baselineRouteId);
    if (!route) errors.push(`Unknown baseline route on ${customer.id}`);
    else if (route.destinationId !== customer.destinationId) errors.push(`Baseline destination mismatch on ${customer.id}`);
  }
  const effectiveRows = [
    ...snapshot.rateComponents.map(r => ({ ...r, key: `rate/${r.routeId}/${r.code}` })),
    ...snapshot.customerOffers.map(r => ({ ...r, key: `offer/${r.customerId}/${r.routeId}` })),
    ...snapshot.servicingAssumptions.map(r => ({ ...r, key: `service/${r.customerId}/${r.routeId}` })),
  ];
  const intervals = new Map<string, typeof effectiveRows>();
  for (const row of effectiveRows) {
    if (!routes.has(row.routeId)) errors.push(`Unknown route on ${row.id}`);
    if ('customerId' in row && !customers.has(row.customerId)) errors.push(`Unknown customer on ${row.id}`);
    checkDate(row.validFrom); checkDate(row.validTo);
    if (row.validFrom > row.validTo) errors.push(`Reversed validity on ${row.id}`);
    const group = intervals.get(row.key) ?? []; group.push(row); intervals.set(row.key, group);
  }
  for (const [key, rows] of intervals) {
    rows.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
    for (let i = 1; i < rows.length; i++) if (rows[i].validFrom <= rows[i - 1].validTo) errors.push(`Overlapping effective intervals: ${key}`);
  }
  for (const cohort of snapshot.forecastCohorts) {
    checkDate(cohort.departureDate); checkDate(cohort.baselineCompletionDate);
    if (!customers.has(cohort.customerId)) errors.push(`Unknown customer on ${cohort.id}`);
    const route = routes.get(cohort.baselineRouteId);
    if (!route) errors.push(`Unknown route on ${cohort.id}`);
    else {
      const completion = new Date(`${cohort.departureDate}T00:00:00Z`);
      completion.setUTCDate(completion.getUTCDate() + route.oceanDays + route.dwellDays + route.inlandDays);
      if (Number.isFinite(completion.getTime()) && completion.toISOString().slice(0, 10) !== cohort.baselineCompletionDate) errors.push(`Baseline date does not match route on ${cohort.id}`);
    }
    if (cohort.eligibleContainers > cohort.containers) errors.push(`Eligible quantity exceeds total on ${cohort.id}`);
    if (cohort.adoptionPeriod !== cohort.baselineCompletionDate.slice(0, 7)) errors.push(`Adoption period does not match baseline completion on ${cohort.id}`);
  }
  for (const row of snapshot.capacity) if (!locations.has(row.gatewayId)) errors.push(`Unknown gateway on ${row.id}`);
  for (const row of snapshot.shipments) {
    checkDate(row.departureDate); checkDate(row.completionDate);
    if (!customers.has(row.customerId) || !routes.has(row.routeId)) errors.push(`Unknown customer or route on ${row.id}`);
    if (row.completionDate < row.departureDate) errors.push(`Reversed shipment dates on ${row.id}`);
  }
  for (const row of snapshot.shipmentCharges) if (!shipments.has(row.shipmentId)) errors.push(`Unknown shipment on charge ${row.id}`);
  return errors;
}
export function parseSnapshot(input: unknown): Snapshot {
  const snapshot = snapshotSchema.parse(input);
  const errors = validateSnapshot(snapshot);
  if (errors.length) throw new Error(`Snapshot integrity failed: ${errors.slice(0, 12).join('; ')}${errors.length > 12 ? ` (+${errors.length - 12} more)` : ''}`);
  return snapshot;
}
export function parseScenario(input: unknown): ScenarioInput { return scenarioSchema.parse(input); }
