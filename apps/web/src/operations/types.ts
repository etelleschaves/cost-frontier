import seedData from '../../../../foundry/milestone-1/typescript-functions/src/recovery/scenario.json';

export type GatewayCode = 'USLAX' | 'USSAV' | 'USNYC';

export interface OpState {
  stateId: string;
  runEpoch: number;
  revision: number;
  activePolicyVersion: string;
  maxAutoLossUsd: number;
  maxAutoSpendUsd: number;
  cumulativeSpendUsd: number;
  lastResetAt: string;
}

export interface OpCustomer {
  customerId: string;
  name: string;
  tier: string;
  commercialNote: string;
  noteAsOfDate: string;
  strategicProtectFlag: boolean;
}

export interface OpOrder {
  orderId: string;
  customerId: string;
  originPort: string;
  destCity: string;
  destGridIndex: number;
  inlandMilesLax: number;
  inlandMilesSav: number;
  inlandMilesNyc: number;
  inlandDaysLax: number;
  inlandDaysSav: number;
  inlandDaysNyc: number;
  feuCount: number;
  contractedRevenueUsd: number;
  directServicingCostUsd: number;
  contractLateCreditUsd: number;
  deadlineDay: number;
  assignedServiceId: string;
  status: string;
}

export interface OpService {
  serviceId: string;
  serviceType: 'CONTRACT' | 'SPOT_OFFER' | string;
  carrier: string;
  vesselVoyage: string;
  originPort: string;
  gatewayPort: GatewayCode;
  bookingCutoffDay: number;
  cargoAvailableDay: number;
  oceanBuyRatePerFeu: number;
  totalCapacityFeu: number;
  allocatedFeu: number;
  expiresAtIso: string | null;
  sourceDisruptionId: string | null;
  status: string;
}

export interface OpDisruption {
  disruptionId: string;
  runEpoch: number;
  rawNoticeText: string;
  extractedServiceId: string;
  capacityDeltaFeu: number;
  extractedSpotOfferSummary: string;
  validationFlagsJson: string;
  evidenceQuotesJson: string;
  confirmedStatus: string;
}

export interface SolverAssignment {
  orderId: string;
  fromServiceId: string;
  toServiceId: string;
  feuCount: number;
  arrivalDay: number;
  late: boolean;
  revenueUsd: number;
  oceanBuyUsd: number;
  inlandBuyUsd: number;
  directServicingUsd: number;
  writtenLateCreditsUsd: number;
  cashOutlayUsd: number;
  contributionUsd: number;
}

export interface SolverPnl {
  revenueUsd: number;
  oceanBuyUsd: number;
  inlandBuyUsd: number;
  directServicingUsd: number;
  writtenLateCreditsUsd: number;
  cashOutlayUsd: number;
  contributionUsd: number;
}

export interface SolverPlan {
  solverStatus: string;
  mipGap?: number | null;
  solveMs?: number;
  orderAssignments?: SolverAssignment[];
  reassignments?: SolverAssignment[];
  allocatedFeu?: Record<string, number>;
  pnl?: SolverPnl;
  lateStrategicOrderIds?: string[];
  policyMetrics?: {
    contributionDeterioration: number;
    incrementalCashSpend: number;
    unmodeledCommercialRiskDetected: boolean;
  } | null;
}

export interface OpDecision {
  decisionId: string;
  runEpoch: number;
  disruptionId: string;
  inputRevision: number;
  baselineJson: string;
  strategyAJson: string;
  strategyBJson: string;
  commercialRiskRationale: string;
  policyVerdict: 'AUTO_ELIGIBLE' | 'REQUIRES_APPROVAL' | string;
  policyTriggerReasonsJson: string;
  selectedStrategy: 'A' | 'B' | string;
  overrideReason: string | null;
  executionStatus: 'STAGED' | 'COMMITTED' | 'REJECTED' | 'SUPERSEDED' | string;
  executedAt: string | null;
}

export interface OpAuditEvent {
  eventId: string;
  runEpoch: number;
  requestId: string;
  actor: string;
  serverTimestamp: string;
  fromRevision: number;
  toRevision: number;
  decisionId: string | null;
  actionType: string;
  changesSummaryJson: string;
}

export interface AipCommercialRiskEvidence {
  customerId: string;
  quote: string;
  noteAsOfDate?: string;
}

export interface AipNoticeAnalysis {
  rawNoticeText?: string;
  serviceId: string | null;
  capacityDeltaFeu: number | null;
  spotOfferSummary?: string;
  flags: string[];
  evidenceQuotes: string[];
  commercialRiskEvidence: AipCommercialRiskEvidence[];
  accepted: boolean;
  urgentFeasibility?: string | null;
  policyVerdict: string | null;
  explanation?: string;
  rawJson: string;
  latencyMs: number;
}

export interface LiveOntologySnapshot {
  state: OpState;
  customers: OpCustomer[];
  orders: OpOrder[];
  services: OpService[];
  disruptions: OpDisruption[];
  decisions: OpDecision[];
  auditEvents: OpAuditEvent[];
  fetchedAtIso: string;
  fetchMs: number;
}

export interface SailingSurfaceSpec {
  services: OpService[];
  baselineServices?: OpService[];
  asOfDay: number;
  asOfIso: string;
  deadlineDay: number;
  budgetUsd: number;
  revisionTag: string;
}

export interface WatershedSummary {
  gatewayCells: Record<GatewayCode, number>;
  serviceCells: Record<string, number>;
  routableCells: number;
  feasibleCells: number;
  infeasibleCells: number;
  flippedGatewayCells: number;
  spotSurgeCells: number;
  laToEastCells?: number;
  savToNycCells?: number;
  spotMinDeltaUsd?: number;
  spotMaxDeltaUsd?: number;
}

export interface SailingCityOption {
  serviceId: string;
  vesselVoyage: string;
  carrier: string;
  serviceType: string;
  gatewayPort: GatewayCode;
  gatewayId: string;
  remainingFeu: number;
  totalCapacityFeu: number;
  allocatedFeu: number;
  eligible: boolean;
  ineligibleReason: string | null;
  arrivalDay: number;
  withinDeadline: boolean;
  inlandMiles: number;
  inlandDays: number;
  oceanBuyUsd: number;
  drayageUsd: number;
  linehaulUsd: number;
  totalBuyCostUsd: number;
  recommendedQuoteFloorUsd: number;
}

export interface CityQuoteFloor {
  cityName: string;
  gridIndex: number;
  deadlineDay: number;
  targetMarginPct: number;
  winning: SailingCityOption | null;
  baselineWinning: SailingCityOption | null;
  options: SailingCityOption[];
  flippedGateway: boolean;
  flippedService: boolean;
  buyCostDeltaUsd: number | null;
}

export const DRAYAGE_BASE_USD: Record<GatewayCode, number> = {
  USLAX: 750,
  USSAV: 550,
  USNYC: 650,
};

export const LINEHAUL_USD_PER_MILE = 2.1;
export const SCENARIO_AS_OF_DAY = 3;
export const SCENARIO_AS_OF_ISO = '2026-12-02T17:00:00Z';

export const BASELINE_SEED: {
  state: OpState;
  customers: OpCustomer[];
  orders: OpOrder[];
  services: OpService[];
} = {
  state: seedData.state,
  customers: seedData.customers,
  orders: seedData.orders,
  services: seedData.services as OpService[],
};

export interface NoticePreset {
  id: string;
  label: string;
  tag: string;
  category?: 'inbox' | 'stress';
  serviceId?: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  sentAt: string;
  text: string;
}

export const NOTICE_PRESETS: NoticePreset[] = [
  {
    id: 'primary',
    label: 'Pacific Star · LA Cut (12→7)',
    tag: 'Requires Approval · $4.2M Renewal Risk',
    category: 'inbox',
    serviceId: 'SVC-LAX-01',
    fromName: 'Marcus Chen (Pacific Line Ops)',
    fromEmail: 'ops-desk@pacificline-shipping.com',
    toEmail: 'ocean-desk@costfrontier-ops.com',
    subject: 'Fwd: URGENT // Shanghai departure roll + port congestion',
    sentAt: 'Tue, Dec 2, 2026 · 4:42 PM',
    text: [
      'Hey team — sorry for the late ping, terminal crane outage at Yangshan just hit our stowage plan.',
      'FYI ops — Pacific Star 402E is rolling part of the Shanghai book.',
      'Please revise available capacity from 12 to 7 FEU.',
      'We know Q4 retail DCs are tight this week; customs cutoffs stay unchanged.',
      'Spot addendum: overflow space expires 2026-12-02T14:00:00Z.',
      'Let me know ASAP which bookings you want to roll before manifest lock.',
      '-- Marcus | Pacific Line Allocation Desk (Shanghai)',
    ].join('\n'),
  },
  {
    id: 'savannah-wave2',
    label: 'Atlantic Bridge · SAV Cut (8→4)',
    tag: 'East Coast Berth Cut · Re-optimizes Live Book',
    category: 'inbox',
    serviceId: 'SVC-SAV-01',
    fromName: 'Carlos Mendez (Atlantic Bridge Ops)',
    fromEmail: 'dispatch@atlanticbridge-line.com',
    toEmail: 'ocean-desk@costfrontier-ops.com',
    subject: 'URGENT // Savannah berth crane outage — Atlantic Bridge 118E cut',
    sentAt: 'Tue, Dec 2, 2026 · 5:04 PM',
    text: [
      'Ops team — secondary terminal crane outage at Savannah Garden City just hit our stowage plan.',
      'Atlantic Bridge 118E is cutting East Coast allocation immediately.',
      'Please revise available capacity from 8 to 4 FEU.',
      'Overflow bookings routed via Savannah must be reallocated before manifest lock.',
      '-- Carlos | Atlantic Bridge Allocation Desk',
    ].join('\n'),
  },
  {
    id: 'routine',
    label: 'Hudson Express · NY Trim (6→5)',
    tag: 'Auto-Eligible · $0 Profit Loss',
    category: 'inbox',
    serviceId: 'SVC-NYC-01',
    fromName: 'Elena Vance (Hudson Container Line)',
    fromEmail: 'allocations@hudson-maritime.com',
    toEmail: 'ocean-desk@costfrontier-ops.com',
    subject: 'Planning note — Hudson Express 210E minor trim',
    sentAt: 'Tue, Dec 2, 2026 · 2:15 PM',
    text: [
      'Hi ops desk — routine stowage rebalance ahead of Shanghai departure.',
      'Hudson Express 210E, planning note.',
      'Updated capacity: 6 FEU -> 5 FEU.',
      'No impact expected on current confirmed bookings. Thanks — Elena',
    ].join('\n'),
  },
  {
    id: 'ambiguous',
    label: 'Fwd: Pacific Star (Unclear)',
    tag: 'Hold · Missing Voyage Code',
    category: 'inbox',
    fromName: 'Carrier Forwarding Desk',
    fromEmail: 'noreply-notices@pacificline-shipping.com',
    toEmail: 'ocean-desk@costfrontier-ops.com',
    subject: 'Fwd: Space update for Pacific Star',
    sentAt: 'Tue, Dec 2, 2026 · 3:08 PM',
    text: [
      'Heads up for Pacific Star — voyage code omitted from this forward.',
      'Capacity drops from 12 to 7 FEU.',
      'Please confirm which sailing this applies to.',
    ].join('\n'),
  },
  {
    id: 'infeasible',
    label: 'Pacific Star · Blank Sailing (12→0)',
    tag: 'Emergency Blank Sailing · Brainstorm with AIP',
    category: 'stress',
    serviceId: 'SVC-LAX-01',
    fromName: 'Marcus Chen (Pacific Line Ops)',
    fromEmail: 'ops-desk@pacificline-shipping.com',
    toEmail: 'ocean-desk@costfrontier-ops.com',
    subject: 'CRITICAL // Blank sailing — Pacific Star 402E cancelled',
    sentAt: 'Tue, Dec 2, 2026 · 4:58 PM',
    text: [
      'URGENT — vessel propulsion fault confirmed at Yangshan berth.',
      'Pacific Star 402E cancelled capacity for this book.',
      'Capacity reduced from 12 to 0 FEU.',
      'All 12 booked 40ft containers must be recovered immediately.',
    ].join('\n'),
  },
];

export const FEATURED_WATERSHED_CITIES = [
  'Kansas City',
  'Dallas',
  'Minneapolis',
  'Denver',
  'Phoenix',
  'Chicago',
];
