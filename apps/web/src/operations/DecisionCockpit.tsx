import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Cpu,
  Edit3,
  Eye,
  FileWarning,
  LoaderCircle,
  Lock,
  Mail,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  getPlanHandshake,
  type PlanHandshakeMap,
  type PlanHandshakeRecord,
} from './handshake';
import type { SalesClarification } from './SalesAdvisorPanel';
import {
  NOTICE_PRESETS,
  type AipNoticeAnalysis,
  type NoticePreset,
  type OpCustomer,
  type OpDecision,
  type OpOrder,
  type OpService,
  type OpState,
  type SolverPlan,
  type SolverPnl,
} from './types';
import {
  WHATIF_PROMPTS_INFEASIBLE,
  WHATIF_PROMPTS_PRIMARY,
  WHATIF_PROMPTS_WAVE2,
  buildConsequenceBrief,
  projectServicesFromPlan,
  type BrainstormTurn,
  type ConsequenceCityShift,
  type ProposedPlan,
  type WhatIfResult,
} from './whatIf';

const usd = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

const usdWhole = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);

export interface ParsedDecisionPlans {
  referencePnl: SolverPnl | null;
  baseline: SolverPlan | null;
  strategyA: SolverPlan | null;
  strategyB: SolverPlan | null;
  triggerReasons: string[];
  marginSacrificedUsd: number | null;
}

export function parseDecisionPlans(decision: OpDecision | null): ParsedDecisionPlans {
  if (!decision) {
    return {
      referencePnl: null,
      baseline: null,
      strategyA: null,
      strategyB: null,
      triggerReasons: [],
      marginSacrificedUsd: null,
    };
  }
  try {
    const baseObj = JSON.parse(decision.baselineJson) as { benchmark?: SolverPlan; referencePnl?: SolverPnl };
    const strategyA = JSON.parse(decision.strategyAJson) as SolverPlan;
    const strategyB = JSON.parse(decision.strategyBJson) as SolverPlan;
    const triggerReasons = JSON.parse(decision.policyTriggerReasonsJson || '[]') as string[];
    const marginSacrificedUsd =
      strategyA?.pnl && strategyB?.pnl
        ? Math.round((strategyA.pnl.contributionUsd - strategyB.pnl.contributionUsd) * 100) / 100
        : null;
    return {
      referencePnl: baseObj.referencePnl ?? null,
      baseline: baseObj.benchmark ?? null,
      strategyA,
      strategyB,
      triggerReasons,
      marginSacrificedUsd,
    };
  } catch {
    return {
      referencePnl: null,
      baseline: null,
      strategyA: null,
      strategyB: null,
      triggerReasons: [],
      marginSacrificedUsd: null,
    };
  }
}

const FLAG_LABELS: Record<string, string> = {
  SPOT_OFFER_EXPIRED: 'Expired Spot Offer Rejected',
  UNMODELED_COMMERCIAL_RISK: '$4.2M Renewal Risk Caught',
  AMBIGUOUS_VOYAGE: 'Missing Voyage Code',
  CONFLICTING_CAPACITY: 'Conflicting Container Counts',
  CAPACITY_NOT_FOUND: 'Capacity Missing',
  INFEASIBLE_URGENT_CAPACITY: 'Not Enough Fast Ships (Infeasible)',
  REFERENCE_CAPACITY_MISMATCH: 'Baseline Capacity Mismatch',
};

const OVERRIDE_REASONS = [
  'Protect_Strategic_Renewal',
  'Executive_Commercial_Exception',
  'Contract_SLA_Preservation',
];

const PLAIN_SAILING: Record<string, string> = {
  'SVC-LAX-01': 'LA Fast',
  'SVC-LAX-02': 'LA Std',
  'SVC-LAX-SPOT-A': 'LA Spot',
  'SVC-SAV-01': 'Savannah',
  'SVC-NYC-01': 'NY/NJ',
};

function plainSailing(id: string): string {
  if (PLAIN_SAILING[id]) return PLAIN_SAILING[id];
  const charterMatch = id.match(/^SVC-CHARTER-([A-Z0-9]+)$/i);
  if (charterMatch) return `Charter ${charterMatch[1].toUpperCase()}`;
  return id;
}

function initials(name: string): string {
  const parts = name.replace(/\(.*?\)/g, '').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'OP';
}

interface Props {
  isLive: boolean;
  state: OpState;
  customers: OpCustomer[];
  orders: OpOrder[];
  services: OpService[];
  activePreset: NoticePreset | null;
  noticeText: string;
  onSelectPreset: (preset: NoticePreset) => void;
  onNoticeTextChange: (value: string) => void;
  aipAnalysis: AipNoticeAnalysis | null;
  stagedDecision: OpDecision | null;
  disruptionSummary: { serviceId: string; capacityDeltaFeu: number } | null;
  selectedPlan: string;
  onSelectPlan: (plan: string) => void;
  proposedPlans: ProposedPlan[];
  activeProposedPlan: ProposedPlan | null;
  onCreateProposedPlan: (turn: BrainstormTurn) => void;
  whatIfPrompt: string;
  onWhatIfPromptChange: (value: string) => void;
  whatIfResult: WhatIfResult | null;
  brainstormTurns: BrainstormTurn[];
  activeTurnId: string | null;
  onSelectBrainstormTurn: (turn: BrainstormTurn) => void;
  onClearBrainstorm: () => void;
  onRunWhatIf: (promptOverride?: string) => void;
  approvalGranted: boolean;
  onApprovalChange: (value: boolean) => void;
  overrideReason: string;
  onOverrideReasonChange: (value: string) => void;
  overrideNote: string;
  onOverrideNoteChange: (value: string) => void;
  cityShifts?: ConsequenceCityShift[];
  busyStep: 'aip' | 'stage' | 'commit' | 'reset' | 'whatif' | null;
  actionError: string | null;
  lastTimingNote: string | null;
  onAnalyzeAip: () => void;
  onStageDecision: () => void;
  onCommitDecision: () => void;
  onQuickCommitStrategy?: (strategy: 'A' | 'B') => void;
  onSignIn: () => void;
  onOpenSalesDesk?: () => void;
  salesClarification?: SalesClarification | null;
  onApplySalesClarification?: (clarification: SalesClarification) => void;
  onCommitFromSalesClarification?: (clarification: SalesClarification) => void;
  onDismissSalesClarification?: () => void;
  inboxStatusByPresetId?: Record<string, { status: 'committed' | 'quarantined'; revision?: number }>;
  hasPostCommitState?: boolean;
  committedWaveCount?: number;
  requiresSalesSignOff?: boolean;
  salesSignOffSatisfied?: boolean;
  planHandshakes?: PlanHandshakeMap;
  approvedOtherPlanId?: 'A' | 'B' | null;
  selectedPlanHandshake?: PlanHandshakeRecord | null;
  onSendPlanToSales?: (plan: string) => void;
}

export function DecisionCockpit({
  isLive,
  state,
  customers,
  orders,
  services,
  activePreset,
  noticeText,
  onSelectPreset,
  onNoticeTextChange,
  aipAnalysis,
  stagedDecision,
  disruptionSummary,
  selectedPlan,
  onSelectPlan,
  proposedPlans,
  activeProposedPlan,
  onCreateProposedPlan,
  whatIfPrompt,
  onWhatIfPromptChange,
  whatIfResult,
  brainstormTurns,
  activeTurnId,
  onSelectBrainstormTurn,
  onClearBrainstorm,
  onRunWhatIf,
  approvalGranted,
  onApprovalChange,
  overrideReason,
  onOverrideReasonChange,
  overrideNote,
  onOverrideNoteChange,
  cityShifts,
  busyStep,
  actionError,
  lastTimingNote,
  onAnalyzeAip,
  onStageDecision,
  onCommitDecision,
  onQuickCommitStrategy,
  onSignIn,
  onOpenSalesDesk,
  salesClarification,
  onApplySalesClarification,
  onCommitFromSalesClarification,
  onDismissSalesClarification,
  inboxStatusByPresetId,
  hasPostCommitState = false,
  committedWaveCount = 0,
  requiresSalesSignOff = false,
  salesSignOffSatisfied = false,
  planHandshakes = {},
  approvedOtherPlanId = null,
  selectedPlanHandshake = null,
  onSendPlanToSales,
}: Props) {
  const [showDiff, setShowDiff] = useState(false);
  const [editingRawEmail, setEditingRawEmail] = useState(false);
  const [step1Expanded, setStep1Expanded] = useState(true);
  const [planCEscalatedKey, setPlanCEscalatedKey] = useState<string | null>(null);
  const [dismissedTurnIds, setDismissedTurnIds] = useState<string[]>([]);
  const chatThreadRef = useRef<HTMLDivElement>(null);

  const canCollapseStep1 = Boolean(stagedDecision) || brainstormTurns.length > 0;

  useEffect(() => {
    if (stagedDecision?.decisionId || brainstormTurns.length > 0) {
      setStep1Expanded(false);
    } else {
      setStep1Expanded(true);
    }
  }, [stagedDecision?.decisionId, brainstormTurns.length]);

  useEffect(() => {
    const el = chatThreadRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [brainstormTurns.length, busyStep]);

  const parsed = useMemo(() => parseDecisionPlans(stagedDecision), [stagedDecision]);
  const customerMap = useMemo(
    () => new Map(customers.map(customer => [customer.customerId, customer])),
    [customers],
  );
  const orderMap = useMemo(
    () => new Map(orders.map(order => [order.orderId, order])),
    [orders],
  );

  const isInfeasibleContext = Boolean(
    aipAnalysis?.flags.includes('INFEASIBLE_URGENT_CAPACITY') ||
      activePreset?.id === 'infeasible' ||
      actionError?.includes('INFEASIBLE_URGENT_CAPACITY'),
  );

  const isCommitted = stagedDecision?.executionStatus === 'COMMITTED';
  const isProposedSelected = Boolean(activeProposedPlan);
  const activeCommitStrategy: 'A' | 'B' = selectedPlan === 'A' ? 'A' : 'B';
  const activeSolverPlan =
    isProposedSelected && whatIfResult
      ? whatIfResult.plan
      : selectedPlan === 'A'
        ? parsed.strategyA
        : parsed.strategyB;

  const activeProjectedServices = useMemo(() => {
    if (isProposedSelected && whatIfResult) return whatIfResult.projectedServices;
    if (isCommitted && stagedDecision?.selectedStrategy === activeCommitStrategy) return services;
    return projectServicesFromPlan(services, isCommitted ? null : disruptionSummary, activeSolverPlan);
  }, [activeCommitStrategy, activeSolverPlan, disruptionSummary, isCommitted, isProposedSelected, services, stagedDecision?.selectedStrategy, whatIfResult]);

  const consequenceBrief = useMemo(() => {
    if (!activeSolverPlan) return null;
    const label =
      activeProposedPlan
        ? `${activeProposedPlan.label} (Proposed)`
        : selectedPlan === 'A'
          ? 'Plan A (Max Short-Term Profit)'
          : 'Plan B (Protect Key Client)';
    return buildConsequenceBrief({
      label,
      plan: activeSolverPlan,
      referencePnl: isProposedSelected ? (whatIfResult?.referencePnl ?? null) : parsed.referencePnl,
      strategyAPlan: parsed.strategyA,
      projectedServices: activeProjectedServices,
      orders,
      customers,
      operationalLevers: isProposedSelected ? whatIfResult?.operationalLevers : undefined,
      cityShifts,
      isCompounding: hasPostCommitState,
    });
  }, [
    activeProjectedServices,
    activeProposedPlan,
    activeSolverPlan,
    cityShifts,
    customers,
    hasPostCommitState,
    isProposedSelected,
    orders,
    parsed.referencePnl,
    parsed.strategyA,
    selectedPlan,
    whatIfResult,
  ]);

  const activeDeterioration =
    parsed.referencePnl && (selectedPlan === 'A' ? parsed.strategyA : parsed.strategyB)?.pnl
      ? Math.max(
          0,
          Math.round(
            (parsed.referencePnl.contributionUsd -
              (selectedPlan === 'A' ? parsed.strategyA! : parsed.strategyB!).pnl!.contributionUsd) *
              100,
          ) / 100,
        )
      : 0;
  const activeIncrSpend =
    parsed.referencePnl && (selectedPlan === 'A' ? parsed.strategyA : parsed.strategyB)?.pnl
      ? Math.max(
          0,
          Math.round(
            ((selectedPlan === 'A' ? parsed.strategyA! : parsed.strategyB!).pnl!.cashOutlayUsd -
              parsed.referencePnl.cashOutlayUsd) *
              100,
          ) / 100,
        )
      : 0;
  const hasCommercialRisk = Boolean(
    stagedDecision?.commercialRiskRationale ||
      ((selectedPlan === 'A' ? parsed.strategyA : parsed.strategyB)?.lateStrategicOrderIds?.length ?? 0) > 0,
  );
  const activeRequiresApproval =
    isCommitted && stagedDecision?.selectedStrategy === activeCommitStrategy
      ? stagedDecision.policyVerdict !== 'AUTO_ELIGIBLE'
      : activeDeterioration > state.maxAutoLossUsd ||
        activeIncrSpend + state.cumulativeSpendUsd > state.maxAutoSpendUsd ||
        hasCommercialRisk;

  const isStale =
    Boolean(stagedDecision) &&
    stagedDecision?.executionStatus === 'STAGED' &&
    stagedDecision.inputRevision !== state.revision;

  const emailLines = useMemo(() => noticeText.split(/\r?\n/), [noticeText]);
  const evidenceQuotes = aipAnalysis?.evidenceQuotes ?? [];

  const classifyQuoteLine = (line: string): 'none' | 'evidence' | 'expired' => {
    const trimmed = line.trim();
    if (!trimmed || evidenceQuotes.length === 0) return 'none';
    const matched = evidenceQuotes.some(q => q.trim() === trimmed || trimmed.includes(q.trim()));
    if (!matched) return 'none';
    if (/\bspot\b/i.test(trimmed) && /\bexpir/i.test(trimmed)) return 'expired';
    return 'evidence';
  };

  const whatIfPrompts = isInfeasibleContext
    ? WHATIF_PROMPTS_INFEASIBLE
    : activePreset?.id === 'savannah-wave2'
      ? WHATIF_PROMPTS_WAVE2
      : WHATIF_PROMPTS_PRIMARY;

  return (
    <aside className="cf-cockpit" aria-label="Disruption recovery cockpit">
      <div className="cf-cockpit-header">
        <div>
          <span className="cf-eyebrow">GOVERNED OPERATIONS WORKFLOW</span>
          <h1>Email → AI Triage → Math → Shockwave</h1>
        </div>
        {lastTimingNote && <span className="cf-timing-chip">{lastTimingNote}</span>}
      </div>

      <div className="cf-cockpit-scroll">
        {!isLive && (
          <div className="cf-auth-banner">
            <Lock size={15} />
            <div>
              <strong>Read-only baseline preview</strong>
              <p>Sign in to Foundry to run live AIP Logic, HiGHS optimizer, and atomic Ontology write-back.</p>
            </div>
            <button type="button" className="cf-btn cf-btn-primary cf-btn-sm" onClick={onSignIn}>
              Sign in
            </button>
          </div>
        )}

        {/* INCOMING COMMERCIAL CLARIFICATION OR DISAGREEMENT FROM SALES DESK */}
        {salesClarification && (
          <section
            className={`cf-incoming-sales-card ${salesClarification.committedRevision ? 'is-committed' : ''} ${salesClarification.verdict === 'rejected' ? 'is-rejected' : ''}`}
            aria-label="Incoming Sales Desk response"
          >
            <div className="cf-incoming-sales-top">
              <span className="cf-incoming-sales-badge">
                {salesClarification.committedRevision ? (
                  <>
                    <CheckCircle2 size={11} /> CLOSED LOOP COMMITTED · LIVE FOUNDRY
                  </>
                ) : salesClarification.verdict === 'rejected' ? (
                  <>
                    <AlertTriangle size={11} /> {salesClarification.decisionLabel.toUpperCase()} · {salesClarification.cityName.toUpperCase()}
                  </>
                ) : (
                  <>
                    <Tag size={11} /> {salesClarification.decisionLabel.toUpperCase()} · {salesClarification.cityName.toUpperCase()}
                  </>
                )}
              </span>
              {onDismissSalesClarification && (
                <button
                  type="button"
                  className="af-icon-button"
                  onClick={onDismissSalesClarification}
                  aria-label="Dismiss Sales Desk response"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {salesClarification.committedRevision ? (
              <>
                <p className="cf-incoming-sales-summary">
                  Ocean Ops committed <b>Plan {salesClarification.recommendedStrategy}</b> atomically to Foundry Ontology.
                  Sales Desk’s clarification is permanently recorded in the Audit Log.
                </p>
                <div className="cf-incoming-sales-audit-note">
                  <b>Recorded in Foundry Audit:</b> <code>{salesClarification.tribalNote}</code>
                </div>
                {onOpenSalesDesk && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-commit cf-btn-sm"
                    onClick={onOpenSalesDesk}
                  >
                    Verify Live Sales Desk <ArrowRight size={13} />
                  </button>
                )}
              </>
            ) : salesClarification.verdict === 'rejected' ? (
              <>
                <p className="cf-incoming-sales-quote">“{salesClarification.userMessage}”</p>
                <p className="cf-incoming-sales-summary">{salesClarification.summary}</p>
                <div className="cf-incoming-sales-actions">
                  <button
                    type="button"
                    className="cf-btn cf-btn-primary cf-btn-sm"
                    disabled={!isLive || busyStep !== null}
                    onClick={() => onRunWhatIf(salesClarification.userMessage)}
                  >
                    <Sparkles size={12} /> Brainstorm Counter-Plan with AIP Logic
                  </button>
                  {onSendPlanToSales && (
                    <button
                      type="button"
                      className="cf-btn cf-btn-secondary cf-btn-sm"
                      disabled={!isLive || busyStep !== null}
                      onClick={() => onSendPlanToSales(salesClarification.rejectedPlan === 'B' ? 'A' : 'B')}
                    >
                      Send Plan {salesClarification.rejectedPlan === 'B' ? 'A' : 'B'} to Sales <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="cf-incoming-sales-quote">“{salesClarification.userMessage}”</p>
                <p className="cf-incoming-sales-summary">{salesClarification.summary}</p>
                <div className="cf-incoming-sales-audit-note">
                  <b>Queued for Foundry Audit:</b> <code>{salesClarification.tribalNote}</code>
                </div>

                {stagedDecision && !isCommitted && onCommitFromSalesClarification ? (
                  <div className="cf-incoming-sales-actions">
                    {salesClarification.recommendedStrategy === 'C' &&
                      salesClarification.turn?.result?.plan.pnl &&
                      onApplySalesClarification && (
                        <button
                          type="button"
                          className="cf-btn cf-btn-primary cf-btn-sm"
                          disabled={!isLive || busyStep !== null}
                          onClick={() => onApplySalesClarification(salesClarification)}
                        >
                          <Eye size={12} /> Load Sales Plan C Lever on Map
                        </button>
                      )}
                    <button
                      type="button"
                      className={`cf-btn ${salesClarification.recommendedStrategy === 'C' ? 'cf-btn-secondary' : 'cf-btn-commit'} cf-btn-sm`}
                      disabled={!isLive || busyStep !== null}
                      onClick={() => onCommitFromSalesClarification(salesClarification)}
                    >
                      {busyStep === 'commit' ? (
                        <LoaderCircle size={13} className="af-spin" />
                      ) : (
                        <Zap size={13} />
                      )}
                      {busyStep === 'commit'
                        ? 'Writing Atomic Transaction to Foundry…'
                        : `${salesClarification.recommendedStrategy === 'C' ? 'Or ' : ''}Commit Plan ${salesClarification.recommendedStrategy === 'A' ? 'A' : 'B'} to Live Foundry`}
                    </button>
                    {salesClarification.recommendedStrategy !== 'C' &&
                      salesClarification.turn?.result?.plan.pnl &&
                      onApplySalesClarification && (
                        <button
                          type="button"
                          className="cf-btn cf-btn-secondary cf-btn-sm"
                          disabled={!isLive || busyStep !== null}
                          onClick={() => onApplySalesClarification(salesClarification)}
                        >
                          <Eye size={12} /> Preview Sales Plan C Lever
                        </button>
                      )}
                  </div>
                ) : !stagedDecision ? (
                  <button
                    type="button"
                    className="cf-btn cf-btn-primary cf-btn-sm"
                    disabled={!isLive || busyStep !== null}
                    onClick={onStageDecision}
                  >
                    {busyStep === 'stage' ? <LoaderCircle size={13} className="af-spin" /> : <Cpu size={13} />}
                    Stage Decision with Sales Note for Commit
                  </button>
                ) : (
                  <div className="cf-incoming-sales-audit-note">
                    Decision is already committed live. Click <b>Open Sales Desk</b> to verify live quotes or <b>Reset</b> for a clean baseline.
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* LIVE CARRIER INBOX STRIP (ALWAYS 1-CLICK ACCESSIBLE FOR COMPOUNDING WAVES) */}
        <section className="cf-inbox-strip" aria-label="Live carrier email inbox">
          <div className="cf-inbox-strip-head">
            <span className="cf-mini-label">LIVE CARRIER INBOX</span>
            {hasPostCommitState ? (
              <span className="cf-compound-pill">
                Compounding on Live State · {usdWhole(state.cumulativeSpendUsd)} spent
              </span>
            ) : (
              <span className="cf-inbox-hint">Select notice · compounds on live Ontology</span>
            )}
          </div>
          <div className="cf-preset-row">
            {NOTICE_PRESETS.map(preset => {
              const st = inboxStatusByPresetId?.[preset.id];
              const isStress = preset.category === 'stress';
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`cf-preset-chip ${activePreset?.id === preset.id ? 'is-active' : ''} ${st?.status === 'committed' ? 'is-committed-wave' : ''} ${st?.status === 'quarantined' ? 'is-held-wave' : ''} ${isStress ? 'is-stress-wave' : ''}`}
                  disabled={busyStep !== null}
                  onClick={() => {
                    onSelectPreset(preset);
                    setEditingRawEmail(false);
                  }}
                  title={preset.tag}
                >
                  <span>{preset.label}</span>
                  {st?.status === 'committed' && (
                    <em className="cf-inbox-badge is-done">✓ Committed</em>
                  )}
                  {st?.status === 'quarantined' && <em className="cf-inbox-badge is-held">Held</em>}
                </button>
              );
            })}
          </div>
          {hasPostCommitState && !isCommitted && activePreset && inboxStatusByPresetId?.[activePreset.id]?.status !== 'committed' && (
            <div className="cf-compound-banner">
              <Sparkles size={12} />
              <span>
                <b>Compounding on Live State</b> ({committedWaveCount} prior{' '}
                {committedWaveCount === 1 ? 'commit' : 'commits'} · {usdWhole(state.cumulativeSpendUsd)} of{' '}
                {usdWhole(state.maxAutoSpendUsd)} budget used) — HiGHS will globally re-optimize all 16 orders.
              </span>
            </div>
          )}
        </section>

        {/* STEP 1: REALISTIC MESSY FORWARDED CARRIER EMAIL -> AIP LOGIC */}
        {canCollapseStep1 && !step1Expanded ? (
          <section className="cf-step-card cf-step1-collapsed">
            <div className="cf-step1-summary-row">
              <span className="cf-step-badge is-done" aria-hidden="true">✓</span>
              <div className="cf-step1-summary-text">
                <strong>
                  Step 1 · {activePreset?.label ?? 'Carrier Email'}
                  {disruptionSummary
                    ? ` (${disruptionSummary.serviceId} ${disruptionSummary.capacityDeltaFeu} FEU)`
                    : activePreset?.id === 'infeasible'
                      ? ' (SVC-LAX-01 -12 FEU)'
                      : ''}
                </strong>
                <small>
                  {stagedDecision?.commercialRiskRationale
                    ? 'AIP verified email · $4.2M Midwest Apparel renewal risk flagged'
                    : isInfeasibleContext
                      ? 'Emergency blank sailing · Brainstorming recovery with AIP Logic'
                      : 'AIP verified carrier notice against live Foundry Ontology'}
                </small>
              </div>
              <button
                type="button"
                className="cf-step1-toggle"
                onClick={() => setStep1Expanded(true)}
              >
                View email <ChevronDown size={13} />
              </button>
            </div>
          </section>
        ) : (
        <section className="cf-step-card">
          <div className="cf-step-title">
            <span className="cf-step-badge">1</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>Incoming Carrier Email → AIP Triage</h2>
              <small>Unstructured inbox message · Grounded AI extracts facts &amp; hidden client risk</small>
            </div>
            {canCollapseStep1 && (
              <button
                type="button"
                className="cf-step1-toggle"
                onClick={() => setStep1Expanded(false)}
              >
                Hide <ChevronUp size={13} />
              </button>
            )}
          </div>

          {/* Realistic Forwarded Email Client Card */}
          <div className="cf-email-shell">
            <div className="cf-email-chrome">
              <span className="cf-email-inbox-tag">
                <Mail size={12} /> CARRIER INBOX · UNSTRUCTURED EMAIL
              </span>
              <button
                type="button"
                className="cf-email-edit-btn"
                onClick={() => setEditingRawEmail(prev => !prev)}
              >
                <Edit3 size={11} /> {editingRawEmail ? 'Email view' : 'Edit text'}
              </button>
            </div>

            <div className="cf-email-meta">
              <div className="cf-email-avatar">
                {initials(activePreset?.fromName ?? 'Carrier Ops')}
              </div>
              <div className="cf-email-headers">
                <div className="cf-email-subject">
                  {activePreset?.subject ?? 'Fwd: Carrier sailing allocation update'}
                </div>
                <div className="cf-email-sender">
                  <b>{activePreset?.fromName ?? 'Carrier Allocation Desk'}</b>{' '}
                  <span>&lt;{activePreset?.fromEmail ?? 'ops@carrier.com'}&gt;</span>
                </div>
                <div className="cf-email-to">
                  To: {activePreset?.toEmail ?? 'ocean-desk@costfrontier-ops.com'} ·{' '}
                  {activePreset?.sentAt ?? 'Dec 2, 2026'}
                </div>
              </div>
            </div>

            {editingRawEmail ? (
              <textarea
                id="cf-notice-editor"
                name="noticeText"
                className="cf-notice-input cf-email-editor"
                rows={6}
                value={noticeText}
                onChange={e => onNoticeTextChange(e.target.value)}
                aria-label="Carrier email raw text"
              />
            ) : (
              <div className="cf-email-body">
                {emailLines.map((line, idx) => {
                  const kind = classifyQuoteLine(line);
                  if (kind === 'expired') {
                    return (
                      <div key={idx} className="cf-email-line is-expired">
                        <span>{line}</span>
                        <em>EXPIRED OFFER REJECTED</em>
                      </div>
                    );
                  }
                  if (kind === 'evidence') {
                    return (
                      <div key={idx} className="cf-email-line is-evidence">
                        <span>{line}</span>
                        <em>AIP EXTRACTED</em>
                      </div>
                    );
                  }
                  return (
                    <div key={idx} className="cf-email-line">
                      {line || '\u00A0'}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="cf-step-actions">
            <button
              type="button"
              className="cf-btn cf-btn-secondary"
              disabled={!isLive || busyStep !== null || !noticeText.trim()}
              onClick={onAnalyzeAip}
            >
              {busyStep === 'aip' ? <LoaderCircle size={15} className="af-spin" /> : <Sparkles size={15} />}
              {busyStep === 'aip' ? 'Reading Email…' : 'Analyze with AIP Logic'}
            </button>
            <button
              type="button"
              className="cf-btn cf-btn-primary"
              disabled={!isLive || busyStep !== null || !noticeText.trim()}
              onClick={onStageDecision}
            >
              {busyStep === 'stage' ? <LoaderCircle size={15} className="af-spin" /> : <Cpu size={15} />}
              {busyStep === 'stage' ? 'Optimizing…' : 'Solve & Stage'}
            </button>
          </div>

          {aipAnalysis && (
            <div className={`cf-aip-card ${aipAnalysis.accepted ? 'is-accepted' : 'is-rejected'}`}>
              <div className="cf-aip-header">
                <span className="cf-aip-pill">
                  {aipAnalysis.accepted ? <CheckCircle2 size={13} /> : <FileWarning size={13} />}
                  AIP Logic ·{' '}
                  {aipAnalysis.accepted
                    ? 'Verified Against Ontology'
                    : aipAnalysis.flags.includes('INFEASIBLE_URGENT_CAPACITY')
                      ? 'Infeasible Fleet · Brainstorm'
                      : 'Human Exception Queue'}
                </span>
                <span className="cf-mono-muted">
                  {aipAnalysis.serviceId ?? 'Unmatched'}
                  {aipAnalysis.capacityDeltaFeu !== null
                    ? ` (${aipAnalysis.capacityDeltaFeu} container${Math.abs(aipAnalysis.capacityDeltaFeu) === 1 ? '' : 's'})`
                    : ''}{' '}
                  · {(aipAnalysis.latencyMs / 1000).toFixed(1)}s
                </span>
              </div>

              {!aipAnalysis.accepted && !aipAnalysis.flags.includes('INFEASIBLE_URGENT_CAPACITY') && (
                <div className="cf-exception-callout">
                  <div>
                    <strong>Blocked from Optimizer · Dirty Data Quarantined</strong>
                    <p>
                      Unstructured notice failed Ontology schema checks (missing/ambiguous vessel or conflicting
                      container count). Quarantined before it can pollute ship capacities.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="cf-btn cf-btn-secondary cf-btn-sm"
                    onClick={() => setEditingRawEmail(true)}
                  >
                    <Edit3 size={12} /> Resolve in Email Editor
                  </button>
                </div>
              )}

              {aipAnalysis.flags.length > 0 && (
                <div className="cf-flag-list">
                  {aipAnalysis.flags.map(flag => (
                    <span
                      key={flag}
                      className={`cf-flag-badge ${flag.includes('RISK') || flag.includes('EXPIRED') || flag.includes('INFEASIBLE') ? 'is-warn' : ''}`}
                    >
                      {FLAG_LABELS[flag] ?? flag}
                    </span>
                  ))}
                </div>
              )}

              {aipAnalysis.commercialRiskEvidence.length > 0 && (
                <div className="cf-risk-callout">
                  <div className="cf-risk-heading">
                    <AlertTriangle size={15} />
                    <strong>Hidden Client Risk Caught in Ontology</strong>
                  </div>
                  {aipAnalysis.commercialRiskEvidence.map((item, idx) => {
                    const cust = customerMap.get(item.customerId);
                    return (
                      <div key={idx} className="cf-risk-body">
                        <span className="cf-risk-account">
                          {cust?.name ?? item.customerId} · Written late penalty on contract: <b>$0</b>
                        </span>
                        <p>“{item.quote}”</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
        )}

        {/* STEP 2: DETERMINISTIC PLANS + PLAN C WHAT-IF / INFEASIBLE BRAINSTORMING */}
        {(stagedDecision || isInfeasibleContext || whatIfResult) && (
          <section className="cf-step-card">
            <div className="cf-step-title">
              <span className="cf-step-badge">2</span>
              <div>
                <h2>Choose &amp; Preview Recovery Plan</h2>
                <small>
                  {stagedDecision
                    ? `Deterministic optimizer · 16 orders (20 containers) · Click any plan to preview map`
                    : 'No current-fleet solution exists — brainstorm an emergency recovery lever below'}
                </small>
              </div>
            </div>

            {stagedDecision && parsed.strategyA && parsed.strategyB && (
              <>
                {stagedDecision.commercialRiskRationale && !aipAnalysis?.commercialRiskEvidence.length && (
                  <div className="cf-risk-callout">
                    <div className="cf-risk-heading">
                      <AlertTriangle size={15} />
                      <strong>Midwest Apparel Renewal Exposure ($0 written penalty)</strong>
                    </div>
                    <p className="cf-risk-body">“{stagedDecision.commercialRiskRationale}”</p>
                  </div>
                )}

                <div className="cf-plan-grid">
                  {/* Baseline */}
                  <div className="cf-plan-col is-baseline">
                    <div className="cf-plan-name">
                      Manual Rule <small>First-Come</small>
                    </div>
                    <div className="cf-plan-contrib">
                      {parsed.baseline?.pnl ? usd(parsed.baseline.pnl.contributionUsd) : '—'}
                    </div>
                    <div className="cf-plan-meta">
                      <span>Cost: {parsed.baseline?.pnl ? usdWhole(parsed.baseline.pnl.cashOutlayUsd) : '—'}</span>
                      <span className={`cf-plan-tag ${parsed.baseline?.lateStrategicOrderIds?.length ? 'is-bad' : 'is-good'}`}>
                        {parsed.baseline?.lateStrategicOrderIds?.length ? 'Rolls Midwest late' : 'On-time'}
                      </span>
                    </div>
                  </div>

                  {/* Plan A */}
                  {(() => {
                    const hsA = getPlanHandshake(planHandshakes, stagedDecision?.decisionId, 'A');
                    return (
                      <button
                        type="button"
                        onClick={() => onSelectPlan('A')}
                        className={`cf-plan-col is-selectable ${selectedPlan === 'A' ? 'is-selected' : ''}`}
                      >
                        <div className="cf-plan-name">
                          Plan A <small>Max Profit</small>
                        </div>
                        <div className="cf-plan-contrib">
                          {parsed.strategyA.pnl ? usd(parsed.strategyA.pnl.contributionUsd) : 'INFEASIBLE'}
                        </div>
                        <div className="cf-plan-meta">
                          <span>Cost: {parsed.strategyA.pnl ? usdWhole(parsed.strategyA.pnl.cashOutlayUsd) : '—'}</span>
                          <span
                            className={`cf-plan-tag ${parsed.strategyA.lateStrategicOrderIds?.length ? 'is-bad' : 'is-good'}`}
                          >
                            {parsed.strategyA.lateStrategicOrderIds?.length
                              ? 'Rolls Midwest late ($0 pen.)'
                              : 'All key accounts OK'}
                          </span>
                          {hsA && (
                            <span className={`cf-plan-hs-badge is-${hsA.verdict}`}>
                              {hsA.verdict === 'approved'
                                ? '✓ Sales Approved'
                                : hsA.verdict === 'rejected'
                                  ? '✕ Sales Disagreed'
                                  : '⏳ Sent to Sales'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })()}

                  {/* Plan B */}
                  {(() => {
                    const hsB = getPlanHandshake(planHandshakes, stagedDecision?.decisionId, 'B');
                    return (
                      <button
                        type="button"
                        onClick={() => onSelectPlan('B')}
                        className={`cf-plan-col is-selectable ${selectedPlan === 'B' ? 'is-selected' : ''}`}
                      >
                        <div className="cf-plan-name">
                          Plan B <small>Protect Client</small>
                        </div>
                        <div className="cf-plan-contrib">
                          {parsed.strategyB.pnl ? usd(parsed.strategyB.pnl.contributionUsd) : 'INFEASIBLE'}
                        </div>
                        <div className="cf-plan-meta">
                          <span>Cost: {parsed.strategyB.pnl ? usdWhole(parsed.strategyB.pnl.cashOutlayUsd) : '—'}</span>
                          <span
                            className={`cf-plan-tag ${parsed.strategyB.pnl && parsed.strategyB.lateStrategicOrderIds?.length === 0 ? 'is-good' : 'is-bad'}`}
                          >
                            {!parsed.strategyB.pnl
                              ? 'Infeasible'
                              : parsed.strategyB.lateStrategicOrderIds?.length === 0
                                ? hasCommercialRisk
                                  ? 'Saves $4.2M renewal'
                                  : 'All key accounts OK'
                                : 'Strategic order late'}
                          </span>
                          {hsB && (
                            <span className={`cf-plan-hs-badge is-${hsB.verdict}`}>
                              {hsB.verdict === 'approved'
                                ? '✓ Sales Approved'
                                : hsB.verdict === 'rejected'
                                  ? '✕ Sales Disagreed'
                                  : '⏳ Sent to Sales'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })()}
                </div>

                {parsed.marginSacrificedUsd !== null && parsed.marginSacrificedUsd > 0 && (
                  <div className="cf-honest-accounting">
                    <div>
                      <span className="cf-mini-label">HONEST FINANCIAL TRADEOFF (PLAN A − PLAN B)</span>
                      <strong>Profit Sacrificed to Protect Client: {usd(parsed.marginSacrificedUsd)}</strong>
                    </div>
                    <p>Kept strictly separate from P&amp;L — we never invent fake dollar numbers for renewal loss.</p>
                  </div>
                )}
              </>
            )}

            {proposedPlans.length > 0 && (
              <div className="cf-proposed-plans-section" role="region" aria-label="Proposed brainstormed plans">
                <span className="cf-mini-label">PROPOSED PLANS ({proposedPlans.length})</span>
                <div className="cf-proposed-plans-grid">
                  {proposedPlans.map(plan => {
                    const isSelected = selectedPlan === plan.id;
                    const pnl = plan.result.plan.pnl;
                    const stratLate = plan.result.plan.lateStrategicOrderIds?.length ?? 0;
                    const hsC = getPlanHandshake(planHandshakes, stagedDecision?.decisionId, plan.id);
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => onSelectPlan(plan.id)}
                        className={`cf-plan-col is-selectable is-proposed ${isSelected ? 'is-selected' : ''}`}
                      >
                        <div className="cf-plan-name">
                          {plan.label}{' '}
                          <small>{plan.createdBy === 'sales' ? 'Sales Proposed' : 'Proposed'}</small>
                        </div>
                        <div className="cf-plan-contrib">{pnl ? usd(pnl.contributionUsd) : 'INFEASIBLE'}</div>
                        <div className="cf-plan-meta">
                          <span>Cost: {pnl ? usdWhole(pnl.cashOutlayUsd) : '—'}</span>
                          <span className={`cf-plan-tag ${pnl && stratLate === 0 ? 'is-good' : 'is-bad'}`}>
                            {!pnl
                              ? 'Infeasible'
                              : stratLate === 0
                                ? plan.shortTitle
                                : 'Strategic late'}
                          </span>
                          {hsC && (
                            <span className={`cf-plan-hs-badge is-${hsC.verdict}`}>
                              {hsC.verdict === 'approved'
                                ? '✓ Sales Endorsed'
                                : hsC.verdict === 'rejected'
                                  ? '✕ Sales Disagreed'
                                  : '⏳ Sent to Sales'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* BRAINSTORM & PROPOSE NEW PLAN (AIP LOGIC + LIVE FOUNDRY HIGHS MILP) */}
            <div className={`cf-whatif-box ${isInfeasibleContext ? 'is-emergency' : ''}`}>
              <div className="cf-whatif-header">
                <MessageSquare size={14} />
                <strong style={{ flex: 1 }}>
                  {isInfeasibleContext
                    ? 'Brainstorm & Propose Emergency Plan'
                    : 'Brainstorm & Propose New Plan'}
                </strong>
                {brainstormTurns.length > 0 && (
                  <button
                    type="button"
                    className="cf-chat-clear"
                    onClick={onClearBrainstorm}
                    disabled={busyStep !== null}
                    title="Clear brainstorm thread"
                  >
                    <RotateCcw size={11} /> Clear
                  </button>
                )}
              </div>

              {brainstormTurns.length === 0 ? (
                <>
                  <p className="cf-whatif-intro">
                    Chat directly with <b>Palantir AIP Logic</b> to explore levers and tradeoffs. Nothing changes on the map until you confirm turning an idea into <b>Plan C1, C2…</b>
                  </p>
                  <div className="cf-whatif-chips">
                    {whatIfPrompts.map(prompt => (
                      <button
                        key={prompt}
                        type="button"
                        className="cf-whatif-chip"
                        disabled={!isLive || busyStep !== null}
                        onClick={() => onRunWhatIf(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div ref={chatThreadRef} className="cf-chat-thread" aria-live="polite">
                  {brainstormTurns.map((turn, idx) => {
                    const isLatest = idx === brainstormTurns.length - 1;
                    const linkedPlan = proposedPlans.find(p => p.turnId === turn.id) ?? null;
                    const isSelectedTurn = Boolean(linkedPlan && selectedPlan === linkedPlan.id);
                    const isDismissed = dismissedTurnIds.includes(turn.id);
                    const nextPlanLabel = `Plan C${proposedPlans.length + 1}`;
                    const planBProfit = parsed.strategyB?.pnl?.contributionUsd ?? null;
                    const turnProfit = turn.result?.plan.pnl?.contributionUsd ?? null;
                    const deltaVsB =
                      planBProfit !== null && turnProfit !== null
                        ? Math.round((turnProfit - planBProfit) * 100) / 100
                        : null;
                    return (
                      <div key={turn.id} className="cf-chat-turn">
                        <div className="cf-chat-user">{turn.userMessage}</div>
                        <div className="cf-chat-aip">
                          <div className="cf-chat-aip-meta">
                            <span>
                              <Sparkles size={11} /> AIP Logic
                            </span>
                            <small>{(turn.aipLatencyMs / 1000).toFixed(1)}s</small>
                          </div>
                          <p>{turn.aipReply}</p>

                          {turn.result && (
                            <div
                              className={`cf-whatif-result ${isSelectedTurn ? 'is-selected' : ''} ${!turn.result.plan.pnl ? 'is-infeasible' : ''}`}
                              onClick={() => {
                                if (linkedPlan) onSelectBrainstormTurn(turn);
                              }}
                              style={{ cursor: linkedPlan ? 'pointer' : 'default' }}
                            >
                              <div className="cf-whatif-res-top">
                                <span>
                                  <b>{turn.result.plan.pnl ? 'Live HiGHS MILP' : 'INFEASIBLE'}</b> · {turn.result.latencyMs} ms
                                </span>
                                <strong>
                                  {turn.result.plan.pnl ? usd(turn.result.plan.pnl.contributionUsd) : 'No feasible route'}
                                </strong>
                              </div>
                              {turn.result.plan.pnl && (
                                <div className="cf-whatif-res-sub">
                                  <span>
                                    {(() => {
                                      const allLate = (turn.result.plan.orderAssignments ?? []).filter(a => a.late).length;
                                      const stratLate = turn.result.plan.lateStrategicOrderIds ?? [];
                                      if (stratLate.length > 0) return `${stratLate.join(', ')} late`;
                                      return allLate === 0
                                        ? 'Strategic protected · All 16 on time'
                                        : `Strategic protected · ${allLate} std late`;
                                    })()}
                                    {deltaVsB !== null && deltaVsB !== 0
                                      ? ` · ${deltaVsB > 0 ? '+' : ''}${usdWhole(deltaVsB)} vs Plan B`
                                      : ''}
                                  </span>
                                  {linkedPlan && (
                                    <span className="cf-preview-pill">
                                      <Eye size={10} /> {isSelectedTurn ? `${linkedPlan.label} On Map` : `Preview ${linkedPlan.label}`}
                                    </span>
                                  )}
                                </div>
                              )}
                              {turn.chips.length > 0 && (
                                <div className="cf-flag-list">
                                  {turn.chips.map((chip, chipIdx) => (
                                    <span key={`${chip}-${chipIdx}`} className="cf-flag-badge">
                                      {chip}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {turn.result.usedFallbackStrategyA && (
                                <small className="cf-whatif-note">
                                  Strategic protection alone was infeasible — showing best minimum-penalty feasible plan.
                                </small>
                              )}
                            </div>
                          )}

                          {turn.result?.plan.pnl && (
                            linkedPlan ? (
                              <div className="cf-propose-created-bar">
                                <span>
                                  <CheckCircle2 size={12} /> Added as <b>{linkedPlan.label}</b>
                                </span>
                                <button
                                  type="button"
                                  className="cf-propose-preview-btn"
                                  onClick={() => onSelectPlan(linkedPlan.id)}
                                >
                                  {isSelectedTurn ? 'Viewing on Map' : `Preview ${linkedPlan.label}`}
                                </button>
                              </div>
                            ) : !isDismissed ? (
                              <div className="cf-propose-confirm-bar">
                                <span className="cf-propose-question">Should I turn this into a proposed plan?</span>
                                <div className="cf-propose-actions">
                                  <button
                                    type="button"
                                    className="cf-propose-yes-btn"
                                    onClick={() => onCreateProposedPlan(turn)}
                                  >
                                    Yes — Create {nextPlanLabel}
                                  </button>
                                  <button
                                    type="button"
                                    className="cf-propose-no-btn"
                                    onClick={() => setDismissedTurnIds(prev => [...prev, turn.id])}
                                  >
                                    Not now
                                  </button>
                                </div>
                              </div>
                            ) : null
                          )}

                          {isLatest && turn.followUpSuggestions.length > 0 && (
                            <div className="cf-chat-followups">
                              {turn.followUpSuggestions.slice(0, 3).map((sug, sugIdx) => (
                                <button
                                  key={`${sug}-${sugIdx}`}
                                  type="button"
                                  className="cf-whatif-chip"
                                  disabled={!isLive || busyStep !== null}
                                  onClick={() => onRunWhatIf(sug)}
                                >
                                  <Wand2 size={10} /> {sug}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {busyStep === 'whatif' && (
                    <div className="cf-chat-thinking">
                      <LoaderCircle size={13} className="af-spin" />
                      <span>AIP Logic is reasoning over your 16 orders &amp; running live Foundry HiGHS…</span>
                    </div>
                  )}
                </div>
              )}

              {brainstormTurns.length === 0 && busyStep === 'whatif' && (
                <div className="cf-chat-thinking">
                  <LoaderCircle size={13} className="af-spin" />
                  <span>AIP Logic is reasoning over your 16 orders &amp; running live Foundry HiGHS…</span>
                </div>
              )}

              <div className="cf-whatif-input-row">
                <input
                  id="cf-whatif-input"
                  name="whatIfPrompt"
                  type="text"
                  value={whatIfPrompt}
                  onChange={e => onWhatIfPromptChange(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && isLive && busyStep === null && whatIfPrompt.trim()) {
                      onRunWhatIf();
                    }
                  }}
                  placeholder={
                    brainstormTurns.length > 0
                      ? 'Reply to AIP (e.g. "Try option 2", "What if we also give Denver +3 days?")…'
                      : 'Ask AIP anything or propose a lever to test live…'
                  }
                  aria-label="Brainstorm with AIP Logic"
                />
                <button
                  type="button"
                  className="cf-btn cf-btn-primary cf-btn-sm"
                  disabled={!isLive || busyStep !== null || !whatIfPrompt.trim()}
                  onClick={() => onRunWhatIf()}
                >
                  {busyStep === 'whatif' ? <LoaderCircle size={13} className="af-spin" /> : <Send size={12} />}
                  Ask AIP
                </button>
              </div>
            </div>

            {/* PLAIN-ENGLISH CONSEQUENCE BRIEF */}
            {consequenceBrief && (
              <div className={`cf-consequence-card is-${consequenceBrief.severity}`}>
                <div className="cf-consequence-head">
                  <span className="cf-mini-label">CONSEQUENCES OF THIS DECISION</span>
                  <strong>{consequenceBrief.headline}</strong>
                </div>
                <ul>
                  {consequenceBrief.bullets.map(bullet => (
                    <li key={bullet.label}>
                      <b>{bullet.label}:</b> {bullet.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeSolverPlan?.reassignments && (
              <div className="cf-diff-block">
                <button
                  type="button"
                  className="cf-diff-toggle"
                  onClick={() => setShowDiff(prev => !prev)}
                >
                  <span>
                    Plan {selectedPlan} Container Moves ({activeSolverPlan.reassignments.length}{' '}
                    {activeSolverPlan.reassignments.length === 1 ? 'order' : 'orders'})
                  </span>
                  {showDiff ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
                {showDiff && (
                  <div className="cf-diff-list">
                    {activeSolverPlan.reassignments.length === 0 ? (
                      <div className="cf-diff-empty">No containers need to move (capacity trim only).</div>
                    ) : (
                      activeSolverPlan.reassignments.map(item => {
                        const order = orderMap.get(item.orderId);
                        return (
                          <div key={item.orderId} className="cf-diff-row">
                            <span className="cf-diff-id">
                              <b>{item.orderId}</b> {order?.destCity ?? ''} ({item.feuCount}×40ft)
                            </span>
                            <span className="cf-diff-move">
                              {plainSailing(item.fromServiceId)} <ArrowRight size={11} /> <b>{plainSailing(item.toServiceId)}</b>
                            </span>
                            <span className={`cf-diff-status ${item.late ? 'is-late' : 'is-ontime'}`}>
                              Day {item.arrivalDay.toFixed(1)} {item.late ? 'LATE' : 'OK'}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* STEP 3: GOVERNED POLICY & ATOMIC FOUNDRY WRITE-BACK (OR PROPOSED PLAN EXTERNAL ESCALATION) */}
        {(stagedDecision || (activeProposedPlan && whatIfResult?.plan.pnl)) && (
          <section className="cf-step-card">
            <div className="cf-step-title">
              <span className="cf-step-badge">3</span>
              <div>
                <h2>
                  {activeProposedPlan
                    ? `Escalate ${activeProposedPlan.label} · External Carrier Action`
                    : 'Governed Approval & Atomic Commit'}
                </h2>
                <small>
                  {activeProposedPlan
                    ? 'Locks carrier dispatch brief until external charter / waiver is confirmed'
                    : 'Writes to live Foundry Ontology with concurrency lock'}
                </small>
              </div>
            </div>

            {activeProposedPlan && whatIfResult?.plan.pnl ? (
              <div className="cf-planc-dispatch">
                <div className="cf-whatif-commit-note">
                  <strong>External Action Required Before Ontology Commit</strong>
                  <p>
                    {whatIfResult.operationalLevers.join(' · ') || 'Confirm custom charter / customer deadline waiver with carrier.'}
                  </p>
                  <div className="cf-planc-kpis">
                    <span>Net Profit: <b>{usd(whatIfResult.plan.pnl.contributionUsd)}</b></span>
                    <span>Moves: <b>{whatIfResult.plan.reassignments?.length ?? 0} orders</b></span>
                    <span>
                      Strategic:{' '}
                      <b>{whatIfResult.plan.lateStrategicOrderIds?.length === 0 ? 'Protected' : 'At Risk'}</b>
                    </span>
                  </div>
                </div>
                {planCEscalatedKey === (activeTurnId ?? whatIfResult.prompt) ? (
                  <div className="cf-committed-receipt">
                    <ClipboardCheck size={16} />
                    <div>
                      <strong>{activeProposedPlan.label} Escalated &amp; Dispatch Brief Copied</strong>
                      <span>
                        Carrier action request is locked for supervisor dispatch. Once carrier confirms space, commit directly to Foundry Ontology.
                      </span>
                      {onOpenSalesDesk && (
                        <button
                          type="button"
                          className="cf-receipt-sales-btn"
                          onClick={onOpenSalesDesk}
                        >
                          Preview Sales Desk ({activeProposedPlan.label}) <ArrowRight size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="cf-btn cf-btn-primary"
                    onClick={() => {
                      const key = activeTurnId ?? whatIfResult.prompt;
                      const summary = [
                        `COST FRONTIER OS — ${activeProposedPlan.label.toUpperCase()} EXTERNAL ESCALATION BRIEF`,
                        `Scenario: ${activePreset?.label ?? 'Disruption'} (Live Foundry Ontology)`,
                        `Modeled Net Profit (Foundry HiGHS): ${usd(whatIfResult.plan.pnl!.contributionUsd)}`,
                        `Levers: ${whatIfResult.chips.join(' | ')}`,
                        `Required External Actions: ${whatIfResult.operationalLevers.join('; ')}`,
                        `Container Moves (${whatIfResult.plan.reassignments?.length ?? 0}): ${(whatIfResult.plan.reassignments ?? []).map(m => `${m.orderId} ${plainSailing(m.fromServiceId)}->${plainSailing(m.toServiceId)}`).join(', ')}`,
                      ].join('\n');
                      void navigator.clipboard?.writeText(summary).catch(() => {});
                      setPlanCEscalatedKey(key);
                    }}
                  >
                    <Copy size={14} /> Lock {activeProposedPlan.label} &amp; Copy Carrier Dispatch Brief
                  </button>
                )}
                {onSendPlanToSales && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-sales-handoff"
                    disabled={!isLive || busyStep !== null}
                    onClick={() => onSendPlanToSales(activeProposedPlan.id)}
                  >
                    Send {activeProposedPlan.label} to Sales Desk for Review <ArrowRight size={14} />
                  </button>
                )}
                {stagedDecision && !isCommitted && onQuickCommitStrategy && !requiresSalesSignOff && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-commit"
                    disabled={!isLive || busyStep !== null}
                    onClick={() => onQuickCommitStrategy('B')}
                  >
                    {busyStep === 'commit' ? <LoaderCircle size={15} className="af-spin" /> : <Zap size={15} />}
                    {busyStep === 'commit'
                      ? 'Writing Atomic Transaction to Foundry…'
                      : 'Or Commit Plan B to Live Foundry Now'}
                  </button>
                )}
                {stagedDecision && !isCommitted && requiresSalesSignOff && !salesSignOffSatisfied && onSendPlanToSales && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-sales-handoff"
                    disabled={!isLive || busyStep !== null}
                    onClick={() => onSendPlanToSales('B')}
                  >
                    Or Send Plan B to Sales Desk for Sign-Off <ArrowRight size={14} />
                  </button>
                )}
                {stagedDecision && !isCommitted && requiresSalesSignOff && salesSignOffSatisfied && onQuickCommitStrategy && (
                  <button
                    type="button"
                    className="cf-btn cf-btn-commit"
                    disabled={!isLive || busyStep !== null}
                    onClick={() => onQuickCommitStrategy('B')}
                  >
                    {busyStep === 'commit' ? <LoaderCircle size={15} className="af-spin" /> : <Zap size={15} />}
                    {busyStep === 'commit'
                      ? 'Writing Atomic Transaction to Foundry…'
                      : 'Or Commit Approved Plan B to Live Foundry'}
                  </button>
                )}
              </div>
            ) : activeProposedPlan ? (
              <div className="cf-whatif-commit-note">
                <strong>{activeProposedPlan.label} is a Proposed Preview</strong>
                <p>
                  Switch back to <b>Plan A</b> or <b>Plan B</b> above to execute an immediate atomic Ontology commit.
                </p>
              </div>
            ) : (
              <>
                <div className={`cf-policy-banner ${activeRequiresApproval ? 'is-escalated' : 'is-auto'}`}>
                  {activeRequiresApproval ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
                  <div>
                    <strong>
                      {activeRequiresApproval
                        ? 'SUPERVISOR APPROVAL REQUIRED (V1 HITL)'
                        : 'AUTO-APPROVED BY POLICY (V2 AUTO-ELIGIBLE)'}
                    </strong>
                    <span>
                      Profit impact: {usd(activeDeterioration)} (limit {usdWhole(state.maxAutoLossUsd)}) · Extra cash:{' '}
                      {usd(activeIncrSpend)}
                      {state.cumulativeSpendUsd > 0
                        ? ` (+${usdWhole(state.cumulativeSpendUsd)} prior epoch = ${usdWhole(activeIncrSpend + state.cumulativeSpendUsd)} / ${usdWhole(state.maxAutoSpendUsd)} limit)`
                        : ` (limit ${usdWhole(state.maxAutoSpendUsd)})`}{' '}
                      · Client risk: {hasCommercialRisk ? 'YES' : 'NONE'}
                    </span>
                  </div>
                </div>

                {isStale && (
                  <div className="cf-inline-error">
                    <AlertTriangle size={14} />
                    <span>
                      Live Ontology updated after staging.
                      Submitting will trigger Foundry’s stale-state concurrency guard.
                    </span>
                  </div>
                )}

                {!isCommitted ? (
                  <>
                    {requiresSalesSignOff && !salesSignOffSatisfied ? (
                      <div
                        className={`cf-sales-gate-card ${selectedPlanHandshake?.verdict === 'rejected' ? 'is-rejected' : approvedOtherPlanId ? 'is-mismatch' : ''}`}
                        role="region"
                        aria-label="Required Sales Desk sign-off"
                      >
                        <div className="cf-sales-gate-head">
                          {selectedPlanHandshake?.verdict === 'rejected' || approvedOtherPlanId ? (
                            <AlertTriangle size={14} />
                          ) : (
                            <Tag size={14} />
                          )}
                          <div>
                            <strong>
                              {selectedPlanHandshake?.verdict === 'rejected'
                                ? `Commit Blocked · Sales Disagreed with Plan ${activeCommitStrategy}`
                                : approvedOtherPlanId
                                  ? `Plan ${activeCommitStrategy} Not Approved · Sales Approved Plan ${approvedOtherPlanId}`
                                  : `Obligatory Handshake · Sales Sign-Off Required for Plan ${activeCommitStrategy}`}
                            </strong>
                            <span>
                              {selectedPlanHandshake?.verdict === 'rejected' ? (
                                <>
                                  Sales justification: <b>“{selectedPlanHandshake.justification}”</b> — revise or brainstorm a new option, then re-send for Sales sign-off.
                                </>
                              ) : approvedOtherPlanId ? (
                                <>
                                  Safety guard: Sales Desk approved <b>Plan {approvedOtherPlanId}</b>, NOT <b>Plan {activeCommitStrategy}</b>. Switch back to approved Plan {approvedOtherPlanId} or request Sales sign-off specifically for Plan {activeCommitStrategy}.
                                </>
                              ) : (
                                <>
                                  Plan {activeCommitStrategy} impacts customer renewal risk or U.S. Sales quote floors. Send{' '}
                                  <b>Plan {activeCommitStrategy}</b> to <b>Sales Desk</b> for sign-off before writing to Foundry.
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                        <div className="cf-sales-gate-actions">
                          {approvedOtherPlanId && (
                            <button
                              type="button"
                              className="cf-btn cf-btn-commit cf-btn-sm"
                              onClick={() => onSelectPlan(approvedOtherPlanId)}
                            >
                              Switch to Approved Plan {approvedOtherPlanId}
                            </button>
                          )}
                          {onSendPlanToSales && (
                            <button
                              type="button"
                              className="cf-btn cf-btn-sales-handoff"
                              disabled={!isLive || busyStep !== null}
                              onClick={() => onSendPlanToSales(activeCommitStrategy)}
                            >
                              {selectedPlanHandshake?.verdict === 'rejected'
                                ? `Re-Send Plan ${activeCommitStrategy} to Sales Desk`
                                : `Send Plan ${activeCommitStrategy} to Sales Desk for Sign-Off`}{' '}
                              <ArrowRight size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    ) : requiresSalesSignOff && salesSignOffSatisfied ? (
                      <div className="cf-sales-gate-cleared">
                        <CheckCircle2 size={14} />
                        <span>
                          <b>Sales Desk Approved Plan {activeCommitStrategy}</b> — tribal note attached. Foundry commit unlocked strictly for Plan {activeCommitStrategy}.
                        </span>
                      </div>
                    ) : null}

                    {activeRequiresApproval && (
                      <div className="cf-override-controls">
                        <label className="cf-check">
                          <input
                            id="cf-approval-check"
                            name="approvalGranted"
                            type="checkbox"
                            checked={approvalGranted}
                            onChange={e => onApprovalChange(e.target.checked)}
                          />
                          <span>
                            Supervisor sign-off granted (enforced server-side by Foundry Action submission policy)
                          </span>
                        </label>
                        <label className="cf-select-field">
                          <span>Audit Override Reason</span>
                          <select
                            id="cf-override-reason"
                            name="overrideReason"
                            value={overrideReason}
                            onChange={e => onOverrideReasonChange(e.target.value)}
                          >
                            {OVERRIDE_REASONS.map(reason => (
                              <option key={reason} value={reason}>
                                {reason}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="cf-select-field">
                          <span>Tribal Knowledge Note (saved to Foundry Audit for V2 Evals)</span>
                          <input
                            id="cf-override-note"
                            name="overrideNote"
                            type="text"
                            className="cf-override-note-input"
                            value={overrideNote}
                            onChange={e => onOverrideNoteChange(e.target.value)}
                            placeholder="e.g. Client VP confirmed Friday RFP cutoff; save KC seasonal slot"
                            maxLength={180}
                          />
                        </label>
                      </div>
                    )}

                    <button
                      type="button"
                      className={`cf-btn cf-btn-commit ${requiresSalesSignOff && !salesSignOffSatisfied ? 'is-locked' : ''}`}
                      disabled={!isLive || busyStep !== null || (requiresSalesSignOff && !salesSignOffSatisfied)}
                      onClick={onCommitDecision}
                    >
                      {busyStep === 'commit' ? (
                        <LoaderCircle size={16} className="af-spin" />
                      ) : requiresSalesSignOff && !salesSignOffSatisfied ? (
                        <Lock size={15} />
                      ) : (
                        <Zap size={16} />
                      )}
                      {busyStep === 'commit'
                        ? 'Writing Atomic Transaction to Foundry…'
                        : requiresSalesSignOff && !salesSignOffSatisfied
                          ? selectedPlanHandshake?.verdict === 'rejected'
                            ? `Commit Plan ${activeCommitStrategy} Blocked · Sales Disagreed`
                            : approvedOtherPlanId
                              ? `Commit Plan ${activeCommitStrategy} Locked · Only Plan ${approvedOtherPlanId} Approved`
                              : `Commit Plan ${activeCommitStrategy} Locked · Awaiting Sales Sign-Off`
                          : requiresSalesSignOff && salesSignOffSatisfied
                            ? `Commit Sales-Approved Plan ${activeCommitStrategy} (${activeSolverPlan?.pnl ? usd(activeSolverPlan.pnl.contributionUsd) : ''})`
                            : `Commit Plan ${activeCommitStrategy} to Foundry Ontology`}
                    </button>
                  </>
                ) : (
                  <div className="cf-committed-receipt">
                    <CheckCircle2 size={16} />
                    <div>
                      <strong>Committed to Live Foundry Ontology (Plan {stagedDecision.selectedStrategy})</strong>
                      <span>
                        Override: <code>{stagedDecision.overrideReason ?? 'AUTO_ELIGIBLE'}</code> · Live ship capacities
                        updated in <b>Foundry Ontology</b>.
                      </span>
                      {onOpenSalesDesk && (
                        <button
                          type="button"
                          className="cf-receipt-sales-btn"
                          onClick={onOpenSalesDesk}
                        >
                          Open Sales Desk (Live State) <ArrowRight size={12} />
                        </button>
                      )}
                      {(() => {
                        const nextPresetId =
                          activePreset?.id === 'primary' && !inboxStatusByPresetId?.['savannah-wave2']
                            ? 'savannah-wave2'
                            : activePreset?.id === 'savannah-wave2' && !inboxStatusByPresetId?.['primary']
                              ? 'primary'
                              : !inboxStatusByPresetId?.['routine'] &&
                                  (inboxStatusByPresetId?.['primary'] || inboxStatusByPresetId?.['savannah-wave2'])
                                ? 'routine'
                                : null;
                        const nextPreset = nextPresetId
                          ? NOTICE_PRESETS.find(p => p.id === nextPresetId)
                          : null;
                        if (!nextPreset) return null;
                        return (
                          <button
                            type="button"
                            className="cf-receipt-nextwave-btn"
                            onClick={() => {
                              onSelectPreset(nextPreset);
                              setEditingRawEmail(false);
                            }}
                          >
                            Next Unread Notice: {nextPreset.label} on Live State <ArrowRight size={12} />
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {actionError && (
          <div className="cf-inline-error" role="alert">
            <AlertTriangle size={15} />
            <div>
              <strong>Foundry Guardrail Response</strong>
              <p>{actionError}</p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
