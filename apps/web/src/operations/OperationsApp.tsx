import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  Database,
  Eye,
  History,
  LoaderCircle,
  LogIn,
  RefreshCw,
  RotateCcw,
  Ship,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import { AtlasMap, type AtlasCameraRequest } from '../isocost/AtlasMap';
import {
  DEFAULT_SCENARIO,
  isRoadGridModel,
  resolveOrigin,
  type Destination,
  type IsocostScenario,
  type RouteOption,
} from '../isocost/model';
import { AuditDrawer } from './AuditDrawer';
import { DecisionCockpit, parseDecisionPlans } from './DecisionCockpit';
import {
  EXPECTED_ORIGIN,
  createFoundrySession,
  describeFoundryError,
  loadLiveOntologyState,
  runLiveAipAnalysis,
  runLiveAipBrainstorm,
  runLiveCommitDecision,
  runLiveResetEpoch,
  runLiveSolverQuery,
  runLiveStageDecision,
  type FoundrySession,
} from './foundryClient';
import { evaluateCityQuoteFloor } from './frontier';
import { GlossaryModal } from './GlossaryModal';
import {
  getPlanHandshake,
  isPlanCommitUnlocked,
  setPlanHandshake,
  type PlanHandshakeMap,
} from './handshake';
import { ImpactedOrdersInspector, evaluateOrderViews } from './ImpactedOrdersInspector';
import { QuoteFloorInspector, type CityChipBadge, type SalesCustomerAccount } from './QuoteFloorInspector';
import {
  SalesAdvisorPanel,
  type OpsProposalForSales,
  type SalesClarification,
} from './SalesAdvisorPanel';
import {
  BASELINE_SEED,
  FEATURED_WATERSHED_CITIES,
  NOTICE_PRESETS,
  SCENARIO_AS_OF_DAY,
  SCENARIO_AS_OF_ISO,
  type AipNoticeAnalysis,
  type GatewayCode,
  type LiveOntologySnapshot,
  type NoticePreset,
  type OpDecision,
  type OpService,
  type SailingSurfaceSpec,
} from './types';
import { useSailingSurface } from './useSailingSurface';
import {
  applyAiSolverPatch,
  buildConsequenceBrief,
  buildScenarioContextJson,
  buildWhatIfSolverPayload,
  normalizeShadowSolverOutcome,
  projectServicesFromPlan,
  serializeConversationHistory,
  type BrainstormTurn,
  type ConsequenceBrief,
  type ConsequenceCityShift,
  type ProposedPlan,
  type WhatIfResult,
} from './whatIf';
import '../isocost/atlas.css';
import './operations.css';

const usdWhole = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);

const PLAIN_SERVICE_LABEL: Record<string, string> = {
  'SVC-LAX-01': 'LA Fast',
  'SVC-LAX-02': 'LA Std',
  'SVC-SAV-01': 'Savannah',
  'SVC-NYC-01': 'NY / NJ',
  'SVC-LAX-SPOT-A': 'LA Spot',
  'SVC-CHARTER-C': 'Charter C',
};

function matchPresetForDisruption(dis: { extractedServiceId: string; capacityDeltaFeu: number } | undefined): NoticePreset | null {
  if (!dis) return null;
  if (dis.extractedServiceId === 'SVC-SAV-01') return NOTICE_PRESETS.find(p => p.id === 'savannah-wave2') ?? null;
  if (dis.extractedServiceId === 'SVC-NYC-01') return NOTICE_PRESETS.find(p => p.id === 'routine') ?? null;
  if (dis.extractedServiceId === 'SVC-LAX-01') {
    if (dis.capacityDeltaFeu <= -10) return NOTICE_PRESETS.find(p => p.id === 'infeasible') ?? null;
    return NOTICE_PRESETS.find(p => p.id === 'primary') ?? null;
  }
  return null;
}

function clampDisruptionToServices(
  candidate: { serviceId: string; capacityDeltaFeu: number } | null,
  services: OpService[],
): { serviceId: string; capacityDeltaFeu: number } | null {
  if (!candidate) return null;
  const svc = services.find(s => s.serviceId === candidate.serviceId);
  if (!svc) return candidate;
  const maxCut = svc.totalCapacityFeu;
  if (maxCut <= 0) return null;
  const clampedDelta = -Math.min(maxCut, Math.abs(Math.round(candidate.capacityDeltaFeu)));
  return clampedDelta < 0 ? { serviceId: candidate.serviceId, capacityDeltaFeu: clampedDelta } : null;
}

export default function OperationsApp() {
  const sessionRef = useRef<FoundrySession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = createFoundrySession();
  }
  const { auth, client } = sessionRef.current;

  const [isSignedIn, setIsSignedIn] = useState(() => Boolean(auth.getTokenOrUndefined()));
  const [liveSnapshot, setLiveSnapshot] = useState<LiveOntologySnapshot | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);

  const view = 'cost' as const;
  const deadlineDay = 35;
  const [targetMarginPct, setTargetMarginPct] = useState<number>(18);
  const [compareMode, setCompareMode] = useState<'after' | 'before'>('after');
  const [showShockwaveOverlay, setShowShockwaveOverlay] = useState<boolean>(true);

  const [activePreset, setActivePreset] = useState<NoticePreset | null>(NOTICE_PRESETS[0]);
  const [noticeText, setNoticeText] = useState<string>(NOTICE_PRESETS[0].text);
  const [aipAnalysis, setAipAnalysis] = useState<AipNoticeAnalysis | null>(null);
  const [stagedDecision, setStagedDecision] = useState<OpDecision | null>(null);
  const [stagedDisruption, setStagedDisruption] = useState<{ serviceId: string; capacityDeltaFeu: number } | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<string>('B');
  const [proposedPlans, setProposedPlans] = useState<ProposedPlan[]>([]);
  const [whatIfPrompt, setWhatIfPrompt] = useState<string>('');
  const [brainstormTurns, setBrainstormTurns] = useState<BrainstormTurn[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [approvalGranted, setApprovalGranted] = useState<boolean>(true);
  const [overrideReason, setOverrideReason] = useState<string>('Protect_Strategic_Renewal');
  const [overrideNote, setOverrideNote] = useState<string>('');

  const [busyStep, setBusyStep] = useState<'aip' | 'stage' | 'commit' | 'reset' | 'whatif' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastTimingNote, setLastTimingNote] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showGlossary, setShowGlossary] = useState(false);

  const [persona, setPersona] = useState<'ops' | 'sales'>('ops');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('CF-003');
  const [selectedSalesCustomerId, setSelectedSalesCustomerId] = useState<string | null>('MIDWEST-APPAREL');
  const [opsProposalForSales, setOpsProposalForSales] = useState<OpsProposalForSales | null>(null);
  const [salesTurns, setSalesTurns] = useState<BrainstormTurn[]>([]);
  const [salesPrompt, setSalesPrompt] = useState<string>('');
  const [salesClarification, setSalesClarification] = useState<SalesClarification | null>(null);
  const [planHandshakes, setPlanHandshakes] = useState<PlanHandshakeMap>({});
  const [quarantinedPresetIds, setQuarantinedPresetIds] = useState<string[]>([]);
  const [selection, setSelection] = useState<Destination | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [cameraRequest, setCameraRequest] = useState<AtlasCameraRequest | null>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);

  const activeState = liveSnapshot?.state ?? BASELINE_SEED.state;
  const committedServices = liveSnapshot?.services ?? BASELINE_SEED.services;
  const activeOrders = liveSnapshot?.orders ?? BASELINE_SEED.orders;
  const activeCustomers = liveSnapshot?.customers ?? BASELINE_SEED.customers;
  const activeAudits = liveSnapshot?.auditEvents ?? [];

  const parsedDecision = useMemo(() => parseDecisionPlans(stagedDecision), [stagedDecision]);

  // Determine whether we are in Pre-Commit Preview (staged/what-if) vs Committed state
  const isCommittedDecision = stagedDecision?.executionStatus === 'COMMITTED';
  const hasPostCommitState = useMemo(
    () =>
      committedServices.length !== BASELINE_SEED.services.length ||
      committedServices.some(s => {
        const base = BASELINE_SEED.services.find(b => b.serviceId === s.serviceId);
        return (
          !base ||
          s.totalCapacityFeu !== base.totalCapacityFeu ||
          s.allocatedFeu !== base.allocatedFeu ||
          s.status !== base.status
        );
      }),
    [committedServices],
  );

  const activeProposedPlan = useMemo(
    () => proposedPlans.find(p => p.id === selectedPlan) ?? null,
    [proposedPlans, selectedPlan],
  );
  const activeWhatIfResult = activeProposedPlan?.result ?? null;

  const previewTargetServices: OpService[] | null = useMemo(() => {
    if (activeWhatIfResult) return activeWhatIfResult.projectedServices;
    if (stagedDecision && !isCommittedDecision) {
      const plan = selectedPlan === 'A' ? parsedDecision.strategyA : parsedDecision.strategyB;
      const dis =
        stagedDisruption ??
        (aipAnalysis?.serviceId && aipAnalysis.capacityDeltaFeu !== null
          ? { serviceId: aipAnalysis.serviceId, capacityDeltaFeu: aipAnalysis.capacityDeltaFeu }
          : { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 });
      return projectServicesFromPlan(committedServices, dis, plan);
    }
    return null;
  }, [
    activeWhatIfResult,
    aipAnalysis?.capacityDeltaFeu,
    aipAnalysis?.serviceId,
    committedServices,
    isCommittedDecision,
    parsedDecision.strategyA,
    parsedDecision.strategyB,
    selectedPlan,
    stagedDecision,
    stagedDisruption,
  ]);

  const isPreviewMode = Boolean(previewTargetServices);
  const canCompareBeforeAfter = isPreviewMode || hasPostCommitState;

  // Services currently rendered on the 400x240 US Map & Quote-Floor Inspector
  const displayedServices: OpService[] = useMemo(() => {
    if (canCompareBeforeAfter && compareMode === 'before') return BASELINE_SEED.services;
    if (previewTargetServices) return previewTargetServices;
    return committedServices;
  }, [canCompareBeforeAfter, committedServices, compareMode, previewTargetServices]);

  const sailingSpec: SailingSurfaceSpec = useMemo(() => {
    const servicesFingerprint = displayedServices
      .map(
        s =>
          `${s.serviceId}:${s.totalCapacityFeu}:${s.allocatedFeu}:${s.oceanBuyRatePerFeu}:${s.cargoAvailableDay}:${s.status}`,
      )
      .join('|');
    return {
      services: displayedServices,
      baselineServices: compareMode === 'after' && canCompareBeforeAfter ? BASELINE_SEED.services : undefined,
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay,
      budgetUsd: 15_000,
      revisionTag: `${liveSnapshot ? 'live' : 'seed'}-e${activeState.runEpoch}-r${activeState.revision}-${compareMode}-${isPreviewMode ? selectedPlan : 'committed'}-${activeTurnId ?? 'base'}-${servicesFingerprint}`,
    };
  }, [
    activeState.revision,
    activeState.runEpoch,
    activeTurnId,
    canCompareBeforeAfter,
    compareMode,
    deadlineDay,
    displayedServices,
    isPreviewMode,
    liveSnapshot,
    selectedPlan,
  ]);

  const { model, surface, computing, error: surfaceError, computeMs } = useSailingSurface(sailingSpec);

  useEffect(() => {
    const app = appRef.current;
    const bar = topbarRef.current;
    if (!app || !bar) return;
    const sync = () => {
      const rect = bar.getBoundingClientRect();
      app.style.setProperty('--cf-top-offset', `${Math.ceil(rect.bottom + 10)}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(bar);
    window.addEventListener('resize', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [Boolean(model && selection)]);

  const isLocalhost = typeof window !== 'undefined' && window.location.origin === EXPECTED_ORIGIN;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Default selected city = Kansas City (Midwest Apparel + clearest gateway flip)
  useEffect(() => {
    if (!model) return;
    setSelection(
      previous =>
        previous ??
        model.destinations.find(d => d.kind === 'city' && d.name === 'Kansas City') ??
        model.destinations.find(d => d.kind === 'city' && d.name === 'Chicago') ??
        model.destinations[0] ??
        null,
    );
  }, [model]);

  const inboxStatusByPresetId = useMemo(() => {
    const map: Record<string, { status: 'committed' | 'quarantined'; revision?: number; decisionId?: string }> = {};
    for (const id of quarantinedPresetIds) {
      map[id] = { status: 'quarantined' };
    }
    if (liveSnapshot) {
      const disById = new Map(liveSnapshot.disruptions.map(d => [d.disruptionId, d]));
      const auditByDecisionId = new Map(
        liveSnapshot.auditEvents
          .filter(e => e.runEpoch === activeState.runEpoch && e.decisionId && e.actionType.includes('COMMIT'))
          .map(e => [e.decisionId!, e]),
      );
      for (const dec of liveSnapshot.decisions) {
        if (dec.runEpoch !== activeState.runEpoch || dec.executionStatus !== 'COMMITTED') continue;
        const dis = disById.get(dec.disruptionId);
        const audit = auditByDecisionId.get(dec.decisionId);
        const rev = audit?.toRevision ?? dec.inputRevision + 1;
        if (!dis) continue;
        if (dis.extractedServiceId === 'SVC-LAX-01' && dis.capacityDeltaFeu === -5) {
          map['primary'] = { status: 'committed', revision: rev, decisionId: dec.decisionId };
        } else if (dis.extractedServiceId === 'SVC-SAV-01') {
          map['savannah-wave2'] = { status: 'committed', revision: rev, decisionId: dec.decisionId };
        } else if (dis.extractedServiceId === 'SVC-NYC-01') {
          map['routine'] = { status: 'committed', revision: rev, decisionId: dec.decisionId };
        }
      }
    }
    return map;
  }, [activeState.runEpoch, liveSnapshot, quarantinedPresetIds]);

  const isActivePresetCommitted = Boolean(
    activePreset && inboxStatusByPresetId[activePreset.id]?.status === 'committed',
  );

  const committedWaveCount = useMemo(
    () => Object.values(inboxStatusByPresetId).filter(s => s.status === 'committed').length,
    [inboxStatusByPresetId],
  );

  const refreshLiveState = useCallback(
    async (preserveStaged = false) => {
      setLoadingLive(true);
      try {
        const snap = await loadLiveOntologyState(client);
        setLiveSnapshot(snap);
        setActionError(null);
        setLastTimingNote(`Synced live (${snap.fetchMs} ms)`);
        if (!preserveStaged) {
          const latestStaged = snap.decisions.find(
            d => d.runEpoch === snap.state.runEpoch && d.executionStatus === 'STAGED' && d.inputRevision === snap.state.revision,
          );
          if (latestStaged) {
            setStagedDecision(latestStaged);
            setSelectedPlan(latestStaged.policyVerdict === 'AUTO_ELIGIBLE' ? 'A' : 'B');
            const dis = snap.disruptions.find(x => x.disruptionId === latestStaged.disruptionId);
            if (dis) {
              setStagedDisruption({ serviceId: dis.extractedServiceId, capacityDeltaFeu: dis.capacityDeltaFeu });
              const matchedPreset = matchPresetForDisruption(dis);
              if (matchedPreset) {
                setActivePreset(matchedPreset);
                setNoticeText(dis.rawNoticeText || matchedPreset.text);
              } else if (dis.rawNoticeText) {
                setNoticeText(dis.rawNoticeText);
              }
            }
          } else {
            setStagedDecision(prev =>
              prev && (prev.runEpoch !== snap.state.runEpoch || (prev.executionStatus === 'STAGED' && prev.inputRevision !== snap.state.revision))
                ? null
                : prev,
            );
            setStagedDisruption(prev => (prev ? null : prev));
          }
        }
      } catch (error) {
        setActionError(describeFoundryError(error));
      } finally {
        setLoadingLive(false);
      }
    },
    [client],
  );

  useEffect(() => {
    let active = true;
    async function initAuth() {
      if (window.location.pathname === '/auth/callback') {
        try {
          await auth.signIn();
          if (!active) return;
          window.history.replaceState({}, '', '/');
          setIsSignedIn(true);
          setToast('Connected to live Foundry Ontology.');
          await refreshLiveState();
        } catch (error) {
          if (!active) return;
          window.history.replaceState({}, '', '/');
          setActionError(`Foundry OAuth sign-in failed: ${describeFoundryError(error)}`);
        }
        return;
      }
      if (auth.getTokenOrUndefined()) {
        setIsSignedIn(true);
        await refreshLiveState();
        return;
      }
      try {
        const refreshed = await auth.refresh();
        if (!active || !refreshed) return;
        setIsSignedIn(true);
        await refreshLiveState();
      } catch {
        // No saved refresh token in sessionStorage — stay in clean baseline preview until explicit sign-in.
      }
    }
    void initAuth();
    return () => {
      active = false;
    };
  }, [auth, refreshLiveState]);

  const handleSignIn = useCallback(async () => {
    if (!isLocalhost) {
      window.location.href = `${EXPECTED_ORIGIN}/`;
      return;
    }
    setActionError(null);
    try {
      await auth.signIn();
      setIsSignedIn(true);
      await refreshLiveState();
    } catch (error) {
      setActionError(describeFoundryError(error));
    }
  }, [auth, isLocalhost, refreshLiveState]);

  const handleAnalyzeAip = useCallback(async () => {
    setBusyStep('aip');
    setActionError(null);
    try {
      const analysis = await runLiveAipAnalysis(client, noticeText);
      setAipAnalysis(analysis);
      if (activePreset) {
        if (analysis.accepted) {
          setQuarantinedPresetIds(prev => prev.filter(id => id !== activePreset.id));
        } else if (!analysis.flags.includes('INFEASIBLE_URGENT_CAPACITY')) {
          setQuarantinedPresetIds(prev => (prev.includes(activePreset.id) ? prev : [...prev, activePreset.id]));
        }
      }
      setLastTimingNote(`AIP Logic ${(analysis.latencyMs / 1000).toFixed(1)}s`);
      setToast(
        analysis.accepted
          ? `AIP Logic highlighted ${analysis.evidenceQuotes.length} verbatim lines and verified against live Ontology.`
          : `AIP Logic held notice: ${analysis.flags.join(', ')}.`,
      );
    } catch (error) {
      setActionError(describeFoundryError(error));
    } finally {
      setBusyStep(null);
    }
  }, [activePreset, client, noticeText]);

  const handleStageDecision = useCallback(async () => {
    setBusyStep('stage');
    setActionError(null);
    try {
      const staged = await runLiveStageDecision(client, {
        expectedRevision: activeState.revision,
        rawNoticeText: noticeText,
        selectedStrategy: selectedPlan === 'A' ? 'A' : 'B',
      });
      setStagedDecision(staged.decision);
      setProposedPlans([]);
      setPlanHandshakes({});
      setOpsProposalForSales(null);
      setSalesClarification(null);
      setBrainstormTurns([]);
      setActiveTurnId(null);
      if (staged.disruption) {
        setStagedDisruption({
          serviceId: staged.disruption.extractedServiceId,
          capacityDeltaFeu: staged.disruption.capacityDeltaFeu,
        });
      }
      setCompareMode('after');
      setShowShockwaveOverlay(true);
      const salesPref =
        salesClarification && !salesClarification.committedRevision
          ? salesClarification.recommendedStrategy === 'A'
            ? 'A'
            : salesClarification.recommendedStrategy === 'B'
              ? 'B'
              : null
          : null;
      setSelectedPlan(salesPref ?? (staged.decision.policyVerdict === 'AUTO_ELIGIBLE' ? 'A' : 'B'));
      setLastTimingNote(`Stage ${staged.applyMs} ms`);
      setToast(
        `Plans ready (${staged.applyMs} ms). Previewing projected U.S. shockwave — toggle Before / After anytime.`,
      );
      await refreshLiveState(true);
    } catch (error) {
      setActionError(describeFoundryError(error));
    } finally {
      setBusyStep(null);
    }
  }, [activeState.revision, client, noticeText, refreshLiveState, salesClarification, selectedPlan]);

  const handleRunWhatIf = useCallback(
    async (promptOverride?: string) => {
      const prompt = (promptOverride ?? whatIfPrompt).trim();
      if (!prompt) return;
      setBusyStep('whatif');
      setActionError(null);
      setWhatIfPrompt('');
      try {
        // If the current decision or active preset is ALREADY committed in this epoch, committedServices already reflects it — never double-subtract!
        const rawBaseDisruption =
          isCommittedDecision || isActivePresetCommitted
            ? null
            : (stagedDisruption ??
              (aipAnalysis?.serviceId && aipAnalysis.capacityDeltaFeu !== null
                ? { serviceId: aipAnalysis.serviceId, capacityDeltaFeu: aipAnalysis.capacityDeltaFeu }
                : activePreset?.id === 'infeasible'
                  ? { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 }
                  : activePreset?.id === 'routine'
                    ? { serviceId: 'SVC-NYC-01', capacityDeltaFeu: -1 }
                    : activePreset?.id === 'savannah-wave2'
                      ? { serviceId: 'SVC-SAV-01', capacityDeltaFeu: -4 }
                      : { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 }));
        const baseDisruption = clampDisruptionToServices(rawBaseDisruption, committedServices);

        const scenarioContextJson = buildScenarioContextJson({
          disruption: baseDisruption,
          presetLabel: activePreset?.label,
          rawNoticeText: noticeText,
          services: committedServices,
          orders: activeOrders,
          customers: activeCustomers,
          strategyA: parsedDecision.strategyA,
          strategyB: parsedDecision.strategyB,
          isInfeasibleContext:
            activePreset?.id === 'infeasible' ||
            Boolean(aipAnalysis?.flags.includes('INFEASIBLE_URGENT_CAPACITY')),
        });
        const conversationHistory = serializeConversationHistory(brainstormTurns);

        // 1. Call LIVE Palantir AIP Logic (`brainstormRecoveryPlan`) for genuine conversational reasoning + structured MILP patch
        const aip = await runLiveAipBrainstorm(auth, {
          userMessage: prompt,
          conversationHistory,
          scenarioContextJson,
        });

        let solvedResult: WhatIfResult | null = null;
        if (aip.shouldSolve) {
          // 2. Apply AIP's explicit, auditable patch to the live Ontology book & solve with LIVE Foundry Python HiGHS MILP
          const patched = applyAiSolverPatch({
            prompt,
            patch: aip.solverPatch,
            protectStrategic: aip.protectStrategic,
            chips: aip.chips,
            externalActions: aip.externalActions,
            orders: activeOrders,
            customers: activeCustomers,
            services: committedServices,
            disruption: baseDisruption,
          });
          const payload = buildWhatIfSolverPayload(
            patched,
            activeState,
            SCENARIO_AS_OF_DAY,
            SCENARIO_AS_OF_ISO,
          );
          const { raw, latencyMs } = await runLiveSolverQuery(client, payload);
          const preferred = patched.protectStrategic ? raw.strategyB : raw.strategyA;
          const usedFallbackStrategyA =
            patched.protectStrategic &&
            preferred.solverStatus !== 'OPTIMAL' &&
            raw.strategyA.solverStatus === 'OPTIMAL';
          const chosenPlan = usedFallbackStrategyA ? raw.strategyA : preferred;
          const normalized = normalizeShadowSolverOutcome(
            chosenPlan,
            patched.modifiedServices,
            patched.disruption,
            patched.shadowServices,
          );
          solvedResult = {
            prompt,
            patchSummary: aip.patchSummary || prompt,
            chips: patched.chips,
            operationalLevers: patched.operationalLevers,
            plan: normalized.plan,
            referencePnl: raw.reference.pnl ?? null,
            projectedServices: normalized.projectedServices,
            orderDeadlineOverrides: patched.orderDeadlineOverrides,
            scipyVersion: raw.scipyVersion,
            solveMs: raw.totalFnMs,
            latencyMs,
            usedFallbackStrategyA,
          };
        }

        const turnId = `turn-${Date.now()}`;
        const newTurn: BrainstormTurn = {
          id: turnId,
          userMessage: prompt,
          aipReply: aip.assistantReply,
          aipLatencyMs: aip.latencyMs,
          patchSummary: aip.patchSummary,
          solverPatch: aip.solverPatch,
          chips: solvedResult?.chips ?? aip.chips,
          externalActions: solvedResult?.operationalLevers ?? aip.externalActions,
          followUpSuggestions: aip.followUpSuggestions,
          result: solvedResult,
        };
        setBrainstormTurns(prev => [...prev, newTurn]);

        if (solvedResult && solvedResult.plan.pnl) {
          setLastTimingNote(
            `AIP ${(aip.latencyMs / 1000).toFixed(1)}s · HiGHS ${solvedResult.latencyMs} ms`,
          );
          setToast(
            `AIP Logic + Foundry HiGHS modeled the option (${solvedResult.latencyMs} ms). Confirm below to create Plan C${proposedPlans.length + 1}.`,
          );
        } else if (solvedResult) {
          setLastTimingNote(
            `AIP ${(aip.latencyMs / 1000).toFixed(1)}s · HiGHS INFEASIBLE (${solvedResult.latencyMs} ms)`,
          );
          setToast(
            'Foundry HiGHS confirmed that lever mix is infeasible — ask AIP to try another combination.',
          );
        } else {
          setLastTimingNote(`AIP Brainstorm ${(aip.latencyMs / 1000).toFixed(1)}s`);
        }
      } catch (error) {
        setActionError(describeFoundryError(error));
      } finally {
        setBusyStep(null);
      }
    },
    [
      activeCustomers,
      activeOrders,
      activePreset?.id,
      activePreset?.label,
      activeState,
      aipAnalysis?.capacityDeltaFeu,
      aipAnalysis?.flags,
      aipAnalysis?.serviceId,
      auth,
      brainstormTurns,
      client,
      committedServices,
      isActivePresetCommitted,
      isCommittedDecision,
      noticeText,
      parsedDecision.strategyA,
      parsedDecision.strategyB,
      proposedPlans.length,
      stagedDisruption,
      whatIfPrompt,
    ],
  );

  const handleCreateProposedPlan = useCallback(
    (turn: BrainstormTurn, createdBy: 'ops' | 'sales'): ProposedPlan | null => {
      if (!turn.result?.plan.pnl) return null;
      const existing = proposedPlans.find(p => p.turnId === turn.id);
      if (existing) {
        setSelectedPlan(existing.id);
        setActiveTurnId(existing.turnId);
        setCompareMode('after');
        setShowShockwaveOverlay(true);
        return existing;
      }
      const nextNum = proposedPlans.length + 1;
      const id = `C${nextNum}`;
      const label = `Plan ${id}`;
      const shortTitle =
        turn.chips[0] ||
        (turn.patchSummary && turn.patchSummary.length > 3 ? turn.patchSummary : turn.userMessage).slice(0, 42);
      const created: ProposedPlan = {
        id,
        label,
        shortTitle,
        turnId: turn.id,
        createdBy,
        result: turn.result,
      };
      setProposedPlans(prev => [...prev, created]);
      setSelectedPlan(id);
      setActiveTurnId(turn.id);
      setCompareMode('after');
      setShowShockwaveOverlay(true);
      setToast(`Created ${label} — now previewing on map and available in both Ocean Ops & Sales Desk.`);
      return created;
    },
    [proposedPlans],
  );

  const handleCommitDecision = useCallback(
    async (opts?: { strategyOverride?: 'A' | 'B'; noteOverride?: string; forceApproval?: boolean }) => {
      if (!stagedDecision) return;
      const strategyToCommit: 'A' | 'B' | null =
        opts?.strategyOverride ?? (selectedPlan === 'A' ? 'A' : selectedPlan === 'B' ? 'B' : null);
      if (!strategyToCommit) return;

      const chosenPlanForGuard =
        strategyToCommit === 'A' ? parsedDecision.strategyA : parsedDecision.strategyB;
      const guardLoss =
        parsedDecision.referencePnl && chosenPlanForGuard?.pnl
          ? Math.max(0, parsedDecision.referencePnl.contributionUsd - chosenPlanForGuard.pnl.contributionUsd)
          : 0;
      const guardIncrSpend =
        parsedDecision.referencePnl && chosenPlanForGuard?.pnl
          ? Math.max(0, chosenPlanForGuard.pnl.cashOutlayUsd - parsedDecision.referencePnl.cashOutlayUsd)
          : 0;
      const guardHasRisk = Boolean(
        stagedDecision.commercialRiskRationale ||
          (chosenPlanForGuard?.lateStrategicOrderIds?.length ?? 0) > 0,
      );
      const guardFlipped = surface?.sailingStats?.flippedGatewayCells ?? 0;
      const guardSpotSurge = surface?.sailingStats?.spotSurgeCells ?? 0;
      const guardNeedsSales =
        guardLoss > activeState.maxAutoLossUsd ||
        guardIncrSpend + activeState.cumulativeSpendUsd > activeState.maxAutoSpendUsd ||
        guardHasRisk ||
        guardFlipped > 0 ||
        guardSpotSurge > 0;
      const commitGate = isPlanCommitUnlocked({
        decisionId: stagedDecision.decisionId,
        planId: strategyToCommit,
        requiresSalesSignOff: guardNeedsSales,
        handshakes: planHandshakes,
      });
      if (!commitGate.allowed) {
        setActionError(
          commitGate.approvedOtherPlanId
            ? `Commit blocked: Sales Desk approved Plan ${commitGate.approvedOtherPlanId}, NOT Plan ${strategyToCommit}. Switch to Plan ${commitGate.approvedOtherPlanId} or send Plan ${strategyToCommit} for sign-off.`
            : `Commit blocked: Plan ${strategyToCommit} requires explicit Sales Desk sign-off before writing to Foundry.`,
        );
        return;
      }

      setBusyStep('commit');
      setActionError(null);
      try {
        const requestId = `cf-ui-${Date.now()}`;
        const chosenPlan = strategyToCommit === 'A' ? parsedDecision.strategyA : parsedDecision.strategyB;
        const loss =
          parsedDecision.referencePnl && chosenPlan?.pnl
            ? Math.max(0, parsedDecision.referencePnl.contributionUsd - chosenPlan.pnl.contributionUsd)
            : 0;
        const incrSpend =
          parsedDecision.referencePnl && chosenPlan?.pnl
            ? Math.max(0, chosenPlan.pnl.cashOutlayUsd - parsedDecision.referencePnl.cashOutlayUsd)
            : 0;
        const hasRisk = Boolean(
          stagedDecision.commercialRiskRationale || (chosenPlan?.lateStrategicOrderIds?.length ?? 0) > 0,
        );
        const requiresApproval =
          loss > activeState.maxAutoLossUsd ||
          incrSpend + activeState.cumulativeSpendUsd > activeState.maxAutoSpendUsd ||
          hasRisk;

        const effectiveApproval = opts?.forceApproval ?? approvalGranted;
        const planSpecificNote =
          getPlanHandshake(planHandshakes, stagedDecision.decisionId, strategyToCommit)?.tribalNote ?? '';
        const effectiveNote = (opts?.noteOverride ?? overrideNote.trim() ?? planSpecificNote).trim() || planSpecificNote;
        const combinedOverrideReason =
          requiresApproval && effectiveApproval
            ? effectiveNote
              ? `${overrideReason} — ${effectiveNote}`
              : overrideReason
            : effectiveNote
              ? effectiveNote
              : undefined;
        const committed = await runLiveCommitDecision(client, {
          decisionId: stagedDecision.decisionId,
          expectedRevision: activeState.revision,
          requestId,
          selectedStrategy: strategyToCommit,
          approvalGranted: requiresApproval ? effectiveApproval : false,
          overrideReason: combinedOverrideReason,
        });
        setLiveSnapshot(committed.snapshot);
        const updatedDecision =
          committed.snapshot.decisions.find(d => d.decisionId === stagedDecision.decisionId) ?? {
            ...stagedDecision,
            executionStatus: 'COMMITTED',
            selectedStrategy: strategyToCommit,
            overrideReason: combinedOverrideReason ?? null,
          };
        setStagedDecision(updatedDecision);
        setSelectedPlan(strategyToCommit);
        setProposedPlans([]);
        setPlanHandshakes({});
        setOverrideNote('');
        setOpsProposalForSales(null);
        setSalesClarification(prev =>
          prev
            ? {
                ...prev,
                recommendedStrategy: strategyToCommit,
                committedRevision: committed.snapshot.state.revision,
              }
            : null,
        );
        setCompareMode('after');
        setShowShockwaveOverlay(true);
        setLastTimingNote(`Commit ${committed.applyMs} ms · Readback ${committed.snapshot.fetchMs} ms`);
        setInspectorOpen(true);
        setToast(
          `Committed Plan ${strategyToCommit} to live Foundry Ontology in ${committed.applyMs} ms.`,
        );
      } catch (error) {
        setActionError(describeFoundryError(error));
      } finally {
        setBusyStep(null);
      }
    },
    [
      activeState.cumulativeSpendUsd,
      activeState.maxAutoLossUsd,
      activeState.maxAutoSpendUsd,
      activeState.revision,
      approvalGranted,
      client,
      overrideNote,
      overrideReason,
      parsedDecision.referencePnl,
      parsedDecision.strategyA,
      parsedDecision.strategyB,
      planHandshakes,
      selectedPlan,
      stagedDecision,
      surface?.sailingStats?.flippedGatewayCells,
      surface?.sailingStats?.spotSurgeCells,
    ],
  );

  const handleResetEpoch = useCallback(async () => {
    setBusyStep('reset');
    setActionError(null);
    try {
      const requestId = `cf-reset-${Date.now()}`;
      const reset = await runLiveResetEpoch(client, {
        expectedRevision: activeState.revision,
        requestId,
      });
      setLiveSnapshot(reset.snapshot);
      setActivePreset(NOTICE_PRESETS[0]);
      setNoticeText(NOTICE_PRESETS[0].text);
      setStagedDecision(null);
      setStagedDisruption(null);
      setAipAnalysis(null);
      setProposedPlans([]);
      setBrainstormTurns([]);
      setActiveTurnId(null);
      setOverrideNote('');
      setSalesTurns([]);
      setSalesPrompt('');
      setSalesClarification(null);
      setPlanHandshakes({});
      setOpsProposalForSales(null);
      setSelectedSalesCustomerId('MIDWEST-APPAREL');
      setQuarantinedPresetIds([]);
      setSelectedPlan('B');
      setSelectedOrderId('CF-003');
      setPersona('ops');
      setCompareMode('after');
      setLastTimingNote(`Reset to baseline (${reset.applyMs} ms)`);
      setToast(
        `Reset to clean baseline in ${reset.applyMs} ms. Audit log preserved.`,
      );
    } catch (error) {
      setActionError(describeFoundryError(error));
    } finally {
      setBusyStep(null);
    }
  }, [activeState.revision, client]);

  const activeDisruptedServiceId =
    stagedDisruption?.serviceId ??
    aipAnalysis?.serviceId ??
    (activePreset?.id === 'routine'
      ? 'SVC-NYC-01'
      : activePreset?.id === 'savannah-wave2'
        ? 'SVC-SAV-01'
        : activePreset?.id === 'primary' || activePreset?.id === 'infeasible'
          ? 'SVC-LAX-01'
          : null);

  const activeSolverPlan = useMemo(() => {
    if (activeWhatIfResult?.plan.pnl) return activeWhatIfResult.plan;
    if (stagedDecision && !isCommittedDecision) {
      return selectedPlan === 'A' ? parsedDecision.strategyA : parsedDecision.strategyB;
    }
    return null;
  }, [
    activeWhatIfResult,
    isCommittedDecision,
    parsedDecision.strategyA,
    parsedDecision.strategyB,
    selectedPlan,
    stagedDecision,
  ]);

  const orderViews = useMemo(
    () =>
      evaluateOrderViews({
        orders: activeOrders,
        customers: activeCustomers,
        services: displayedServices,
        activePlan: activeSolverPlan,
        disruptedServiceId: activeDisruptedServiceId,
        isBeforeMode: canCompareBeforeAfter && compareMode === 'before',
        deadlineOverrides: activeWhatIfResult?.orderDeadlineOverrides ?? null,
      }),
    [
      activeCustomers,
      activeDisruptedServiceId,
      activeOrders,
      activeSolverPlan,
      activeWhatIfResult?.orderDeadlineOverrides,
      canCompareBeforeAfter,
      compareMode,
      displayedServices,
    ],
  );

  const selectedOrderView = useMemo(
    () => orderViews.find(v => v.order.orderId === selectedOrderId) ?? orderViews[0] ?? null,
    [orderViews, selectedOrderId],
  );

  const gatewayIdFromCode = useCallback(
    (code: GatewayCode): string | null => {
      if (!model) return null;
      const match = model.gateways.find(g =>
        code === 'USLAX'
          ? /Los Angeles|Long Beach/i.test(g.name)
          : code === 'USSAV'
            ? /Savannah/i.test(g.name)
            : /New York|New Jersey/i.test(g.name),
      );
      return match?.id ?? null;
    },
    [model],
  );

  const opsSelection: Destination | null = useMemo(() => {
    if (!model) return selection;
    const city = selectedOrderView?.order.destCity;
    if (city) {
      const match = model.destinations.find(d => d.kind === 'city' && d.name === city);
      if (match) return match;
    }
    return (
      model.destinations.find(d => d.kind === 'city' && d.name === 'Kansas City') ??
      selection ??
      model.destinations[0] ??
      null
    );
  }, [model, selectedOrderView?.order.destCity, selection]);

  const effectiveMapSelection = persona === 'ops' ? opsSelection : selection;

  const quoteFloor = useMemo(() => {
    if (!model || !effectiveMapSelection || !isRoadGridModel(model)) return null;
    return evaluateCityQuoteFloor(model, effectiveMapSelection, displayedServices, BASELINE_SEED.services, {
      asOfDay: SCENARIO_AS_OF_DAY,
      asOfIso: SCENARIO_AS_OF_ISO,
      deadlineDay,
      targetMarginPct,
    });
  }, [deadlineDay, displayedServices, effectiveMapSelection, model, targetMarginPct]);

  const effectiveSelectedGateway = useMemo(() => {
    if (persona === 'ops' && selectedOrderView) {
      return gatewayIdFromCode(selectedOrderView.activeGateway) ?? quoteFloor?.winning?.gatewayId ?? null;
    }
    return quoteFloor?.winning?.gatewayId ?? null;
  }, [gatewayIdFromCode, persona, quoteFloor?.winning?.gatewayId, selectedOrderView]);

  const mapRouteOptions: RouteOption[] = useMemo(() => {
    if (!model || !quoteFloor) return [];
    const byGw = new Map<string, RouteOption>();
    for (const option of quoteFloor.options) {
      if (!option.eligible) continue;
      const existing = byGw.get(option.gatewayId);
      if (!existing || option.totalBuyCostUsd < existing.total) {
        const gw = model.gateways.find(g => g.id === option.gatewayId);
        byGw.set(option.gatewayId, {
          gatewayId: option.gatewayId,
          gatewayName: gw?.name ?? option.gatewayPort,
          freight: option.totalBuyCostUsd,
          originFreight: option.oceanBuyUsd,
          inlandFreight: option.drayageUsd + option.linehaulUsd,
          capital: 0,
          total: option.totalBuyCostUsd,
          transitDays: option.arrivalDay,
          feasible: true,
          inlandMiles: option.inlandMiles,
        });
      }
    }
    return Array.from(byGw.values());
  }, [model, quoteFloor]);

  const mapScenario: IsocostScenario = useMemo(() => {
    const originId = model ? resolveOrigin(model, DEFAULT_SCENARIO).id : undefined;
    return {
      ...DEFAULT_SCENARIO,
      originId,
      budget: 15_000,
      maxDays: deadlineDay,
      costBasis: 'freight',
    };
  }, [deadlineDay, model]);

  const selectCityByName = useCallback(
    (cityName: string) => {
      if (!model) return;
      const match = model.destinations.find(d => d.kind === 'city' && d.name === cityName);
      if (match) {
        setSelection(match);
        setInspectorOpen(true);
      }
    },
    [model],
  );

  const selectOrderById = useCallback(
    (orderId: string) => {
      setSelectedOrderId(orderId);
      const found = orderViews.find(v => v.order.orderId === orderId);
      if (found && model) {
        const match = model.destinations.find(d => d.kind === 'city' && d.name === found.order.destCity);
        if (match) setSelection(match);
      }
      setInspectorOpen(true);
    },
    [model, orderViews],
  );

  const focusOpsShipmentForCity = useCallback(
    (cityName: string) => {
      const cityOrders = orderViews
        .filter(v => v.order.destCity === cityName)
        .sort((a, b) => {
          if (a.late !== b.late) return a.late ? -1 : 1;
          if (a.moved !== b.moved) return a.moved ? -1 : 1;
          if (a.isStrategic !== b.isStrategic) return a.isStrategic ? -1 : 1;
          return a.order.orderId.localeCompare(b.order.orderId);
        });
      if (cityOrders.length > 0) {
        const currentIdx = cityOrders.findIndex(v => v.order.orderId === selectedOrderId);
        const nextOrder =
          currentIdx >= 0 && cityOrders.length > 1
            ? cityOrders[(currentIdx + 1) % cityOrders.length]
            : cityOrders[0];
        selectOrderById(nextOrder.order.orderId);
        return;
      }
      selectCityByName(cityName);
    },
    [orderViews, selectCityByName, selectOrderById, selectedOrderId],
  );

  const flippedCells = surface?.sailingStats?.flippedGatewayCells ?? 0;
  const laToEastCells = surface?.sailingStats?.laToEastCells ?? 0;
  const savToNycCells = surface?.sailingStats?.savToNycCells ?? 0;
  const spotSurgeCells = surface?.sailingStats?.spotSurgeCells ?? 0;
  const spotMinDeltaUsd = surface?.sailingStats?.spotMinDeltaUsd ?? 0;
  const routableCellsCount = surface?.sailingStats?.routableCells ?? 48_060;
  const flippedPct = routableCellsCount > 0 ? Math.round((flippedCells / routableCellsCount) * 100) : 0;
  const spotPct = routableCellsCount > 0 ? Math.round((spotSurgeCells / routableCellsCount) * 100) : 0;

  const afterPreviewServices = previewTargetServices ?? committedServices;

  const consequenceCityShifts: ConsequenceCityShift[] = useMemo(() => {
    if (!model || !isRoadGridModel(model)) return [];
    const results: ConsequenceCityShift[] = [];
    for (const name of ['Kansas City', 'Dallas', 'Minneapolis', 'Atlanta', 'Chicago', 'Denver', 'Phoenix']) {
      const dest = model.destinations.find(d => d.kind === 'city' && d.name === name);
      if (!dest) continue;
      const evalRes = evaluateCityQuoteFloor(model, dest, afterPreviewServices, BASELINE_SEED.services, {
        asOfDay: SCENARIO_AS_OF_DAY,
        asOfIso: SCENARIO_AS_OF_ISO,
        deadlineDay,
        targetMarginPct,
      });
      if (!evalRes.winning || !evalRes.baselineWinning) continue;
      results.push({
        cityName: name,
        fromGw: evalRes.baselineWinning.gatewayPort,
        toGw: evalRes.winning.gatewayPort,
        deltaUsd: Math.round(evalRes.buyCostDeltaUsd ?? 0),
        flippedGateway: evalRes.flippedGateway,
        vesselVoyage: evalRes.winning.vesselVoyage,
      });
    }
    return results;
  }, [afterPreviewServices, deadlineDay, model, targetMarginPct]);

  const shockwaveCityPills = useMemo(() => {
    const gwShort = (gw: string) => (gw === 'USLAX' ? 'LA' : gw === 'USSAV' ? 'SAV' : 'NYC');
    return consequenceCityShifts
      .filter(c => c.flippedGateway || Math.abs(c.deltaUsd) >= 1)
      .slice(0, 3)
      .map(c => {
        const isBackupCharter = !c.flippedGateway && !c.vesselVoyage.includes('Fast-Track');
        return {
          name: c.cityName,
          label: c.flippedGateway
            ? `${c.cityName} · ${gwShort(c.fromGw)}→${gwShort(c.toGw)} ${c.deltaUsd >= 0 ? `+$${c.deltaUsd.toLocaleString('en-US')}` : `-$${Math.abs(c.deltaUsd).toLocaleString('en-US')}`}`
            : `${c.cityName} · ${gwShort(c.toGw)} ${isBackupCharter ? 'Charter' : 'Spot'} ${c.deltaUsd >= 0 ? `+$${c.deltaUsd.toLocaleString('en-US')}` : `-$${Math.abs(c.deltaUsd).toLocaleString('en-US')}`}`,
        };
      });
  }, [consequenceCityShifts]);

  const salesCityBadges = useMemo(() => {
    const badges: Record<string, CityChipBadge> = {};
    if (!model || !isRoadGridModel(model)) return badges;
    for (const name of FEATURED_WATERSHED_CITIES) {
      const dest = model.destinations.find(d => d.kind === 'city' && d.name === name);
      if (!dest) continue;
      const evalRes = evaluateCityQuoteFloor(model, dest, afterPreviewServices, BASELINE_SEED.services, {
        asOfDay: SCENARIO_AS_OF_DAY,
        asOfIso: SCENARIO_AS_OF_ISO,
        deadlineDay,
        targetMarginPct,
      });
      if (!evalRes.winning || !evalRes.baselineWinning) continue;
      badges[name] = {
        flippedGateway: evalRes.flippedGateway,
        deltaUsd: Math.round(evalRes.buyCostDeltaUsd ?? 0),
      };
    }
    return badges;
  }, [afterPreviewServices, deadlineDay, model, targetMarginPct]);

  const primaryImpactedCity =
    consequenceCityShifts.find(c => c.flippedGateway || Math.abs(c.deltaUsd) >= 1)?.cityName ??
    'Kansas City';

  const activeConsequenceBrief: ConsequenceBrief | null = useMemo(() => {
    if (!activeSolverPlan) return null;
    const label = activeProposedPlan
      ? `${activeProposedPlan.label} (Proposed)`
      : selectedPlan === 'A'
        ? 'Plan A (Max Short-Term Profit)'
        : 'Plan B (Protect Key Client)';
    return buildConsequenceBrief({
      label,
      plan: activeSolverPlan,
      referencePnl: activeProposedPlan ? (activeWhatIfResult?.referencePnl ?? null) : parsedDecision.referencePnl,
      strategyAPlan: parsedDecision.strategyA,
      projectedServices: afterPreviewServices,
      orders: activeOrders,
      customers: activeCustomers,
      operationalLevers: activeProposedPlan ? activeWhatIfResult?.operationalLevers : undefined,
      cityShifts: consequenceCityShifts,
      isCompounding: hasPostCommitState,
    });
  }, [
    activeCustomers,
    activeOrders,
    activeProposedPlan,
    activeSolverPlan,
    activeWhatIfResult?.operationalLevers,
    activeWhatIfResult?.referencePnl,
    afterPreviewServices,
    consequenceCityShifts,
    hasPostCommitState,
    parsedDecision.referencePnl,
    parsedDecision.strategyA,
    selectedPlan,
  ]);

  const openSalesDesk = useCallback(
    (focusCity?: string) => {
      setPersona('sales');
      setInspectorOpen(true);
      const target = focusCity ?? (selection?.kind === 'city' ? selection.name : primaryImpactedCity);
      if (model) {
        const match =
          model.destinations.find(d => d.kind === 'city' && d.name === target) ??
          model.destinations.find(d => d.kind === 'city' && d.name === 'Kansas City');
        if (match) setSelection(match);
      }
    },
    [model, primaryImpactedCity, selection],
  );

  const shockwaveSummaryText = useMemo(() => {
    if (!canCompareBeforeAfter) return null;
    if (flippedCells > 0 && spotSurgeCells > 0) {
      return `${flippedPct}% of U.S. markets flipped ports and ${spotPct}% of West markets jumped +$${spotMinDeltaUsd.toLocaleString('en-US')} for new Sales quotes.`;
    }
    if (flippedCells > 0) {
      return `${flippedPct}% of U.S. markets flipped best port for new Sales quotes.`;
    }
    if (spotSurgeCells > 0) {
      return `${spotPct}% of West markets jumped +$${spotMinDeltaUsd.toLocaleString('en-US')} for new Sales quotes.`;
    }
    return 'Existing contract ports still cover new Sales quotes with $0 frontier shift.';
  }, [canCompareBeforeAfter, flippedCells, flippedPct, spotMinDeltaUsd, spotPct, spotSurgeCells]);

  const handleRunSalesAip = useCallback(
    async (promptOverride?: string) => {
      const prompt = (promptOverride ?? salesPrompt).trim();
      if (!prompt) return;
      setBusyStep('whatif');
      setActionError(null);
      setSalesPrompt('');
      try {
        const rawBaseDisruption =
          isCommittedDecision || isActivePresetCommitted
            ? null
            : (stagedDisruption ??
              (aipAnalysis?.serviceId && aipAnalysis.capacityDeltaFeu !== null
                ? { serviceId: aipAnalysis.serviceId, capacityDeltaFeu: aipAnalysis.capacityDeltaFeu }
                : activePreset?.id === 'infeasible'
                  ? { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 }
                  : activePreset?.id === 'routine'
                    ? { serviceId: 'SVC-NYC-01', capacityDeltaFeu: -1 }
                    : activePreset?.id === 'savannah-wave2'
                      ? { serviceId: 'SVC-SAV-01', capacityDeltaFeu: -4 }
                      : { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 }));
        const baseDisruption = clampDisruptionToServices(rawBaseDisruption, committedServices);

        const scenarioContextJson = buildScenarioContextJson({
          disruption: baseDisruption,
          presetLabel: activePreset?.label,
          rawNoticeText: noticeText,
          services: committedServices,
          orders: activeOrders,
          customers: activeCustomers,
          strategyA: parsedDecision.strategyA,
          strategyB: parsedDecision.strategyB,
          isInfeasibleContext:
            activePreset?.id === 'infeasible' ||
            Boolean(aipAnalysis?.flags.includes('INFEASIBLE_URGENT_CAPACITY')),
        });
        const conversationHistory = serializeConversationHistory(salesTurns);
        const cityLabel = selection?.name ?? 'Kansas City';
        const salesFramedMessage = `[SALES DESK · Commercial Rep quoting a NEW 40ft container to ${cityLabel}]: ${prompt}`;

        const aip = await runLiveAipBrainstorm(auth, {
          userMessage: salesFramedMessage,
          conversationHistory,
          scenarioContextJson,
        });

        let solvedResult: WhatIfResult | null = null;
        if (aip.shouldSolve) {
          const patched = applyAiSolverPatch({
            prompt,
            patch: aip.solverPatch,
            protectStrategic: aip.protectStrategic,
            chips: aip.chips,
            externalActions: aip.externalActions,
            orders: activeOrders,
            customers: activeCustomers,
            services: committedServices,
            disruption: baseDisruption,
          });
          const payload = buildWhatIfSolverPayload(
            patched,
            activeState,
            SCENARIO_AS_OF_DAY,
            SCENARIO_AS_OF_ISO,
          );
          const { raw, latencyMs } = await runLiveSolverQuery(client, payload);
          const preferred = patched.protectStrategic ? raw.strategyB : raw.strategyA;
          const usedFallbackStrategyA =
            patched.protectStrategic &&
            preferred.solverStatus !== 'OPTIMAL' &&
            raw.strategyA.solverStatus === 'OPTIMAL';
          const chosenPlan = usedFallbackStrategyA ? raw.strategyA : preferred;
          const normalized = normalizeShadowSolverOutcome(
            chosenPlan,
            patched.modifiedServices,
            patched.disruption,
            patched.shadowServices,
          );
          solvedResult = {
            prompt,
            patchSummary: aip.patchSummary || prompt,
            chips: patched.chips,
            operationalLevers: patched.operationalLevers,
            plan: normalized.plan,
            referencePnl: raw.reference.pnl ?? null,
            projectedServices: normalized.projectedServices,
            orderDeadlineOverrides: patched.orderDeadlineOverrides,
            scipyVersion: raw.scipyVersion,
            solveMs: raw.totalFnMs,
            latencyMs,
            usedFallbackStrategyA,
          };
        }

        const turnId = `sales-turn-${Date.now()}`;
        const newTurn: BrainstormTurn = {
          id: turnId,
          userMessage: prompt,
          aipReply: aip.assistantReply,
          aipLatencyMs: aip.latencyMs,
          patchSummary: aip.patchSummary,
          solverPatch: aip.solverPatch,
          chips: solvedResult?.chips ?? aip.chips,
          externalActions: solvedResult?.operationalLevers ?? aip.externalActions,
          followUpSuggestions: aip.followUpSuggestions,
          result: solvedResult,
        };
        setSalesTurns(prev => [...prev, newTurn]);

        if (solvedResult && solvedResult.plan.pnl) {
          setLastTimingNote(
            `Sales AIP ${(aip.latencyMs / 1000).toFixed(1)}s · HiGHS ${solvedResult.latencyMs} ms`,
          );
          setToast(
            `Sales AIP + Foundry HiGHS modeled the quote option (${solvedResult.latencyMs} ms). Confirm below to create Plan C${proposedPlans.length + 1}.`,
          );
        } else {
          setLastTimingNote(`Sales AIP ${(aip.latencyMs / 1000).toFixed(1)}s`);
        }
      } catch (error) {
        setActionError(describeFoundryError(error));
      } finally {
        setBusyStep(null);
      }
    },
    [
      activeCustomers,
      activeOrders,
      activePreset?.id,
      activePreset?.label,
      activeState,
      aipAnalysis?.capacityDeltaFeu,
      aipAnalysis?.flags,
      aipAnalysis?.serviceId,
      auth,
      client,
      committedServices,
      isActivePresetCommitted,
      isCommittedDecision,
      noticeText,
      parsedDecision.strategyA,
      parsedDecision.strategyB,
      proposedPlans.length,
      salesPrompt,
      salesTurns,
      selection?.name,
      stagedDisruption,
    ],
  );

  const handleSendClarificationToOps = useCallback(
    (clarification: SalesClarification) => {
      const decId = clarification.decisionId ?? stagedDecision?.decisionId ?? null;
      setSalesClarification(clarification);
      if (clarification.verdict === 'rejected') {
        const rejectedId = clarification.rejectedPlan ?? selectedPlan;
        setPlanHandshakes(prev =>
          setPlanHandshake(prev, {
            planId: rejectedId,
            decisionId: decId,
            verdict: 'rejected',
            cityName: clarification.cityName,
            justification: clarification.userMessage,
            tribalNote: clarification.tribalNote,
            updatedAtLabel: clarification.sentAtLabel,
          }),
        );
        setToast(
          `Sales Desk disagreed with Plan ${rejectedId} — Foundry Commit stays locked. Review justification in Ocean Ops.`,
        );
        return;
      }

      // Approved or counter-proposed plan
      const approvedId = clarification.recommendedStrategy;
      setPlanHandshakes(prev => {
        let next = setPlanHandshake(prev, {
          planId: approvedId,
          decisionId: decId,
          verdict: 'approved',
          cityName: clarification.cityName,
          justification: clarification.userMessage,
          tribalNote: clarification.tribalNote,
          updatedAtLabel: clarification.sentAtLabel,
        });
        if (clarification.rejectedPlan && clarification.rejectedPlan !== approvedId) {
          next = setPlanHandshake(next, {
            planId: clarification.rejectedPlan,
            decisionId: decId,
            verdict: 'rejected',
            cityName: clarification.cityName,
            justification: `Sales Desk counter-proposed Plan ${approvedId}: ${clarification.userMessage}`,
            tribalNote: clarification.tribalNote,
            updatedAtLabel: clarification.sentAtLabel,
          });
        }
        return next;
      });
      setOverrideNote(clarification.tribalNote);
      setSelectedPlan(approvedId);
      const matchedProposed = proposedPlans.find(p => p.id === approvedId);
      setActiveTurnId(matchedProposed?.turnId ?? null);
      setCompareMode('after');
      setShowShockwaveOverlay(true);
      setToast(
        `${clarification.decisionLabel} — only Plan ${approvedId} is unlocked in Ocean Ops.`,
      );
    },
    [proposedPlans, selectedPlan, stagedDecision?.decisionId],
  );

  const handleCommitFromSalesClarification = useCallback(
    (clarification: SalesClarification) => {
      if (clarification.verdict === 'rejected') return;
      if (clarification.recommendedStrategy !== 'A' && clarification.recommendedStrategy !== 'B') return;
      const targetStrategy: 'A' | 'B' = clarification.recommendedStrategy;
      setSelectedPlan(targetStrategy);
      void handleCommitDecision({
        strategyOverride: targetStrategy,
        noteOverride: clarification.tribalNote,
        forceApproval: true,
      });
    },
    [handleCommitDecision],
  );

  const handleApplySalesClarification = useCallback(
    (clarification: SalesClarification) => {
      setOverrideNote(clarification.tribalNote);
      if (clarification.turn?.result?.plan.pnl) {
        const solvedTurn = clarification.turn;
        setBrainstormTurns(prev =>
          prev.some(t => t.id === solvedTurn.id) ? prev : [...prev, solvedTurn],
        );
        const created = handleCreateProposedPlan(solvedTurn, 'sales');
        setToast(
          `Loaded Sales Desk's verified ${created?.label ?? 'Proposed Plan'} into Ocean Ops & attached note to Foundry Commit.`,
        );
      } else {
        void handleRunWhatIf(clarification.recommendedPrompt);
      }
    },
    [handleCreateProposedPlan, handleRunWhatIf],
  );

  const salesCustomerAccounts: SalesCustomerAccount[] = useMemo(() => {
    if (!model || !isRoadGridModel(model)) return [];
    const accounts: SalesCustomerAccount[] = activeCustomers.map(customer => {
      const custOrderViews = orderViews.filter(v => v.order.customerId === customer.customerId);
      const markets = Array.from(new Set(custOrderViews.map(v => v.order.destCity).filter(Boolean)));
      const primaryCity =
        customer.customerId === 'MIDWEST-APPAREL'
          ? 'Kansas City'
          : markets[0] ?? 'Kansas City';
      const dest = model.destinations.find(d => d.kind === 'city' && d.name === primaryCity);
      let quoteDeltaUsd: number | null = null;
      let flippedGateway = false;
      if (dest) {
        const evalRes = evaluateCityQuoteFloor(model, dest, afterPreviewServices, BASELINE_SEED.services, {
          asOfDay: SCENARIO_AS_OF_DAY,
          asOfIso: SCENARIO_AS_OF_ISO,
          deadlineDay,
          targetMarginPct,
        });
        if (evalRes.winning && evalRes.baselineWinning) {
          quoteDeltaUsd = Math.round(evalRes.buyCostDeltaUsd ?? 0);
          flippedGateway = evalRes.flippedGateway;
        }
      }
      return {
        customerId: customer.customerId,
        name: customer.name,
        tier: customer.tier,
        strategicProtectFlag: customer.strategicProtectFlag,
        commercialNote: customer.commercialNote,
        primaryCity,
        markets,
        bookedOrdersCount: custOrderViews.length,
        bookedFeu: custOrderViews.reduce((sum, v) => sum + v.order.feuCount, 0),
        lateCount: custOrderViews.filter(v => v.late).length,
        movedCount: custOrderViews.filter(v => v.moved).length,
        quoteDeltaUsd,
        flippedGateway,
      };
    });
    return accounts.sort((a, b) => {
      if (a.strategicProtectFlag !== b.strategicProtectFlag) return a.strategicProtectFlag ? -1 : 1;
      if (a.lateCount !== b.lateCount) return b.lateCount - a.lateCount;
      return b.bookedFeu - a.bookedFeu;
    });
  }, [activeCustomers, afterPreviewServices, deadlineDay, model, orderViews, targetMarginPct]);

  const requiresSalesSignOff = useMemo(() => {
    if (!stagedDecision || isCommittedDecision) return false;
    const chosenPlan = selectedPlan === 'A' ? parsedDecision.strategyA : parsedDecision.strategyB;
    const loss =
      parsedDecision.referencePnl && chosenPlan?.pnl
        ? Math.max(0, parsedDecision.referencePnl.contributionUsd - chosenPlan.pnl.contributionUsd)
        : 0;
    const incrSpend =
      parsedDecision.referencePnl && chosenPlan?.pnl
        ? Math.max(0, chosenPlan.pnl.cashOutlayUsd - parsedDecision.referencePnl.cashOutlayUsd)
        : 0;
    const hasRisk = Boolean(
      stagedDecision.commercialRiskRationale || (chosenPlan?.lateStrategicOrderIds?.length ?? 0) > 0,
    );
    const policyTriggered =
      loss > activeState.maxAutoLossUsd ||
      incrSpend + activeState.cumulativeSpendUsd > activeState.maxAutoSpendUsd ||
      hasRisk;
    return policyTriggered || flippedCells > 0 || spotSurgeCells > 0;
  }, [
    activeState.cumulativeSpendUsd,
    activeState.maxAutoLossUsd,
    activeState.maxAutoSpendUsd,
    flippedCells,
    isCommittedDecision,
    parsedDecision.referencePnl,
    parsedDecision.strategyA,
    parsedDecision.strategyB,
    selectedPlan,
    spotSurgeCells,
    stagedDecision,
  ]);

  const commitUnlock = useMemo(
    () =>
      isPlanCommitUnlocked({
        decisionId: stagedDecision?.decisionId,
        planId: selectedPlan,
        requiresSalesSignOff,
        handshakes: planHandshakes,
      }),
    [planHandshakes, requiresSalesSignOff, selectedPlan, stagedDecision?.decisionId],
  );

  const salesSignOffSatisfied = Boolean(
    stagedDecision && requiresSalesSignOff && commitUnlock.allowed,
  );

  const handleSendPlanToSales = useCallback(
    (plan: string) => {
      const decId = stagedDecision?.decisionId ?? null;
      if (!decId && !proposedPlans.some(p => p.id === plan)) return;
      setSelectedPlan(plan);
      const matchedProposed = proposedPlans.find(p => p.id === plan);
      setActiveTurnId(matchedProposed?.turnId ?? null);
      setCompareMode('after');
      setShowShockwaveOverlay(true);
      setPlanHandshakes(prev =>
        setPlanHandshake(prev, {
          planId: plan,
          decisionId: decId,
          verdict: 'pending',
          cityName: primaryImpactedCity,
          justification: '',
          tribalNote: '',
          updatedAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }),
      );
      setOpsProposalForSales({
        decisionId: decId ?? 'proposed',
        plan,
        revision: activeState.revision,
        flippedPct,
        spotPct,
        profitSacrificedUsd: parsedDecision.marginSacrificedUsd,
        sentAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      setSelectedSalesCustomerId('MIDWEST-APPAREL');
      openSalesDesk(primaryImpactedCity);
      setToast(
        `Sent Plan ${plan} to Sales Desk — awaiting explicit Approve or Disagree before Commit.`,
      );
    },
    [
      activeState.revision,
      flippedPct,
      openSalesDesk,
      parsedDecision.marginSacrificedUsd,
      primaryImpactedCity,
      proposedPlans,
      spotPct,
      stagedDecision,
    ],
  );

  const mapStateBadge = canCompareBeforeAfter
    ? compareMode === 'before'
      ? 'BEFORE · BASELINE'
      : isPreviewMode
        ? `AFTER · PLAN ${selectedPlan}`
        : 'AFTER · COMMITTED'
    : 'LIVE BASELINE';

  const routeLineLabel = useMemo(() => {
    if (persona === 'ops' && selectedOrderView) {
      const shipLabel =
        PLAIN_SERVICE_LABEL[selectedOrderView.activeServiceId] ??
        (selectedOrderView.activeServiceId.match(/^SVC-CHARTER-([A-Z0-9]+)$/i)
          ? `Charter ${selectedOrderView.activeServiceId.replace(/^SVC-CHARTER-/i, '').toUpperCase()}`
          : selectedOrderView.activeServiceId);
      return `Route line: Booked ${selectedOrderView.order.orderId} (${shipLabel})`;
    }
    const gwLabel = quoteFloor?.winning
      ? quoteFloor.winning.gatewayPort === 'USLAX'
        ? 'LA / LB'
        : quoteFloor.winning.gatewayPort === 'USSAV'
          ? 'Savannah'
          : 'NY / NJ'
      : null;
    return `Route line: Next Quote · ${effectiveMapSelection?.name ?? 'U.S.'}${gwLabel ? ` (${gwLabel})` : ''}`;
  }, [effectiveMapSelection?.name, persona, quoteFloor?.winning, selectedOrderView]);

  if (!model || !effectiveMapSelection) {
    return (
      <div className="af-loading">
        <div className="af-loading-brand">COST FRONTIER OS</div>
        {surfaceError ? (
          <>
            <p>{surfaceError}</p>
            <button className="af-primary-button" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <LoaderCircle className="af-spin" size={25} />
            <p>Loading 400 × 240 U.S. pricing frontier…</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div ref={appRef} className={`af-app cf-os-app ${persona === 'sales' ? 'is-sales-mode' : 'is-ops-mode'}`}>
      <div className="af-map-host">
        <AtlasMap
          operationsMode
          persona={persona}
          allowFreeMapClick={persona === 'sales'}
          mapStateBadge={mapStateBadge}
          routeLineLabel={routeLineLabel}
          showShockwaveOverlay={showShockwaveOverlay && compareMode === 'after' && canCompareBeforeAfter}
          onToggleShockwaveOverlay={
            canCompareBeforeAfter && compareMode === 'after'
              ? () => setShowShockwaveOverlay(prev => !prev)
              : undefined
          }
          surface={surface}
          model={model}
          scenario={mapScenario}
          selection={effectiveMapSelection}
          selectedGateway={effectiveSelectedGateway}
          onSelect={dest => {
            if (persona === 'ops') {
              const matchedOrder = orderViews.find(v => v.order.destCity === dest.name);
              if (matchedOrder) {
                setSelectedOrderId(matchedOrder.order.orderId);
                setSelection(dest);
                setInspectorOpen(true);
              }
              return;
            }
            setSelection(dest);
            setInspectorOpen(true);
          }}
          onGatewaySelect={gwId => {
            const gw = model.gateways.find(g => g.id === gwId);
            if (persona === 'ops') {
              const code: GatewayCode = gw?.name.includes('Los Angeles')
                ? 'USLAX'
                : gw?.name.includes('Savannah')
                  ? 'USSAV'
                  : 'USNYC';
              const matchedOrder = orderViews.find(v => v.activeGateway === code);
              if (matchedOrder) selectOrderById(matchedOrder.order.orderId);
              return;
            }
            const targetCity = gw?.name.includes('Los Angeles')
              ? 'Denver'
              : gw?.name.includes('Savannah')
                ? 'Kansas City'
                : 'Minneapolis';
            selectCityByName(targetCity);
          }}
          view={view}
          showBudget={false}
          cameraRequest={cameraRequest}
          warehouses={[]}
          showWarehouses={false}
          selectedWarehouseId={null}
          onWarehouseSelect={() => {}}
          roadRoutes={model.roadRoutes ?? []}
          routeOptions={mapRouteOptions}
        />
      </div>

      {/* TOP OPERATIONS HEADER BAR */}
      <header ref={topbarRef} className="cf-topbar" aria-label="Cost Frontier OS status bar">
        <div className="cf-topbar-left">
          <div className="cf-brand-pill">
            <Ship size={16} />
            <div>
              <strong>COST FRONTIER OS</strong>
              <span>Ocean Ops ↔ Sales Desk · Live Foundry</span>
            </div>
          </div>

          <div className="cf-persona-switch" role="group" aria-label="Operating persona">
            <button
              type="button"
              className={`${persona === 'ops' ? 'is-active' : ''} ${salesClarification && !salesClarification.committedRevision && persona === 'sales' ? 'has-ripple' : ''}`}
              onClick={() => {
                setPersona('ops');
                setInspectorOpen(true);
              }}
              title="Ocean Ops — recover predetermined booked customer orders"
            >
              <Briefcase size={12} /> Ocean Ops
              {salesClarification && !salesClarification.committedRevision && persona === 'sales' && (
                <i className="cf-ripple-dot" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className={`${persona === 'sales' ? 'is-active' : ''} ${canCompareBeforeAfter && persona === 'ops' ? 'has-ripple' : ''}`}
              onClick={() => openSalesDesk()}
              title="Sales Desk — price a new container against live ship capacity"
            >
              <Tag size={12} /> Sales Desk
              {canCompareBeforeAfter && persona === 'ops' && <i className="cf-ripple-dot" aria-hidden="true" />}
            </button>
          </div>

          {isSignedIn && liveSnapshot ? (
            <div
              className="cf-live-pill"
              title={`Live Foundry Ontology · Extra Spend ${usdWhole(activeState.cumulativeSpendUsd)}`}
            >
              <span className="cf-live-dot" />
              <span>
                <b>Live Foundry</b>
              </span>
              <button
                type="button"
                className="cf-inline-icon"
                onClick={() => void refreshLiveState()}
                disabled={loadingLive}
                title="Refresh live Foundry Ontology state"
                aria-label="Refresh live Foundry state"
              >
                <RefreshCw size={13} className={loadingLive ? 'af-spin' : ''} />
              </button>
            </div>
          ) : (
            <button type="button" className="cf-signin-pill" onClick={() => void handleSignIn()}>
              <LogIn size={14} />
              {isLocalhost ? 'Sign in to Foundry' : 'Switch to localhost:5173'}
            </button>
          )}
        </div>

        {/* LIVE 5-SAILING CAPACITY STRIP (PLAIN ENGLISH) */}
        <div className="cf-capacity-strip" aria-label="Live ship container capacities">
          {displayedServices.map(service => {
            const rem = Math.max(0, service.totalCapacityFeu - service.allocatedFeu);
            const isSoldOut = rem === 0;
            const isSpot = service.serviceType === 'SPOT_OFFER';
            return (
              <div
                key={service.serviceId}
                className={`cf-cap-pill ${isSoldOut ? 'is-soldout' : ''} ${isSpot ? 'is-spot' : ''}`}
                title={`${service.vesselVoyage} (${service.serviceId}) · $${service.oceanBuyRatePerFeu}/container · Available Day ${service.cargoAvailableDay}`}
              >
                <span className="cf-cap-id">
                  {PLAIN_SERVICE_LABEL[service.serviceId] ??
                    (service.serviceId.match(/^SVC-CHARTER-([A-Z0-9]+)$/i)
                      ? `Charter ${service.serviceId.replace(/^SVC-CHARTER-/i, '').toUpperCase()}`
                      : service.serviceId)}
                </span>
                <span className="cf-cap-val">
                  {service.allocatedFeu}/{service.totalCapacityFeu}
                </span>
                <span className="cf-cap-rem">
                  {service.status === 'CLOSED' ? 'CLOSED' : isSoldOut ? 'SOLD OUT' : `${rem} open`}
                </span>
              </div>
            );
          })}
        </div>

        <div className="cf-topbar-right">
          <button
            type="button"
            className="cf-tool-btn"
            onClick={() => setShowGlossary(true)}
            title="Plain-English guide to freight & system terms"
          >
            <BookOpen size={14} /> Guide
          </button>

          <button
            type="button"
            className="cf-tool-btn"
            onClick={() => setShowAuditModal(true)}
            title="Inspect live Audit log & 16-order book"
          >
            <History size={14} /> Audit ({activeAudits.length})
          </button>

          <button
            type="button"
            className="cf-tool-btn is-reset"
            disabled={!isSignedIn || busyStep !== null}
            onClick={() => void handleResetEpoch()}
            title="Restore clean baseline epoch in Foundry"
          >
            {busyStep === 'reset' ? <LoaderCircle size={14} className="af-spin" /> : <RotateCcw size={14} />}
            Reset
          </button>
        </div>
      </header>

      {/* SHOCKWAVE BEFORE / AFTER / FLIPPED-ZONE COMPARE BAR (NO RESET NEEDED!) */}
      {canCompareBeforeAfter && (
        <div className={`cf-shockwave-dock ${isPreviewMode ? 'is-preview' : 'is-committed'}`} role="region" aria-label="Economic shockwave comparison">
          <div className="cf-shockwave-top">
            <span className="cf-shockwave-badge">
              {isPreviewMode ? <Eye size={13} /> : <Zap size={13} />}
              {isPreviewMode ? `PREVIEW · PLAN ${selectedPlan}` : 'COMMITTED · LIVE FOUNDRY'}
            </span>

            <div className="cf-compare-switch" role="group" aria-label="Compare before and after decision">
              <button
                type="button"
                className={compareMode === 'before' ? 'is-active' : ''}
                onClick={() => setCompareMode('before')}
              >
                Before
              </button>
              <button
                type="button"
                className={compareMode === 'after' ? 'is-active' : ''}
                onClick={() => setCompareMode('after')}
              >
                After
              </button>
            </div>
          </div>

          <div className="cf-shockwave-detail">
            {compareMode === 'before' ? (
              <span>
                Showing <b>undisturbed baseline (Before)</b> prior to this disruption. Click <b>After</b> to see the shift.
              </span>
            ) : flippedCells > 0 || spotSurgeCells > 0 ? (
              <>
                <span>
                  {flippedCells > 0 ? (
                    <>
                      <b>{flippedPct}% of U.S. markets</b> flipped ports
                      {savToNycCells > 0 && laToEastCells > 0
                        ? ' (LA → East Coast & Savannah → NY/NJ)'
                        : savToNycCells > 0
                          ? ' (Savannah → NY/NJ)'
                          : ' (LA → East Coast)'}
                    </>
                  ) : null}
                  {flippedCells > 0 && spotSurgeCells > 0 ? ' · ' : ''}
                  {spotSurgeCells > 0 ? (
                    <>
                      <b>{spotPct}% of West markets</b> jumped{' '}
                      <b>+${spotMinDeltaUsd.toLocaleString('en-US')}</b> onto Spot/Charter
                    </>
                  ) : null}
                </span>
                {shockwaveCityPills.length > 0 && (
                  <div className="cf-shockwave-cities">
                    {shockwaveCityPills.map(pill => {
                      const isActivePill = effectiveMapSelection.name === pill.name;
                      return (
                        <button
                          key={pill.name}
                          type="button"
                          className={isActivePill ? 'is-active' : ''}
                          onClick={() =>
                            persona === 'ops'
                              ? focusOpsShipmentForCity(pill.name)
                              : openSalesDesk(pill.name)
                          }
                          title={
                            persona === 'ops'
                              ? `Focus booked shipment to ${pill.name} in Ocean Ops`
                              : `Inspect ${pill.name} quote floor in Sales Desk`
                          }
                        >
                          {pill.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <span>
                No U.S. port-frontier shockwave under this plan — existing contract ports still cover next-container quotes.
              </span>
            )}
          </div>
        </div>
      )}

      {/* WORKER COMPUTE STATUS (when no shockwave dock is occupying top-center) */}
      {!canCompareBeforeAfter && (
        <div className="cf-worker-badge">
          {computing ? (
            <>
              <LoaderCircle size={13} className="af-spin" /> Recalculating 400×240 frontier…
            </>
          ) : (
            <>
              <Database size={12} /> 400×240 live U.S. pricing frontier · {computeMs ?? 0} ms
            </>
          )}
        </div>
      )}

      {/* LEFT PANEL: OCEAN OPS WORKFLOW OR COMPACT SALES DESK SYNC CONTEXT */}
      {persona === 'ops' ? (
        <DecisionCockpit
          isLive={Boolean(isSignedIn && liveSnapshot)}
          state={activeState}
          customers={activeCustomers}
          orders={activeOrders}
          services={committedServices}
          activePreset={activePreset}
          noticeText={noticeText}
          onSelectPreset={preset => {
            setActivePreset(preset);
            setNoticeText(preset.text);
            setAipAnalysis(null);
            const committedEntry = inboxStatusByPresetId[preset.id];
            const restoredDecision =
              committedEntry?.status === 'committed' && committedEntry.decisionId && liveSnapshot
                ? liveSnapshot.decisions.find(d => d.decisionId === committedEntry.decisionId) ?? null
                : null;
            const restoredDisruption =
              restoredDecision && liveSnapshot
                ? liveSnapshot.disruptions.find(d => d.disruptionId === restoredDecision.disruptionId)
                : undefined;
            setStagedDecision(restoredDecision);
            setStagedDisruption(
              restoredDisruption
                ? {
                    serviceId: restoredDisruption.extractedServiceId,
                    capacityDeltaFeu: restoredDisruption.capacityDeltaFeu,
                  }
                : null,
            );
            setProposedPlans([]);
            setBrainstormTurns([]);
            setActiveTurnId(null);
            setWhatIfPrompt('');
            setOverrideNote('');
            setSalesTurns([]);
            setSalesPrompt('');
            setSalesClarification(null);
            setPlanHandshakes({});
            setOpsProposalForSales(null);
            setSelectedPlan(
              restoredDecision
                ? restoredDecision.selectedStrategy === 'A'
                  ? 'A'
                  : 'B'
                : 'B',
            );
            setSelectedOrderId(
              preset.id === 'routine'
                ? 'CF-015'
                : preset.id === 'savannah-wave2'
                  ? activeOrders.find(o => o.assignedServiceId === 'SVC-SAV-01')?.orderId ?? 'CF-009'
                  : 'CF-003',
            );
            setCompareMode('after');
            setActionError(null);
          }}
          onNoticeTextChange={value => {
            setNoticeText(value);
            setAipAnalysis(null);
            if (stagedDecision && stagedDecision.executionStatus !== 'COMMITTED') {
              setStagedDecision(null);
              setStagedDisruption(null);
            }
            setActionError(null);
          }}
          aipAnalysis={aipAnalysis}
          stagedDecision={stagedDecision}
          disruptionSummary={stagedDisruption}
          selectedPlan={selectedPlan}
          onSelectPlan={plan => {
            setSelectedPlan(plan);
            const matchedProposed = proposedPlans.find(p => p.id === plan);
            setActiveTurnId(matchedProposed?.turnId ?? null);
            setCompareMode('after');
            setShowShockwaveOverlay(true);
          }}
          proposedPlans={proposedPlans}
          activeProposedPlan={activeProposedPlan}
          onCreateProposedPlan={turn => {
            handleCreateProposedPlan(turn, 'ops');
          }}
          whatIfPrompt={whatIfPrompt}
          onWhatIfPromptChange={setWhatIfPrompt}
          whatIfResult={activeWhatIfResult}
          brainstormTurns={brainstormTurns}
          activeTurnId={activeTurnId}
          onSelectBrainstormTurn={turn => {
            const linked = proposedPlans.find(p => p.turnId === turn.id);
            if (linked) {
              setSelectedPlan(linked.id);
              setActiveTurnId(linked.turnId);
              setCompareMode('after');
              setShowShockwaveOverlay(true);
            }
          }}
          onClearBrainstorm={() => {
            setBrainstormTurns([]);
            setActiveTurnId(null);
          }}
          onRunWhatIf={promptOverride => void handleRunWhatIf(promptOverride)}
          approvalGranted={approvalGranted}
          onApprovalChange={setApprovalGranted}
          overrideReason={overrideReason}
          onOverrideReasonChange={setOverrideReason}
          overrideNote={overrideNote}
          onOverrideNoteChange={setOverrideNote}
          cityShifts={consequenceCityShifts}
          busyStep={busyStep}
          actionError={actionError}
          lastTimingNote={lastTimingNote}
          onAnalyzeAip={() => void handleAnalyzeAip()}
          onStageDecision={() => void handleStageDecision()}
          onCommitDecision={() => void handleCommitDecision()}
          onQuickCommitStrategy={strategy => void handleCommitDecision({ strategyOverride: strategy, forceApproval: true })}
          onSignIn={() => void handleSignIn()}
          onOpenSalesDesk={() => openSalesDesk()}
          salesClarification={salesClarification}
          onApplySalesClarification={handleApplySalesClarification}
          onCommitFromSalesClarification={handleCommitFromSalesClarification}
          onDismissSalesClarification={() => setSalesClarification(null)}
          inboxStatusByPresetId={inboxStatusByPresetId}
          hasPostCommitState={hasPostCommitState}
          committedWaveCount={committedWaveCount}
          requiresSalesSignOff={requiresSalesSignOff}
          salesSignOffSatisfied={salesSignOffSatisfied}
          planHandshakes={planHandshakes}
          approvedOtherPlanId={commitUnlock.approvedOtherPlanId}
          selectedPlanHandshake={commitUnlock.record}
          onSendPlanToSales={handleSendPlanToSales}
        />
      ) : (
        <SalesAdvisorPanel
          isLive={Boolean(isSignedIn && liveSnapshot)}
          state={activeState}
          isPreviewMode={isPreviewMode && compareMode === 'after'}
          isCommitted={isCommittedDecision || hasPostCommitState}
          selectedPlan={selectedPlan}
          onSelectPlan={plan => {
            setSelectedPlan(plan);
            const matchedProposed = proposedPlans.find(p => p.id === plan);
            setActiveTurnId(matchedProposed?.turnId ?? null);
            setCompareMode('after');
            setShowShockwaveOverlay(true);
          }}
          hasPlanA={Boolean(stagedDecision && !isCommittedDecision && parsedDecision.strategyA?.pnl)}
          hasPlanB={Boolean(stagedDecision && !isCommittedDecision && parsedDecision.strategyB?.pnl)}
          planAProfitUsd={parsedDecision.strategyA?.pnl?.contributionUsd ?? null}
          planBProfitUsd={parsedDecision.strategyB?.pnl?.contributionUsd ?? null}
          proposedPlans={proposedPlans}
          planHandshakes={planHandshakes}
          onCreateProposedPlan={turn => {
            handleCreateProposedPlan(turn, 'sales');
          }}
          stagedDecisionId={stagedDecision?.decisionId ?? null}
          opsProposal={opsProposalForSales}
          consequenceBrief={activeConsequenceBrief}
          quoteFloor={quoteFloor}
          turns={salesTurns}
          activeTurnId={activeTurnId}
          prompt={salesPrompt}
          onPromptChange={setSalesPrompt}
          onAskAip={promptOverride => void handleRunSalesAip(promptOverride)}
          onSelectTurn={turn => {
            const linked = proposedPlans.find(p => p.turnId === turn.id);
            if (linked) {
              setSelectedPlan(linked.id);
              setActiveTurnId(linked.turnId);
              setCompareMode('after');
              setShowShockwaveOverlay(true);
            }
          }}
          onClearTurns={() => {
            setSalesTurns([]);
            setSalesClarification(null);
          }}
          busy={busyStep === 'whatif'}
          sentClarification={salesClarification}
          onSendClarificationToOps={handleSendClarificationToOps}
          onBackToOps={() => {
            setPersona('ops');
            setInspectorOpen(true);
          }}
        />
      )}

      {/* RIGHT INSPECTOR: OCEAN OPS PREDETERMINED BOOKED ORDERS OR SALES DESK QUOTE FLOOR */}
      {inspectorOpen ? (
        persona === 'ops' ? (
          <ImpactedOrdersInspector
            orderViews={orderViews}
            selectedOrderId={selectedOrderView?.order.orderId ?? selectedOrderId}
            onSelectOrder={selectOrderById}
            state={activeState}
            disruptedServiceId={activeDisruptedServiceId}
            isPreviewMode={isPreviewMode && compareMode === 'after'}
            isBeforeMode={canCompareBeforeAfter && compareMode === 'before'}
            isCommitted={isCommittedDecision || hasPostCommitState}
            previewLabel={`PLAN ${selectedPlan}`}
            canCompareBeforeAfter={canCompareBeforeAfter}
            shockwaveHeadline={shockwaveSummaryText}
            onOpenSalesDesk={() => openSalesDesk()}
            onClose={() => setInspectorOpen(false)}
          />
        ) : (
          <QuoteFloorInspector
            quoteFloor={quoteFloor}
            state={activeState}
            isLive={Boolean(isSignedIn && liveSnapshot)}
            isPreviewMode={isPreviewMode && compareMode === 'after'}
            isBeforeMode={canCompareBeforeAfter && compareMode === 'before'}
            canCompareBeforeAfter={canCompareBeforeAfter}
            previewLabel={`PLAN ${selectedPlan}`}
            targetMarginPct={targetMarginPct}
            cityBadges={salesCityBadges}
            customerAccounts={salesCustomerAccounts}
            selectedCustomerId={selectedSalesCustomerId}
            onSelectCustomer={account => {
              setSelectedSalesCustomerId(account.customerId);
              selectCityByName(account.primaryCity);
            }}
            primaryImpactedCity={primaryImpactedCity}
            onTargetMarginChange={setTargetMarginPct}
            onSelectCityName={cityName => {
              const matchedCust = salesCustomerAccounts.find(c => c.primaryCity === cityName);
              setSelectedSalesCustomerId(matchedCust?.customerId ?? null);
              selectCityByName(cityName);
            }}
            onClose={() => setInspectorOpen(false)}
          />
        )
      ) : (
        <button
          type="button"
          className="cf-reopen-inspector"
          onClick={() => setInspectorOpen(true)}
        >
          {persona === 'ops'
            ? `Inspect Booked Orders (${orderViews.length})`
            : `Inspect ${effectiveMapSelection.name} Quote Floor`}
        </button>
      )}

      {/* AUDIT & 16-ORDER BOOK MODAL */}
      {showAuditModal && (
        <AuditDrawer
          state={activeState}
          auditEvents={activeAudits}
          decisions={liveSnapshot?.decisions ?? []}
          orders={activeOrders}
          customers={activeCustomers}
          onClose={() => setShowAuditModal(false)}
        />
      )}

      {/* PLAIN-ENGLISH GLOSSARY MODAL */}
      {showGlossary && <GlossaryModal onClose={() => setShowGlossary(false)} />}

      {/* TOAST */}
      {toast && (
        <div className="cf-toast" role="status">
          <Check size={15} />
          <span>{toast}</span>
          <button type="button" className="af-icon-button" onClick={() => setToast(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
