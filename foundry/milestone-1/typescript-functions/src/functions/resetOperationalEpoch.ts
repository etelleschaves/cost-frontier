import { AuditEvent, OperationalState, Order, RecoveryDecision, ScheduledService } from '@ontology/sdk';
import type { Client, Osdk } from '@osdk/client';
import { createEditBatch, type Edits, type Integer, UserFacingError } from '@osdk/functions';
import { planReset, type Decision } from '../recovery/action-plans.js';
import { loadAudit, loadSnapshot, raiseUserError } from './context.js';

type OntologyEdit = Edits.Object<AuditEvent> | Edits.Object<OperationalState> | Edits.Object<Order> |
  Edits.Object<RecoveryDecision> | Edits.Object<ScheduledService>;

export default async function resetOperationalEpoch(
  client: Client,
  state: Osdk.Instance<OperationalState>,
  expectedRevision: Integer,
  requestId: string,
  actor: string,
): Promise<OntologyEdit[]> {
  const prior = await loadAudit(client, `RESET:${requestId}`);
  if (prior) {
    if (prior.fromRevision === expectedRevision && prior.actor === actor) return [];
    throw new UserFacingError('This request ID is already bound to another reset.');
  }
  const [snapshot, staged] = await Promise.all([
    loadSnapshot(client, state),
    (async () => {
      const decisions = [];
      for await (const decision of client(RecoveryDecision).where({
        executionStatus: { $eq: 'STAGED' }, runEpoch: { $lte: state.runEpoch! },
      }).asyncIter()) decisions.push(decision as unknown as Decision);
      return decisions;
    })(),
  ]);
  try {
    const planned = planReset(snapshot, staged, { requestId, expectedRevision, actor, now: new Date().toISOString() });
    const batch = createEditBatch<OntologyEdit>(client);
    for (const { orderId, ...edit } of planned.orders) {
      batch.update({ $apiName: 'Order', $primaryKey: orderId }, edit);
    }
    for (const { serviceId, ...edit } of planned.services) {
      batch.update({ $apiName: 'ScheduledService', $primaryKey: serviceId }, edit);
    }
    for (const decisionId of planned.superseded) {
      batch.update({ $apiName: 'RecoveryDecision', $primaryKey: decisionId }, { executionStatus: 'SUPERSEDED' });
    }
    batch.update(state, planned.stateEdit);
    batch.create(AuditEvent, planned.audit);
    return batch.getEdits();
  } catch (error) {
    return raiseUserError(error);
  }
}
