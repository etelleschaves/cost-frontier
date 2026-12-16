import type {
  GatewayCode,
  OpCustomer,
  OpOrder,
  OpService,
  OpState,
  SolverPlan,
  SolverPnl,
} from './types';

export interface ConsequenceBrief {
  headline: string;
  severity: 'safe' | 'warn' | 'critical';
  bullets: Array<{ label: string; text: string }>;
}

export interface AiAddedServicePatch {
  serviceId?: string;
  vesselVoyage?: string;
  gatewayPort: GatewayCode;
  capacityFeu: number;
  oceanBuyRatePerFeu: number;
  cargoAvailableDay?: number;
  bookingCutoffDay?: number;
}

export interface AiSolverPatch {
  addServices?: AiAddedServicePatch[];
  serviceCapacityOverrides?: Array<{ serviceId: string; totalCapacityFeu: number; oceanBuyRatePerFeu?: number }>;
  serviceRateOverrides?: Array<{ serviceId: string; oceanBuyRatePerFeu: number }>;
  orderDeadlineShifts?: Array<{ orderId: string; deltaDays: number }>;
  orderProtectOverrides?: Array<{ orderId: string; strategicProtectFlag: boolean }>;
  latePenaltyOverrides?: Array<{ orderId: string; contractLateCreditUsd: number }>;
}

export interface AipBrainstormResponse {
  assistantReply: string;
  shouldSolve: boolean;
  patchSummary: string;
  protectStrategic: boolean;
  solverPatch: AiSolverPatch;
  chips: string[];
  externalActions: string[];
  followUpSuggestions: string[];
  latencyMs: number;
  rawJson: string;
}

export interface BrainstormTurn {
  id: string;
  userMessage: string;
  aipReply: string;
  aipLatencyMs: number;
  patchSummary: string;
  solverPatch?: AiSolverPatch;
  chips: string[];
  externalActions: string[];
  followUpSuggestions: string[];
  result: WhatIfResult | null;
}

export interface ProposedPlan {
  id: string; // 'C1', 'C2', 'C3', ...
  label: string; // 'Plan C1', 'Plan C2', ...
  shortTitle: string;
  turnId: string;
  createdBy: 'ops' | 'sales';
  result: WhatIfResult;
}

export interface ShadowServiceMapping {
  shadowId: string;
  originalServiceId: string;
  targetCapacityFeu: number;
}

export interface ParsedWhatIfDirective {
  prompt: string;
  chips: string[];
  operationalLevers: string[];
  modifiedOrders: Array<OpOrder & { strategicProtectFlag: boolean }>;
  modifiedServices: OpService[];
  disruption: { serviceId: string; capacityDeltaFeu: number } | null;
  protectStrategic: boolean;
  shadowServices?: ShadowServiceMapping[];
  orderDeadlineOverrides?: Record<string, number>;
}

export interface WhatIfResult {
  prompt: string;
  patchSummary?: string;
  chips: string[];
  operationalLevers: string[];
  plan: SolverPlan;
  referencePnl: SolverPnl | null;
  projectedServices: OpService[];
  orderDeadlineOverrides?: Record<string, number>;
  scipyVersion: string;
  solveMs: number;
  latencyMs: number;
  usedFallbackStrategyA: boolean;
}

/**
 * Re-map any internal shadow capacity-reduction services (used to represent simultaneous
 * multi-wave cuts below pre-booked allocatedFeu without violating HiGHS reference checks)
 * back onto their canonical serviceIds for UI rendering, moves, and map projection.
 */
export function normalizeShadowSolverOutcome(
  plan: SolverPlan,
  modifiedServices: OpService[],
  disruption: { serviceId: string; capacityDeltaFeu: number } | null,
  shadowServices?: ShadowServiceMapping[],
): { plan: SolverPlan; projectedServices: OpService[] } {
  if (!shadowServices || shadowServices.length === 0) {
    return {
      plan,
      projectedServices: projectServicesFromPlan(modifiedServices, disruption, plan),
    };
  }
  const byShadowId = new Map(shadowServices.map(s => [s.shadowId, s]));
  const byOriginalId = new Map(shadowServices.map(s => [s.originalServiceId, s]));

  const normalizedAssignments = plan.orderAssignments?.map(a => {
    const mapped = byShadowId.get(a.toServiceId);
    return mapped ? { ...a, toServiceId: mapped.originalServiceId } : a;
  });
  const normalizedReassignments = normalizedAssignments
    ? normalizedAssignments.filter(a => a.fromServiceId !== a.toServiceId)
    : plan.reassignments;

  let normalizedAllocated: Record<string, number> | undefined;
  if (plan.allocatedFeu) {
    normalizedAllocated = {};
    for (const [id, feu] of Object.entries(plan.allocatedFeu)) {
      const mapped = byShadowId.get(id);
      if (mapped) {
        normalizedAllocated[mapped.originalServiceId] =
          (normalizedAllocated[mapped.originalServiceId] ?? 0) + feu;
      } else if (!byOriginalId.has(id)) {
        normalizedAllocated[id] = (normalizedAllocated[id] ?? 0) + feu;
      } else {
        // Keep original key present even if shadow got 0 FEU
        normalizedAllocated[id] = normalizedAllocated[id] ?? 0;
      }
    }
  }

  const normalizedPlan: SolverPlan = {
    ...plan,
    orderAssignments: normalizedAssignments,
    reassignments: normalizedReassignments,
    allocatedFeu: normalizedAllocated,
  };

  const canonicalServices = modifiedServices
    .filter(s => !byShadowId.has(s.serviceId))
    .map(s => {
      const shadow = byOriginalId.get(s.serviceId);
      if (!shadow) return s;
      return {
        ...s,
        totalCapacityFeu: shadow.targetCapacityFeu,
        allocatedFeu: normalizedAllocated?.[s.serviceId] ?? Math.min(s.allocatedFeu, shadow.targetCapacityFeu),
        status: 'DISRUPTED',
      };
    });

  return {
    plan: normalizedPlan,
    projectedServices: projectServicesFromPlan(canonicalServices, disruption, normalizedPlan),
  };
}

const usdWhole = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);

/** Project post-plan ScheduledService allocations & capacities for pre-commit map preview. */
export function projectServicesFromPlan(
  baseServices: OpService[],
  disruption: { serviceId: string; capacityDeltaFeu: number } | null,
  plan: SolverPlan | null,
): OpService[] {
  return baseServices.map(service => {
    if (service.status === 'CLOSED') {
      return { ...service, totalCapacityFeu: 0, allocatedFeu: 0, status: 'CLOSED' };
    }
    const affected = Boolean(disruption && service.serviceId === disruption.serviceId);
    const totalCapacityFeu = Math.max(
      0,
      service.totalCapacityFeu + (affected ? disruption!.capacityDeltaFeu : 0),
    );
    const allocatedFeu = plan?.allocatedFeu
      ? (plan.allocatedFeu[service.serviceId] ?? service.allocatedFeu)
      : Math.min(service.allocatedFeu, totalCapacityFeu);
    return {
      ...service,
      totalCapacityFeu,
      allocatedFeu,
      status: affected ? 'DISRUPTED' : service.status,
    };
  });
}

export interface ConsequenceCityShift {
  cityName: string;
  fromGw: GatewayCode;
  toGw: GatewayCode;
  deltaUsd: number;
  flippedGateway: boolean;
  vesselVoyage: string;
}

const GW_SHORT: Record<GatewayCode, string> = {
  USLAX: 'LA/LB',
  USSAV: 'Savannah',
  USNYC: 'NY/NJ',
};

/** Deterministic, plain-English consequence narrative grounded strictly in live solver & Ontology state. */
export function buildConsequenceBrief(params: {
  label: string;
  plan: SolverPlan | null;
  referencePnl: SolverPnl | null;
  strategyAPlan?: SolverPlan | null;
  projectedServices: OpService[];
  orders: OpOrder[];
  customers: OpCustomer[];
  operationalLevers?: string[];
  cityShifts?: ConsequenceCityShift[];
  isCompounding?: boolean;
}): ConsequenceBrief {
  const {
    label,
    plan,
    referencePnl,
    strategyAPlan,
    projectedServices,
    orders,
    customers,
    operationalLevers,
    cityShifts,
    isCompounding = false,
  } = params;
  if (!plan || !plan.pnl) {
    return {
      headline: `${label} is physically impossible under current ship capacity and deadlines.`,
      severity: 'critical',
      bullets: [
        {
          label: 'Why it fails',
          text: 'Available open ship capacity cannot cover all booked containers within their required delivery deadlines under these constraints.',
        },
        {
          label: 'What to try next',
          text: 'Ask AIP Logic in Plan C to add backup charter slots, re-enable spot capacity, or extend flexible customer deadlines.',
        },
      ],
    };
  }

  const custMap = new Map(customers.map(c => [c.customerId, c]));
  const orderMap = new Map(orders.map(o => [o.orderId, o]));
  const svcMap = new Map(projectedServices.map(s => [s.serviceId, s]));

  const lateStrategic = plan.lateStrategicOrderIds ?? [];
  const allLate = (plan.orderAssignments ?? []).filter(a => a.late);
  const profitDrop = referencePnl ? Math.max(0, referencePnl.contributionUsd - plan.pnl.contributionUsd) : 0;
  const sacrificeVsA =
    strategyAPlan?.pnl && label.includes('Plan B')
      ? Math.max(0, strategyAPlan.pnl.contributionUsd - plan.pnl.contributionUsd)
      : null;

  const laxContractRem = projectedServices
    .filter(s => s.gatewayPort === 'USLAX' && s.serviceType === 'CONTRACT' && s.status !== 'CLOSED')
    .reduce((sum, s) => sum + Math.max(0, s.totalCapacityFeu - s.allocatedFeu), 0);
  const savRem = projectedServices
    .filter(s => s.gatewayPort === 'USSAV' && s.status !== 'CLOSED')
    .reduce((sum, s) => sum + Math.max(0, s.totalCapacityFeu - s.allocatedFeu), 0);
  const nycRem = projectedServices
    .filter(s => s.gatewayPort === 'USNYC' && s.status !== 'CLOSED')
    .reduce((sum, s) => sum + Math.max(0, s.totalCapacityFeu - s.allocatedFeu), 0);
  const spotUsed = projectedServices
    .filter(s => s.serviceType === 'SPOT_OFFER')
    .reduce((sum, s) => sum + s.allocatedFeu, 0);

  const anyPortSoldOut = laxContractRem === 0 || savRem === 0 || nycRem === 0;
  const bullets: Array<{ label: string; text: string }> = [];

  if (lateStrategic.length > 0) {
    const names = lateStrategic
      .map(id => {
        const o = orderMap.get(id);
        const c = o ? custMap.get(o.customerId) : undefined;
        return `${c?.name ?? id} (${o?.destCity ?? ''})`;
      })
      .join(', ');
    const includesMidwest = lateStrategic.some(id => orderMap.get(id)?.customerId === 'CUST-MIDWEST');
    bullets.push({
      label: 'Key client impact',
      text: includesMidwest
        ? `Rolls ${names} late — putting Midwest Apparel’s $4.2M annual renewal at immediate risk despite $0 written late penalties.`
        : `Rolls protected VIP ${names} late — putting key account SLA commitments at immediate risk despite low written late penalties.`,
    });
  } else {
    const otherLate = allLate.filter(a => !lateStrategic.includes(a.orderId));
    if (otherLate.length > 0) {
      const lateDesc = otherLate
        .map(a => {
          const ord = orderMap.get(a.orderId);
          const toGw = svcMap.get(a.toServiceId)?.gatewayPort;
          const pen = a.writtenLateCreditsUsd ?? 0;
          return `${ord?.destCity ?? a.orderId}${toGw ? ` → ${GW_SHORT[toGw]}` : ''}${pen > 0 ? ` (${usdWhole(pen)} pen.)` : ' ($0 pen.)'}`;
        })
        .join(', ');
      bullets.push({
        label: 'Key client impact',
        text: `Protects all strategic accounts on time. ${otherLate.length} non-strategic shipment${otherLate.length > 1 ? 's roll' : ' rolls'} late: ${lateDesc}.`,
      });
    } else {
      bullets.push({
        label: 'Key client impact',
        text: 'All strategic and standard shipments arrive on time with zero written late penalties.',
      });
    }
  }

  if (anyPortSoldOut) {
    if (laxContractRem === 0) {
      const eastText =
        savRem === 0 && nycRem > 0
          ? 'Savannah also hits SOLD OUT; only NY/NJ retains open contract space.'
          : savRem === 0 && nycRem === 0
            ? 'Both East Coast gateways also hit SOLD OUT.'
            : nycRem === 0
              ? 'NY/NJ also hits SOLD OUT; only Savannah retains open contract space.'
              : 'Savannah & NY/NJ keep open contract space.';
      bullets.push({
        label: 'Port capacity shock',
        text: `Both Los Angeles contract sailings hit SOLD OUT (0 containers left)${spotUsed > 0 ? ` and ${spotUsed} container${spotUsed > 1 ? 's move' : ' moves'} onto Spot / Backup Charter` : ''}. ${eastText}`,
      });
    } else if (savRem === 0) {
      bullets.push({
        label: 'Port capacity shock',
        text: `Savannah hits SOLD OUT (0 containers left)${nycRem === 0 ? ' and NY/NJ also sells out' : `; NY/NJ keeps ${nycRem} open contract container${nycRem === 1 ? '' : 's'}`}. Los Angeles retains ${laxContractRem} open contract slot${laxContractRem === 1 ? '' : 's'}.`,
      });
    } else {
      bullets.push({
        label: 'Port capacity shock',
        text: `NY/NJ hits SOLD OUT (0 containers left); Savannah keeps ${savRem} open slot${savRem === 1 ? '' : 's'} and LA keeps ${laxContractRem}.`,
      });
    }

    if (cityShifts && cityShifts.length > 0) {
      const flipped = cityShifts.filter(c => c.flippedGateway);
      const surged = cityShifts.filter(c => !c.flippedGateway && Math.abs(c.deltaUsd) >= 1);
      const parts: string[] = [];
      if (flipped.length > 0) {
        parts.push(
          `Port flips: ${flipped
            .slice(0, 3)
            .map(c => `${c.cityName} (${GW_SHORT[c.fromGw]}→${GW_SHORT[c.toGw]} ${c.deltaUsd >= 0 ? '+' : ''}${usdWhole(c.deltaUsd)})`)
            .join(', ')}`,
        );
      }
      if (surged.length > 0) {
        parts.push(
          `Same-port price shifts: ${surged
            .slice(0, 2)
            .map(c => `${c.cityName} (${c.deltaUsd >= 0 ? '+' : ''}${usdWhole(c.deltaUsd)} via ${c.vesselVoyage})`)
            .join(', ')}`,
        );
      }
      bullets.push({
        label: 'U.S. market shockwave',
        text:
          parts.length > 0
            ? `${parts.join('. ')}.`
            : 'Next-container quotes stay on existing ports under this plan.',
      });
    } else {
      bullets.push({
        label: 'U.S. market shockwave',
        text:
          laxContractRem === 0 && savRem === 0
            ? 'With both LA and Savannah sold out, East Coast & Midwest quotes shift onto New York / NJ while West Coast quotes surge onto spot.'
            : savRem === 0
              ? 'With Savannah sold out, Southeast & Midwest East-Coast quotes flip onto New York / NJ.'
              : 'The West-vs-East Coast cost divide sweeps west: Midwest quotes flip to Savannah or NY/NJ while West Coast quotes surge onto spot.',
      });
    }
  } else {
    bullets.push({
      label: 'Port capacity & quotes',
      text: `All three gateways retain open contract capacity (LA ${laxContractRem}, Savannah ${savRem}, NY/NJ ${nycRem}) — U.S. pricing frontier stays intact with $0 shift.`,
    });
  }

  if (operationalLevers && operationalLevers.length > 0) {
    bullets.push({
      label: 'External action required',
      text: operationalLevers.join(' · '),
    });
  } else if (sacrificeVsA !== null && sacrificeVsA > 0) {
    bullets.push({
      label: 'Honest financial cost',
      text: `Sacrifices ${usdWhole(sacrificeVsA)} in near-term profit vs. Plan A (total drop ${usdWhole(profitDrop)} vs. ${isCompounding ? 'current live book' : 'undisturbed book'}) — reported cleanly with zero invented renewal dollars.`,
    });
  }

  const severity: ConsequenceBrief['severity'] =
    lateStrategic.length > 0 ? 'critical' : anyPortSoldOut ? 'warn' : 'safe';

  const headline =
    lateStrategic.length > 0
      ? 'Maximizes short-term profit, but rolls Midwest Apparel late — jeopardizing a $4.2M renewal.'
      : laxContractRem === 0 && savRem === 0
        ? 'Protects Midwest Apparel on time, but both LA and Savannah hit SOLD OUT — sweeping U.S. quotes onto NY/NJ and LA Spot.'
        : laxContractRem === 0
          ? 'Saves Midwest Apparel’s $4.2M renewal on time, but sells out LA contract space and shifts the U.S. pricing frontier west.'
          : savRem === 0
            ? 'Keeps all booked orders on time, but sells out Savannah — flipping Southeast & Midwest next-container quotes onto NY/NJ.'
            : nycRem === 0
              ? 'Keeps booked orders covered, but sells out NY/NJ — shifting Northeast next-container quotes onto Savannah.'
              : 'Absorbs the sailing trim cleanly with zero U.S. pricing shockwave.';

  return { headline, severity, bullets };
}

/** Deterministic natural-language lever parser -> explicit auditable constraint patches for live Foundry MILP. */
export function parseNaturalLanguageDirective(
  prompt: string,
  orders: OpOrder[],
  customers: OpCustomer[],
  services: OpService[],
  disruption: { serviceId: string; capacityDeltaFeu: number } | null,
): ParsedWhatIfDirective {
  const lower = prompt.toLowerCase();
  const chips: string[] = [];
  const operationalLevers: string[] = [];

  const strategicSet = new Set(customers.filter(c => c.strategicProtectFlag).map(c => c.customerId));
  let modifiedOrders: Array<OpOrder & { strategicProtectFlag: boolean }> = orders.map(o => ({
    ...o,
    strategicProtectFlag: strategicSet.has(o.customerId),
  }));
  let modifiedServices: OpService[] = services.map(s => ({ ...s }));
  let protectStrategic = true;

  // 1. Emergency charter / extra spot capacity (e.g. "charter 6 emergency fast LA containers at $8800", "add 4 spot")
  const charterMatch = lower.match(/(?:charter|add|book|extra|emergency)\s+(\d+)\b(?:[^.,;\n]{0,40}?)\b(?:feu|containers?|slots?|spot)\b/i);
  const priceMatch = lower.match(/\$\s*([0-9,]+(?:\.[0-9]+)?)/);
  if (charterMatch) {
    const qty = Math.min(20, Math.max(1, Number(charterMatch[1])));
    const rate = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 8800;
    const gw: GatewayCode = /savannah|sav\b/.test(lower)
      ? 'USSAV'
      : /new york|ny\b|nyc\b/.test(lower)
        ? 'USNYC'
        : 'USLAX';
    const arrivalDay = gw === 'USLAX' ? 18 : gw === 'USSAV' ? 27 : 29;
    modifiedServices.push({
      serviceId: 'SVC-CHARTER-C',
      serviceType: 'SPOT_OFFER',
      carrier: 'Emergency Charter',
      vesselVoyage: 'Emergency Charter C-01',
      originPort: 'CNSHA',
      gatewayPort: gw,
      bookingCutoffDay: 5,
      cargoAvailableDay: arrivalDay,
      oceanBuyRatePerFeu: rate,
      totalCapacityFeu: qty,
      allocatedFeu: 0,
      expiresAtIso: '2027-01-31T23:59:59Z',
      sourceDisruptionId: null,
      status: 'OPEN',
    });
    chips.push(`+${qty} FEU Charter (${gw} @ ${usdWhole(rate)})`);
    operationalLevers.push(`Book +${qty} emergency spot containers via ${gw} at ${usdWhole(rate)}/container`);
  }

  // 2. Avoid / ban spot charter ("no spot", "avoid spot", "without spot")
  if (/\b(?:no|avoid|ban|without|zero)\s+spot\b/.test(lower)) {
    modifiedServices = modifiedServices.map(s =>
      s.serviceType === 'SPOT_OFFER' && s.serviceId !== 'SVC-CHARTER-C' ? { ...s, totalCapacityFeu: 0 } : s,
    );
    chips.push('No Spot Charter');
    operationalLevers.push('Prohibit spot charter usage (contract sailings only)');
  }

  // 3. Relax deadlines for specific cities or non-strategic orders
  const daysMatch = lower.match(/(?:by|for|\+)\s*(\d+)\s*(?:extra\s*)?days?/i);
  const extraDays = daysMatch ? Math.min(20, Math.max(1, Number(daysMatch[1]))) : 4;
  if (/\b(?:relax|extend|delay|waive|allow|drop|push)\b.*\b(?:deadline|late|urgent|days?)\b/.test(lower)) {
    const targetCities = ['Denver', 'Phoenix', 'Salt Lake City', 'Chicago', 'Dallas', 'Kansas City', 'Minneapolis'].filter(
      city => lower.includes(city.toLowerCase()),
    );
    const relaxNonStrategic = /non-?strategic|standard|other|all urgent|urgent/.test(lower) || targetCities.length === 0;
    const waivedIds: string[] = [];
    modifiedOrders = modifiedOrders.map(o => {
      const cityHit = targetCities.some(c => c.toLowerCase() === o.destCity.toLowerCase());
      const shouldWaive = cityHit || (relaxNonStrategic && !o.strategicProtectFlag);
      if (shouldWaive) {
        waivedIds.push(`${o.orderId} (${o.destCity})`);
        return { ...o, deadlineDay: o.deadlineDay + extraDays };
      }
      return o;
    });
    if (waivedIds.length > 0) {
      chips.push(
        targetCities.length > 0
          ? `${targetCities.join(', ')} deadline +${extraDays}d`
          : `Non-strategic deadlines +${extraDays}d`,
      );
      operationalLevers.push(
        `Obtain +${extraDays}-day delivery waiver on ${waivedIds.slice(0, 3).join(', ')}${waivedIds.length > 3 ? ` (+${waivedIds.length - 3} more)` : ''}`,
      );
    }
  }

  // 4. Protect additional VIP / specific cities
  if (/\b(?:protect|keep|save)\b/.test(lower)) {
    const extraProtected: string[] = [];
    if (/pacific retail|vip-west|phoenix/.test(lower)) {
      modifiedOrders = modifiedOrders.map(o =>
        o.customerId === 'VIP-WEST' || o.destCity === 'Phoenix' ? { ...o, strategicProtectFlag: true } : o,
      );
      extraProtected.push('Pacific Retail (Phoenix)');
    }
    if (/summit|vip-mountain|salt lake/.test(lower)) {
      modifiedOrders = modifiedOrders.map(o =>
        o.customerId === 'VIP-MOUNTAIN' || o.destCity === 'Salt Lake City' ? { ...o, strategicProtectFlag: true } : o,
      );
      extraProtected.push('Summit Stores (Salt Lake City)');
    }
    if (/all vip|vip/.test(lower) && extraProtected.length === 0) {
      modifiedOrders = modifiedOrders.map(o =>
        o.customerId.startsWith('VIP') ? { ...o, strategicProtectFlag: true } : o,
      );
      extraProtected.push('All VIP Accounts');
    }
    if (extraProtected.length > 0) {
      chips.push(`Protect ${extraProtected.join(' + ')}`);
    }
  }

  // 5. Allow Midwest Apparel late if explicitly requested ("don't protect midwest", "profit only")
  if (/\b(?:don'?t|do not|skip|unprotect)\b.*\bmidwest\b|\bprofit only\b/.test(lower)) {
    protectStrategic = false;
    chips.push('Pure Profit (Midwest Unprotected)');
  }

  // Default fallback if prompt was broad ("brainstorm", "save what we can", etc.)
  if (chips.length === 0) {
    const qty = disruption && Math.abs(disruption.capacityDeltaFeu) >= 10 ? 6 : 2;
    modifiedServices.push({
      serviceId: 'SVC-CHARTER-C',
      serviceType: 'SPOT_OFFER',
      carrier: 'Emergency Charter',
      vesselVoyage: 'Emergency Charter C-01',
      originPort: 'CNSHA',
      gatewayPort: 'USLAX',
      bookingCutoffDay: 5,
      cargoAvailableDay: 18,
      oceanBuyRatePerFeu: 8800,
      totalCapacityFeu: qty,
      allocatedFeu: 0,
      expiresAtIso: '2027-01-31T23:59:59Z',
      sourceDisruptionId: null,
      status: 'OPEN',
    });
    chips.push(`+${qty} FEU Emergency LA Charter (@ $8,800)`);
    operationalLevers.push(`Charter +${qty} fast 40ft containers into LA/Long Beach at $8,800/container`);
  }

  return {
    prompt,
    chips,
    operationalLevers,
    modifiedOrders,
    modifiedServices,
    disruption,
    protectStrategic,
  };
}

export function buildWhatIfSolverPayload(
  parsed: ParsedWhatIfDirective,
  state: OpState,
  asOfDay: number,
  asOfIso: string,
): string {
  return JSON.stringify({
    orders: parsed.modifiedOrders,
    services: parsed.modifiedServices,
    policy: {
      maxAutoLossUsd: state.maxAutoLossUsd,
      maxAutoSpendUsd: state.maxAutoSpendUsd,
      cumulativeSpendUsd: state.cumulativeSpendUsd,
    },
    asOfDay,
    asOfIso,
    disruption: parsed.disruption,
  });
}

/** Serialize the live Ontology book + disruption + Plan A/B context for AIP Logic brainstorming. */
export function buildScenarioContextJson(params: {
  disruption: { serviceId: string; capacityDeltaFeu: number } | null;
  presetLabel?: string;
  rawNoticeText?: string;
  services: OpService[];
  orders: OpOrder[];
  customers: OpCustomer[];
  strategyA?: SolverPlan | null;
  strategyB?: SolverPlan | null;
  isInfeasibleContext?: boolean;
}): string {
  const custMap = new Map(params.customers.map(c => [c.customerId, c]));
  const compactServices = params.services.map(s => {
    const affected = params.disruption && s.serviceId === params.disruption.serviceId;
    return {
      serviceId: s.serviceId,
      vesselVoyage: s.vesselVoyage,
      gatewayPort: s.gatewayPort,
      serviceType: s.serviceType,
      oceanBuyRatePerFeu: s.oceanBuyRatePerFeu,
      cargoAvailableDay: s.cargoAvailableDay,
      bookingCutoffDay: s.bookingCutoffDay,
      baselineCapacityFeu: s.totalCapacityFeu,
      postDisruptionCapacityFeu: affected
        ? Math.max(0, s.totalCapacityFeu + params.disruption!.capacityDeltaFeu)
        : s.totalCapacityFeu,
      allocatedFeu: s.allocatedFeu,
    };
  });
  const compactOrders = params.orders.map(o => {
    const c = custMap.get(o.customerId);
    return {
      orderId: o.orderId,
      customerId: o.customerId,
      customerName: c?.name ?? o.customerId,
      tier: c?.tier ?? 'STANDARD',
      destCity: o.destCity,
      feuCount: o.feuCount,
      deadlineDay: o.deadlineDay,
      contractLateCreditUsd: o.contractLateCreditUsd,
      assignedServiceId: o.assignedServiceId,
      strategicProtectFlag: Boolean(c?.strategicProtectFlag),
      ...(c?.commercialNote ? { commercialNote: c.commercialNote } : {}),
    };
  });
  return JSON.stringify({
    scenario: params.presetLabel ?? 'Active Disruption',
    infeasibleUnderCurrentFleet: Boolean(params.isInfeasibleContext),
    disruption: params.disruption,
    services: compactServices,
    orders: compactOrders,
    currentPlans: {
      planA: params.strategyA?.pnl
        ? {
            solverStatus: params.strategyA.solverStatus,
            netProfitUsd: params.strategyA.pnl.contributionUsd,
            cashOutlayUsd: params.strategyA.pnl.cashOutlayUsd,
            lateStrategicOrderIds: params.strategyA.lateStrategicOrderIds ?? [],
            movesCount: params.strategyA.reassignments?.length ?? 0,
          }
        : null,
      planB: params.strategyB?.pnl
        ? {
            solverStatus: params.strategyB.solverStatus,
            netProfitUsd: params.strategyB.pnl.contributionUsd,
            cashOutlayUsd: params.strategyB.pnl.cashOutlayUsd,
            lateStrategicOrderIds: params.strategyB.lateStrategicOrderIds ?? [],
            movesCount: params.strategyB.reassignments?.length ?? 0,
          }
        : null,
    },
  });
}

/** Serialize prior brainstorm turns (including exact solverPatch + full HiGHS on-time & late order outcomes) so AIP never drifts rates or guesses late counts across turns. */
export function serializeConversationHistory(turns: BrainstormTurn[]): string {
  const recent = turns.slice(-6).map((t, idx) => {
    const assignments = t.result?.plan.orderAssignments ?? [];
    const allLateOrderIds = assignments.filter(a => a.late).map(a => a.orderId);
    return {
      turn: idx + 1,
      operator: t.userMessage,
      aipReply: t.aipReply,
      testedLevers: t.chips,
      exactSolverPatchUsed: t.solverPatch ?? null,
      liveMilpOutcome: t.result
        ? {
            solverStatus: t.result.plan.solverStatus,
            netProfitUsd: t.result.plan.pnl?.contributionUsd ?? null,
            cashOutlayUsd: t.result.plan.pnl?.cashOutlayUsd ?? null,
            lateStrategicOrderIds: t.result.plan.lateStrategicOrderIds ?? [],
            allLateOrderIds,
            onTimeOrdersCount: assignments.length > 0 ? assignments.length - allLateOrderIds.length : null,
            totalOrdersCount: assignments.length || null,
            usedFallbackStrategyA: t.result.usedFallbackStrategyA,
            movesCount: t.result.plan.reassignments?.length ?? 0,
          }
        : null,
    };
  });
  return JSON.stringify(recent);
}

const VALID_GATEWAYS = new Set<GatewayCode>(['USLAX', 'USSAV', 'USNYC']);

/** Apply an AIP Logic structured solverPatch cleanly onto the live Ontology book for HiGHS MILP execution. */
export function applyAiSolverPatch(params: {
  prompt: string;
  patch: AiSolverPatch;
  protectStrategic: boolean;
  chips?: string[];
  externalActions?: string[];
  orders: OpOrder[];
  customers: OpCustomer[];
  services: OpService[];
  disruption: { serviceId: string; capacityDeltaFeu: number } | null;
}): ParsedWhatIfDirective {
  const { prompt, patch, protectStrategic, orders, customers, services } = params;
  let disruption = params.disruption ? { ...params.disruption } : null;

  const strategicSet = new Set(customers.filter(c => c.strategicProtectFlag).map(c => c.customerId));
  const modifiedOrders: Array<OpOrder & { strategicProtectFlag: boolean }> = orders.map(o => ({
    ...o,
    strategicProtectFlag: strategicSet.has(o.customerId),
  }));
  const modifiedServices: OpService[] = services.map(s => ({ ...s }));
  const orderById = new Map(modifiedOrders.map(o => [o.orderId.toUpperCase(), o]));
  const serviceById = new Map(modifiedServices.map(s => [s.serviceId.toUpperCase(), s]));

  const derivedChips: string[] = [];
  const derivedActions: string[] = [];

  // 1. Add new emergency / backup charter services
  (patch.addServices ?? []).forEach((added, idx) => {
    const gw: GatewayCode = VALID_GATEWAYS.has(added.gatewayPort) ? added.gatewayPort : 'USLAX';
    const rawQty = Math.round(Number(added.capacityFeu) || 0);
    if (rawQty <= 0) return;
    const qty = Math.min(25, rawQty);
    const rate = Math.min(30_000, Math.max(1_000, Math.round(Number(added.oceanBuyRatePerFeu) || 8_000)));
    const defaultArrival = gw === 'USLAX' ? 18 : gw === 'USSAV' ? 27 : 29;
    const arrivalDay = Number.isFinite(Number(added.cargoAvailableDay))
      ? Math.min(40, Math.max(10, Number(added.cargoAvailableDay)))
      : defaultArrival;
    const cutoffDay = Number.isFinite(Number(added.bookingCutoffDay))
      ? Math.min(15, Math.max(3, Number(added.bookingCutoffDay)))
      : 5;
    const baseId = (added.serviceId || `SVC-CHARTER-C${idx > 0 ? idx + 1 : ''}`)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-_]/g, '');
    let uniqueId = baseId || `SVC-CHARTER-C${idx + 1}`;
    let suffix = idx + 1;
    while (serviceById.has(uniqueId)) {
      suffix += 1;
      uniqueId = `SVC-CHARTER-C${suffix}`;
    }
    const voyage = added.vesselVoyage?.trim() || `Backup Charter C-0${idx + 1}`;
    const newSvc: OpService = {
      serviceId: uniqueId,
      serviceType: 'SPOT_OFFER',
      carrier: 'AIP Charter Option',
      vesselVoyage: voyage,
      originPort: 'CNSHA',
      gatewayPort: gw,
      bookingCutoffDay: cutoffDay,
      cargoAvailableDay: arrivalDay,
      oceanBuyRatePerFeu: rate,
      totalCapacityFeu: qty,
      allocatedFeu: 0,
      expiresAtIso: '2027-01-31T23:59:59Z',
      sourceDisruptionId: null,
      status: 'OPEN',
    };
    modifiedServices.push(newSvc);
    serviceById.set(uniqueId, newSvc);
    const shortTag = uniqueId.match(/^SVC-CHARTER-([A-Z0-9]+)$/i)
      ? `Charter ${uniqueId.replace(/^SVC-CHARTER-/i, '').toUpperCase()}`
      : voyage;
    derivedChips.push(`${shortTag}: +${qty} FEU ${gw} Day ${arrivalDay} @ ${usdWhole(rate)}`);
    derivedActions.push(`Secure +${qty} backup containers on ${voyage} (${gw}, Day ${arrivalDay}) at ${usdWhole(rate)}/FEU`);
  });

  // 2. Existing service capacity & rate overrides (e.g. ban spot = 0, close Savannah, or adjust ocean rate)
  const shadowServices: ShadowServiceMapping[] = [];
  const orderDeadlineOverrides: Record<string, number> = {};

  for (const ov of patch.serviceCapacityOverrides ?? []) {
    const svc = serviceById.get(String(ov.serviceId ?? '').trim().toUpperCase());
    if (!svc) continue;
    const targetCap = Math.min(30, Math.max(0, Math.round(Number(ov.totalCapacityFeu))));
    if (Number.isFinite(targetCap)) {
      if (disruption && svc.serviceId === disruption.serviceId) {
        const requiredBase = Math.max(svc.allocatedFeu, targetCap - disruption.capacityDeltaFeu);
        svc.totalCapacityFeu = requiredBase;
        disruption = { ...disruption, capacityDeltaFeu: targetCap - requiredBase };
        if (disruption.capacityDeltaFeu >= 0) {
          svc.totalCapacityFeu = Math.max(svc.allocatedFeu, targetCap);
          disruption = null;
        }
        derivedChips.push(targetCap === 0 ? `Close ${svc.serviceId}` : `${svc.serviceId} → ${targetCap} FEU`);
      } else if (disruption === null && targetCap < svc.totalCapacityFeu) {
        // No active disruption yet (e.g. post-commit what-if): promote directly to the solver's disruption slot!
        disruption = { serviceId: svc.serviceId, capacityDeltaFeu: targetCap - svc.totalCapacityFeu };
        derivedChips.push(targetCap === 0 ? `Close ${svc.serviceId} (0 FEU)` : `${svc.serviceId} → ${targetCap} FEU`);
        derivedActions.push(
          targetCap === 0
            ? `Close ${svc.vesselVoyage} (${svc.serviceId}) and reroute its ${svc.allocatedFeu} booked FEU`
            : `Reduce ${svc.vesselVoyage} (${svc.serviceId}) capacity to ${targetCap} FEU`,
        );
      } else if (targetCap < svc.allocatedFeu && disruption !== null) {
        // Simultaneous multi-wave cut below pre-booked allocatedFeu: keep pre_capacity >= allocatedFeu on
        // the original sailing for HiGHS reference validation, mark original CLOSED, and (if targetCap > 0)
        // add an identical shadow sailing capped at targetCap that folds back into svc.serviceId post-solve.
        svc.status = 'CLOSED';
        if (targetCap > 0) {
          const shadowId = `SVC-SHADOW-${svc.serviceId}`;
          const shadowSvc: OpService = {
            ...svc,
            serviceId: shadowId,
            totalCapacityFeu: targetCap,
            allocatedFeu: 0,
            status: 'OPEN',
          };
          modifiedServices.push(shadowSvc);
          serviceById.set(shadowId, shadowSvc);
          shadowServices.push({
            shadowId,
            originalServiceId: svc.serviceId,
            targetCapacityFeu: targetCap,
          });
          derivedChips.push(`${svc.serviceId} → ${targetCap} FEU`);
          derivedActions.push(`Reduce ${svc.vesselVoyage} (${svc.serviceId}) capacity to ${targetCap} FEU`);
        } else {
          derivedChips.push(`Close ${svc.serviceId} (0 FEU)`);
          derivedActions.push(`Close ${svc.vesselVoyage} (${svc.serviceId}) and reroute its ${svc.allocatedFeu} pre-booked FEU`);
        }
      } else {
        const safeCap = Math.max(svc.allocatedFeu, targetCap);
        svc.totalCapacityFeu = safeCap;
        derivedChips.push(
          safeCap === 0 ? `Disable ${svc.serviceId}` : `${svc.serviceId} → ${safeCap} FEU`,
        );
        derivedActions.push(
          safeCap === 0
            ? `Prohibit allocation onto ${svc.vesselVoyage} (${svc.serviceId})`
            : `Cap ${svc.vesselVoyage} (${svc.serviceId}) capacity at ${safeCap} FEU`,
        );
      }
    }
    if (ov.oceanBuyRatePerFeu !== undefined) {
      const rate = Math.min(30_000, Math.max(1_000, Math.round(Number(ov.oceanBuyRatePerFeu))));
      if (Number.isFinite(rate)) {
        svc.oceanBuyRatePerFeu = rate;
        const shadow = shadowServices.find(s => s.originalServiceId === svc.serviceId);
        if (shadow) {
          const shadowSvc = serviceById.get(shadow.shadowId);
          if (shadowSvc) shadowSvc.oceanBuyRatePerFeu = rate;
        }
        derivedChips.push(`${svc.serviceId} @ ${usdWhole(rate)}`);
      }
    }
  }

  for (const rv of patch.serviceRateOverrides ?? []) {
    const svc = serviceById.get(String(rv.serviceId ?? '').trim().toUpperCase());
    if (!svc) continue;
    const rate = Math.min(30_000, Math.max(1_000, Math.round(Number(rv.oceanBuyRatePerFeu))));
    if (!Number.isFinite(rate)) continue;
    svc.oceanBuyRatePerFeu = rate;
    const shadow = shadowServices.find(s => s.originalServiceId === svc.serviceId);
    if (shadow) {
      const shadowSvc = serviceById.get(shadow.shadowId);
      if (shadowSvc) shadowSvc.oceanBuyRatePerFeu = rate;
    }
    derivedChips.push(`${svc.serviceId} rate → ${usdWhole(rate)}`);
    derivedActions.push(`Negotiate ${svc.vesselVoyage} (${svc.serviceId}) ocean rate to ${usdWhole(rate)}/FEU`);
  }

  // 3. Order deadline shifts
  for (const shift of patch.orderDeadlineShifts ?? []) {
    const ord = orderById.get(String(shift.orderId ?? '').trim().toUpperCase());
    if (!ord) continue;
    const delta = Math.min(20, Math.max(-5, Math.round(Number(shift.deltaDays))));
    if (!Number.isFinite(delta) || delta === 0) continue;
    ord.deadlineDay = Math.max(15, ord.deadlineDay + delta);
    orderDeadlineOverrides[ord.orderId] = ord.deadlineDay;
    derivedChips.push(`${ord.orderId} (${ord.destCity}) ${delta > 0 ? `+${delta}d` : `${delta}d`}`);
    derivedActions.push(`Negotiate ${delta > 0 ? `+${delta}` : delta}-day delivery window on ${ord.orderId} (${ord.destCity})`);
  }

  // 4. Strategic protection overrides
  for (const prot of patch.orderProtectOverrides ?? []) {
    const ord = orderById.get(String(prot.orderId ?? '').trim().toUpperCase());
    if (!ord) continue;
    ord.strategicProtectFlag = Boolean(prot.strategicProtectFlag);
    derivedChips.push(ord.strategicProtectFlag ? `Protect ${ord.orderId}` : `Unprotect ${ord.orderId}`);
  }

  // 5. Late penalty waivers / adjustments
  for (const pen of patch.latePenaltyOverrides ?? []) {
    const ord = orderById.get(String(pen.orderId ?? '').trim().toUpperCase());
    if (!ord) continue;
    const nextPen = Math.max(0, Math.round(Number(pen.contractLateCreditUsd)));
    if (!Number.isFinite(nextPen)) continue;
    ord.contractLateCreditUsd = nextPen;
    derivedChips.push(`${ord.orderId} penalty → ${usdWhole(nextPen)}`);
    derivedActions.push(`Negotiate late-penalty waiver on ${ord.orderId} (${ord.destCity}) to ${usdWhole(nextPen)}/FEU`);
  }

  if (!protectStrategic) {
    derivedChips.push('Pure Profit Mode');
  }

  // Always surface exact auditable charter price/day chips so rates can never hide silently between turns.
  const priceChips = derivedChips.filter(c => c.includes('@ $'));
  const mergedChips =
    params.chips && params.chips.length > 0
      ? [
          ...params.chips,
          ...priceChips.filter(pc => !params.chips!.some(existing => existing.includes('$'))),
        ]
      : derivedChips;

  return {
    prompt,
    chips: mergedChips,
    operationalLevers:
      params.externalActions && params.externalActions.length > 0 ? params.externalActions : derivedActions,
    modifiedOrders,
    modifiedServices,
    disruption,
    protectStrategic,
    ...(shadowServices.length > 0 ? { shadowServices } : {}),
    ...(Object.keys(orderDeadlineOverrides).length > 0 ? { orderDeadlineOverrides } : {}),
  };
}

export const WHATIF_PROMPTS_PRIMARY = [
  'What if Atlantic Bridge (Savannah) ALSO drops to 4 FEU while LA Fast is at 7 — solve both disruptions together',
  'Why does Plan B flip Kansas City to Savannah, and how can we avoid it?',
  'Charter 4 extra fast LA containers at $6,200',
  'Avoid spot charter — which non-strategic orders can safely wait 5 days?',
];

export const WHATIF_PROMPTS_WAVE2 = [
  'Charter 2 backup Savannah containers at $7,400 to stop the NY/NJ quote shift',
  'Extend CF-009 Chicago +2 days to eliminate the $400 late penalty',
  'What if NY/NJ ALSO drops to 4 FEU right now — is the book still feasible?',
  'Avoid spot charter completely under these combined LA + Savannah cuts',
];

export const WHATIF_PROMPTS_INFEASIBLE = [
  'Why is this 12→0 cancellation impossible, and what are my 3 best recovery options?',
  'Charter 6 fast LA containers at $7,500 and extend Denver +4 days',
  'Find the cheapest mix of backup charter + deadline waivers to save Midwest Apparel',
];
