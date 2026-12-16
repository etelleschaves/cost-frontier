import { randomUUID } from 'node:crypto';
import { Disruption, OperationalState, RecoveryDecision } from '@ontology/sdk';
import type { Client, Osdk } from '@osdk/client';
import { createEditBatch, type Edits, type Integer, UserFacingError } from '@osdk/functions';
import { planStage } from '../recovery/action-plans.js';
import { calculateFromNotice, loadSnapshot, operationalDay, raiseUserError, strategy } from './context.js';

type OntologyEdit = Edits.Object<OperationalState> | Edits.Object<Disruption> | Edits.Object<RecoveryDecision>;

export default async function stageRecoveryDecision(
  client: Client,
  state: Osdk.Instance<OperationalState>,
  expectedRevision: Integer,
  rawNoticeText: string,
  selectedStrategy: string,
): Promise<OntologyEdit[]> {
  if (state.revision !== expectedRevision) {
    throw new UserFacingError(`Revision mismatch: expected ${expectedRevision}, current ${state.revision}. Refresh and retry.`);
  }
  const selected = strategy(selectedStrategy);
  const snapshot = await loadSnapshot(client, state);
  const now = new Date().toISOString();
  const asOfDay = operationalDay(state, now);
  const { notice, result } = await calculateFromNotice(client, snapshot, rawNoticeText, asOfDay, now);
  if (!result || !notice.accepted) throw new UserFacingError(`Carrier notice requires review: ${notice.flags.join(', ')}.`);
  try {
    const planned = planStage(snapshot, expectedRevision, {
      disruptionId: randomUUID(), decisionId: randomUUID(), notice, result, selectedStrategy: selected, asOfDay, now,
    });
    const batch = createEditBatch<OntologyEdit>(client);
    batch.update(state, planned.stateEdit);
    batch.create(Disruption, planned.disruption);
    batch.create(RecoveryDecision, planned.decision);
    return batch.getEdits();
  } catch (error) {
    return raiseUserError(error);
  }
}
