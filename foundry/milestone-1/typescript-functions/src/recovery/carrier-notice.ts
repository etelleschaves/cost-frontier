import { evaluateRecoveryPolicy, type Snapshot, type SolverResult } from './action-plans.js';

type CapacityEvidence = { quote: string; before: number | null; after: number };
type OfferEvidence = { quote: string; expiresAtIso: string | null; status: 'EXPIRED' | 'UNVERIFIED' };
const transition = /\b(\d+)\s*(?:FEU\s*)?(?:to|->|→)\s*(\d+)\s*FEU\b/i;
const tableCapacity = /\|\s*(?:total\s+)?capacity\s*\|\s*(\d+)\s*FEU\b/i;
const isoTimestamp = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/;

function words(value: string) {
  return ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

function findCapacity(line: string): CapacityEvidence | null {
  if (!/\bcapacity\b/i.test(line)) return null;
  const change = line.match(transition);
  if (change) return { quote: line, before: Number(change[1]), after: Number(change[2]) };
  const table = line.match(tableCapacity);
  return table ? { quote: line, before: null, after: Number(table[1]) } : null;
}

export function validateCarrierNotice(rawNoticeText: string, snapshot: Snapshot, asOfIso: string) {
  const lines = rawNoticeText.split(/\r?\n/);
  const context = words(rawNoticeText);
  const matches = snapshot.services.filter(service => context.includes(words(service.vesselVoyage)));
  const service = matches.length === 1 ? matches[0] : undefined;
  const identified = matches.length > 0 ? matches : snapshot.services.filter(item => {
    const nickname = item.vesselVoyage.replace(/\s+[0-9]+[A-Z]+$/i, '');
    return nickname !== item.vesselVoyage && context.includes(words(nickname));
  });
  const voyageQuotes = lines.filter(line => identified.some(item =>
    words(line).includes(words(service ? item.vesselVoyage : item.vesselVoyage.replace(/\s+[0-9]+[A-Z]+$/i, '')))
  ));
  const capacity = lines.map(findCapacity).filter((item): item is CapacityEvidence => item !== null);
  const offerLines = lines.filter(line => /\bspot\b/i.test(line) && /\b(?:expires?|expired|expiry|valid\s+until)\b/i.test(line));
  const offers: OfferEvidence[] = offerLines.map(quote => {
    const expiresAtIso = quote.match(isoTimestamp)?.[0] ?? null;
    const expired = expiresAtIso !== null && Date.parse(expiresAtIso) <= Date.parse(asOfIso);
    return { quote, expiresAtIso, status: expired ? 'EXPIRED' : 'UNVERIFIED' };
  });
  const flags = [];
  if (!service) flags.push(identified.length ? 'AMBIGUOUS_VOYAGE' : 'VOYAGE_NOT_FOUND');
  if (!capacity.length) flags.push('CAPACITY_NOT_FOUND');
  const conflict = new Set(capacity.map(item => item.after)).size > 1 ||
    new Set(capacity.flatMap(item => item.before === null ? [] : [item.before])).size > 1;
  if (conflict) flags.push('CONFLICTING_CAPACITY');
  if (offers.some(offer => offer.status === 'EXPIRED')) flags.push('SPOT_OFFER_EXPIRED');
  if (offers.some(offer => offer.status === 'UNVERIFIED')) flags.push('SPOT_OFFER_UNVERIFIED');

  const proposed = capacity[0];
  let capacityDeltaFeu: number | null = null;
  if (service && proposed && !conflict) {
    if (capacity.some(item => item.before !== null && item.before !== service.totalCapacityFeu)) {
      flags.push('REFERENCE_CAPACITY_MISMATCH');
    } else if (proposed.after < 0 || proposed.after >= service.totalCapacityFeu) {
      flags.push('INVALID_CAPACITY_CUT');
    } else {
      capacityDeltaFeu = proposed.after - service.totalCapacityFeu;
    }
  }

  const impactedCustomerIds = new Set(snapshot.orders
    .filter(order => order.assignedServiceId === service?.serviceId).map(order => order.customerId));
  const commercialRiskEvidence = snapshot.customers.filter(customer =>
    customer.strategicProtectFlag && impactedCustomerIds.has(customer.customerId)
  ).map(customer => ({ customerId: customer.customerId, quote: customer.commercialNote, noteAsOfDate: customer.noteAsOfDate }));
  if (commercialRiskEvidence.length > 0) flags.push('UNMODELED_COMMERCIAL_RISK');

  return {
    rawNoticeText, serviceId: service?.serviceId ?? null, capacityDeltaFeu,
    spotOfferSummary: JSON.stringify(offers), flags,
    evidenceQuotes: [...new Set([...voyageQuotes, ...capacity.map(item => item.quote), ...offerLines])],
    commercialRiskEvidence, accepted: service !== undefined && capacityDeltaFeu !== null,
  };
}

export function finalizeNoticeValidation(
  notice: ReturnType<typeof validateCarrierNotice>,
  snapshot: Snapshot,
  solver?: SolverResult,
) {
  const urgentFeasibility = solver?.urgentOnTimeFeasibility ?? null;
  const solverFeasible = urgentFeasibility === 'OPTIMAL';
  const flags = [...notice.flags];
  if (urgentFeasibility === 'INFEASIBLE') flags.push('INFEASIBLE_URGENT_CAPACITY');
  const policyVerdict = solverFeasible && notice.serviceId && solver?.reference.pnl && solver.strategyA.pnl
    ? evaluateRecoveryPolicy(snapshot, notice.serviceId, solver.reference.pnl, solver.strategyA).verdict
    : null;
  return { ...notice, flags, accepted: notice.accepted && solverFeasible, urgentFeasibility, policyVerdict };
}
