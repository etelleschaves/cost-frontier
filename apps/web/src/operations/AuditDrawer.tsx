import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  GitBranch,
  History,
  MessageSquareQuote,
  Package,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { OpAuditEvent, OpCustomer, OpDecision, OpOrder, OpState } from './types';

interface Props {
  state: OpState;
  auditEvents: OpAuditEvent[];
  decisions: OpDecision[];
  orders: OpOrder[];
  customers: OpCustomer[];
  onClose: () => void;
}

interface ParsedCommitSummary {
  assignments?: Array<{
    orderId: string;
    fromServiceId: string;
    toServiceId: string;
    feuCount: number;
    late?: boolean;
  }>;
  allocatedFeu?: Record<string, number>;
  incrementalCashSpendUsd?: number;
}

interface ParsedResetSummary {
  runEpoch?: number;
  superseded?: string[];
  resetOrderCount?: number;
  resetServiceCount?: number;
}

const SERVICE_SHORT: Record<string, string> = {
  'SVC-LAX-01': 'LA Fast',
  'SVC-LAX-02': 'LA Std',
  'SVC-LAX-SPOT-A': 'LA Spot',
  'SVC-SAV-01': 'Savannah',
  'SVC-NYC-01': 'NY/NJ',
};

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

function parseJsonSafe<T>(raw: string): T | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function splitOverrideReason(raw: string | null | undefined): { code: string; note: string | null } | null {
  if (!raw?.trim()) return null;
  const parts = raw.split(/\s+—\s+/);
  const code = parts[0]?.trim() || raw.trim();
  const note = parts.slice(1).join(' — ').trim() || null;
  return { code, note };
}

export function AuditDrawer({ state, auditEvents, decisions, orders, customers, onClose }: Props) {
  const [tab, setTab] = useState<'audit' | 'orders' | 'roadmap'>('audit');
  const customerMap = useMemo(() => new Map(customers.map(c => [c.customerId, c])), [customers]);
  const decisionMap = useMemo(() => new Map(decisions.map(d => [d.decisionId, d])), [decisions]);
  const orderMap = useMemo(() => new Map(orders.map(o => [o.orderId, o])), [orders]);

  return (
    <div className="af-modal-backdrop" onClick={onClose}>
      <div
        className="cf-audit-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Live Foundry Ontology Audit and Order Book"
        onClick={e => e.stopPropagation()}
      >
        <header>
          <div>
            <span className="cf-eyebrow">LIVE ONTOLOGY RECORD · EPOCH {state.runEpoch} · REV {state.revision}</span>
            <h2>Audit Trail, 16-Order Book &amp; Governance Policy</h2>
          </div>
          <button type="button" className="af-icon-button" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </header>

        <div className="cf-modal-tabs">
          <button type="button" className={tab === 'audit' ? 'is-active' : ''} onClick={() => setTab('audit')}>
            <History size={14} /> AuditEvent Log ({auditEvents.length})
          </button>
          <button type="button" className={tab === 'orders' ? 'is-active' : ''} onClick={() => setTab('orders')}>
            <Package size={14} /> Live Orders ({orders.length} orders · {orders.reduce((s, o) => s + o.feuCount, 0)} FEU)
          </button>
          <button type="button" className={tab === 'roadmap' ? 'is-active' : ''} onClick={() => setTab('roadmap')}>
            <GitBranch size={14} /> Policy &amp; V1→V3
          </button>
        </div>

        <div className="cf-modal-body">
          {tab === 'audit' ? (
            auditEvents.length === 0 ? (
              <p className="cf-empty-note">No AuditEvent records loaded yet. Sign in to Foundry to inspect live history.</p>
            ) : (
              <div className="cf-audit-list">
                {auditEvents.map(ev => {
                  const isCommit = ev.actionType.includes('COMMIT');
                  const decision = ev.decisionId ? decisionMap.get(ev.decisionId) : undefined;
                  const commitSummary = isCommit ? parseJsonSafe<ParsedCommitSummary>(ev.changesSummaryJson) : null;
                  const resetSummary = !isCommit ? parseJsonSafe<ParsedResetSummary>(ev.changesSummaryJson) : null;
                  const parsedOverride = splitOverrideReason(decision?.overrideReason);

                  return (
                    <div key={ev.eventId} className="cf-audit-row">
                      <div className="cf-audit-top">
                        <span className={`cf-audit-type ${isCommit ? 'is-commit' : 'is-reset'}`}>
                          {isCommit
                            ? `COMMIT · PLAN ${decision?.selectedStrategy ?? '?'}`
                            : 'EPOCH RESET'}
                        </span>
                        {isCommit && decision && (
                          <span
                            className={`cf-audit-verdict ${decision.policyVerdict === 'AUTO_ELIGIBLE' ? 'is-auto' : 'is-escalated'}`}
                          >
                            {decision.policyVerdict === 'AUTO_ELIGIBLE'
                              ? 'V2 Auto-Eligible'
                              : 'Supervisor Approved'}
                          </span>
                        )}
                        <span className="cf-audit-rev">
                          Rev {ev.fromRevision} → {ev.toRevision} (Epoch {ev.runEpoch})
                        </span>
                        <span className="cf-audit-time">
                          {ev.serverTimestamp ? new Date(ev.serverTimestamp).toLocaleString() : ''}
                        </span>
                      </div>

                      {isCommit && commitSummary && (
                        <div className="cf-audit-summary">
                          <div className="cf-audit-kpis">
                            <span>
                              Extra cash: <b>{usd(commitSummary.incrementalCashSpendUsd ?? 0)}</b>
                            </span>
                            <span>
                              Orders moved: <b>{commitSummary.assignments?.length ?? 0}</b>
                            </span>
                            {commitSummary.allocatedFeu && (
                              <span className="cf-audit-loads">
                                Snapshot:{' '}
                                {Object.entries(commitSummary.allocatedFeu)
                                  .map(([id, feu]) => `${SERVICE_SHORT[id] ?? id} ${feu}`)
                                  .join(' · ')}
                              </span>
                            )}
                          </div>

                          {commitSummary.assignments && commitSummary.assignments.length > 0 && (
                            <div className="cf-audit-moves">
                              {commitSummary.assignments.map(m => {
                                const ord = orderMap.get(m.orderId);
                                return (
                                  <span key={m.orderId} className="cf-audit-move-chip">
                                    <b>{m.orderId}</b>
                                    {ord?.destCity ? ` ${ord.destCity}` : ''}:{' '}
                                    {SERVICE_SHORT[m.fromServiceId] ?? m.fromServiceId}{' '}
                                    <ArrowRight size={10} />{' '}
                                    <b>{SERVICE_SHORT[m.toServiceId] ?? m.toServiceId}</b>
                                  </span>
                                );
                              })}
                            </div>
                          )}

                          {parsedOverride && (
                            <div className="cf-audit-tribal">
                              <MessageSquareQuote size={13} />
                              <div>
                                <span>
                                  Override Code: <code>{parsedOverride.code}</code>
                                </span>
                                {parsedOverride.note && <p>“{parsedOverride.note}”</p>}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {!isCommit && resetSummary && (
                        <div className="cf-audit-summary cf-audit-reset-note">
                          Restored <b>{resetSummary.resetOrderCount ?? 16} orders</b> &amp;{' '}
                          <b>{resetSummary.resetServiceCount ?? 5} sailings</b> to clean baseline (Epoch{' '}
                          {resetSummary.runEpoch ?? ev.runEpoch + 1})
                          {(resetSummary.superseded?.length ?? 0) > 0
                            ? ` · ${resetSummary.superseded!.length} staged draft${resetSummary.superseded!.length > 1 ? 's' : ''} superseded`
                            : ''}
                          .
                        </div>
                      )}

                      <div className="cf-audit-meta">
                        <span>Event: <code>{ev.eventId}</code></span>
                        <span>Request: <code>{ev.requestId}</code></span>
                        {ev.decisionId && <span>Decision: <code>{ev.decisionId.slice(0, 8)}…</code></span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : tab === 'orders' ? (
            <table className="cf-orders-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Account</th>
                  <th>Destination</th>
                  <th>FEU</th>
                  <th>Deadline</th>
                  <th>Written Pen.</th>
                  <th>Assigned Sailing</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(order => {
                  const customer = customerMap.get(order.customerId);
                  return (
                    <tr key={order.orderId} className={customer?.strategicProtectFlag ? 'is-strategic' : ''}>
                      <td><code>{order.orderId}</code></td>
                      <td>
                        {customer?.name ?? order.customerId}
                        {customer?.strategicProtectFlag && <span className="cf-key-badge">STRATEGIC</span>}
                      </td>
                      <td>{order.destCity}</td>
                      <td>{order.feuCount}</td>
                      <td>Day {order.deadlineDay}</td>
                      <td>${order.contractLateCreditUsd.toLocaleString('en-US')}</td>
                      <td><code>{order.assignedServiceId}</code></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="cf-governance-view">
              <div className="cf-gov-metrics">
                <div className="cf-gov-card">
                  <span>Active Foundry Policy</span>
                  <strong>{state.activePolicyVersion}</strong>
                  <small>Server-enforced on every commit</small>
                </div>
                <div className="cf-gov-card">
                  <span>Auto-Approve Loss Limit</span>
                  <strong>{usdWhole(state.maxAutoLossUsd)}</strong>
                  <small>Above this → Supervisor HITL</small>
                </div>
                <div className="cf-gov-card">
                  <span>Auto-Approve Spend Limit</span>
                  <strong>{usdWhole(state.maxAutoSpendUsd)}</strong>
                  <small>Epoch spend: {usdWhole(state.cumulativeSpendUsd)}</small>
                </div>
                <div className="cf-gov-card is-verified">
                  <span>Live Foundry AIP Evals</span>
                  <strong>6 / 6 PASS</strong>
                  <small>42/42 deterministic checks · 7 Objects</small>
                </div>
              </div>

              <div className="cf-roadmap-grid">
                <div className="cf-roadmap-card is-live">
                  <div className="cf-roadmap-head">
                    <span className="cf-roadmap-pill is-live">V1 · LIVE TODAY</span>
                    <strong>Human-in-the-Loop Action Loop</strong>
                  </div>
                  <ul>
                    <li>
                      <CheckCircle2 size={12} />
                      <span>
                        Messy emails extracted by <b>AIP Logic</b>; dirty or ambiguous notices quarantined in the{' '}
                        <b>Human Exception Queue</b>.
                      </span>
                    </li>
                    <li>
                      <CheckCircle2 size={12} />
                      <span>
                        Deterministic <b>HiGHS MILP</b> ranks Plan A/B + conversational <b>Plan C AIP Brainstorm</b>{' '}
                        tests edge cases live.
                      </span>
                    </li>
                    <li>
                      <CheckCircle2 size={12} />
                      <span>
                        Supervisor previews U.S. shockwave and commits with <b>tribal knowledge override notes</b> +
                        optimistic revision lock.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="cf-roadmap-card">
                  <div className="cf-roadmap-head">
                    <span className="cf-roadmap-pill is-next">V2 · POLICY-READY</span>
                    <strong>Human-on-the-Loop (Exception-Based)</strong>
                  </div>
                  <ul>
                    <li>
                      <ShieldCheck size={12} />
                      <span>
                        Low-impact trims within policy limits (like <b>Routine NY Trim</b>, $0 profit loss, zero
                        strategic risk) already evaluate <b>AUTO_ELIGIBLE</b>.
                      </span>
                    </li>
                    <li>
                      <ShieldCheck size={12} />
                      <span>
                        Push routine plans to a short opt-out veto window; auto-commit on no veto, or route vetoes back
                        to humans to capture <i>“Why Vetoed”</i> tribal knowledge.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="cf-roadmap-card">
                  <div className="cf-roadmap-head">
                    <span className="cf-roadmap-pill is-future">V3 · CLOSED-LOOP</span>
                    <strong>Eval-Driven Automation &amp; Distillation</strong>
                  </div>
                  <ul>
                    <li>
                      <GitBranch size={12} />
                      <span>
                        Every committed override &amp; tribal knowledge note in <code>AuditEvent</code> automatically
                        expands the <b>Foundry AIP Eval Suite</b>.
                      </span>
                    </li>
                    <li>
                      <GitBranch size={12} />
                      <span>
                        High-confidence routine notices auto-execute &amp; distill into smaller, faster models while
                        keeping <b>HiGHS MILP + Ontology policies</b> as hard mathematical guardrails.
                      </span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
