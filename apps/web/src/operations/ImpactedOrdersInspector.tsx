import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  MapPin,
  Package,
  ShieldAlert,
  Ship,
  Sparkles,
  X,
} from 'lucide-react';
import {
  BASELINE_SEED,
  type GatewayCode,
  type OpCustomer,
  type OpOrder,
  type OpService,
  type OpState,
  type SolverPlan,
} from './types';

const GATEWAY_COLOR: Record<GatewayCode, string> = {
  USLAX: '#70a7a0',
  USSAV: '#b79b71',
  USNYC: '#8b94be',
};

const GATEWAY_SHORT: Record<GatewayCode, string> = {
  USLAX: 'LA / LB',
  USSAV: 'Savannah',
  USNYC: 'NY / NJ',
};

function plainSailing(serviceId: string): string {
  const map: Record<string, string> = {
    'SVC-LAX-01': 'LA Fast',
    'SVC-LAX-02': 'LA Std',
    'SVC-SAV-01': 'Savannah',
    'SVC-NYC-01': 'NY / NJ',
    'SVC-LAX-SPOT-A': 'LA Spot',
    'SVC-CHARTER-C': 'Charter C',
  };
  if (map[serviceId]) return map[serviceId];
  const charterMatch = serviceId.match(/^SVC-CHARTER-([A-Z0-9]+)$/i);
  if (charterMatch) return `Charter ${charterMatch[1].toUpperCase()}`;
  return serviceId;
}

export interface EvaluatedOrderView {
  order: OpOrder;
  customer: OpCustomer | undefined;
  baselineServiceId: string;
  activeServiceId: string;
  activeGateway: GatewayCode;
  moved: boolean;
  onDisruptedVessel: boolean;
  arrivalDay: number | null;
  effectiveDeadlineDay: number;
  deadlineDeltaDays: number;
  late: boolean;
  isStrategic: boolean;
}

export function evaluateOrderViews(params: {
  orders: OpOrder[];
  customers: OpCustomer[];
  services: OpService[];
  activePlan: SolverPlan | null;
  disruptedServiceId: string | null;
  isBeforeMode: boolean;
  deadlineOverrides?: Record<string, number> | null;
}): EvaluatedOrderView[] {
  const { orders, customers, services, activePlan, disruptedServiceId, isBeforeMode, deadlineOverrides } = params;
  const customerMap = new Map(customers.map(c => [c.customerId, c]));
  const baselineOrderMap = new Map(BASELINE_SEED.orders.map(o => [o.orderId, o]));
  const serviceMap = new Map<string, OpService>();
  for (const s of BASELINE_SEED.services) serviceMap.set(s.serviceId, s);
  for (const s of services) serviceMap.set(s.serviceId, s);

  const assignmentMap = new Map(
    (!isBeforeMode && activePlan?.orderAssignments ? activePlan.orderAssignments : []).map(a => [
      a.orderId,
      a,
    ]),
  );

  const rows: EvaluatedOrderView[] = orders.map(order => {
    const customer = customerMap.get(order.customerId);
    const baselineServiceId = baselineOrderMap.get(order.orderId)?.assignedServiceId ?? order.assignedServiceId;
    const assign = assignmentMap.get(order.orderId);
    const activeServiceId = isBeforeMode
      ? baselineServiceId
      : assign?.toServiceId ?? order.assignedServiceId;

    const svc = serviceMap.get(activeServiceId);
    const activeGateway: GatewayCode = (svc?.gatewayPort as GatewayCode | undefined) ?? 'USLAX';
    const inlandDays =
      activeGateway === 'USLAX'
        ? order.inlandDaysLax
        : activeGateway === 'USSAV'
          ? order.inlandDaysSav
          : order.inlandDaysNyc;
    const arrivalDay =
      assign && !isBeforeMode
        ? assign.arrivalDay
        : svc
          ? svc.cargoAvailableDay + inlandDays
          : null;
    const effectiveDeadlineDay =
      !isBeforeMode && deadlineOverrides && Number.isFinite(deadlineOverrides[order.orderId])
        ? deadlineOverrides[order.orderId]
        : order.deadlineDay;
    const deadlineDeltaDays = effectiveDeadlineDay - order.deadlineDay;
    const late =
      assign && !isBeforeMode
        ? assign.late
        : arrivalDay !== null
          ? arrivalDay > effectiveDeadlineDay + 1e-6
          : false;
    const moved = !isBeforeMode && activeServiceId !== baselineServiceId;
    const onDisruptedVessel = Boolean(
      disruptedServiceId && (baselineServiceId === disruptedServiceId || activeServiceId === disruptedServiceId),
    );
    return {
      order,
      customer,
      baselineServiceId,
      activeServiceId,
      activeGateway,
      moved,
      onDisruptedVessel,
      arrivalDay,
      effectiveDeadlineDay,
      deadlineDeltaDays,
      late,
      isStrategic: Boolean(customer?.strategicProtectFlag),
    };
  });

  // Sort: Strategic first, then late, then moved, then on disrupted vessel, then orderId
  return rows.sort((a, b) => {
    if (a.isStrategic !== b.isStrategic) return a.isStrategic ? -1 : 1;
    if (a.late !== b.late) return a.late ? -1 : 1;
    if (a.moved !== b.moved) return a.moved ? -1 : 1;
    if (a.onDisruptedVessel !== b.onDisruptedVessel) return a.onDisruptedVessel ? -1 : 1;
    return a.order.orderId.localeCompare(b.order.orderId);
  });
}

interface Props {
  orderViews: EvaluatedOrderView[];
  selectedOrderId: string;
  onSelectOrder: (orderId: string) => void;
  state: OpState;
  disruptedServiceId: string | null;
  isPreviewMode: boolean;
  isBeforeMode: boolean;
  isCommitted: boolean;
  previewLabel: string | null;
  canCompareBeforeAfter: boolean;
  shockwaveHeadline: string | null;
  onOpenSalesDesk: () => void;
  onClose: () => void;
}

export function ImpactedOrdersInspector({
  orderViews,
  selectedOrderId,
  onSelectOrder,
  state,
  disruptedServiceId,
  isPreviewMode,
  isBeforeMode,
  isCommitted,
  previewLabel,
  canCompareBeforeAfter,
  shockwaveHeadline,
  onOpenSalesDesk,
  onClose,
}: Props) {
  const [filter, setFilter] = useState<'impacted' | 'all'>('impacted');
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const impactedOrders = useMemo(
    () => orderViews.filter(v => v.moved || v.late || v.onDisruptedVessel || v.isStrategic),
    [orderViews],
  );

  useEffect(() => {
    if (
      filter === 'impacted' &&
      impactedOrders.length > 0 &&
      selectedOrderId &&
      orderViews.some(v => v.order.orderId === selectedOrderId) &&
      !impactedOrders.some(v => v.order.orderId === selectedOrderId)
    ) {
      setFilter('all');
    }
  }, [filter, impactedOrders, orderViews, selectedOrderId]);

  useEffect(() => {
    const el = cardRefs.current[selectedOrderId];
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedOrderId, filter]);

  const visibleOrders = filter === 'impacted' && impactedOrders.length > 0 ? impactedOrders : orderViews;
  const selectedView =
    orderViews.find(v => v.order.orderId === selectedOrderId) ?? visibleOrders[0] ?? null;

  const movedCount = orderViews.filter(v => v.moved).length;
  const lateCount = orderViews.filter(v => v.late).length;

  return (
    <section className="cf-inspector cf-ops-orders-panel" aria-label="Ocean Ops impacted booked orders">
      <header className="cf-inspector-header">
        <div>
          <span className="cf-eyebrow">
            {isBeforeMode
              ? 'OCEAN OPS · BEFORE DISRUPTION'
              : isPreviewMode
                ? `OCEAN OPS · ${previewLabel ?? 'PREVIEW'} BOOK`
                : isCommitted
                  ? 'OCEAN OPS · LIVE COMMITTED'
                  : 'OCEAN OPS · BOOKED CONTAINERS'}
          </span>
          <h2>
            <Package size={16} /> Predetermined Client Book
          </h2>
        </div>
        <button type="button" className="af-icon-button" onClick={onClose} aria-label="Close booked orders inspector">
          <X size={16} />
        </button>
      </header>

      <div className="cf-ops-book-subbar">
        <div className="cf-ops-filter-pills" role="group" aria-label="Filter booked orders">
          <button
            type="button"
            className={filter === 'impacted' ? 'is-active' : ''}
            onClick={() => setFilter('impacted')}
          >
            {disruptedServiceId ? `Impacted (${impactedOrders.length})` : `Affected (${impactedOrders.length})`}
          </button>
          <button
            type="button"
            className={filter === 'all' ? 'is-active' : ''}
            onClick={() => setFilter('all')}
          >
            All {orderViews.length} Orders
          </button>
        </div>
        <span className="cf-ops-book-summary">
          {isBeforeMode
            ? 'Baseline assignments'
            : movedCount > 0 || lateCount > 0
              ? `${movedCount} moved · ${lateCount === 0 ? 'All on time' : `${lateCount} late`}`
              : 'All 16 on baseline'}
        </span>
      </div>

      {selectedView && (
        <div className="cf-ops-trace-bar">
          <MapPin size={13} />
          <span>
            Tracing <b>{selectedView.order.orderId}</b> ({selectedView.customer?.name ?? 'Standard'}) →{' '}
            <b>{selectedView.order.destCity}</b> via <b>{GATEWAY_SHORT[selectedView.activeGateway]}</b>
          </span>
        </div>
      )}

      <div className="cf-inspector-body cf-ops-order-list">
        {visibleOrders.map(view => {
          const isSelected = view.order.orderId === selectedView?.order.orderId;
          return (
            <button
              key={view.order.orderId}
              ref={el => {
                cardRefs.current[view.order.orderId] = el;
              }}
              type="button"
              onClick={() => onSelectOrder(view.order.orderId)}
              className={`cf-order-card ${isSelected ? 'is-selected' : ''} ${view.isStrategic ? 'is-strategic' : ''} ${view.late ? 'is-late' : ''}`}
            >
              <div className="cf-order-card-top">
                <div className="cf-order-id-group">
                  <strong>{view.order.orderId}</strong>
                  <span className="cf-order-city">{view.order.destCity}</span>
                  <span className="cf-order-feu">{view.order.feuCount}×40ft</span>
                </div>
                <span
                  className={`cf-order-status-pill ${
                    view.late
                      ? 'is-late'
                      : view.moved
                        ? 'is-moved'
                        : view.isStrategic && !isBeforeMode && canCompareBeforeAfter
                          ? 'is-protected'
                          : view.onDisruptedVessel && !canCompareBeforeAfter
                            ? 'is-exposed'
                            : 'is-steady'
                  }`}
                >
                  {view.late ? (
                    <>
                      <AlertTriangle size={10} /> Late
                    </>
                  ) : view.moved ? (
                    <>Rerouted</>
                  ) : view.isStrategic && !isBeforeMode && canCompareBeforeAfter ? (
                    <>
                      <CheckCircle2 size={10} /> Protected
                    </>
                  ) : view.onDisruptedVessel && !canCompareBeforeAfter ? (
                    <>Exposed</>
                  ) : (
                    <>On Time</>
                  )}
                </span>
              </div>

              <div className="cf-order-customer-row">
                <span>{view.customer?.name ?? view.order.customerId}</span>
                {view.isStrategic && (
                  <span className="cf-order-rfp-tag">
                    <ShieldAlert size={10} /> $4.2M RFP
                  </span>
                )}
              </div>

              <div className="cf-order-route-row">
                <span className="cf-order-ship">
                  <span
                    className="cf-gw-dot"
                    style={{ background: GATEWAY_COLOR[view.activeGateway] }}
                  />
                  {view.moved ? (
                    <>
                      <span className="cf-order-from">{plainSailing(view.baselineServiceId)}</span>
                      <ArrowRight size={10} />
                      <b>{plainSailing(view.activeServiceId)}</b>
                    </>
                  ) : (
                    <>
                      <Ship size={11} />
                      <b>{plainSailing(view.activeServiceId)}</b>
                    </>
                  )}
                </span>
                <span className={`cf-order-timing ${view.late ? 'is-late' : ''}`}>
                  {view.arrivalDay !== null ? `Day ${view.arrivalDay.toFixed(1)}` : '—'} / Due {view.effectiveDeadlineDay}
                  {view.deadlineDeltaDays !== 0
                    ? ` (${view.deadlineDeltaDays > 0 ? `+${view.deadlineDeltaDays}d` : `${view.deadlineDeltaDays}d`})`
                    : ''}
                </span>
              </div>
            </button>
          );
        })}

        {/* CROSS-PERSONA HANDOFF CTA: OCEAN OPS -> SALES DESK */}
        <div className={`cf-handoff-card ${isCommitted && !isPreviewMode ? 'is-live-commit' : ''}`}>
          <div className="cf-handoff-text">
            <span className="cf-handoff-eyebrow">
              <Sparkles size={11} /> CROSS-TEAM ONTOLOGY RIPPLE
            </span>
            <strong>
              {isPreviewMode
                ? `Preview Sales Desk (${previewLabel ?? 'Uncommitted'})`
                : isCommitted
                  ? 'See Sales Desk Impact (Live State)'
                  : canCompareBeforeAfter
                    ? `Preview Sales Desk (${previewLabel ?? 'Uncommitted'})`
                    : 'Switch to Sales Quote Desk'}
            </strong>
            <p>
              {shockwaveHeadline ??
                'Quote a new 40ft container to any U.S. city against the exact ship space left open by Ocean Ops.'}
            </p>
          </div>
          <button type="button" className="cf-handoff-btn" onClick={onOpenSalesDesk}>
            Open Sales Desk <ArrowRight size={13} />
          </button>
        </div>
      </div>
    </section>
  );
}
