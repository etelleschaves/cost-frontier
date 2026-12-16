import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  LoaderCircle,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
  XCircle,
} from 'lucide-react';
import { getPlanHandshake, type PlanHandshakeMap } from './handshake';
import type { CityQuoteFloor, OpState } from './types';
import type { BrainstormTurn, ConsequenceBrief, ProposedPlan } from './whatIf';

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

export interface OpsProposalForSales {
  decisionId: string;
  plan: string;
  revision: number;
  flippedPct: number;
  spotPct: number;
  profitSacrificedUsd: number | null;
  sentAtLabel: string;
}

export interface SalesClarification {
  id: string;
  decisionId?: string | null;
  verdict?: 'approved' | 'rejected';
  rejectedPlan?: string | null;
  cityName: string;
  quoteFloorUsd: number | null;
  recommendedStrategy: string;
  decisionLabel: string;
  summary: string;
  userMessage: string;
  recommendedPrompt: string;
  tribalNote: string;
  turn: BrainstormTurn | null;
  sentAtLabel: string;
  committedRevision?: number | null;
}

interface Props {
  isLive: boolean;
  state: OpState;
  isPreviewMode: boolean;
  isCommitted: boolean;
  selectedPlan: string;
  onSelectPlan: (plan: string) => void;
  hasPlanA: boolean;
  hasPlanB: boolean;
  planAProfitUsd?: number | null;
  planBProfitUsd?: number | null;
  proposedPlans: ProposedPlan[];
  planHandshakes: PlanHandshakeMap;
  onCreateProposedPlan: (turn: BrainstormTurn) => void;
  stagedDecisionId?: string | null;
  opsProposal?: OpsProposalForSales | null;
  consequenceBrief?: ConsequenceBrief | null;
  quoteFloor: CityQuoteFloor | null;
  turns: BrainstormTurn[];
  activeTurnId: string | null;
  prompt: string;
  onPromptChange: (value: string) => void;
  onAskAip: (promptOverride?: string) => void;
  onSelectTurn: (turn: BrainstormTurn) => void;
  onClearTurns: () => void;
  busy: boolean;
  sentClarification: SalesClarification | null;
  onSendClarificationToOps: (clarification: SalesClarification) => void;
  onBackToOps: () => void;
}

export function SalesAdvisorPanel({
  isLive,
  state,
  isPreviewMode,
  isCommitted,
  selectedPlan,
  onSelectPlan,
  hasPlanA,
  hasPlanB,
  planAProfitUsd = null,
  planBProfitUsd = null,
  proposedPlans,
  planHandshakes,
  onCreateProposedPlan,
  stagedDecisionId = null,
  opsProposal = null,
  consequenceBrief = null,
  quoteFloor,
  turns,
  prompt,
  onPromptChange,
  onAskAip,
  onSelectTurn,
  onClearTurns,
  busy,
  sentClarification,
  onSendClarificationToOps,
  onBackToOps,
}: Props) {
  const threadRef = useRef<HTMLDivElement>(null);
  const [directSalesNote, setDirectSalesNote] = useState<string>('');
  const [disagreeMode, setDisagreeMode] = useState<boolean>(false);
  const [disagreeReason, setDisagreeReason] = useState<string>('');
  const [consequencesExpanded, setConsequencesExpanded] = useState<boolean>(true);
  const [dismissedTurnIds, setDismissedTurnIds] = useState<string[]>([]);

  useEffect(() => {
    if (threadRef.current && turns.length > 0) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [turns.length, busy]);

  const cityName = quoteFloor?.cityName ?? 'Kansas City';
  const floorLabel = quoteFloor?.winning ? usdWhole(quoteFloor.winning.recommendedQuoteFloorUsd) : '$12,500';
  const winningGwLabel = quoteFloor?.winning
    ? quoteFloor.winning.gatewayPort === 'USLAX'
      ? 'LA/LB'
      : quoteFloor.winning.gatewayPort === 'USSAV'
        ? 'Savannah'
        : 'NY/NJ'
    : 'Savannah';

  const quickPrompts = [
    `My ${cityName} buyer can accept ${floorLabel} via ${winningGwLabel} if we protect Midwest Apparel's $4.2M RFP — should I tell Ops to commit Plan B?`,
    `My ${cityName} buyer won't pay ${floorLabel} — what happens to our book if I ask Ops to commit Plan A instead?`,
    `Test adding a 2-FEU LA backup charter @ $6,200 to protect ${cityName}'s LA quote floor.`,
  ];

  const handleSendTurn = (turn: BrainstormTurn, recommendedStrategy: 'A' | 'B' | 'C') => {
    const cleanReply = turn.aipReply.replace(/\s+/g, ' ').trim();
    const shortSummary = cleanReply.length > 150 ? `${cleanReply.slice(0, 147)}…` : cleanReply;
    const decisionLabel =
      recommendedStrategy === 'B'
        ? 'Sales Approved Plan B for Commit'
        : recommendedStrategy === 'A'
          ? 'Sales Requested Plan A for Commit'
          : 'Sales Proposed Plan C Charter Lever';
    const detail =
      recommendedStrategy === 'B'
        ? `Confirmed ${cityName} ${floorLabel} quote floor; proceed with Plan B to protect $4.2M RFP`
        : recommendedStrategy === 'A'
          ? `Requested Plan A (max profit) to limit ${cityName} quote margin impact`
          : turn.patchSummary && turn.patchSummary.length > 4
            ? turn.patchSummary
            : turn.userMessage.slice(0, 110);
    const shortNote = `[Sales Desk · ${cityName}] ${detail}`.slice(0, 175);

    onSendClarificationToOps({
      id: `sales-clar-${turn.id}-${recommendedStrategy}`,
      decisionId: opsProposal?.decisionId ?? stagedDecisionId,
      cityName,
      quoteFloorUsd: quoteFloor?.winning?.recommendedQuoteFloorUsd ?? null,
      recommendedStrategy,
      decisionLabel,
      summary: shortSummary,
      userMessage: turn.userMessage,
      recommendedPrompt: turn.userMessage,
      tribalNote: shortNote,
      turn,
      sentAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      committedRevision: null,
    });
  };

  const activeDecisionId = opsProposal?.decisionId ?? stagedDecisionId;
  const selectedHandshake = getPlanHandshake(planHandshakes, activeDecisionId, selectedPlan);
  const isCounterPreview = Boolean(opsProposal && opsProposal.plan !== selectedPlan);
  const isProposedSelected = selectedPlan !== 'A' && selectedPlan !== 'B';

  useEffect(() => {
    // Switching plans resets any half-typed disagreement so Sales never submits a rejection for the wrong plan
    setDisagreeMode(false);
    setDisagreeReason('');
  }, [selectedPlan]);

  const handleDirectProposalSignOff = (targetPlan: string) => {
    const isProposed = targetPlan !== 'A' && targetPlan !== 'B';
    const counterRejecting =
      opsProposal && opsProposal.plan !== targetPlan ? opsProposal.plan : null;
    const noteText =
      directSalesNote.trim() ||
      (isProposed
        ? `Sales endorsed ${targetPlan} at ${cityName} (${floorLabel} via ${winningGwLabel})`
        : targetPlan === 'B'
          ? `Confirmed ${cityName} ${floorLabel} (${winningGwLabel}) floor; proceed with Plan B to protect $4.2M RFP`
          : `Approved Plan A (max profit) to limit ${cityName} commercial margin shift`);
    onSendClarificationToOps({
      id: `sales-direct-${activeDecisionId ?? Date.now()}-${targetPlan}`,
      decisionId: activeDecisionId,
      verdict: 'approved',
      rejectedPlan: counterRejecting,
      cityName,
      quoteFloorUsd: quoteFloor?.winning?.recommendedQuoteFloorUsd ?? null,
      recommendedStrategy: targetPlan,
      decisionLabel: isProposed
        ? `Sales Endorsed Plan ${targetPlan}`
        : counterRejecting
          ? `Sales Counter-Proposed & Approved Plan ${targetPlan}`
          : `Sales Approved Plan ${targetPlan} for Commit`,
      summary: isProposed
        ? `Sales Desk endorsed proposed Plan ${targetPlan} at ${cityName} (${floorLabel} via ${winningGwLabel}). Ready for carrier dispatch in Ocean Ops.`
        : counterRejecting
          ? `Sales Desk rejected Plan ${counterRejecting} and explicitly approved Plan ${targetPlan} (${cityName} floor ${floorLabel}). Only Plan ${targetPlan} is unlocked.`
          : `Commercial sign-off completed for Plan ${targetPlan} at ${cityName} (${floorLabel} via ${winningGwLabel}). Commit unlocked strictly for Plan ${targetPlan}.`,
      userMessage: noteText,
      recommendedPrompt: noteText,
      tribalNote: `[Sales Desk · Plan ${targetPlan} · ${cityName}] ${noteText}`.slice(0, 175),
      turn: null,
      sentAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      committedRevision: null,
    });
    setDirectSalesNote('');
    setDisagreeMode(false);
    setDisagreeReason('');
    onBackToOps();
  };

  const handleDirectProposalDisagree = (planRejected: string) => {
    const justification = disagreeReason.trim();
    if (justification.length < 5) return;
    onSendClarificationToOps({
      id: `sales-reject-${activeDecisionId ?? Date.now()}-${planRejected}`,
      decisionId: activeDecisionId,
      verdict: 'rejected',
      rejectedPlan: planRejected,
      cityName,
      quoteFloorUsd: quoteFloor?.winning?.recommendedQuoteFloorUsd ?? null,
      recommendedStrategy: planRejected === 'B' ? 'A' : 'B',
      decisionLabel: `Sales Disagreed with Plan ${planRejected}`,
      summary: `Sales Desk rejected Plan ${planRejected} (${cityName} quote floor ${floorLabel} via ${winningGwLabel}). Foundry Commit stays locked for Plan ${planRejected} until Ops revises or re-submits.`,
      userMessage: justification,
      recommendedPrompt: justification,
      tribalNote: `[Sales Disagreed · Plan ${planRejected} · ${cityName}] ${justification}`.slice(0, 175),
      turn: null,
      sentAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      committedRevision: null,
    });
    setDisagreeMode(false);
    setDisagreeReason('');
    onBackToOps();
  };

  const disagreeQuickReasons = [
    `${cityName} buyer rejected ${floorLabel} via ${winningGwLabel} — need backup LA capacity`,
    `Cannot absorb ${cityName} port flip — test adding a 2-FEU LA backup charter @ $6,200`,
    `Client requested Plan ${selectedPlan === 'B' ? 'A' : 'B'} instead to protect commercial terms`,
  ];

  const showSignOffCard = Boolean(!isCommitted && (hasPlanA || hasPlanB || proposedPlans.length > 0));

  return (
    <aside className="cf-sales-advisor-panel" aria-label="Sales Desk AIP Commercial Advisor">
      <div className="cf-sales-advisor-head">
        <div className="cf-sales-context-top">
          <span className="cf-eyebrow">COMMERCIAL PRICING</span>
          <span
            className={`cf-sales-sync-pill ${
              isPreviewMode ? 'is-preview' : isCommitted ? 'is-live' : 'is-base'
            }`}
          >
            {isPreviewMode
              ? `Preview · Plan ${selectedPlan}`
              : isCommitted
                ? 'Live Committed'
                : 'Live Baseline'}
          </span>
        </div>
        <h3>Sales Quote Desk</h3>
        <p className="cf-sales-advisor-desc">
          {isPreviewMode
            ? `Previewing downstream quote impact of Ops' Plan ${selectedPlan}. Live Ontology stays unchanged until commit.`
            : isCommitted
              ? "Synced live with Ocean Ops' Foundry commit. Quote floors updated across 48,060 U.S. road cells."
              : 'Connected to live Foundry Ontology. Ask AIP how to negotiate customer terms or send clarifications back to Ocean Ops.'}
        </p>
        <button type="button" className="cf-sales-back-btn" onClick={onBackToOps}>
          <ArrowLeft size={13} /> Back to Ocean Ops
        </button>
      </div>

      {(hasPlanA || hasPlanB || proposedPlans.length > 0) && (
        <div className="cf-sales-plan-switcher" role="region" aria-label="Preview recovery plans in Sales Desk">
          <div className="cf-sales-plan-switcher-head">
            <span className="cf-mini-label">PREVIEW PLAN ON SALES DESK</span>
            <small>Compare quote floors &amp; customer impact</small>
          </div>
          <div className="cf-sales-plan-pills" role="group" aria-label="Select plan to preview">
            {hasPlanA && (() => {
              const hs = getPlanHandshake(planHandshakes, activeDecisionId, 'A');
              return (
                <button
                  type="button"
                  className={`cf-sales-plan-pill ${selectedPlan === 'A' ? 'is-active' : ''}`}
                  onClick={() => onSelectPlan('A')}
                >
                  <span className="cf-sales-plan-pill-top">
                    <b>Plan A</b>
                    {hs?.verdict === 'approved' ? (
                      <i className="cf-hs-tag is-approved">✓ OK</i>
                    ) : hs?.verdict === 'rejected' ? (
                      <i className="cf-hs-tag is-rejected">✕ No</i>
                    ) : opsProposal?.plan === 'A' ? (
                      <i className="cf-ops-sent-tag">Ops</i>
                    ) : null}
                  </span>
                  <small>Max Profit{planAProfitUsd !== null ? ` · ${usdWhole(planAProfitUsd)}` : ''}</small>
                </button>
              );
            })()}
            {hasPlanB && (() => {
              const hs = getPlanHandshake(planHandshakes, activeDecisionId, 'B');
              return (
                <button
                  type="button"
                  className={`cf-sales-plan-pill ${selectedPlan === 'B' ? 'is-active' : ''}`}
                  onClick={() => onSelectPlan('B')}
                >
                  <span className="cf-sales-plan-pill-top">
                    <b>Plan B</b>
                    {hs?.verdict === 'approved' ? (
                      <i className="cf-hs-tag is-approved">✓ OK</i>
                    ) : hs?.verdict === 'rejected' ? (
                      <i className="cf-hs-tag is-rejected">✕ No</i>
                    ) : opsProposal?.plan === 'B' ? (
                      <i className="cf-ops-sent-tag">Ops</i>
                    ) : null}
                  </span>
                  <small>Protect Client{planBProfitUsd !== null ? ` · ${usdWhole(planBProfitUsd)}` : ''}</small>
                </button>
              );
            })()}
            {proposedPlans.map(plan => {
              const hs = getPlanHandshake(planHandshakes, activeDecisionId, plan.id);
              return (
                <button
                  key={plan.id}
                  type="button"
                  className={`cf-sales-plan-pill is-proposed ${selectedPlan === plan.id ? 'is-active' : ''}`}
                  onClick={() => onSelectPlan(plan.id)}
                >
                  <span className="cf-sales-plan-pill-top">
                    <b>{plan.label}</b>
                    {hs?.verdict === 'approved' ? (
                      <i className="cf-hs-tag is-approved">✓ OK</i>
                    ) : hs?.verdict === 'rejected' ? (
                      <i className="cf-hs-tag is-rejected">✕ No</i>
                    ) : opsProposal?.plan === plan.id ? (
                      <i className="cf-ops-sent-tag">Ops</i>
                    ) : (
                      <i className="cf-proposed-pill-tag">{plan.createdBy === 'sales' ? 'Sales' : 'Proposed'}</i>
                    )}
                  </span>
                  <small>
                    {plan.result.plan.pnl ? usdWhole(plan.result.plan.pnl.contributionUsd) : 'Modeled'}
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {consequenceBrief && (
        <div
          className={`cf-sales-consequence-card is-${consequenceBrief.severity}`}
          role="region"
          aria-label={`Consequences of Plan ${selectedPlan}`}
        >
          <button
            type="button"
            className="cf-sales-consequence-toggle"
            onClick={() => setConsequencesExpanded(prev => !prev)}
            aria-expanded={consequencesExpanded}
          >
            <div>
              <span className="cf-mini-label">CONSEQUENCES OF THIS DECISION (PLAN {selectedPlan})</span>
              <strong>{consequenceBrief.headline}</strong>
            </div>
            {consequencesExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {consequencesExpanded && (
            <ul>
              {consequenceBrief.bullets.map(bullet => (
                <li key={bullet.label}>
                  <b>{bullet.label}:</b> {bullet.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showSignOffCard && (
        <div
          className={`cf-ops-proposal-card ${disagreeMode || selectedHandshake?.verdict === 'rejected' ? 'is-disagreeing' : ''} ${isCounterPreview && !disagreeMode ? 'is-counter' : ''}`}
          role="region"
          aria-label={`Commercial sign-off for Plan ${selectedPlan}`}
        >
          <div className="cf-ops-proposal-top">
            {disagreeMode || selectedHandshake?.verdict === 'rejected' ? (
              <AlertTriangle size={12} />
            ) : selectedHandshake?.verdict === 'approved' ? (
              <CheckCircle2 size={12} />
            ) : (
              <Briefcase size={12} />
            )}
            <span>
              {disagreeMode
                ? `DISAGREE WITH PLAN ${selectedPlan} · JUSTIFICATION REQUIRED`
                : selectedHandshake?.verdict === 'approved'
                  ? `SALES APPROVED PLAN ${selectedPlan} · UNLOCKED IN OPS`
                  : selectedHandshake?.verdict === 'rejected'
                    ? `SALES DISAGREED WITH PLAN ${selectedPlan} · LOCKED`
                    : isCounterPreview && opsProposal
                      ? `PREVIEWING PLAN ${selectedPlan} (OPS PROPOSED PLAN ${opsProposal.plan})`
                      : opsProposal?.plan === selectedPlan
                        ? `INCOMING FROM OCEAN OPS · SIGN-OFF FOR PLAN ${selectedPlan}`
                        : `COMMERCIAL SIGN-OFF · PLAN ${selectedPlan}`}
            </span>
          </div>

          {selectedHandshake?.verdict === 'approved' && !disagreeMode ? (
            <>
              <p>
                Sales Desk approved <b>Plan {selectedPlan}</b>.{' '}
                {isProposedSelected
                  ? 'Return to Ocean Ops to lock & dispatch this charter plan.'
                  : `Only Plan ${selectedPlan} is unlocked for Foundry Commit in Ocean Ops.`}
              </p>
              <div className="cf-ops-proposal-actions">
                <button
                  type="button"
                  className="cf-sales-send-btn is-approve"
                  onClick={onBackToOps}
                >
                  <CheckCircle2 size={12} /> Return to Ocean Ops (Plan {selectedPlan}) <ArrowRight size={11} />
                </button>
                <button
                  type="button"
                  className="cf-sales-send-btn is-disagree"
                  onClick={() => setDisagreeMode(true)}
                >
                  <XCircle size={12} /> Revoke / Disagree
                </button>
              </div>
            </>
          ) : selectedHandshake?.verdict === 'rejected' && !disagreeMode ? (
            <>
              <p>
                Sales disagreed with <b>Plan {selectedPlan}</b>: “{selectedHandshake.justification}”
              </p>
              <div className="cf-ops-proposal-actions">
                <button
                  type="button"
                  className="cf-sales-send-btn is-approve"
                  onClick={() => handleDirectProposalSignOff(selectedPlan)}
                >
                  <CheckCircle2 size={12} /> Reconsider &amp; Approve Plan {selectedPlan}
                </button>
                <button
                  type="button"
                  className="cf-sales-send-btn is-cancel-disagree"
                  onClick={() => setDisagreeMode(true)}
                >
                  Edit Reason
                </button>
              </div>
            </>
          ) : !disagreeMode ? (
            <>
              <p>
                {isCounterPreview && opsProposal ? (
                  <>
                    Ops sent <b>Plan {opsProposal.plan}</b>, and you are previewing <b>Plan {selectedPlan}</b>. You can counter-propose &amp; approve <b>Plan {selectedPlan}</b> (which rejects Plan {opsProposal.plan}) or switch back.
                  </>
                ) : isProposedSelected ? (
                  <>
                    Review <b>Plan {selectedPlan}</b> quote floors &amp; customer impact. Endorse to send back to Ocean Ops, or disagree with a mandatory reason.
                  </>
                ) : (
                  <>
                    Approve <b>Plan {selectedPlan}</b> to unlock Foundry Commit strictly for Plan {selectedPlan}, or disagree with a mandatory commercial justification.
                  </>
                )}
              </p>
              <input
                id="cf-direct-sales-note"
                name="directSalesNote"
                type="text"
                className="cf-ops-proposal-input"
                value={directSalesNote}
                onChange={e => setDirectSalesNote(e.target.value)}
                placeholder={`Optional tribal note for Plan ${selectedPlan} (e.g. ${cityName} buyer OK with ${floorLabel})`}
                maxLength={140}
              />
              <div className="cf-ops-proposal-actions">
                <button
                  type="button"
                  className="cf-sales-send-btn is-approve"
                  onClick={() => handleDirectProposalSignOff(selectedPlan)}
                >
                  <CheckCircle2 size={12} />{' '}
                  {isProposedSelected
                    ? `Endorse Plan ${selectedPlan} & Send to Ops`
                    : isCounterPreview && opsProposal
                      ? `Counter-Propose & Approve Plan ${selectedPlan}`
                      : `Approve Plan ${selectedPlan} & Unlock Commit`}
                </button>
                <button
                  type="button"
                  className="cf-sales-send-btn is-disagree"
                  onClick={() => setDisagreeMode(true)}
                >
                  <XCircle size={12} /> Disagree
                </button>
              </div>
              {isCounterPreview && opsProposal && (
                <button
                  type="button"
                  className="cf-counter-switch-back"
                  onClick={() => onSelectPlan(opsProposal.plan)}
                >
                  ← Switch back to Ops’ proposed Plan {opsProposal.plan}
                </button>
              )}
            </>
          ) : (
            <div className="cf-disagree-form">
              <label htmlFor="cf-sales-disagree-reason" className="cf-disagree-label">
                Why does Sales Desk disagree with Plan {selectedPlan}? <span>*Required</span>
              </label>
              <div className="cf-disagree-chips">
                {disagreeQuickReasons.map(reason => (
                  <button
                    key={reason}
                    type="button"
                    className="cf-disagree-chip"
                    onClick={() => setDisagreeReason(reason)}
                  >
                    {reason}
                  </button>
                ))}
              </div>
              <textarea
                id="cf-sales-disagree-reason"
                name="disagreeReason"
                rows={2}
                required
                className="cf-ops-proposal-textarea"
                value={disagreeReason}
                onChange={e => setDisagreeReason(e.target.value)}
                placeholder={`Explain objection to Plan ${selectedPlan} (required before sending back to Ocean Ops)…`}
                maxLength={175}
              />
              <div className="cf-ops-proposal-actions">
                <button
                  type="button"
                  className="cf-sales-send-btn is-disagree-submit"
                  disabled={disagreeReason.trim().length < 5}
                  onClick={() => handleDirectProposalDisagree(selectedPlan)}
                >
                  <XCircle size={12} /> Send Plan {selectedPlan} Disagreement &amp; Lock Commit <ArrowRight size={11} />
                </button>
                <button
                  type="button"
                  className="cf-sales-send-btn is-cancel-disagree"
                  onClick={() => {
                    setDisagreeMode(false);
                    setDisagreeReason('');
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="cf-sales-chat-section">
        <div className="cf-whatif-header">
          <MessageSquare size={14} />
          <strong style={{ flex: 1 }}>AIP Commercial Advisor · Loop to Ops</strong>
          {turns.length > 0 && (
            <button
              type="button"
              className="cf-chat-clear"
              onClick={onClearTurns}
              disabled={busy}
              title="Clear Sales AIP chat"
            >
              <RotateCcw size={11} /> Clear
            </button>
          )}
        </div>

        {turns.length === 0 ? (
          <>
            <p className="cf-whatif-intro">
              Ask <b>Palantir AIP Logic</b> to analyze <b>{cityName}</b> quote options or test customer flexibility — then send a verified clarification straight to <b>Ocean Ops</b> for Ontology write-back.
            </p>
            <div className="cf-whatif-chips">
              {quickPrompts.map((q, i) => (
                <button
                  key={`${q}-${i}`}
                  type="button"
                  className="cf-whatif-chip"
                  disabled={!isLive || busy}
                  onClick={() => onAskAip(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div ref={threadRef} className="cf-chat-thread cf-sales-chat-thread" aria-live="polite">
            {turns.map((turn, idx) => {
              const isLatest = idx === turns.length - 1;
              const linkedPlan = proposedPlans.find(p => p.turnId === turn.id) ?? null;
              const isSelectedTurn = Boolean(linkedPlan && selectedPlan === linkedPlan.id);
              const isDismissed = dismissedTurnIds.includes(turn.id);
              const nextPlanLabel = `Plan C${proposedPlans.length + 1}`;
              const isSentForTurn = Boolean(sentClarification?.id.startsWith(`sales-clar-${turn.id}-`));
              return (
                <div key={turn.id} className="cf-chat-turn">
                  <div className="cf-chat-user">{turn.userMessage}</div>
                  <div className="cf-chat-aip">
                    <div className="cf-chat-aip-meta">
                      <span>
                        <Sparkles size={11} /> AIP Sales Advisor
                      </span>
                      <small>{(turn.aipLatencyMs / 1000).toFixed(1)}s</small>
                    </div>
                    <p>{turn.aipReply}</p>

                    {turn.result && (
                      <div
                        onClick={() => {
                          if (linkedPlan) onSelectTurn(turn);
                        }}
                        style={{ cursor: linkedPlan ? 'pointer' : 'default' }}
                        className={`cf-whatif-result ${isSelectedTurn ? 'is-selected' : ''} ${!turn.result.plan.pnl ? 'is-infeasible' : ''}`}
                      >
                        <div className="cf-whatif-res-top">
                          <span>
                            <b>{turn.result.plan.pnl ? 'Live HiGHS MILP' : 'INFEASIBLE'}</b> · {turn.result.latencyMs} ms
                          </span>
                          <strong>
                            {turn.result.plan.pnl ? usd(turn.result.plan.pnl.contributionUsd) : 'Infeasible'}
                          </strong>
                        </div>
                        {turn.result.plan.pnl && (
                          <div className="cf-whatif-res-sub">
                            <span>
                              {(turn.result.plan.lateStrategicOrderIds ?? []).length === 0
                                ? 'Strategic protected'
                                : `${turn.result.plan.lateStrategicOrderIds?.join(', ')} late`}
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

                    <div className="cf-sales-handoff-row">
                      {isSentForTurn ? (
                        <button
                          type="button"
                          className="cf-sales-send-btn is-sent"
                          onClick={onBackToOps}
                        >
                          <CheckCircle2 size={12} />{' '}
                          {sentClarification?.committedRevision
                            ? 'Committed to Live Foundry'
                            : `${sentClarification?.decisionLabel} · Commit in Ops`}{' '}
                          <ArrowRight size={11} />
                        </button>
                      ) : (
                        <div className="cf-sales-decision-actions">
                          <button
                            type="button"
                            className="cf-sales-send-btn is-approve"
                            onClick={() => handleSendTurn(turn, 'B')}
                          >
                            Approve Plan B &amp; Send to Ops <ArrowRight size={11} />
                          </button>
                          <div className="cf-sales-decision-sub">
                            <button
                              type="button"
                              className="cf-sales-send-btn is-secondary"
                              onClick={() => handleSendTurn(turn, 'A')}
                            >
                              Request Plan A
                            </button>
                            {turn.result?.plan.pnl && (
                              <button
                                type="button"
                                className="cf-sales-send-btn is-secondary"
                                onClick={() => handleSendTurn(turn, 'C')}
                              >
                                Send Plan C Lever
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {isLatest && turn.followUpSuggestions.length > 0 && (
                      <div className="cf-chat-followups">
                        {turn.followUpSuggestions.slice(0, 2).map((sug, sugIdx) => (
                          <button
                            key={`${sug}-${sugIdx}`}
                            type="button"
                            className="cf-whatif-chip"
                            disabled={!isLive || busy}
                            onClick={() => onAskAip(sug)}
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
            {busy && (
              <div className="cf-chat-thinking">
                <LoaderCircle size={13} className="af-spin" />
                <span>AIP Logic is checking {cityName} quote options &amp; live Foundry HiGHS…</span>
              </div>
            )}
          </div>
        )}

        {turns.length === 0 && busy && (
          <div className="cf-chat-thinking">
            <LoaderCircle size={13} className="af-spin" />
            <span>AIP Logic is checking {cityName} quote options &amp; live Foundry HiGHS…</span>
          </div>
        )}

        <div className="cf-whatif-input-row">
          <input
            id="cf-sales-aip-input"
            name="salesAipPrompt"
            type="text"
            value={prompt}
            onChange={e => onPromptChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && isLive && !busy && prompt.trim()) {
                onAskAip();
              }
            }}
            placeholder={
              isLive
                ? `Ask AIP about ${cityName} quotes or Ops levers…`
                : 'Sign in to Foundry to chat with AIP Logic…'
            }
            aria-label="Ask AIP Sales Commercial Advisor"
          />
          <button
            type="button"
            className="cf-btn cf-btn-primary cf-btn-sm"
            disabled={!isLive || busy || !prompt.trim()}
            onClick={() => onAskAip()}
          >
            {busy ? <LoaderCircle size={13} className="af-spin" /> : <Send size={12} />}
            Ask
          </button>
        </div>
      </div>
    </aside>
  );
}
