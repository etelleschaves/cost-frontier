import { createClient, PalantirApiError, type Client } from '@osdk/client';
import { createPublicOauthClient, type PublicOauthClient } from '@osdk/oauth';
import {
  $ontologyRid,
  AuditEvent,
  Customer,
  Disruption,
  OperationalState,
  Order,
  RecoveryDecision,
  ScheduledService,
  analyzeCarrierDisruption,
  commitRecoveryDecision,
  resetOperationalEpoch,
  solveNetworkRecovery,
  stageRecoveryDecision,
} from '@cost-frontier-operations/sdk';
import {
  SCENARIO_AS_OF_DAY,
  SCENARIO_AS_OF_ISO,
  type AipCommercialRiskEvidence,
  type AipNoticeAnalysis,
  type GatewayCode,
  type LiveOntologySnapshot,
  type OpAuditEvent,
  type OpCustomer,
  type OpDecision,
  type OpDisruption,
  type OpOrder,
  type OpService,
  type OpState,
} from './types';
import type { AiSolverPatch, AipBrainstormResponse } from './whatIf';

export const FOUNDRY_URL =
  (import.meta.env.VITE_FOUNDRY_URL as string | undefined) ||
  'https://YOUR-ENROLLMENT.palantirfoundry.com';
export const EXPECTED_ORIGIN =
  (import.meta.env.VITE_EXPECTED_ORIGIN as string | undefined) ||
  'http://localhost:5173';
export const CLIENT_ID =
  (import.meta.env.VITE_FOUNDRY_CLIENT_ID as string | undefined) ||
  (import.meta.env.VITE_GATE0_CLIENT_ID as string | undefined) ||
  '';
export const ONTOLOGY_RID = $ontologyRid;

const elapsed = (start: number) => Math.round(performance.now() - start);

export function describeFoundryError(error: unknown): string {
  if (error instanceof PalantirApiError) {
    const detail = error.parameters?.message;
    if (typeof detail === 'string' && detail.trim()) return detail;
    if (error.errorDescription) return `${error.errorName ?? 'FoundryError'}: ${error.errorDescription}`;
    return error.errorName ?? error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function findCreatedPrimaryKey(edits: unknown, objectType: string): string | undefined {
  if (!edits || typeof edits !== 'object') return undefined;
  const record = edits as {
    type?: string;
    addedObjects?: Array<{ objectType: string; primaryKey: string | number }>;
  };
  if (record.type !== 'edits' || !Array.isArray(record.addedObjects)) return undefined;
  const match = record.addedObjects.find(obj => obj.objectType === objectType);
  return match ? String(match.primaryKey) : undefined;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === 'object') return sliced as Record<string, unknown>;
      } catch {
        // Fall through to fallback
      }
    }
  }
  return {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function asCommercialRiskList(value: unknown): AipCommercialRiskEvidence[] {
  if (!Array.isArray(value)) return [];
  const rows: AipCommercialRiskEvidence[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const customerId = typeof obj.customerId === 'string' ? obj.customerId : '';
    const quote = typeof obj.quote === 'string' ? obj.quote : typeof obj.commercialNote === 'string' ? obj.commercialNote : '';
    const noteAsOfDate = typeof obj.noteAsOfDate === 'string' ? obj.noteAsOfDate : undefined;
    if (customerId || quote) rows.push({ customerId, quote, noteAsOfDate });
  }
  return rows;
}

export interface FoundrySession {
  auth: PublicOauthClient;
  client: Client;
}

export function createFoundrySession(): FoundrySession {
  const auth = createPublicOauthClient(CLIENT_ID, FOUNDRY_URL, `${EXPECTED_ORIGIN}/auth/callback`, {
    postLoginPage: `${EXPECTED_ORIGIN}/`,
    tokenStorage: 'sessionStorage',
    scopes: ['api:use-ontologies-read', 'api:use-ontologies-write'],
  });
  const tokenProvider = async () => {
    const token = auth.getTokenOrUndefined();
    if (!token) throw new Error('Not signed in to Foundry. Click "Sign in to Foundry" first.');
    return token;
  };
  const client = createClient(FOUNDRY_URL, ONTOLOGY_RID, tokenProvider, undefined, (input, init) =>
    fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(90_000) }),
  );
  return { auth, client };
}

async function fetchAllPages<T>(
  fetchPage: (opts: { $pageSize: number; $nextPageToken?: string }) => Promise<{ data: T[]; nextPageToken?: string }>,
  pageSize = 200,
  maxPages = 15,
): Promise<T[]> {
  const all: T[] = [];
  let nextPageToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const page = await fetchPage(nextPageToken ? { $pageSize: pageSize, $nextPageToken: nextPageToken } : { $pageSize: pageSize });
    all.push(...page.data);
    if (!page.nextPageToken) break;
    nextPageToken = page.nextPageToken;
  }
  return all;
}

export async function loadLiveOntologyState(client: Client): Promise<LiveOntologySnapshot> {
  const start = performance.now();
  const [stateObj, customersPage, ordersPage, servicesPage, disruptionsData, decisionsData, auditsData] =
    await Promise.all([
      client(OperationalState).fetchOne('CF-OPERATIONS'),
      client(Customer).fetchPage({ $pageSize: 50 }),
      client(Order).fetchPage({ $pageSize: 100 }),
      client(ScheduledService).fetchPage({ $pageSize: 50 }),
      fetchAllPages(opts => client(Disruption).fetchPage(opts)),
      fetchAllPages(opts => client(RecoveryDecision).fetchPage(opts)),
      fetchAllPages(opts => client(AuditEvent).fetchPage(opts)),
    ]);

  const state: OpState = {
    stateId: stateObj.stateId,
    runEpoch: stateObj.runEpoch ?? 1,
    revision: stateObj.revision ?? 1,
    activePolicyVersion: stateObj.activePolicyVersion ?? 'CF-POLICY-1',
    maxAutoLossUsd: stateObj.maxAutoLossUsd ?? 1000,
    maxAutoSpendUsd: stateObj.maxAutoSpendUsd ?? 2500,
    cumulativeSpendUsd: stateObj.cumulativeSpendUsd ?? 0,
    lastResetAt: stateObj.lastResetAt ?? SCENARIO_AS_OF_ISO,
  };

  const customers: OpCustomer[] = customersPage.data
    .map(c => ({
      customerId: c.customerId,
      name: c.name ?? c.customerId,
      tier: c.tier ?? 'STANDARD',
      commercialNote: c.commercialNote ?? '',
      noteAsOfDate: c.noteAsOfDate ?? '',
      strategicProtectFlag: Boolean(c.strategicProtectFlag),
    }))
    .sort((a, b) => a.customerId.localeCompare(b.customerId));

  const orders: OpOrder[] = ordersPage.data
    .map(o => ({
      orderId: o.orderId,
      customerId: o.customerId ?? 'STANDARD',
      originPort: o.originPort ?? 'CNSHA',
      destCity: o.destCity ?? '',
      destGridIndex: o.destGridIndex ?? 0,
      inlandMilesLax: o.inlandMilesLax ?? 0,
      inlandMilesSav: o.inlandMilesSav ?? 0,
      inlandMilesNyc: o.inlandMilesNyc ?? 0,
      inlandDaysLax: o.inlandDaysLax ?? 0,
      inlandDaysSav: o.inlandDaysSav ?? 0,
      inlandDaysNyc: o.inlandDaysNyc ?? 0,
      feuCount: o.feuCount ?? 1,
      contractedRevenueUsd: o.contractedRevenueUsd ?? 0,
      directServicingCostUsd: o.directServicingCostUsd ?? 350,
      contractLateCreditUsd: o.contractLateCreditUsd ?? 0,
      deadlineDay: o.deadlineDay ?? 30,
      assignedServiceId: o.assignedServiceId ?? '',
      status: o.status ?? 'BOOKED',
    }))
    .sort((a, b) => a.orderId.localeCompare(b.orderId));

  const services: OpService[] = servicesPage.data
    .map(s => ({
      serviceId: s.serviceId,
      serviceType: s.serviceType ?? 'CONTRACT',
      carrier: s.carrier ?? '',
      vesselVoyage: s.vesselVoyage ?? s.serviceId,
      originPort: s.originPort ?? 'CNSHA',
      gatewayPort: (s.gatewayPort ?? 'USLAX') as GatewayCode,
      bookingCutoffDay: s.bookingCutoffDay ?? 0,
      cargoAvailableDay: s.cargoAvailableDay ?? 0,
      oceanBuyRatePerFeu: s.oceanBuyRatePerFeu ?? 0,
      totalCapacityFeu: s.totalCapacityFeu ?? 0,
      allocatedFeu: s.allocatedFeu ?? 0,
      expiresAtIso: s.expiresAtIso ?? null,
      sourceDisruptionId: s.sourceDisruptionId ?? null,
      status: s.status ?? 'OPEN',
    }))
    .sort((a, b) => a.serviceId.localeCompare(b.serviceId));

  const disruptions: OpDisruption[] = disruptionsData.map(d => ({
    disruptionId: d.disruptionId,
    runEpoch: d.runEpoch ?? 0,
    rawNoticeText: d.rawNoticeText ?? '',
    extractedServiceId: d.extractedServiceId ?? '',
    capacityDeltaFeu: d.capacityDeltaFeu ?? 0,
    extractedSpotOfferSummary: d.extractedSpotOfferSummary ?? '',
    validationFlagsJson: d.validationFlagsJson ?? '[]',
    evidenceQuotesJson: d.evidenceQuotesJson ?? '[]',
    confirmedStatus: d.confirmedStatus ?? 'CONFIRMED',
  }));

  const decisions: OpDecision[] = decisionsData
    .map(d => ({
      decisionId: d.decisionId,
      runEpoch: d.runEpoch ?? 0,
      disruptionId: d.disruptionId ?? '',
      inputRevision: d.inputRevision ?? 0,
      baselineJson: d.baselineJson ?? '{}',
      strategyAJson: d.strategyAJson ?? '{}',
      strategyBJson: d.strategyBJson ?? '{}',
      commercialRiskRationale: d.commercialRiskRationale ?? '',
      policyVerdict: d.policyVerdict ?? 'REQUIRES_APPROVAL',
      policyTriggerReasonsJson: d.policyTriggerReasonsJson ?? '[]',
      selectedStrategy: d.selectedStrategy ?? 'B',
      overrideReason: d.overrideReason ?? null,
      executionStatus: d.executionStatus ?? 'STAGED',
      executedAt: d.executedAt ?? null,
    }))
    .sort((a, b) => (b.inputRevision - a.inputRevision) || b.runEpoch - a.runEpoch);

  const auditEvents: OpAuditEvent[] = auditsData
    .map(a => ({
      eventId: a.eventId,
      runEpoch: a.runEpoch ?? 0,
      requestId: a.requestId ?? '',
      actor: a.actor ?? '',
      serverTimestamp: a.serverTimestamp ?? '',
      fromRevision: a.fromRevision ?? 0,
      toRevision: a.toRevision ?? 0,
      decisionId: a.decisionId ?? null,
      actionType: a.actionType ?? '',
      changesSummaryJson: a.changesSummaryJson ?? '{}',
    }))
    .sort((a, b) => b.toRevision - a.toRevision);

  return {
    state,
    customers,
    orders,
    services,
    disruptions,
    decisions,
    auditEvents,
    fetchedAtIso: new Date().toISOString(),
    fetchMs: elapsed(start),
  };
}

export async function runLiveAipAnalysis(
  client: Client,
  rawNoticeText: string,
): Promise<AipNoticeAnalysis> {
  const start = performance.now();
  const rawJson = await client(analyzeCarrierDisruption).executeFunction({
    rawNoticeText,
    state: 'CF-OPERATIONS',
    asOfDay: SCENARIO_AS_OF_DAY,
    asOfIso: SCENARIO_AS_OF_ISO,
  });
  const latencyMs = elapsed(start);
  const parsed = extractJsonObject(rawJson);
  const nested = (parsed.validation && typeof parsed.validation === 'object'
    ? parsed.validation
    : parsed) as Record<string, unknown>;

  return {
    rawNoticeText,
    serviceId: typeof nested.serviceId === 'string' ? nested.serviceId : null,
    capacityDeltaFeu: typeof nested.capacityDeltaFeu === 'number' ? nested.capacityDeltaFeu : null,
    spotOfferSummary: typeof nested.spotOfferSummary === 'string' ? nested.spotOfferSummary : undefined,
    flags: asStringArray(nested.flags),
    evidenceQuotes: asStringArray(nested.evidenceQuotes),
    commercialRiskEvidence: asCommercialRiskList(nested.commercialRiskEvidence),
    accepted: Boolean(nested.accepted),
    urgentFeasibility: typeof nested.urgentFeasibility === 'string' ? nested.urgentFeasibility : null,
    policyVerdict: typeof nested.policyVerdict === 'string' ? nested.policyVerdict : null,
    explanation:
      typeof parsed.commercialRiskExplanation === 'string'
        ? parsed.commercialRiskExplanation
        : typeof parsed.explanation === 'string'
          ? parsed.explanation
          : typeof parsed.summary === 'string'
            ? parsed.summary
            : undefined,
    rawJson,
    latencyMs,
  };
}

export async function runLiveStageDecision(
  client: Client,
  params: { expectedRevision: number; rawNoticeText: string; selectedStrategy: 'A' | 'B' },
): Promise<{
  decisionId: string;
  disruptionId: string | undefined;
  decision: OpDecision;
  disruption: OpDisruption | undefined;
  applyMs: number;
  readbackMs: number;
}> {
  const start = performance.now();
  const edits = await client(stageRecoveryDecision).applyAction(
    {
      state: 'CF-OPERATIONS',
      expectedRevision: params.expectedRevision,
      rawNoticeText: params.rawNoticeText,
      selectedStrategy: params.selectedStrategy,
    },
    { $returnEdits: true },
  );
  const applyMs = elapsed(start);
  const decisionId = findCreatedPrimaryKey(edits, 'RecoveryDecision');
  const disruptionId = findCreatedPrimaryKey(edits, 'Disruption');
  if (!decisionId) throw new Error('Foundry stageRecoveryDecision did not return a RecoveryDecision primary key.');

  const readStart = performance.now();
  const [decObj, disObj] = await Promise.all([
    client(RecoveryDecision).fetchOne(decisionId),
    disruptionId ? client(Disruption).fetchOne(disruptionId) : Promise.resolve(undefined),
  ]);
  const readbackMs = elapsed(readStart);

  const decision: OpDecision = {
    decisionId: decObj.decisionId,
    runEpoch: decObj.runEpoch ?? 0,
    disruptionId: decObj.disruptionId ?? '',
    inputRevision: decObj.inputRevision ?? params.expectedRevision,
    baselineJson: decObj.baselineJson ?? '{}',
    strategyAJson: decObj.strategyAJson ?? '{}',
    strategyBJson: decObj.strategyBJson ?? '{}',
    commercialRiskRationale: decObj.commercialRiskRationale ?? '',
    policyVerdict: decObj.policyVerdict ?? 'REQUIRES_APPROVAL',
    policyTriggerReasonsJson: decObj.policyTriggerReasonsJson ?? '[]',
    selectedStrategy: decObj.selectedStrategy ?? params.selectedStrategy,
    overrideReason: decObj.overrideReason ?? null,
    executionStatus: decObj.executionStatus ?? 'STAGED',
    executedAt: decObj.executedAt ?? null,
  };

  const disruption: OpDisruption | undefined = disObj
    ? {
        disruptionId: disObj.disruptionId,
        runEpoch: disObj.runEpoch ?? 0,
        rawNoticeText: disObj.rawNoticeText ?? '',
        extractedServiceId: disObj.extractedServiceId ?? '',
        capacityDeltaFeu: disObj.capacityDeltaFeu ?? 0,
        extractedSpotOfferSummary: disObj.extractedSpotOfferSummary ?? '',
        validationFlagsJson: disObj.validationFlagsJson ?? '[]',
        evidenceQuotesJson: disObj.evidenceQuotesJson ?? '[]',
        confirmedStatus: disObj.confirmedStatus ?? 'CONFIRMED',
      }
    : undefined;

  return { decisionId, disruptionId, decision, disruption, applyMs, readbackMs };
}

export async function runLiveCommitDecision(
  client: Client,
  params: {
    decisionId: string;
    expectedRevision: number;
    requestId: string;
    selectedStrategy: 'A' | 'B';
    approvalGranted: boolean;
    overrideReason?: string;
  },
): Promise<{ applyMs: number; snapshot: LiveOntologySnapshot }> {
  const start = performance.now();
  await client(commitRecoveryDecision).applyAction(
    {
      state: 'CF-OPERATIONS',
      decision: params.decisionId,
      expectedRevision: params.expectedRevision,
      requestId: params.requestId,
      selectedStrategy: params.selectedStrategy,
      approvalGranted: params.approvalGranted,
      ...(params.overrideReason?.trim() ? { overrideReason: params.overrideReason.trim() } : {}),
    },
    { $returnEdits: true },
  );
  const applyMs = elapsed(start);
  const snapshot = await loadLiveOntologyState(client);
  return { applyMs, snapshot };
}

export async function runLiveResetEpoch(
  client: Client,
  params: { expectedRevision: number; requestId: string },
): Promise<{ applyMs: number; snapshot: LiveOntologySnapshot }> {
  const start = performance.now();
  await client(resetOperationalEpoch).applyAction(
    {
      state: 'CF-OPERATIONS',
      expectedRevision: params.expectedRevision,
      requestId: params.requestId,
    },
    { $returnEdits: true },
  );
  const applyMs = elapsed(start);
  const snapshot = await loadLiveOntologyState(client);
  return { applyMs, snapshot };
}

export async function runLiveSolverQuery(
  client: Client,
  requestJson: string,
): Promise<{
  raw: {
    scipyVersion: string;
    totalFnMs: number;
    reference: import('./types').SolverPlan;
    baseline: import('./types').SolverPlan;
    strategyA: import('./types').SolverPlan;
    strategyB: import('./types').SolverPlan;
    marginSacrificedForProtectionUsd: number | null;
    urgentOnTimeFeasibility: string;
  };
  latencyMs: number;
}> {
  const start = performance.now();
  const output = await client(solveNetworkRecovery).executeFunction({ requestJson });
  return {
    raw: JSON.parse(output),
    latencyMs: elapsed(start),
  };
}

export async function runLiveAipBrainstorm(
  auth: PublicOauthClient,
  params: {
    userMessage: string;
    conversationHistory: string;
    scenarioContextJson: string;
  },
): Promise<AipBrainstormResponse> {
  const token = auth.getTokenOrUndefined();
  if (!token) throw new Error('Not signed in to Foundry. Click "Sign in to Foundry" first.');
  const start = performance.now();
  const response = await fetch(
    `${FOUNDRY_URL}/api/v2/ontologies/${ONTOLOGY_RID}/queries/brainstormRecoveryPlan/execute`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parameters: {
          userMessage: params.userMessage,
          conversationHistory: params.conversationHistory,
          scenarioContextJson: params.scenarioContextJson,
        },
      }),
      signal: AbortSignal.timeout(90_000),
    },
  );
  const latencyMs = elapsed(start);
  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText);
    throw new Error(`AIP Logic brainstorm failed (${response.status}): ${errText.slice(0, 260)}`);
  }
  const envelope = (await response.json()) as { value?: unknown };
  const rawJson =
    typeof envelope.value === 'string' ? envelope.value : JSON.stringify(envelope.value ?? {});
  const parsed = extractJsonObject(rawJson);

  const rawPatch =
    parsed.solverPatch && typeof parsed.solverPatch === 'object'
      ? (parsed.solverPatch as Record<string, unknown>)
      : {};
  const solverPatch: AiSolverPatch = {
    addServices: Array.isArray(rawPatch.addServices)
      ? (rawPatch.addServices as AiSolverPatch['addServices'])
      : [],
    serviceCapacityOverrides: Array.isArray(rawPatch.serviceCapacityOverrides)
      ? (rawPatch.serviceCapacityOverrides as AiSolverPatch['serviceCapacityOverrides'])
      : [],
    serviceRateOverrides: Array.isArray(rawPatch.serviceRateOverrides)
      ? (rawPatch.serviceRateOverrides as AiSolverPatch['serviceRateOverrides'])
      : [],
    orderDeadlineShifts: Array.isArray(rawPatch.orderDeadlineShifts)
      ? (rawPatch.orderDeadlineShifts as AiSolverPatch['orderDeadlineShifts'])
      : [],
    orderProtectOverrides: Array.isArray(rawPatch.orderProtectOverrides)
      ? (rawPatch.orderProtectOverrides as AiSolverPatch['orderProtectOverrides'])
      : [],
    latePenaltyOverrides: Array.isArray(rawPatch.latePenaltyOverrides)
      ? (rawPatch.latePenaltyOverrides as AiSolverPatch['latePenaltyOverrides'])
      : [],
  };

  const hasAnyPatch =
    (solverPatch.addServices?.length ?? 0) > 0 ||
    (solverPatch.serviceCapacityOverrides?.length ?? 0) > 0 ||
    (solverPatch.serviceRateOverrides?.length ?? 0) > 0 ||
    (solverPatch.orderDeadlineShifts?.length ?? 0) > 0 ||
    (solverPatch.orderProtectOverrides?.length ?? 0) > 0 ||
    (solverPatch.latePenaltyOverrides?.length ?? 0) > 0;

  return {
    assistantReply:
      typeof parsed.assistantReply === 'string' && parsed.assistantReply.trim()
        ? parsed.assistantReply.trim()
        : rawJson.slice(0, 400),
    shouldSolve: typeof parsed.shouldSolve === 'boolean' ? parsed.shouldSolve : hasAnyPatch,
    patchSummary: typeof parsed.patchSummary === 'string' ? parsed.patchSummary.trim() : '',
    protectStrategic: typeof parsed.protectStrategic === 'boolean' ? parsed.protectStrategic : true,
    solverPatch,
    chips: asStringArray(parsed.chips),
    externalActions: asStringArray(parsed.externalActions),
    followUpSuggestions: asStringArray(parsed.followUpSuggestions),
    latencyMs,
    rawJson,
  };
}
