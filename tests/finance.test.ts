import { describe, expect, it } from 'vitest';
import { parseSnapshot, type Snapshot } from '@fcf/contracts';
import { addDays, computeCostExceptions, createBaselineScenario, createProposalScenario, evaluateCustomerRoute, evaluateScenario, hashScenario } from '@fcf/finance';

function fixture(count = 20): Snapshot {
  const sourceId = 'synthetic';
  const validFrom = '2025-01-01', validTo = '2028-12-31';
  const departures = ['2026-11-10', '2026-12-11', '2027-01-11'];
  const months = ['2026-12', '2027-01', '2027-02'];
  const customers = Array.from({ length: count }, (_, i) => ({
    id: `c${String(i + 1).padStart(2, '0')}`, name: `Fixture ${i + 1}`, segment: 'Flexible', destinationId: 'chicago', baselineRouteId: 'current',
    inventoryValueCents: 5000000, annualCapitalRate: 0.12, maxTransitDays: 90, inventoryHoldingDays: 0, collectionDays: 15,
    supplierPaymentOffsetDays: 0, financingEligible: true, financingEligibilityReason: 'Synthetic eligible fixture', demoCohort: true, sourceId,
  }));
  return parseSnapshot({
    manifest: { snapshotId: 'fixture', releaseId: 'fixture-release', schemaVersion: '1.0.0', modelVersion: '1.0.0', engineVersion: '1.0.0',
      sourceAsOfDate: '2026-10-31', exportedAt: '2026-11-22T00:00:00Z', provenance: 'seeded-development', seed: 1,
      currency: 'USD', equipment: '40ft-dry', forecastMonths: months, leadInMonths: ['2026-11'], historyMonths: ['2026-10'], sourceDescription: 'Independent hand-calculated test case' },
    sources: [{ id: sourceId, title: 'Synthetic test', classification: 'synthetic', description: 'Authored independent numbers' }],
    locations: [
      { id: 'shanghai', name: 'Shanghai', kind: 'origin', longitude: 121, latitude: 31, sourceId },
      { id: 'la', name: 'Los Angeles', kind: 'gateway', longitude: -118, latitude: 34, sourceId },
      { id: 'sav', name: 'Savannah', kind: 'gateway', longitude: -81, latitude: 32, sourceId },
      { id: 'chicago', name: 'Chicago', kind: 'destination', longitude: -87, latitude: 41, sourceId },
    ],
    routes: [
      { id: 'current', name: 'Current', originId: 'shanghai', gatewayId: 'la', destinationId: 'chicago', inlandMode: 'rail', oceanDays: 20, dwellDays: 3, inlandDays: 7, available: true, equipment: '40ft-dry', serviceScope: 'origin-port-to-warehouse', sourceId },
      { id: 'alternative', name: 'Alternative', originId: 'shanghai', gatewayId: 'sav', destinationId: 'chicago', inlandMode: 'truck', oceanDays: 30, dwellDays: 3, inlandDays: 4, available: true, equipment: '40ft-dry', serviceScope: 'origin-port-to-warehouse', sourceId },
    ],
    rateComponents: [
      { id: 'rate-current', routeId: 'current', code: 'all', label: 'Purchased services', amountCents: 410000, required: true, validFrom, validTo, sourceId },
      { id: 'rate-alt', routeId: 'alternative', code: 'all', label: 'Purchased services', amountCents: 350000, required: true, validFrom, validTo, sourceId },
    ],
    customers,
    customerOffers: customers.flatMap(c => [
      { id: `${c.id}-offer-current`, customerId: c.id, routeId: 'current', priceCents: 500000, validFrom, validTo, sourceId },
      { id: `${c.id}-offer-alt`, customerId: c.id, routeId: 'alternative', priceCents: 460000, validFrom, validTo, sourceId },
    ]),
    servicingAssumptions: customers.flatMap(c => [
      { id: `${c.id}-service-current`, customerId: c.id, routeId: 'current', costCents: 20000, validFrom, validTo, sourceId },
      { id: `${c.id}-service-alt`, customerId: c.id, routeId: 'alternative', costCents: 25000, validFrom, validTo, sourceId },
    ]),
    forecastCohorts: customers.flatMap(c => departures.map((date, i) => ({ id: `${c.id}-${months[i]}`, customerId: c.id, baselineRouteId: 'current', departureDate: date, baselineCompletionDate: addDays(date, 30), adoptionPeriod: months[i], containers: 4, eligibleContainers: 4, locked: false, sourceId }))),
    capacity: departures.map((d, i) => ({ id: `capacity-${i}`, gatewayId: 'sav', period: d.slice(0, 7), dateBasis: 'departure', headroomContainers: 1000, sourceId })),
    financingTerms: [{ id: 'finance', name: 'Hypothetical', advanceFraction: 0.8, annualBorrowingRate: 0.08, originationFeeBps: 0, fixedFeeCents: 0,
      retainedFeeShare: 0.5, retainedInterestShare: 0.1, fundingCostBorne: false, annualFundingRate: 0.04, servicingCostCents: 500,
      annualProbabilityOfDefault: 0, lossGivenDefault: 0.5, retainedLossShare: 0.25, sourceId }],
    shipments: [{ id: 'missing-invoice', customerId: 'c01', routeId: 'current', departureDate: '2026-09-05', completionDate: '2026-10-05', containerCount: 1, status: 'completed', sourceId }],
    shipmentCharges: [
      { id: 'revenue', shipmentId: 'missing-invoice', classification: 'revenue', label: 'Revenue', expectedCents: 500000, invoicedCents: 500000, bookedAccrualCents: 0, sourceId },
      { id: 'carrier', shipmentId: 'missing-invoice', classification: 'purchased_cost', label: 'Carrier', expectedCents: 410000, invoicedCents: null, bookedAccrualCents: 100000, sourceId },
      { id: 'service', shipmentId: 'missing-invoice', classification: 'direct_service', label: 'Service', expectedCents: 20000, invoicedCents: 20000, bookedAccrualCents: 0, sourceId },
    ],
  });
}

describe('independent commercial finance fixtures', () => {
  it('reconciles the complete $16,000 three-month proposal with no volume growth', () => {
    const snapshot = fixture();
    const r = evaluateScenario(snapshot, createProposalScenario(snapshot));
    expect(r.baseline.revenueCents).toBe(120000000);
    expect(r.proposed.revenueCents).toBe(115200000);
    expect(r.baseline.contributionCents).toBe(16800000);
    expect(r.proposed.contributionCents).toBe(18400000);
    expect(r.deltaContributionCents).toBe(1600000);
    expect(r.months.map(m => m.adoptedContainers)).toEqual([20, 40, 60]);
    expect(r.months.map(m => m.deltaContributionCents)).toEqual([100000, 600000, 900000]);
    expect(r.baseline.containers).toBe(240); expect(r.proposed.containers).toBe(240);
    expect(Object.fromEntries(r.bridge.map(b => [b.key, b.amountCents]))).toEqual({ timing: 0, price: -4800000, procurement: 7200000, servicing: -600000, financing: 0, implementation: -200000 });
    expect(r.bridgeResidualCents).toBe(0);
  });

  it('reverses customer suitability with inventory value while keeping provider contribution distinct', () => {
    const s = fixture(1), scenario = createProposalScenario(s);
    const low = evaluateCustomerRoute(s, 'c01', 'alternative', scenario);
    expect(low.customerSavingsCents).toBeCloseTo(28493.1506849, 5);
    expect(low.incrementalContributionCents).toBe(15000); expect(low.eligible).toBe(true);
    const high = evaluateCustomerRoute(s, 'c01', 'alternative', { ...scenario, inventoryValueCents: 20000000 });
    expect(high.customerSavingsCents).toBeCloseTo(-6027.3972603, 5);
    expect(high.incrementalContributionCents).toBe(15000); expect(high.eligible).toBe(false);
  });

  it('does not create working-capital savings when collection is fixed', () => {
    const s = fixture(1), scenario = { ...createProposalScenario(s), cashPolicy: 'collection_fixed' as const };
    const alt = evaluateCustomerRoute(s, 'c01', 'alternative', scenario);
    const current = evaluateCustomerRoute(s, 'c01', 'current', scenario);
    expect(alt.timeline.collectionDate).toBe(current.timeline.collectionDate);
    expect(alt.capitalCostCents).toBe(current.capitalCostCents);
    expect(alt.customerSavingsCents).toBe(40000);
  });

  it('funds only the advanced balance and charges opportunity cost only on unfunded capital', () => {
    const s = fixture(1), scenario = { ...createProposalScenario(s), financingMode: 'explicit_debt' as const };
    const r = evaluateCustomerRoute(s, 'c01', 'current', scenario);
    expect(r.financedPrincipalCents).toBe(4000000);
    expect(r.debtInterestCents).toBeCloseTo(39452.0547945, 5);
    expect(r.unfundedCapitalCostCents).toBeCloseTo(14794.5205479, 5);
    expect(r.capitalCostCents).toBeCloseTo(54246.5753425, 5);
    expect(r.retainedFinancingContributionCents).toBeCloseTo(3445.20547945, 5);
    expect(r.retainedFinancingContributionCents).toBeLessThan(r.debtInterestCents);
  });

  it('excludes failed financing eligibility and converts credit horizon explicitly', () => {
    const s = fixture(1), scenario = { ...createProposalScenario(s), financingMode: 'explicit_debt' as const };
    s.financingTerms[0].annualProbabilityOfDefault = 0.1;
    const r = evaluateCustomerRoute(s, 'c01', 'current', scenario);
    expect(r.expectedCreditLossCents).toBeCloseTo(4000000 * (1 - Math.pow(0.9, 45 / 365)) * 0.5 * 0.25, 5);
    s.customers[0].financingEligible = false;
    const rejected = evaluateCustomerRoute(s, 'c01', 'alternative', scenario);
    expect(rejected.feasible).toBe(false); expect(rejected.eligible).toBe(false);
    expect(rejected.reasons.join(' ')).toContain('Financing ineligible');
  });

  it('allocates integer requests by largest remainder and stable customer ordering', () => {
    const s = fixture(3);
    s.forecastCohorts.forEach(c => { c.containers = 3; c.eligibleContainers = 3; });
    const scenario = { ...createProposalScenario(s), adoptionByMonth: { '2026-12': 0.5, '2027-01': 0, '2027-02': 0 } };
    const r = evaluateScenario(s, scenario);
    expect(r.adoptedContainers).toBe(5);
    expect(r.allocations.filter(a => a.adoptionPeriod === '2026-12').map(a => a.requestedContainers)).toEqual([2, 2, 1]);
    expect(r.allocations.every(a => Number.isInteger(a.adoptedContainers))).toBe(true);
  });

  it('shares one capacity pool across all customer routes', () => {
    const s = fixture(); s.capacity.forEach(c => { c.headroomContainers = 10; });
    const r = evaluateScenario(s, createProposalScenario(s));
    expect(r.requestedContainers).toBe(120); expect(r.adoptedContainers).toBe(30);
    expect(r.months.map(m => m.adoptedContainers)).toEqual([10, 10, 10]);
    expect(r.deltaContributionCents).toBe(250000);
    expect(r.allocations.some(a => a.reason?.includes('capacity'))).toBe(true);
  });

  it('rebuckets all economics across month-end and preserves immutable adoption periods', () => {
    const s = fixture();
    const scenario = { ...createProposalScenario(s), transitDelayDays: 15, minimumCustomerSavingsCents: 0 };
    const r = evaluateScenario(s, scenario);
    expect(r.months.map(m => m.adoptedContainers)).toEqual([20, 40, 60]);
    expect(r.allocations.find(a => a.adoptionPeriod === '2026-12')?.proposedMonth).toBe('2027-01');
    expect(r.proposed.containers).toBe(180);
    expect(r.outsideHorizon.find(m => m.month === '2027-03')?.proposed.containers).toBe(60);
    expect(r.deltaContributionCents).toBe(-3500000);
    expect(r.bridge.find(b => b.key === 'timing')?.amountCents).toBe(-4200000);
    expect(r.bridgeResidualCents).toBe(0);
    expect(r.proposed.contributionCents + r.outsideHorizon.reduce((t, m) => t + m.proposed.contributionCents, 0)).toBe(18400000);
  });

  it('does not retrospectively reroute locked cohorts', () => {
    const s = fixture(1); s.forecastCohorts[0].locked = true;
    const r = evaluateScenario(s, createProposalScenario(s));
    expect(r.allocations[0].requestedContainers).toBe(0);
    expect(r.allocations[0].reason).toContain('locked');
    expect(r.adoptedContainers).toBe(5);
  });

  it('makes zero adoption and explicit launch costs separate decisions', () => {
    const s = fixture(); const baseline = createBaselineScenario(s);
    expect(evaluateScenario(s, baseline).deltaContributionCents).toBe(0);
    expect(evaluateScenario(s, { ...baseline, launched: true, implementationCostCents: 200000 }).deltaContributionCents).toBe(-200000);
  });

  it('buy-cost shocks reduce fixed-route contribution and reconcile portfolio impacts', () => {
    const s = fixture(), proposal = createProposalScenario(s);
    const before = evaluateCustomerRoute(s, 'c01', 'alternative', proposal);
    const after = evaluateCustomerRoute(s, 'c01', 'alternative', { ...proposal, procurementShockPct: 0.01 });
    expect(after.contributionCents).toBe((before.contributionCents ?? 0) - 3500);
    expect(after.customerSavingsCents).toBe(before.customerSavingsCents);
    const portfolio = evaluateScenario(s, { ...proposal, procurementShockPct: 0.01 });
    expect(portfolio.deltaContributionCents).toBe(688000);
    expect(portfolio.bridgeResidualCents).toBe(0);
  });

  it('uses the same comparison baseline in displayed timelines and customer savings after a delay', () => {
    const s = fixture(1);
    const r = evaluateScenario(s, { ...createProposalScenario(s), transitDelayDays: 7 });
    const customer = r.customers[0];
    const alternative = customer.alternatives.find(a => a.routeId === 'alternative')!;
    expect(customer.baseline.transitDays).toBe(30);
    expect(alternative.transitDays).toBe(44);
    expect((customer.baseline.customerEconomicCostCents ?? 0) - (alternative.customerEconomicCostCents ?? 0)).toBeCloseTo(alternative.customerSavingsCents ?? 0, 8);
    expect((alternative.capitalCostCents ?? 0) - (customer.baseline.capitalCostCents ?? 0)).toBeCloseTo(5000000 * 0.12 * 14 / 365, 8);
  });

  it('keeps missing required costs distinct from cheap routes', () => {
    const s = fixture(1); s.rateComponents[1].amountCents = null; s.rateComponents[1].missingReason = 'Designed missing input';
    const r = evaluateCustomerRoute(s, 'c01', 'alternative', createProposalScenario(s));
    expect(r.purchasedCostCents).toBeNull(); expect(r.contributionCents).toBeNull();
    expect(r.feasible).toBe(false); expect(r.eligible).toBe(false);
  });

  it('fills only the unaccrued expected cost and never duplicates an invoice or prior accrual', () => {
    const s = fixture(1);
    expect(computeCostExceptions(s)[0]).toMatchObject({ bookedCostCents: 120000, proposedAdjustmentCents: 310000, reportedContributionCents: 380000, adjustedContributionCents: 70000 });
    s.shipmentCharges[1].bookedAccrualCents = 410000;
    expect(computeCostExceptions(s)).toEqual([]);
    s.shipmentCharges[1].invoicedCents = 410000;
    expect(computeCostExceptions(s)).toEqual([]);
  });

  it('checks snapshot identity and calendar dates, and hashes only canonical scenario inputs', () => {
    const s = fixture(2), scenario = createProposalScenario(s);
    expect(() => evaluateScenario(s, { ...scenario, snapshotId: 'wrong' })).toThrow('different snapshot');
    expect(() => addDays('2026-02-30', 1)).toThrow('Invalid calendar');
    expect(hashScenario({ ...scenario, name: 'Renamed', revision: 7, selectedCustomerIds: [...scenario.selectedCustomerIds].reverse() })).toBe(hashScenario(scenario));
    expect(hashScenario({ ...scenario, concessionCents: 30000 })).not.toBe(hashScenario(scenario));
  });

  it('rejects duplicate keys, broken relationships, and overlapping effective rates before calculation', () => {
    const duplicate = fixture(1); duplicate.customers.push({ ...duplicate.customers[0] });
    expect(() => parseSnapshot(duplicate)).toThrow('Duplicate customers');
    const broken = fixture(1); broken.customerOffers[0].routeId = 'unknown';
    expect(() => parseSnapshot(broken)).toThrow('Unknown route');
    const overlap = fixture(1); overlap.rateComponents.push({ ...overlap.rateComponents[0], id: 'duplicate-period' });
    expect(() => parseSnapshot(overlap)).toThrow('Overlapping effective intervals');
    const invalidPeriod = fixture(1); invalidPeriod.forecastCohorts[0].adoptionPeriod = '2026-11';
    expect(() => parseSnapshot(invalidPeriod)).toThrow('Adoption period');
  });
});
