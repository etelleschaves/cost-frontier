import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createClient, PalantirApiError, type Client } from '@osdk/client';
import { createPublicOauthClient, type PublicOauthClient } from '@osdk/oauth';
import {
  $ontologyRid,
  OperationalState,
  ScheduledService,
  commitRecoveryDecision,
  resetOperationalEpoch,
  stageRecoveryDecision,
} from '@cost-frontier-operations/sdk';

const foundry = (import.meta.env.VITE_FOUNDRY_URL as string | undefined) || '';
const origin = (import.meta.env.VITE_EXPECTED_ORIGIN as string | undefined) || 'http://localhost:5173';
const PRIMARY_NOTICE = [
  'FYI ops — Pacific Star 402E is rolling part of the Shanghai book.',
  'Please revise available capacity from 12 to 7 FEU.',
  'Spot addendum: overflow space expires 2026-12-02T14:00:00Z.',
].join('\n');
const ROUTINE_NOTICE = 'Hudson Express 210E, planning note.\nUpdated capacity: 6 FEU -> 5 FEU.';

type HttpTrace = { method: string; path: string; status: number | string; ms: number };

const elapsed = (start: number) => Math.round(performance.now() - start);

function describeError(error: unknown): string {
  if (error instanceof PalantirApiError) {
    const detail = error.parameters?.message;
    return `${error.errorName}${typeof detail === 'string' ? `: ${detail}` : error.errorDescription ? `: ${error.errorDescription}` : ''}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function findCreatedPrimaryKey(edits: unknown, objectType: string): string | undefined {
  if (!edits || typeof edits !== 'object') return undefined;
  const record = edits as { type?: string; addedObjects?: Array<{ objectType: string; primaryKey: string | number }> };
  if (record.type !== 'edits' || !Array.isArray(record.addedObjects)) return undefined;
  const match = record.addedObjects.find(obj => obj.objectType === objectType);
  return match ? String(match.primaryKey) : undefined;
}

async function readStateAndServices(client: Client) {
  const start = performance.now();
  const [state, servicesPage] = await Promise.all([
    client(OperationalState).fetchOne('CF-OPERATIONS'),
    client(ScheduledService).fetchPage({ $pageSize: 20 }),
  ]);
  const loads = Object.fromEntries(
    servicesPage.data
      .map(s => [s.serviceId, `${s.allocatedFeu}/${s.totalCapacityFeu}`] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return {
    readMs: elapsed(start),
    runEpoch: state.runEpoch ?? -1,
    revision: state.revision ?? -1,
    cumulativeSpendUsd: state.cumulativeSpendUsd ?? 0,
    loads,
  };
}

function Gate1Probe({
  auth,
  client,
  traces,
  initialStatus,
}: {
  auth: PublicOauthClient;
  client: Client;
  traces: HttpTrace[];
  initialStatus: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [receipt, setReceipt] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    sessionStorage.setItem('gate0.loginStart', String(Date.now()));
    try {
      await auth.signIn();
      const loginStart = Number(sessionStorage.getItem('gate0.loginStart'));
      sessionStorage.removeItem('gate0.loginStart');
      setStatus(`Signed in (${Date.now() - loginStart} ms).`);
    } catch (error) {
      setStatus(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  async function runSuite() {
    setBusy(true);
    setReceipt([]);
    const write = (line: string) => setReceipt(prev => [...prev, line]);
    const drainTraces = () => {
      const batch = traces.splice(0, traces.length);
      return batch;
    };
    const runId = `g1b-${Date.now()}`;
    try {
      drainTraces();
      const before = await readStateAndServices(client);
      write(`INITIAL ${JSON.stringify({ ...before, http: drainTraces() })}`);

      // 1. Stage primary disruption
      const stage1Start = performance.now();
      const stage1Res = await client(stageRecoveryDecision).applyAction(
        {
          state: 'CF-OPERATIONS',
          expectedRevision: before.revision,
          selectedStrategy: 'B',
          rawNoticeText: PRIMARY_NOTICE,
        },
        { $returnEdits: true },
      );
      const stage1Ms = elapsed(stage1Start);
      const decisionId = findCreatedPrimaryKey(stage1Res, 'RecoveryDecision');
      const disruptionId = findCreatedPrimaryKey(stage1Res, 'Disruption');
      write(`STAGE_1_PRIMARY ${JSON.stringify({ applyActionMs: stage1Ms, decisionId, disruptionId, http: drainTraces() })}`);
      if (!decisionId) throw new Error('Stage did not return created RecoveryDecision primary key in $returnEdits.');

      // 2. Commit Strategy B (warm back-to-back)
      const commitStart = performance.now();
      const commitRes = await client(commitRecoveryDecision).applyAction(
        {
          state: 'CF-OPERATIONS',
          decision: decisionId,
          expectedRevision: before.revision,
          requestId: `${runId}-commit`,
          selectedStrategy: 'B',
          approvalGranted: true,
          overrideReason: 'Protect_Strategic_Renewal',
        },
        { $returnEdits: true },
      );
      const commitMs = elapsed(commitStart);
      const commitHttp = drainTraces();
      const afterCommit = await readStateAndServices(client);
      write(`COMMIT_STRAT_B ${JSON.stringify({ applyActionMs: commitMs, returnEditsType: commitRes.type, http: commitHttp, readback: afterCommit, readbackHttp: drainTraces() })}`);
      if (afterCommit.revision !== before.revision + 1) {
        throw new Error(`Expected revision ${before.revision + 1}, got ${afterCommit.revision}`);
      }

      // 3. Stale-revision replay (warm back-to-back)
      const staleStart = performance.now();
      let staleError = '';
      try {
        await client(commitRecoveryDecision).applyAction(
          {
            state: 'CF-OPERATIONS',
            decision: decisionId,
            expectedRevision: before.revision,
            requestId: `${runId}-stale`,
            selectedStrategy: 'B',
            approvalGranted: true,
            overrideReason: 'Protect_Strategic_Renewal',
          },
          { $returnEdits: true },
        );
      } catch (error) {
        staleError = describeError(error);
      }
      const staleMs = elapsed(staleStart);
      write(`STALE_REPLAY ${JSON.stringify({ applyActionMs: staleMs, error: staleError, http: drainTraces() })}`);
      if (!staleError.includes('Revision mismatch')) {
        throw new Error(`Unexpected stale replay outcome: ${staleError}`);
      }

      // 4. Reset #1 (warm back-to-back)
      const reset1Start = performance.now();
      const reset1Res = await client(resetOperationalEpoch).applyAction(
        {
          state: 'CF-OPERATIONS',
          expectedRevision: afterCommit.revision,
          requestId: `${runId}-reset1`,
        },
        { $returnEdits: true },
      );
      const reset1Ms = elapsed(reset1Start);
      const reset1Http = drainTraces();
      const afterReset1 = await readStateAndServices(client);
      write(`RESET_1 ${JSON.stringify({ applyActionMs: reset1Ms, returnEditsType: reset1Res.type, http: reset1Http, readback: afterReset1, readbackHttp: drainTraces() })}`);

      // 5. Warm Call #2 for Stage (routine trim) + Reset #2 (back-to-back warm check)
      const stage2Start = performance.now();
      const stage2Res = await client(stageRecoveryDecision).applyAction(
        {
          state: 'CF-OPERATIONS',
          expectedRevision: afterReset1.revision,
          selectedStrategy: 'A',
          rawNoticeText: ROUTINE_NOTICE,
        },
        { $returnEdits: true },
      );
      const stage2Ms = elapsed(stage2Start);
      const routineDecisionId = findCreatedPrimaryKey(stage2Res, 'RecoveryDecision');
      write(`STAGE_2_WARM_ROUTINE ${JSON.stringify({ applyActionMs: stage2Ms, routineDecisionId, http: drainTraces() })}`);

      const reset2Start = performance.now();
      await client(resetOperationalEpoch).applyAction(
        {
          state: 'CF-OPERATIONS',
          expectedRevision: afterReset1.revision,
          requestId: `${runId}-reset2`,
        },
        { $returnEdits: true },
      );
      const reset2Ms = elapsed(reset2Start);
      const reset2Http = drainTraces();
      const finalState = await readStateAndServices(client);
      write(`RESET_2_WARM ${JSON.stringify({ applyActionMs: reset2Ms, http: reset2Http, finalState, readbackHttp: drainTraces() })}`);
      write('PASS_GATE1_BROWSER_SUITE');
    } catch (error) {
      write(`FAIL ${describeError(error)}`);
      const leftover = traces.splice(0, traces.length);
      if (leftover.length) write(`LEFTOVER_HTTP ${JSON.stringify(leftover)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24, maxWidth: 960 }}>
      <h1>Gate 1 Browser OSDK Latency &amp; Write-Back Probe</h1>
      <p>Ontology RID: <code>{$ontologyRid}</code></p>
      <p role="status">{status}</p>
      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <button type="button" disabled={busy} onClick={() => void signIn()}>
          Sign in to Foundry
        </button>
        <button type="button" disabled={busy || !auth.getTokenOrUndefined()} onClick={() => void runSuite()}>
          Run Gate 1 browser latency &amp; write-back suite
        </button>
      </div>
      <pre aria-live="polite" style={{ background: '#111', color: '#eee', padding: 16, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
        {receipt.join('\n')}
      </pre>
    </main>
  );
}

async function mount(root: Root) {
  document.title = 'Gate 1 Browser OSDK Probe';
  const clientId = import.meta.env.VITE_GATE0_CLIENT_ID;
  const ontologyRid = import.meta.env.VITE_GATE0_ONTOLOGY_RID || $ontologyRid;
  if (location.origin !== origin || !foundry || !clientId || ontologyRid !== $ontologyRid) {
    root.render(
      <main>
        <h1>Gate 1 Browser OSDK Probe</h1>
        <p>Use {origin} with VITE_FOUNDRY_URL and VITE_GATE0_CLIENT_ID matching Cost Frontier Operations and ontology {$ontologyRid}.</p>
      </main>,
    );
    return;
  }
  const traces: HttpTrace[] = [];
  const auth = createPublicOauthClient(clientId, foundry, `${origin}/auth/callback`, {
    postLoginPage: `${origin}/gate0`,
    tokenStorage: 'none',
    scopes: ['api:use-ontologies-read', 'api:use-ontologies-write'],
  });
  const client = createClient(foundry, $ontologyRid, auth, undefined, async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const requestStart = performance.now();
    try {
      const response = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(90_000) });
      traces.push({ method, path: url.pathname, status: response.status, ms: elapsed(requestStart) });
      return response;
    } catch (error) {
      traces.push({ method, path: url.pathname, status: describeError(error), ms: elapsed(requestStart) });
      throw error;
    }
  });
  let status = 'Sign in to start the Gate 1 live browser latency & write-back suite.';
  if (location.pathname === '/auth/callback') {
    const loginStart = Number(sessionStorage.getItem('gate0.loginStart'));
    try {
      await auth.signIn();
      status = loginStart ? `Signed in (${Date.now() - loginStart} ms).` : 'Signed in.';
    } catch (error) {
      status = describeError(error);
      history.replaceState({}, '', '/gate0');
    } finally {
      sessionStorage.removeItem('gate0.loginStart');
    }
  }
  root.render(<Gate1Probe auth={auth} client={client} traces={traces} initialStatus={status} />);
}

void mount(createRoot(document.getElementById('root')!));
