import { evaluateScenario } from '@fcf/finance';
import type { Snapshot, ScenarioInput } from '@fcf/contracts';

let snapshot: Snapshot | null = null;
const scope = self as unknown as { onmessage: ((event: MessageEvent) => void) | null; postMessage: (value: unknown) => void };
scope.onmessage = (event: MessageEvent<{ type: 'init'; snapshot: Snapshot } | { type: 'evaluate'; requestId: number; scenario: ScenarioInput }>) => {
  const message = event.data;
  if (message.type === 'init') { snapshot = message.snapshot; return; }
  if (!snapshot) return;
  try { scope.postMessage({ requestId: message.requestId, result: evaluateScenario(snapshot, message.scenario) }); }
  catch (error) { scope.postMessage({ requestId: message.requestId, error: error instanceof Error ? error.message : 'Scenario calculation failed.' }); }
};
