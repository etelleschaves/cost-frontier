import { ArrowRight, Building2, CheckCircle2, Info, MapPin, ShieldAlert, Ship, TrendingUp, Truck, X } from 'lucide-react';
import {
  FEATURED_WATERSHED_CITIES,
  type CityQuoteFloor,
  type GatewayCode,
  type OpState,
} from './types';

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

const GATEWAY_LABEL: Record<GatewayCode, string> = {
  USLAX: 'Los Angeles / LB',
  USSAV: 'Savannah',
  USNYC: 'New York / NJ',
};

const GATEWAY_COLOR: Record<GatewayCode, string> = {
  USLAX: '#70a7a0',
  USSAV: '#b79b71',
  USNYC: '#8b94be',
};

export interface CityChipBadge {
  flippedGateway: boolean;
  deltaUsd: number;
}

export interface SalesCustomerAccount {
  customerId: string;
  name: string;
  tier: string;
  strategicProtectFlag: boolean;
  commercialNote: string;
  primaryCity: string;
  markets: string[];
  bookedOrdersCount: number;
  bookedFeu: number;
  lateCount: number;
  movedCount: number;
  quoteDeltaUsd: number | null;
  flippedGateway: boolean;
}

interface Props {
  quoteFloor: CityQuoteFloor | null;
  state: OpState;
  isLive: boolean;
  isPreviewMode: boolean;
  isBeforeMode?: boolean;
  canCompareBeforeAfter?: boolean;
  previewLabel: string | null;
  targetMarginPct: number;
  cityBadges?: Record<string, CityChipBadge>;
  customerAccounts?: SalesCustomerAccount[];
  selectedCustomerId?: string | null;
  onSelectCustomer?: (customer: SalesCustomerAccount) => void;
  primaryImpactedCity?: string;
  onTargetMarginChange: (pct: number) => void;
  onSelectCityName: (cityName: string) => void;
  onClose: () => void;
}

export function QuoteFloorInspector({
  quoteFloor,
  state,
  isLive,
  isPreviewMode,
  isBeforeMode = false,
  canCompareBeforeAfter = false,
  previewLabel,
  targetMarginPct,
  cityBadges,
  customerAccounts = [],
  selectedCustomerId = null,
  onSelectCustomer,
  primaryImpactedCity = 'Kansas City',
  onTargetMarginChange,
  onSelectCityName,
  onClose,
}: Props) {
  if (!quoteFloor) return null;
  const { winning, baselineWinning, options, flippedGateway, flippedService, buyCostDeltaUsd } = quoteFloor;
  const isImpactedCity = flippedGateway || flippedService;
  const activeCustomer =
    customerAccounts.find(c => c.customerId === selectedCustomerId) ??
    customerAccounts.find(c => c.primaryCity === quoteFloor.cityName) ??
    null;

  return (
    <section className="cf-inspector cf-sales-inspector" aria-label="Sales Desk next-container quote-floor inspector">
      <header className="cf-inspector-header">
        <div>
          <span
            className={`cf-eyebrow ${
              isBeforeMode
                ? ''
                : isPreviewMode
                  ? 'is-preview-amber'
                  : isLive
                    ? 'is-live-green'
                    : ''
            }`}
          >
            {isBeforeMode
              ? 'SALES DESK · BEFORE OPS DECISION'
              : isPreviewMode
                ? `SALES DESK · SIMULATED PREVIEW (${previewLabel ?? 'UNCOMMITTED'})`
                : isLive
                  ? 'SALES DESK · LIVE ONTOLOGY'
                  : 'SALES DESK · QUOTE SIMULATOR'}
          </span>
          <h2>
            <Building2 size={16} /> {activeCustomer ? activeCustomer.name : quoteFloor.cityName}
          </h2>
          <p className="cf-sales-subline">
            Customer grain · Pricing next 40ft container into <b>{quoteFloor.cityName}</b>
          </p>
        </div>
        <button type="button" className="af-icon-button" onClick={onClose} aria-label="Close quote floor inspector">
          <X size={16} />
        </button>
      </header>

      {isPreviewMode && !isBeforeMode && (
        <div className="cf-sales-gov-banner is-preview">
          Previewing uncommitted <b>{previewLabel}</b> from Ocean Ops — live Sales quotes stay on{' '}
          <b>current live state</b> until Ops commits.
        </div>
      )}

      {customerAccounts.length > 0 && (
        <div className="cf-sales-accounts-section" aria-label="Customer accounts impacted">
          <div className="cf-sales-accounts-head">
            <span className="cf-mini-label">CUSTOMER ACCOUNTS · SALES DECISION GRAIN</span>
            <span className="cf-sales-accounts-hint">{customerAccounts.length} accounts</span>
          </div>
          <div className="cf-sales-accounts-grid">
            {customerAccounts.map(acc => {
              const isSelected = activeCustomer?.customerId === acc.customerId;
              const isRfpAtRisk = acc.strategicProtectFlag && acc.lateCount > 0 && !isBeforeMode;
              const isRfpProtected =
                acc.strategicProtectFlag && acc.lateCount === 0 && canCompareBeforeAfter && !isBeforeMode;
              const hasDelta =
                !isBeforeMode &&
                canCompareBeforeAfter &&
                acc.quoteDeltaUsd !== null &&
                (acc.flippedGateway || Math.abs(acc.quoteDeltaUsd) >= 1);
              return (
                <button
                  key={acc.customerId}
                  type="button"
                  className={`cf-customer-card ${isSelected ? 'is-selected' : ''} ${acc.strategicProtectFlag ? 'is-strategic' : ''} ${isRfpAtRisk ? 'is-risk' : ''}`}
                  onClick={() => {
                    if (onSelectCustomer) {
                      onSelectCustomer(acc);
                    } else {
                      onSelectCityName(acc.primaryCity);
                    }
                  }}
                >
                  <div className="cf-customer-card-top">
                    <strong>{acc.name.replace(' General Freight', '')}</strong>
                    {acc.strategicProtectFlag ? (
                      <span className="cf-customer-rfp-pill">
                        <ShieldAlert size={9} /> $4.2M
                      </span>
                    ) : (
                      <span className="cf-customer-tier-pill">{acc.tier}</span>
                    )}
                  </div>
                  <div className="cf-customer-card-mid">
                    <span>
                      <MapPin size={10} /> {acc.primaryCity}
                    </span>
                    <em
                      className={`cf-customer-status ${
                        isRfpAtRisk || acc.lateCount > 0
                          ? 'is-bad'
                          : isRfpProtected
                            ? 'is-good'
                            : acc.movedCount > 0 && !isBeforeMode
                              ? 'is-moved'
                              : 'is-steady'
                      }`}
                    >
                      {isRfpAtRisk
                        ? 'RFP Risk'
                        : isRfpProtected
                          ? 'Protected'
                          : acc.lateCount > 0 && !isBeforeMode
                            ? `${acc.lateCount} late`
                            : acc.movedCount > 0 && !isBeforeMode
                              ? `${acc.movedCount} moved`
                              : `${acc.bookedFeu} FEU`}
                    </em>
                  </div>
                  <div className="cf-customer-card-bot">
                    <span>Next quote</span>
                    <b className={hasDelta ? (acc.flippedGateway ? 'is-flip' : 'is-surge') : ''}>
                      {hasDelta && acc.quoteDeltaUsd !== null
                        ? `${acc.quoteDeltaUsd >= 0 ? '+' : '-'}$${Math.abs(acc.quoteDeltaUsd).toLocaleString('en-US')}`
                        : '$0 shift'}
                    </b>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="cf-city-chips" role="group" aria-label="Quick U.S. sales markets">
        {FEATURED_WATERSHED_CITIES.map(city => {
          const badge = !isBeforeMode && canCompareBeforeAfter ? cityBadges?.[city] : undefined;
          const hasDelta = Boolean(badge && (badge.flippedGateway || Math.abs(badge.deltaUsd) >= 1));
          return (
            <button
              key={city}
              type="button"
              className={`cf-city-chip ${quoteFloor.cityName === city ? 'is-active' : ''} ${hasDelta ? 'has-impact' : ''}`}
              onClick={() => onSelectCityName(city)}
            >
              <span>{city}</span>
              {hasDelta && badge && (
                <em className={`cf-chip-delta ${badge.flippedGateway ? 'is-flip' : 'is-surge'}`}>
                  {badge.deltaUsd >= 0 ? `+$${badge.deltaUsd.toLocaleString('en-US')}` : `-$${Math.abs(badge.deltaUsd).toLocaleString('en-US')}`}
                </em>
              )}
            </button>
          );
        })}
      </div>

      <div className="cf-inspector-body">
        {activeCustomer?.commercialNote && (
          <div className="cf-customer-crm-note">
            <ShieldAlert size={13} />
            <span>
              <b>CRM Note ({activeCustomer.name}):</b> {activeCustomer.commercialNote}
            </span>
          </div>
        )}
        {!isBeforeMode && canCompareBeforeAfter && isImpactedCity && baselineWinning && winning && (
          <div className={`cf-shockwave-banner ${flippedGateway ? 'is-gateway-flip' : 'is-spot-jump'}`}>
            <TrendingUp size={15} />
            <div>
              <strong>
                {flippedGateway
                  ? `Best Port Flipped: ${GATEWAY_LABEL[baselineWinning.gatewayPort]} → ${GATEWAY_LABEL[winning.gatewayPort]}`
                  : `Same Port · Switched to ${winning.vesselVoyage}`}
              </strong>
              <span>
                {baselineWinning.serviceId} ({usdWhole(baselineWinning.totalBuyCostUsd)}) <ArrowRight size={11} />{' '}
                {winning.serviceId} ({usdWhole(winning.totalBuyCostUsd)})
                {buyCostDeltaUsd !== null && (
                  <b>
                    {' · '}
                    {buyCostDeltaUsd >= 0 ? '+' : ''}
                    {usd(buyCostDeltaUsd)} / 40ft
                  </b>
                )}
              </span>
            </div>
          </div>
        )}

        {!isBeforeMode && canCompareBeforeAfter && !isImpactedCity && winning && (
          <div className="cf-shockwave-banner is-unaffected">
            <CheckCircle2 size={15} />
            <div>
              <strong>Unaffected by Ops Decision · Still {GATEWAY_LABEL[winning.gatewayPort]} ($0 change)</strong>
              <span>
                This market already routes via {winning.vesselVoyage}.{' '}
                {quoteFloor.cityName !== primaryImpactedCity && (
                  <button
                    type="button"
                    className="cf-inline-jump"
                    onClick={() => onSelectCityName(primaryImpactedCity)}
                  >
                    Inspect {primaryImpactedCity} →
                  </button>
                )}
              </span>
            </div>
          </div>
        )}

        {winning ? (
          <>
            <div className="cf-winning-card">
              <div className="cf-winning-top">
                <span className="cf-gw-pill" style={{ '--gw-color': GATEWAY_COLOR[winning.gatewayPort] } as React.CSSProperties}>
                  <i />
                  {GATEWAY_LABEL[winning.gatewayPort]}
                </span>
                <span className="cf-slot-pill">
                  {winning.remainingFeu} of {winning.totalCapacityFeu} containers open
                </span>
              </div>
              <div className="cf-winning-vessel">
                <Ship size={14} />
                <span>
                  <b>{winning.vesselVoyage}</b> ({winning.serviceId})
                </span>
                <span className="cf-arrival-tag">Arrives Day {winning.arrivalDay.toFixed(1)}</span>
              </div>

              <div className="cf-cost-breakdown">
                <div>
                  <span>Ocean Ship</span>
                  <strong>{usd(winning.oceanBuyUsd)}</strong>
                </div>
                <div>
                  <span>Port Pickup</span>
                  <strong>{usd(winning.drayageUsd)}</strong>
                </div>
                <div>
                  <span>Truck ({Math.round(winning.inlandMiles).toLocaleString('en-US')} mi)</span>
                  <strong>{usd(winning.linehaulUsd)}</strong>
                </div>
              </div>

              <div className="cf-floor-summary">
                <div>
                  <span>Our True Buy Cost</span>
                  <strong>{usd(winning.totalBuyCostUsd)}</strong>
                </div>
                <div className="cf-quote-floor-box">
                  <div className="cf-margin-row">
                    <span>Quote Floor ({targetMarginPct}%)</span>
                    <div className="cf-margin-pills">
                      {[15, 18, 22].map(pct => (
                        <button
                          key={pct}
                          type="button"
                          className={targetMarginPct === pct ? 'is-active' : ''}
                          onClick={() => onTargetMarginChange(pct)}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <strong>{usd(winning.recommendedQuoteFloorUsd)}</strong>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="cf-inline-error">
            No open ship can reach {quoteFloor.cityName} within Day {quoteFloor.deadlineDay}.
          </div>
        )}

        {options.length > 0 && (
          <div className="cf-sailings-table">
            <span className="cf-mini-label">SHANGHAI SAILINGS TO {quoteFloor.cityName.toUpperCase()}</span>
            {options.map(option => (
              <div
                key={option.serviceId}
                className={`cf-sailing-row ${winning && option.serviceId === winning.serviceId ? 'is-winner' : ''} ${!option.eligible ? 'is-ineligible' : ''}`}
              >
                <div className="cf-sailing-left">
                  <span
                    className="cf-gw-dot"
                    style={{ background: GATEWAY_COLOR[option.gatewayPort] }}
                  />
                  <div>
                    <b>{option.vesselVoyage}</b>
                    <small>
                      {option.eligible
                        ? `${option.remainingFeu} containers open · Day ${option.arrivalDay.toFixed(1)}`
                        : option.ineligibleReason}
                    </small>
                  </div>
                </div>
                <div className="cf-sailing-right">
                  <strong>{usdWhole(option.totalBuyCostUsd)}</strong>
                  <small>
                    <Truck size={10} /> {Math.round(option.inlandMiles).toLocaleString('en-US')} mi
                  </small>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="cf-stateless-footer">
          <Info size={13} />
          <span>
            {isBeforeMode ? (
              <>
                Showing <b>undisturbed baseline (Before)</b> pre-disruption. Click <b>After</b> to see Sales impact.
              </>
            ) : isPreviewMode ? (
              <>
                Simulated against uncommitted <b>{previewLabel}</b> on live Ontology.
              </>
            ) : (
              <>
                Synced live with {isLive ? 'Foundry Ontology' : 'baseline'}.
              </>
            )}{' '}
            <b>Stateless quote floor — reserves no ship space.</b>
          </span>
        </div>
      </div>
    </section>
  );
}
