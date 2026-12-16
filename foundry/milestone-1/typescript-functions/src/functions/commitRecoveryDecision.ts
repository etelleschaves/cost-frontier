import { AuditEvent, Disruption, OperationalState, Order, RecoveryDecision, ScheduledService } from '@ontology/sdk';
import type { Client, Osdk } from '@osdk/client';
import { createEditBatch, type Edits, type Integer } from '@osdk/functions';
import { planCommit, type Decision, type Disruption as DisruptionFacts } from '../recovery/action-plans.js';
import { loadAudit, loadSnapshot, operationalDay, raiseUserError, strategy } from './context.js';

type OntologyEdit = Edits.Object<AuditEvent> | Edits.Object<OperationalState> | Edits.Object<Order> |
  Edits.Object<RecoveryDecision> | Edits.Object<ScheduledService>;

export default async function commitRecoveryDecision(
  client: Client,
  state: Osdk.Instance<OperationalState>,
  decision: Osdk.Instance<RecoveryDecision>,
  expectedRevision: Integer,
  requestId: string,
  selectedStrategy: string,
  actor: string,
  approvalGranted: boolean,
  overrideReason?: string,
): Promise<OntologyEdit[]> {
  // Bind actor to the submitting user and restrict approvalGranted in Action submission criteria.
  const [snapshot, disruption, audit] = await Promise.all([
    loadSnapshot(client, state),
    client(Disruption).fetchOne(decision.disruptionId!),
    loadAudit(client, `COMMIT:${requestId}`),
  ]);
  try {
    const now = new Date().toISOString();
    const planned = planCommit(snapshot, decision as unknown as Decision, disruption as unknown as DisruptionFacts, audit, {
      requestId, selectedStrategy: strategy(selectedStrategy), expectedRevision, actor, approvalGranted, overrideReason,
      asOfDay: operationalDay(state, now), now,
    });
    const batch = createEditBatch<OntologyEdit>(client);
    for (const { orderId, toServiceId } of planned.assignments) {
      batch.update({ $apiName: 'Order', $primaryKey: orderId }, { assignedServiceId: toServiceId });
    }
    for (const { serviceId, ...edit } of planned.serviceEdits) {
      batch.update({ $apiName: 'ScheduledService', $primaryKey: serviceId }, edit);
    }
    batch.update(state, planned.stateEdit);
    batch.update(decision, planned.decisionEdit);
    batch.create(AuditEvent, planned.audit);
    return batch.getEdits();
  } catch (error) {
    return raiseUserError(error);
  }
}
