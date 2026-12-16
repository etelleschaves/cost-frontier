import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planCommit, planReset, planStage, type SolverResult } from '../../foundry/milestone-1/typescript-functions/src/recovery/action-plans.js';
import { finalizeNoticeValidation, validateCarrierNotice } from '../../foundry/milestone-1/typescript-functions/src/recovery/carrier-notice.js';
import cases from './eval-cases.json';
import seed from '../../foundry/milestone-1/typescript-functions/src/recovery/scenario.json';

type CaseWithSolver = keyof typeof seed.disruptions | 'undisturbed';
type RawResult = SolverResult & {
  scipyVersion: string;
  totalFnMs: number;
};

const python = process.argv[2] ?? 'python3';
const solverPath = fileURLToPath(new URL('../../foundry/milestone-1/python-functions/python/python_functions/network_recovery.py', import.meta.url));
const scenarioPath = fileURLToPath(new URL('./scenario.ts', import.meta.url));
function run(executable: string, args: string[], input?: string) {
  const result = spawnSync(executable, args, { input, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(String(result.error ?? result.stderr));
  return result.stdout;
}
assert.deepEqual(JSON.parse(run(process.execPath, ['--import', 'tsx', scenarioPath])), seed);
assert.equal(seed.orders.length, 16);
assert.equal(seed.orders.reduce((sum, order) => sum + order.feuCount, 0), 20);

const receipts = {} as Record<CaseWithSolver, RawResult>;
for (const scenario of ['undisturbed', ...Object.keys(seed.disruptions)] as CaseWithSolver[]) {
  const request = run(process.execPath, ['--import', 'tsx', scenarioPath, scenario]);
  const result: RawResult = JSON.parse(run(python, [solverPath], request));
  assert.equal(result.scipyVersion, '1.17.1');
  receipts[scenario] = result;
}
const primary = receipts.primary;
const undisturbed = receipts.undisturbed;
assert.equal(seed.state.revision, 1);
assert.equal(undisturbed.reference.pnl?.contributionUsd, 53_408.32);
assert.equal(undisturbed.reference.pnl?.contributionUsd, undisturbed.strategyA.pnl?.contributionUsd);
assert.equal(undisturbed.strategyA.mipGap, 0);
assert.equal(primary.baseline.pnl?.contributionUsd, 49_041.96);
assert.equal(primary.strategyA.pnl?.contributionUsd, 49_536.20);
assert.equal(primary.strategyB.pnl?.contributionUsd, 47_490.56);
assert.equal(primary.marginSacrificedForProtectionUsd, 2_045.64);
assert.ok(primary.strategyA.lateStrategicOrderIds?.includes('CF-003'));
assert.equal(primary.strategyB.lateStrategicOrderIds?.length, 0);
assert.equal(primary.strategyA.orderAssignments?.find(row => row.orderId === 'CF-003')?.toServiceId, 'SVC-SAV-01');
assert.equal(primary.strategyB.orderAssignments?.find(row => row.orderId === 'CF-003')?.toServiceId, 'SVC-LAX-01');
assert.deepEqual(primary.strategyB.allocatedFeu, {
  'SVC-LAX-01': 7, 'SVC-LAX-02': 4, 'SVC-SAV-01': 5, 'SVC-NYC-01': 3, 'SVC-LAX-SPOT-A': 1,
});
assert.equal(receipts.infeasible.urgentOnTimeFeasibility, 'INFEASIBLE');

const evalTimings = [];
for (const { name, rawNoticeText, case: scenario, expected } of cases) {
  const started = performance.now();
  const result = finalizeNoticeValidation(validateCarrierNotice(rawNoticeText, seed, seed.asOfIso), seed,
    scenario ? receipts[scenario as CaseWithSolver] : undefined);
  const { serviceId, capacityDeltaFeu, accepted, policyVerdict, flags, evidenceQuotes } = result;
  const actual = { serviceId, capacityDeltaFeu, accepted, policyVerdict, flags, evidenceQuotes,
    commercialRiskCustomerId: result.commercialRiskEvidence[0]?.customerId ?? null };
  assert.deepEqual(actual, expected, name);
  assert.ok(result.evidenceQuotes.every(quote => rawNoticeText.includes(quote)), name);
  if (actual.commercialRiskCustomerId) {
    const customer = seed.customers.find(item => item.customerId === actual.commercialRiskCustomerId);
    assert.equal(result.commercialRiskEvidence[0]?.quote, customer?.commercialNote);
  }
  evalTimings.push({ case: name, elapsedMs: +(performance.now() - started).toFixed(3) });
}

function stage(scenario: 'primary' | 'routine', strategy: 'A' | 'B') {
  const input = cases.find(test => test.case === scenario)!;
  const notice = finalizeNoticeValidation(validateCarrierNotice(input.rawNoticeText, seed, seed.asOfIso), seed, receipts[scenario]);
  return planStage(seed, seed.state.revision, { decisionId: `DECISION-${scenario}`, disruptionId: `DISRUPTION-${scenario}`,
    notice, result: receipts[scenario], selectedStrategy: strategy, now: seed.asOfIso, asOfDay: seed.asOfDay });
}
const major = stage('primary', 'B');
const routine = stage('routine', 'A');
assert.equal(major.decision.policyVerdict, 'REQUIRES_APPROVAL');
assert.equal(routine.decision.policyVerdict, 'AUTO_ELIGIBLE');

const input = {
  requestId: 'req-primary-commit', expectedRevision: seed.state.revision, actor: 'fixture-operator', selectedStrategy: 'B' as const,
  approvalGranted: false, asOfDay: seed.asOfDay, now: seed.asOfIso,
};
assert.throws(() => planCommit(seed, major.decision, major.disruption, undefined, input), /authorized approval/);
const approved = { ...input, approvalGranted: true, overrideReason: 'Protect written DC slot commitment.' };
assert.throws(() => planCommit(seed, major.decision, major.disruption, undefined,
  { ...approved, now: '2027-02-01T00:00:00Z' }), /Spot offer .* has expired/);

const applied = planCommit(seed, major.decision, major.disruption, undefined, approved);
assert.equal(applied.serviceEdits.find(service => service.serviceId === 'SVC-LAX-01')?.totalCapacityFeu, 7);
assert.equal(applied.stateEdit.revision, 2);
assert.equal(applied.stateEdit.cumulativeSpendUsd, 5_917.76);
assert.equal(applied.audit.fromRevision, 1);
assert.equal(applied.audit.toRevision, 2);
const updatedDecision = { ...major.decision, ...applied.decisionEdit };
const after = {
  ...seed,
  state: { ...seed.state, ...applied.stateEdit },
  orders: seed.orders.map(order => ({ ...order,
    assignedServiceId: applied.assignments.find(edit => edit.orderId === order.orderId)?.toServiceId ?? order.assignedServiceId })),
  services: seed.services.map(service => ({ ...service, ...applied.serviceEdits.find(edit => edit.serviceId === service.serviceId) })),
};
assert.throws(() => planCommit(after, updatedDecision, major.disruption, applied.audit, approved), /already committed at revision 2/);
assert.throws(() => planCommit(after, updatedDecision, major.disruption, undefined, { ...approved, requestId: 'new-req' }), /Revision mismatch/);
const reset = planReset(after, [updatedDecision, routine.decision], {
  requestId: 'req-reset', expectedRevision: 2, actor: input.actor, now: seed.asOfIso,
});
assert.equal(reset.stateEdit.runEpoch, 2);
assert.equal(reset.stateEdit.revision, 3);
assert.equal(reset.stateEdit.cumulativeSpendUsd, 0);
assert.deepEqual(reset.superseded, [routine.decision.decisionId]);
assert.deepEqual(reset.orders, seed.orders);
assert.deepEqual(reset.services, seed.services);

console.log(JSON.stringify({
  solveMs: Object.fromEntries(Object.entries(receipts).map(([key, result]) => [key, result.totalFnMs])),
  contributionUsd: { undisturbed: undisturbed.reference.pnl?.contributionUsd, baseline: primary.baseline.pnl?.contributionUsd, strategyA: primary.strategyA.pnl?.contributionUsd, strategyB: primary.strategyB.pnl?.contributionUsd },
  marginSacrificedForProtectionUsd: primary.marginSacrificedForProtectionUsd,
  actions: ['stage approval and auto-eligible', 'commit and stale revision', 'duplicate request', 'expired offer', 'reset'],
  localNoticeChecks: evalTimings,
}, null, 2));
