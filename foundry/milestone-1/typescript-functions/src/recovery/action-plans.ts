import seed from './scenario.json';

type State = typeof seed.state;
type Order = (typeof seed.orders)[number];
type Service = Omit<(typeof seed.services)[number], 'sourceDisruptionId'> & { sourceDisruptionId: string | null };
type Customer = (typeof seed.customers)[number];
type Strategy = 'A' | 'B';
type Verdict = 'AUTO_ELIGIBLE' | 'REQUIRES_APPROVAL';
type ExecutionStatus = 'STAGED' | 'COMMITTED' | 'REJECTED' | 'SUPERSEDED';
type Notice = {
  rawNoticeText: string;
  serviceId: string | null;
  capacityDeltaFeu: number | null;
  spotOfferSummary: string;
  flags: string[];
  evidenceQuotes: string[];
  accepted: boolean;
};
type Assignment = { orderId: string; fromServiceId: string; toServiceId: string; feuCount: number; late: boolean };
type Pnl = { contributionUsd: number; cashOutlayUsd: number };
export type RecoveryPlan = {
  solverStatus: string;
  mipGap?: number | null;
  pnl?: Pnl;
  orderAssignments?: Assignment[];
  allocatedFeu?: Record<string, number>;
  lateStrategicOrderIds?: string[];
};
export type SolverResult = {
  reference: RecoveryPlan;
  baseline: RecoveryPlan;
  strategyA: RecoveryPlan;
  strategyB: RecoveryPlan;
  marginSacrificedForProtectionUsd: number | null;
  urgentOnTimeFeasibility: string;
  disruption: { serviceId: string; capacityDeltaFeu: number; newCapacityFeu: number } | null;
};
export type Disruption = {
  disruptionId: string;
  runEpoch: number;
  rawNoticeText: string;
  extractedServiceId: string;
  capacityDeltaFeu: number;
  extractedSpotOfferSummary: string;
  validationFlagsJson: string;
  evidenceQuotesJson: string;
  confirmedStatus: 'CONFIRMED';
};
export type Decision = {
  decisionId: string;
  runEpoch: number;
  disruptionId: string;
  inputRevision: number;
  baselineJson: string;
  strategyAJson: string;
  strategyBJson: string;
  commercialRiskRationale: string;
  policyVerdict: Verdict;
  policyTriggerReasonsJson: string;
  selectedStrategy: Strategy;
  overrideReason: string | null;
  executionStatus: ExecutionStatus;
  executedAt: string | null;
};
export type Audit = {
  eventId: string;
  runEpoch: number;
  requestId: string;
  actor: string;
  serverTimestamp: string;
  fromRevision: number;
  toRevision: number;
  decisionId: string | null;
  actionType: 'COMMIT_RECOVERY_DECISION' | 'RESET_OPERATIONAL_EPOCH';
  changesSummaryJson: string;
};
export type Snapshot = {
  state: State;
  orders: readonly Order[];
  services: readonly Service[];
  customers: readonly Customer[];
};

export class RecoveryInputError extends Error {}

function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RecoveryInputError(message);
}

function checkRevision(state: State, expected: number) {
  requireInput(expected === state.revision, `Revision mismatch: expected ${expected}, current ${state.revision}. Refresh and retry.`);
}

function cents(value: number) {
  requireInput(Number.isFinite(value), 'Solver returned a non-finite monetary amount.');
  return Math.round(value * 100);
}

export function evaluateRecoveryPolicy(snapshot: Snapshot, disruptedServiceId: string, reference: Pnl, selected: RecoveryPlan) {
  requireInput(selected.pnl && selected.lateStrategicOrderIds, 'The selected recovery strategy is infeasible.');
  const { state, customers, orders } = snapshot;
  const strategicCustomers = new Set(customers.filter(customer => customer.strategicProtectFlag).map(customer => customer.customerId));
  const commercialRisk = orders.some(order =>
    order.assignedServiceId === disruptedServiceId && strategicCustomers.has(order.customerId)
  ) || selected.lateStrategicOrderIds.length > 0;
  const loss = Math.max(0, cents(reference.contributionUsd) - cents(selected.pnl.contributionUsd));
  const spend = Math.max(0, cents(selected.pnl.cashOutlayUsd) - cents(reference.cashOutlayUsd));
  const reasons = [];
  if (loss > cents(state.maxAutoLossUsd)) reasons.push('CONTRIBUTION_LOSS_LIMIT');
  if (spend + cents(state.cumulativeSpendUsd) > cents(state.maxAutoSpendUsd)) reasons.push('CUMULATIVE_CASH_SPEND_LIMIT');
  if (commercialRisk) reasons.push('UNMODELED_COMMERCIAL_RISK');
  const verdict: Verdict = reasons.length ? 'REQUIRES_APPROVAL' : 'AUTO_ELIGIBLE';
  return { verdict, reasons, loss, spend };
}

function verifyPhysicalPlan(snapshot: Snapshot, disruption: Disruption, plan: RecoveryPlan, asOfDay: number, now: string) {
  requireInput(plan.solverStatus === 'OPTIMAL' && plan.orderAssignments && plan.allocatedFeu, 'The selected recovery strategy is infeasible.');
  requireInput(Number.isInteger(asOfDay) && asOfDay >= 0, 'The scenario day must be a non-negative integer.');
  const assignments = new Map(plan.orderAssignments.map(assignment => [assignment.orderId, assignment]));
  const services = new Map(snapshot.services.map(service => [service.serviceId, service]));
  requireInput(assignments.size === plan.orderAssignments.length &&
    assignments.size === snapshot.orders.length, 'Recovery strategy must assign every order exactly once.');
  requireInput(services.has(disruption.extractedServiceId), 'The disrupted sailing is no longer available.');
  const loads = new Map(snapshot.services.map(service => [service.serviceId, 0]));
  for (const order of snapshot.orders) {
    const assignment = assignments.get(order.orderId);
    requireInput(assignment && assignment.fromServiceId === order.assignedServiceId && assignment.feuCount === order.feuCount,
      `Assignment for ${order.orderId} no longer matches the current booking.`);
    const service = services.get(assignment.toServiceId);
    requireInput(service && service.originPort === order.originPort &&
      ['OPEN', 'DISRUPTED'].includes(service.status) && asOfDay <= service.bookingCutoffDay,
    `The selected sailing is unavailable for ${order.orderId}.`);
    if (service.serviceType === 'SPOT_OFFER') {
      requireInput(service.expiresAtIso && Date.parse(service.expiresAtIso) > Date.parse(now),
        `Spot offer ${service.serviceId} has expired.`);
    }
    loads.set(service.serviceId, loads.get(service.serviceId)! + order.feuCount);
  }
  const serviceEdits = snapshot.services.map(service => {
    const affected = service.serviceId === disruption.extractedServiceId;
    const totalCapacityFeu = service.totalCapacityFeu + (affected ? disruption.capacityDeltaFeu : 0);
    const allocatedFeu = loads.get(service.serviceId)!;
    requireInput(totalCapacityFeu >= allocatedFeu && allocatedFeu === plan.allocatedFeu![service.serviceId],
      `Proposed allocation exceeds or disagrees with physical capacity for ${service.serviceId}.`);
    return {
      serviceId: service.serviceId, allocatedFeu, totalCapacityFeu,
      status: affected ? 'DISRUPTED' : service.status,
      sourceDisruptionId: affected ? disruption.disruptionId : service.sourceDisruptionId,
    };
  });
  return {
    assignments: plan.orderAssignments.filter(assignment => assignment.fromServiceId !== assignment.toServiceId),
    serviceEdits,
  };
}

export function planStage(snapshot: Snapshot, expectedRevision: number, input: {
  disruptionId: string;
  decisionId: string;
  notice: Notice;
  result: SolverResult;
  selectedStrategy: Strategy;
  asOfDay: number;
  now: string;
}) {
  const { state, orders, customers } = snapshot;
  checkRevision(state, expectedRevision);
  const { notice, result } = input;
  requireInput(notice.accepted && notice.serviceId && notice.capacityDeltaFeu !== null,
    'The carrier notice requires clarification before it can be staged.');
  const service = snapshot.services.find(item => item.serviceId === notice.serviceId);
  requireInput(service && Number.isInteger(notice.capacityDeltaFeu) && notice.capacityDeltaFeu < 0 &&
    result.disruption?.serviceId === service.serviceId && result.disruption.capacityDeltaFeu === notice.capacityDeltaFeu &&
    result.disruption.newCapacityFeu === service.totalCapacityFeu + notice.capacityDeltaFeu,
  'The solver output does not match the confirmed capacity cut.');
  requireInput(result.reference.pnl, 'The solver did not produce the reference economics.');
  const disruption: Disruption = {
    disruptionId: input.disruptionId, runEpoch: state.runEpoch, rawNoticeText: notice.rawNoticeText,
    extractedServiceId: service.serviceId, capacityDeltaFeu: notice.capacityDeltaFeu,
    extractedSpotOfferSummary: notice.spotOfferSummary, validationFlagsJson: JSON.stringify(notice.flags),
    evidenceQuotesJson: JSON.stringify(notice.evidenceQuotes), confirmedStatus: 'CONFIRMED',
  };
  const selected = input.selectedStrategy === 'A' ? result.strategyA : result.strategyB;
  verifyPhysicalPlan(snapshot, disruption, selected, input.asOfDay, input.now);
  const outcome = evaluateRecoveryPolicy(snapshot, disruption.extractedServiceId, result.reference.pnl, selected);
  const impactedCustomerIds = new Set(orders.filter(order => order.assignedServiceId === service.serviceId).map(order => order.customerId));
  const commercialRiskRationale = customers
    .filter(customer => impactedCustomerIds.has(customer.customerId) && customer.strategicProtectFlag)
    .map(customer => customer.commercialNote).filter(Boolean).join('\n');
  const decision: Decision = {
    decisionId: input.decisionId, runEpoch: state.runEpoch, disruptionId: disruption.disruptionId, inputRevision: state.revision,
    baselineJson: JSON.stringify({ benchmark: result.baseline, referencePnl: result.reference.pnl }),
    strategyAJson: JSON.stringify(result.strategyA), strategyBJson: JSON.stringify(result.strategyB),
    commercialRiskRationale, policyVerdict: outcome.verdict, policyTriggerReasonsJson: JSON.stringify(outcome.reasons),
    selectedStrategy: input.selectedStrategy, overrideReason: null, executionStatus: 'STAGED', executedAt: null,
  };
  return { disruption, decision, stateEdit: { revision: state.revision } };
}

export function planCommit(snapshot: Snapshot, decision: Decision, disruption: Disruption, priorAudit: Audit | undefined, input: {
  requestId: string;
  expectedRevision: number;
  selectedStrategy: Strategy;
  actor: string;
  approvalGranted: boolean;
  overrideReason?: string;
  asOfDay: number;
  now: string;
}) {
  requireInput(input.requestId.trim(), 'A request ID is required.');
  requireInput(input.actor.trim(), 'The submitting actor is required.');
  const eventId = `COMMIT:${input.requestId}`;
  if (priorAudit) {
    requireInput(priorAudit.eventId === eventId && priorAudit.requestId === input.requestId &&
      priorAudit.decisionId === decision.decisionId && priorAudit.fromRevision === input.expectedRevision &&
      priorAudit.actor === input.actor && decision.selectedStrategy === input.selectedStrategy,
    'This request ID is already bound to another commit.');
    throw new RecoveryInputError(`Request ${input.requestId} was already committed at revision ${priorAudit.toRevision}.`);
  }
  const { state } = snapshot;
  checkRevision(state, input.expectedRevision);
  requireInput(decision.runEpoch === state.runEpoch && disruption.runEpoch === state.runEpoch &&
    decision.disruptionId === disruption.disruptionId && decision.executionStatus === 'STAGED' &&
    decision.inputRevision === state.revision, 'The decision is no longer staged for this revision and epoch.');
  const stored = input.selectedStrategy === 'A' ? decision.strategyAJson : decision.strategyBJson;
  const plan = JSON.parse(stored) as RecoveryPlan;
  const reference = (JSON.parse(decision.baselineJson) as { referencePnl: Pnl }).referencePnl;
  const outcome = evaluateRecoveryPolicy(snapshot, disruption.extractedServiceId, reference, plan);
  const overrideReason = input.overrideReason?.trim();
  if (outcome.verdict === 'REQUIRES_APPROVAL') {
    requireInput(input.approvalGranted && overrideReason, 'An authorized approval and override reason are required.');
  }
  const { assignments, serviceEdits } = verifyPhysicalPlan(snapshot, disruption, plan, input.asOfDay, input.now);
  const toRevision = state.revision + 1;
  const stateEdit = { revision: toRevision, cumulativeSpendUsd: (cents(state.cumulativeSpendUsd) + outcome.spend) / 100 };
  const decisionEdit = {
    executionStatus: 'COMMITTED' as const, selectedStrategy: input.selectedStrategy, overrideReason: overrideReason ?? null,
    executedAt: input.now, policyVerdict: outcome.verdict, policyTriggerReasonsJson: JSON.stringify(outcome.reasons),
  };
  const audit: Audit = {
    eventId, requestId: input.requestId, runEpoch: state.runEpoch, actor: input.actor, serverTimestamp: input.now,
    fromRevision: state.revision, toRevision, decisionId: decision.decisionId, actionType: 'COMMIT_RECOVERY_DECISION',
    changesSummaryJson: JSON.stringify({ assignments, allocatedFeu: plan.allocatedFeu, incrementalCashSpendUsd: outcome.spend / 100 }),
  };
  return { assignments, serviceEdits, stateEdit, decisionEdit, audit };
}

export function planReset(snapshot: Snapshot, decisions: readonly Decision[], input: {
  requestId: string;
  expectedRevision: number;
  actor: string;
  now: string;
}) {
  const { state } = snapshot;
  requireInput(input.requestId.trim(), 'A request ID is required.');
  requireInput(input.actor.trim(), 'The submitting actor is required.');
  checkRevision(state, input.expectedRevision);
  requireInput(seed.orders.every(order => snapshot.orders.some(current => current.orderId === order.orderId)) &&
    seed.services.every(service => snapshot.services.some(current => current.serviceId === service.serviceId)),
  'The scenario baseline is incomplete.');
  const stateEdit = {
    runEpoch: state.runEpoch + 1, revision: state.revision + 1, cumulativeSpendUsd: 0, lastResetAt: input.now,
  };
  const superseded = decisions.filter(decision => decision.runEpoch <= state.runEpoch && decision.executionStatus === 'STAGED')
    .map(decision => decision.decisionId);
  const audit: Audit = {
    eventId: `RESET:${input.requestId}`, requestId: input.requestId, runEpoch: state.runEpoch,
    actor: input.actor, serverTimestamp: input.now, fromRevision: state.revision, toRevision: stateEdit.revision,
    decisionId: null, actionType: 'RESET_OPERATIONAL_EPOCH',
    changesSummaryJson: JSON.stringify({ runEpoch: stateEdit.runEpoch, superseded, resetOrderCount: seed.orders.length, resetServiceCount: seed.services.length }),
  };
  return { stateEdit, superseded, orders: seed.orders, services: seed.services, audit };
}
