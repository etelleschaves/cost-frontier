import Decimal from 'decimal.js';
import {
  ENGINE_VERSION, MODEL_VERSION, SCHEMA_VERSION, scenarioSchema,
  type Snapshot, type ScenarioInput, type Customer, type Route, type RouteEvaluation,
  type FinancialTotals, type ForecastMonthResult, type EvaluationResult, type ForecastCohort,
  type BridgeItem, type CohortAllocation, type CostException,
} from '@fcf/contracts';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });
const D = (n: Decimal.Value) => new Decimal(n);
const post = (n: Decimal.Value) => D(n).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const DAY_MS = 86400000;

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date) throw new Error(`Invalid calendar date: ${date}`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function daysBetween(start: string, end: string): number {
  addDays(start, 0); addDays(end, 0);
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
}
const transit = (route: Route) => route.oceanDays + route.dwellDays + route.inlandDays;
const inPeriod = (row: { validFrom: string; validTo: string }, date: string) => row.validFrom <= date && date <= row.validTo;
function one<T>(rows: T[], message: string): T | undefined {
  if (rows.length > 1) throw new Error(`Overlapping effective records: ${message}`);
  return rows[0];
}
function customerOf(snapshot: Snapshot, customerId: string): Customer {
  const customer = snapshot.customers.find(c => c.id === customerId);
  if (!customer) throw new Error(`Unknown customer: ${customerId}`);
  return customer;
}
function routeOf(snapshot: Snapshot, routeId: string): Route {
  const route = snapshot.routes.find(r => r.id === routeId);
  if (!route) throw new Error(`Unknown route: ${routeId}`);
  return route;
}

export function createBaselineScenario(snapshot: Snapshot): ScenarioInput {
  const demoIds = snapshot.customers.filter(c => c.demoCohort).map(c => c.id);
  return {
    id: 'baseline', name: 'Published baseline', snapshotId: snapshot.manifest.snapshotId,
    schemaVersion: SCHEMA_VERSION, modelVersion: MODEL_VERSION, engineVersion: ENGINE_VERSION,
    revision: 0, selectedCustomerIds: demoIds.length ? demoIds : snapshot.customers.map(c => c.id),
    routeByCustomer: {}, adoptionByMonth: Object.fromEntries(snapshot.manifest.forecastMonths.map(m => [m, 0])),
    procurementShockPct: 0, transitDelayDays: 0, concessionCents: null,
    inventoryValueCents: null, annualCapitalRate: null,
    cashPolicy: 'collection_shifts_with_arrival', financingMode: 'opportunity_cost',
    financingTermsId: snapshot.financingTerms[0]?.id ?? null, annualBorrowingRate: null,
    minimumCustomerSavingsCents: 10000, minimumIncrementalContributionCents: 0,
    implementationCostCents: 0, implementationMonth: snapshot.manifest.forecastMonths[0],
    launched: false, enforceCapacity: true,
  };
}
export function createProposalScenario(snapshot: Snapshot): ScenarioInput {
  const base = createBaselineScenario(snapshot);
  return { ...base, id: 'routing-pilot', name: 'Routing pilot', launched: true, implementationCostCents: 200000,
    adoptionByMonth: Object.fromEntries(snapshot.manifest.forecastMonths.map((m, i) => [m, [0.25, 0.5, 0.75][i]])) };
}

function calculateRoute(snapshot: Snapshot, customer: Customer, route: Route, scenario: ScenarioInput, departureDate: string): RouteEvaluation {
  const reasons: string[] = [];
  const currentRoute = routeOf(snapshot, customer.baselineRouteId);
  const transitDays = transit(route) + scenario.transitDelayDays;
  const completionDate = addDays(departureDate, transitDays);
  const baselineCompletionDate = addDays(departureDate, transit(currentRoute));
  const supplierPaymentDate = addDays(departureDate, customer.supplierPaymentOffsetDays);
  const saleDate = addDays(completionDate, customer.inventoryHoldingDays);
  const collectionDate = scenario.cashPolicy === 'collection_fixed'
    ? addDays(baselineCompletionDate, customer.inventoryHoldingDays + customer.collectionDays)
    : addDays(saleDate, customer.collectionDays);
  const capitalDays = Math.max(0, daysBetween(supplierPaymentDate, collectionDate));
  if (collectionDate < saleDate || collectionDate < supplierPaymentDate) reasons.push('Cash recovery precedes modeled sale or supplier payment.');
  if (!route.available) reasons.push(route.unavailableReason ?? 'Route is unavailable.');
  if (route.destinationId !== customer.destinationId) reasons.push('Route serves a different destination.');
  if (transitDays > customer.maxTransitDays) reasons.push(`Transit exceeds the ${customer.maxTransitDays}-day service requirement.`);
  const offer = one(snapshot.customerOffers.filter(o => o.customerId === customer.id && o.routeId === route.id && inPeriod(o, departureDate)), 'customer offer');
  const baseOffer = one(snapshot.customerOffers.filter(o => o.customerId === customer.id && o.routeId === customer.baselineRouteId && inPeriod(o, departureDate)), 'baseline offer');
  const service = one(snapshot.servicingAssumptions.filter(s => s.customerId === customer.id && s.routeId === route.id && inPeriod(s, departureDate)), 'servicing assumption');
  const components = snapshot.rateComponents.filter(c => c.routeId === route.id && inPeriod(c, departureDate));
  const codes = new Set<string>();
  for (const c of components) {
    if (codes.has(c.code)) throw new Error(`Overlapping cost component ${c.code} on ${route.id}`);
    codes.add(c.code);
  }
  if (!offer) reasons.push('No valid customer offer for this departure date.');
  if (!service) reasons.push('Direct servicing cost has not been modeled.');
  if (!components.length || components.some(c => c.required && c.amountCents === null)) reasons.push('Required purchase cost is missing.');
  let priceCents: number | null = offer?.priceCents ?? null;
  if (route.id !== customer.baselineRouteId && scenario.concessionCents !== null) {
    priceCents = baseOffer ? baseOffer.priceCents - scenario.concessionCents : null;
    if (priceCents !== null && priceCents < 0) { reasons.push('Concession exceeds the customer price.'); priceCents = null; }
  }
  const purchasedCostCents = components.length && !components.some(c => c.required && c.amountCents === null)
    ? D(sum(components.map(c => c.amountCents ?? 0))).mul(D(1).add(scenario.procurementShockPct)).toNumber() : null;
  const directServiceCostCents = service?.costCents ?? null;
  const grossProfitCents = priceCents !== null && purchasedCostCents !== null ? D(priceCents).sub(purchasedCostCents).toNumber() : null;
  const contributionCents = grossProfitCents !== null && directServiceCostCents !== null ? D(grossProfitCents).sub(directServiceCostCents).toNumber() : null;
  const inventoryValueCents = scenario.inventoryValueCents ?? customer.inventoryValueCents;
  const capitalRate = scenario.annualCapitalRate ?? customer.annualCapitalRate;
  let debtInterestCents = 0, financingFeeCents = 0, financedPrincipalCents = 0;
  let retainedFinancingContributionCents = 0, expectedCreditLossCents = 0;
  let unfundedCapitalCostCents = D(inventoryValueCents).mul(capitalRate).mul(capitalDays).div(365).toNumber();
  let repaymentDate: string | null = null;
  let capitalCostCents: number | null = unfundedCapitalCostCents;
  if (scenario.financingMode === 'explicit_debt') {
    const terms = snapshot.financingTerms.find(t => t.id === scenario.financingTermsId);
    if (!customer.financingEligible) reasons.push(`Financing ineligible: ${customer.financingEligibilityReason}`);
    if (!terms) { reasons.push('Financing terms are unavailable.'); capitalCostCents = null; }
    else {
      repaymentDate = collectionDate;
      financedPrincipalCents = D(inventoryValueCents).mul(terms.advanceFraction).toNumber();
      debtInterestCents = D(financedPrincipalCents).mul(scenario.annualBorrowingRate ?? terms.annualBorrowingRate).mul(capitalDays).div(365).toNumber();
      financingFeeCents = D(financedPrincipalCents).mul(terms.originationFeeBps).div(10000).add(terms.fixedFeeCents).toNumber();
      unfundedCapitalCostCents = D(inventoryValueCents).sub(financedPrincipalCents).mul(capitalRate).mul(capitalDays).div(365).toNumber();
      capitalCostCents = D(debtInterestCents).add(financingFeeCents).add(unfundedCapitalCostCents).toNumber();
      const horizonPd = D(1).sub(D(1).sub(terms.annualProbabilityOfDefault).pow(D(capitalDays).div(365)));
      expectedCreditLossCents = D(financedPrincipalCents).mul(horizonPd).mul(terms.lossGivenDefault).mul(terms.retainedLossShare).toNumber();
      const funding = terms.fundingCostBorne ? D(financedPrincipalCents).mul(terms.annualFundingRate).mul(capitalDays).div(365) : D(0);
      retainedFinancingContributionCents = D(financingFeeCents).mul(terms.retainedFeeShare)
        .add(D(debtInterestCents).mul(terms.retainedInterestShare)).sub(funding)
        .sub(terms.servicingCostCents).sub(expectedCreditLossCents).toNumber();
    }
  }
  const customerEconomicCostCents = priceCents !== null && capitalCostCents !== null ? D(priceCents).add(capitalCostCents).toNumber() : null;
  return {
    customerId: customer.id, routeId: route.id, gatewayId: route.gatewayId, departureDate,
    feasible: reasons.length === 0, eligible: false, status: route.id === customer.baselineRouteId ? 'baseline' : 'not_suitable', reasons,
    transitDays, completionDate, inventoryValueCents, priceCents, purchasedCostCents, directServiceCostCents,
    grossProfitCents, contributionCents, capitalCostCents, customerEconomicCostCents,
    customerSavingsCents: null, incrementalContributionCents: null,
    debtInterestCents, financingFeeCents, unfundedCapitalCostCents, financedPrincipalCents,
    retainedFinancingContributionCents, expectedCreditLossCents,
    timeline: { supplierPaymentDate, departureDate, arrivalDate: completionDate, saleDate, collectionDate, repaymentDate, capitalDays, debtDays: repaymentDate ? capitalDays : 0 },
    costBreakdown: components.map(c => ({ label: c.label, amountCents: c.amountCents === null ? null : D(c.amountCents).mul(D(1).add(scenario.procurementShockPct)).toNumber() })),
  };
}

export function evaluateCustomerRoute(snapshot: Snapshot, customerId: string, routeId: string, scenario = createBaselineScenario(snapshot), departureDate?: string): RouteEvaluation {
  const customer = customerOf(snapshot, customerId);
  const date = departureDate ?? snapshot.forecastCohorts.find(c => c.customerId === customerId)?.departureDate ?? addDays(snapshot.manifest.sourceAsOfDate, 1);
  const result = calculateRoute(snapshot, customer, routeOf(snapshot, routeId), scenario, date);
  // Compare customer economics using the same inventory and funding assumptions, but the unchanged service and quote.
  const comparisonScenario = { ...scenario, procurementShockPct: 0, transitDelayDays: 0, concessionCents: null };
  const baseline = calculateRoute(snapshot, customer, routeOf(snapshot, customer.baselineRouteId), comparisonScenario, date);
  result.customerSavingsCents = result.customerEconomicCostCents !== null && baseline.customerEconomicCostCents !== null
    ? D(baseline.customerEconomicCostCents).sub(result.customerEconomicCostCents).toNumber() : null;
  result.incrementalContributionCents = result.contributionCents !== null && baseline.contributionCents !== null
    ? D(result.contributionCents).sub(baseline.contributionCents).toNumber() : null;
  if (routeId === customer.baselineRouteId) return result;
  const savingsPass = result.customerSavingsCents !== null && result.customerSavingsCents >= scenario.minimumCustomerSavingsCents;
  const marginPass = result.incrementalContributionCents !== null && result.incrementalContributionCents >= scenario.minimumIncrementalContributionCents;
  result.eligible = result.feasible && baseline.feasible && savingsPass && marginPass;
  result.status = result.eligible ? 'recommended' : result.feasible && marginPass && result.customerSavingsCents !== null && result.customerSavingsCents >= 0 ? 'insufficient_savings' : 'not_suitable';
  if (!savingsPass) result.reasons.push(result.customerSavingsCents !== null && result.customerSavingsCents < 0 ? 'Customer economic cost increases.' : 'Customer saving is below the pilot materiality threshold.');
  if (!marginPass) result.reasons.push('Incremental freight contribution is below the required floor.');
  if (!baseline.feasible) result.reasons.push('A comparable baseline could not be established.');
  return result;
}

function emptyTotals(): FinancialTotals {
  return { containers: 0, revenueCents: 0, purchasedCostCents: 0, directServiceCostCents: 0,
    grossProfitCents: 0, freightContributionCents: 0, financingContributionCents: 0,
    implementationCostCents: 0, contributionCents: 0 };
}
function ledger(e: RouteEvaluation, quantity: number, includeFinance: boolean): FinancialTotals {
  if (e.priceCents === null || e.purchasedCostCents === null || e.directServiceCostCents === null) throw new Error(`Cannot post incomplete economics for ${e.customerId}/${e.routeId}.`);
  const revenueCents = post(D(e.priceCents).mul(quantity));
  const purchasedCostCents = post(D(e.purchasedCostCents).mul(quantity));
  const directServiceCostCents = post(D(e.directServiceCostCents).mul(quantity));
  const grossProfitCents = revenueCents - purchasedCostCents;
  const freightContributionCents = grossProfitCents - directServiceCostCents;
  const financingContributionCents = includeFinance ? post(D(e.retainedFinancingContributionCents).mul(quantity)) : 0;
  return { containers: quantity, revenueCents, purchasedCostCents, directServiceCostCents, grossProfitCents, freightContributionCents,
    financingContributionCents, implementationCostCents: 0, contributionCents: freightContributionCents + financingContributionCents };
}
function addTotals(target: FinancialTotals, value: FinancialTotals): void {
  for (const key of Object.keys(target) as (keyof FinancialTotals)[]) target[key] += value[key];
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
export function hashScenario(scenario: ScenarioInput): string {
  const { id: _id, name: _name, revision: _revision, ...math } = scenario;
  const content = canonical({ ...math, selectedCustomerIds: [...math.selectedCustomerIds].sort() });
  let hash = 14695981039346656037n;
  for (let i = 0; i < content.length; i++) { hash ^= BigInt(content.charCodeAt(i)); hash = BigInt.asUintN(64, hash * 1099511628211n); }
  return hash.toString(16).padStart(16, '0');
}

export function computeCostExceptions(snapshot: Snapshot): CostException[] {
  const exceptions: CostException[] = [];
  const chargesByShipment = new Map<string, Snapshot['shipmentCharges']>();
  for (const charge of snapshot.shipmentCharges) {
    const rows = chargesByShipment.get(charge.shipmentId) ?? [];
    rows.push(charge); chargesByShipment.set(charge.shipmentId, rows);
  }
  for (const shipment of snapshot.shipments) {
    const rows = chargesByShipment.get(shipment.id) ?? [];
    const revenue = sum(rows.filter(c => c.classification === 'revenue').map(c => c.invoicedCents ?? c.expectedCents));
    const costs = rows.filter(c => c.classification !== 'revenue');
    const bookedCostCents = sum(costs.map(c => c.invoicedCents ?? c.bookedAccrualCents));
    const expectedCostCents = sum(costs.map(c => c.invoicedCents ?? c.expectedCents));
    const proposedAdjustmentCents = sum(costs.map(c => c.invoicedCents !== null ? 0 : Math.max(0, c.expectedCents - c.bookedAccrualCents)));
    if (proposedAdjustmentCents > 0) exceptions.push({ shipmentId: shipment.id, customerId: shipment.customerId,
      label: 'Expected carrier cost not fully accrued', expectedCostCents, bookedCostCents, proposedAdjustmentCents,
      reportedContributionCents: revenue - bookedCostCents, adjustedContributionCents: revenue - bookedCostCents - proposedAdjustmentCents });
  }
  return exceptions;
}

type Work = { cohort: ForecastCohort; base: RouteEvaluation; unchanged: RouteEvaluation; proposal: RouteEvaluation | null; requested: number; adopted: number; reason: string | null };
const recommendationSort = (a: RouteEvaluation, b: RouteEvaluation) => (b.incrementalContributionCents ?? -Infinity) - (a.incrementalContributionCents ?? -Infinity) || (b.customerSavingsCents ?? -Infinity) - (a.customerSavingsCents ?? -Infinity) || a.routeId.localeCompare(b.routeId);

export function evaluateScenario(snapshot: Snapshot, input: ScenarioInput): EvaluationResult {
  const scenario = scenarioSchema.parse(input);
  if (scenario.snapshotId !== snapshot.manifest.snapshotId) throw new Error('Scenario belongs to a different snapshot.');
  if (new Set(scenario.selectedCustomerIds).size !== scenario.selectedCustomerIds.length) throw new Error('Duplicate selected customer.');
  scenario.selectedCustomerIds.forEach(id => customerOf(snapshot, id));
  const baselineScenario = createBaselineScenario(snapshot);
  const selected = new Set(scenario.selectedCustomerIds);
  const customerResults = snapshot.customers.map(customer => {
    const candidates = snapshot.routes.filter(route => route.destinationId === customer.destinationId);
    const evaluations = candidates.map(route => evaluateCustomerRoute(snapshot, customer.id, route.id, scenario));
    // The comparison card must be the same unchanged-service baseline used by
    // customerSavingsCents, while retaining common cargo/funding assumptions.
    // Forecast economics on unmigrated shipments still receive scenario shocks.
    const baseline = evaluateCustomerRoute(snapshot, customer.id, customer.baselineRouteId,
      { ...scenario, procurementShockPct: 0, transitDelayDays: 0, concessionCents: null });
    const alternatives = evaluations.filter(e => e.routeId !== customer.baselineRouteId);
    const best = alternatives.filter(e => e.eligible).sort(recommendationSort)[0];
    return { customerId: customer.id, recommendedRouteId: best?.routeId ?? null, baseline, alternatives, requestedContainers: 0, adoptedContainers: 0, incrementalContributionCents: 0 };
  });
  const warnings: string[] = [];
  const work: Work[] = snapshot.forecastCohorts.filter(c => selected.has(c.customerId)).map(cohort => {
    const base = evaluateCustomerRoute(snapshot, cohort.customerId, cohort.baselineRouteId, baselineScenario, cohort.departureDate);
    const frozen = cohort.locked || cohort.departureDate <= snapshot.manifest.sourceAsOfDate;
    const unchanged = frozen ? base : evaluateCustomerRoute(snapshot, cohort.customerId, cohort.baselineRouteId, scenario, cohort.departureDate);
    const customer = customerOf(snapshot, cohort.customerId);
    let proposal: RouteEvaluation | null = null;
    const chosen = scenario.routeByCustomer[customer.id];
    if (chosen && chosen !== cohort.baselineRouteId) proposal = evaluateCustomerRoute(snapshot, customer.id, chosen, scenario, cohort.departureDate);
    else if (!chosen) proposal = snapshot.routes.filter(r => r.destinationId === customer.destinationId && r.id !== cohort.baselineRouteId)
      .map(r => evaluateCustomerRoute(snapshot, customer.id, r.id, scenario, cohort.departureDate)).filter(r => r.eligible).sort(recommendationSort)[0] ?? null;
    if (frozen) return { cohort, base, unchanged, proposal, requested: 0, adopted: 0, reason: 'Shipment is locked or already departed at the source cutoff.' };
    return { cohort, base, unchanged, proposal, requested: 0, adopted: 0, reason: proposal?.eligible ? null : proposal?.reasons.join(' ') ?? 'No qualifying alternative route.' };
  });
  for (const period of new Set(work.map(w => w.cohort.adoptionPeriod))) {
    const candidates = work.filter(w => w.cohort.adoptionPeriod === period && w.proposal?.eligible && !w.reason);
    const rate = scenario.adoptionByMonth[period] ?? 0;
    const requests = candidates.map(w => ({ w, exact: D(Math.min(w.cohort.containers, w.cohort.eligibleContainers)).mul(rate) }));
    const target = post(requests.reduce((total, r) => total.add(r.exact), D(0)));
    let allocated = 0;
    requests.forEach(r => { r.w.requested = r.exact.floor().toNumber(); allocated += r.w.requested; });
    requests.sort((a, b) => b.exact.sub(b.exact.floor()).cmp(a.exact.sub(a.exact.floor())) || a.w.cohort.customerId.localeCompare(b.w.cohort.customerId) || a.w.cohort.id.localeCompare(b.w.cohort.id));
    for (const r of requests) if (allocated < target && r.w.requested < r.w.cohort.eligibleContainers) { r.w.requested++; allocated++; }
  }
  const remainingCapacity = new Map(snapshot.capacity.map(c => [c.id, c.headroomContainers]));
  for (const w of [...work].sort((a, b) => recommendationSort(a.proposal ?? a.base, b.proposal ?? b.base) || a.cohort.customerId.localeCompare(b.cohort.customerId) || a.cohort.id.localeCompare(b.cohort.id))) {
    if (!w.requested || !w.proposal) continue;
    let accepted = w.requested;
    const constraints: typeof snapshot.capacity = [];
    if (scenario.enforceCapacity) {
      const route = routeOf(snapshot, w.proposal.routeId);
      const gatewayConstraints = snapshot.capacity.filter(c => c.gatewayId === route.gatewayId);
      for (const basis of new Set(gatewayConstraints.map(c => c.dateBasis))) {
        const date = basis === 'departure' ? w.cohort.departureDate : basis === 'completion' ? w.proposal.completionDate : addDays(w.cohort.departureDate, route.oceanDays + scenario.transitDelayDays);
        const match = gatewayConstraints.filter(c => c.dateBasis === basis && c.period === date.slice(0, 7));
        if (!match.length) { accepted = 0; w.reason = 'No capacity has been modeled for the selected operating period.'; }
        constraints.push(...match);
      }
      for (const constraint of constraints) accepted = Math.min(accepted, remainingCapacity.get(constraint.id) ?? 0);
    }
    w.adopted = accepted;
    constraints.forEach(c => remainingCapacity.set(c.id, (remainingCapacity.get(c.id) ?? 0) - accepted));
    if (accepted < w.requested && !w.reason) w.reason = 'Shared gateway capacity limits adoption.';
  }
  const monthMap = new Map<string, ForecastMonthResult>();
  const getMonth = (month: string): ForecastMonthResult => {
    if (!monthMap.has(month)) monthMap.set(month, { month, baseline: emptyTotals(), proposed: emptyTotals(), requestedContainers: 0, adoptedContainers: 0, deltaContributionCents: 0 });
    return monthMap.get(month)!;
  };
  snapshot.manifest.forecastMonths.forEach(getMonth);
  const horizon = new Set(snapshot.manifest.forecastMonths);
  const bridge: BridgeItem[] = [
    { key: 'timing', label: 'Volume / recognition timing', amountCents: 0 },
    { key: 'price', label: 'Customer concessions', amountCents: 0 },
    { key: 'procurement', label: 'Procurement savings', amountCents: 0 },
    { key: 'servicing', label: 'Direct servicing', amountCents: 0 },
    { key: 'financing', label: 'Retained financing contribution', amountCents: 0 },
    { key: 'implementation', label: 'Implementation cost', amountCents: 0 },
  ];
  const bridgeAdd = (key: BridgeItem['key'], amount: number) => { bridge.find(b => b.key === key)!.amountCents += amount; };
  let totalCustomerSavingsCents = 0;
  const allocations: CohortAllocation[] = [];
  for (const w of work) {
    const baselineMonth = w.base.completionDate.slice(0, 7);
    const account = customerResults.find(c => c.customerId === w.cohort.customerId)!;
    const basePosting = ledger(w.base, w.cohort.containers, false);
    addTotals(getMonth(baselineMonth).baseline, basePosting);
    getMonth(w.cohort.adoptionPeriod).requestedContainers += w.requested;
    getMonth(w.cohort.adoptionPeriod).adoptedContainers += w.adopted;
    account.requestedContainers += w.requested; account.adoptedContainers += w.adopted;
    const legs = [{ evaluation: w.unchanged, quantity: w.cohort.containers - w.adopted, adopted: false },
      ...(w.proposal && w.adopted ? [{ evaluation: w.proposal, quantity: w.adopted, adopted: true }] : [])];
    for (const leg of legs) {
      if (!leg.quantity) continue;
      const proposedMonth = leg.evaluation.completionDate.slice(0, 7);
      const proposedPosting = ledger(leg.evaluation, leg.quantity, leg.adopted && scenario.financingMode === 'explicit_debt');
      const basePortion = ledger(w.base, leg.quantity, false);
      addTotals(getMonth(proposedMonth).proposed, proposedPosting);
      const b = horizon.has(baselineMonth) ? 1 : 0, p = horizon.has(proposedMonth) ? 1 : 0;
      bridgeAdd('timing', (p - b) * basePortion.freightContributionCents);
      bridgeAdd('price', p * (proposedPosting.revenueCents - basePortion.revenueCents));
      bridgeAdd('procurement', p * (basePortion.purchasedCostCents - proposedPosting.purchasedCostCents));
      bridgeAdd('servicing', p * (basePortion.directServiceCostCents - proposedPosting.directServiceCostCents));
      bridgeAdd('financing', p * proposedPosting.financingContributionCents);
      account.incrementalContributionCents += p * proposedPosting.contributionCents - b * basePortion.contributionCents;
      if (leg.adopted) totalCustomerSavingsCents += post(D(leg.evaluation.customerSavingsCents ?? 0).mul(leg.quantity));
    }
    allocations.push({ cohortId: w.cohort.id, customerId: w.cohort.customerId, routeId: w.proposal?.routeId ?? w.cohort.baselineRouteId,
      adoptionPeriod: w.cohort.adoptionPeriod, requestedContainers: w.requested, adoptedContainers: w.adopted, reason: w.reason,
      baselineMonth, proposedMonth: (w.proposal?.completionDate ?? w.unchanged.completionDate).slice(0, 7) });
    if (!w.unchanged.feasible) warnings.push(`${customerOf(snapshot, w.cohort.customerId).name}: unchanged route violates a scenario constraint; its committed economics remain in the outlook.`);
  }
  if (scenario.launched && scenario.implementationCostCents) {
    const month = getMonth(scenario.implementationMonth);
    month.proposed.implementationCostCents += scenario.implementationCostCents;
    month.proposed.contributionCents -= scenario.implementationCostCents;
    if (horizon.has(scenario.implementationMonth)) bridgeAdd('implementation', -scenario.implementationCostCents);
  }
  for (const month of monthMap.values()) month.deltaContributionCents = month.proposed.contributionCents - month.baseline.contributionCents;
  const months = snapshot.manifest.forecastMonths.map(m => getMonth(m));
  const outsideHorizon = [...monthMap.values()].filter(m => !horizon.has(m.month)).sort((a, b) => a.month.localeCompare(b.month));
  const baseline = emptyTotals(), proposed = emptyTotals();
  months.forEach(m => { addTotals(baseline, m.baseline); addTotals(proposed, m.proposed); });
  const deltaContributionCents = proposed.contributionCents - baseline.contributionCents;
  const bridgeResidualCents = deltaContributionCents - sum(bridge.map(b => b.amountCents));
  if (bridgeResidualCents !== 0) throw new Error(`Forecast bridge does not reconcile: ${bridgeResidualCents} cents.`);
  return { snapshotId: snapshot.manifest.snapshotId, modelVersion: MODEL_VERSION, engineVersion: ENGINE_VERSION,
    scenarioRevision: scenario.revision, inputHash: hashScenario(scenario),
    routeEvaluations: customerResults.flatMap(c => [c.baseline, ...c.alternatives]), customers: customerResults,
    months, outsideHorizon, baseline, proposed, bridge, deltaContributionCents, bridgeResidualCents,
    requestedContainers: sum(work.map(w => w.requested)), adoptedContainers: sum(work.map(w => w.adopted)),
    eligibleCustomers: customerResults.filter(c => selected.has(c.customerId) && c.recommendedRouteId !== null).length,
    totalCustomerSavingsCents, allocations, exceptions: computeCostExceptions(snapshot), warnings: [...new Set(warnings)],
  };
}
