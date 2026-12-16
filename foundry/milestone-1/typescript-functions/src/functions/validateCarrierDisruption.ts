import { OperationalState } from '@ontology/sdk';
import type { Client, Osdk } from '@osdk/client';
import type { Integer, TimestampISOString } from '@osdk/functions';
import { calculateFromNotice, loadSnapshot } from './context.js';

export default async function validateCarrierDisruption(
  client: Client,
  state: Osdk.Instance<OperationalState>,
  rawNoticeText: string,
  asOfDay: Integer,
  asOfIso: TimestampISOString,
): Promise<string> {
  const snapshot = await loadSnapshot(client, state);
  const { notice } = await calculateFromNotice(client, snapshot, rawNoticeText, asOfDay, asOfIso);
  return JSON.stringify(notice);
}
