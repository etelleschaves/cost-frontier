export type PlanVerdict = 'pending' | 'approved' | 'rejected';

export interface PlanHandshakeRecord {
  planId: string; // 'A' | 'B' | 'C1' | 'C2' ...
  decisionId: string | null;
  verdict: PlanVerdict;
  cityName: string;
  justification: string;
  tribalNote: string;
  updatedAtLabel: string;
}

export type PlanHandshakeMap = Record<string, PlanHandshakeRecord>;

export function handshakeKey(decisionId: string | null | undefined, planId: string): string {
  return `${decisionId ?? 'proposed'}:${planId}`;
}

export function getPlanHandshake(
  map: PlanHandshakeMap,
  decisionId: string | null | undefined,
  planId: string,
): PlanHandshakeRecord | null {
  return map[handshakeKey(decisionId, planId)] ?? null;
}

export function setPlanHandshake(
  map: PlanHandshakeMap,
  record: PlanHandshakeRecord,
): PlanHandshakeMap {
  return {
    ...map,
    [handshakeKey(record.decisionId, record.planId)]: record,
  };
}

/**
 * Hard governance invariant:
 * When Sales sign-off is required for a staged Foundry commit, ONLY the exact
 * planId ('A' or 'B') explicitly approved by Sales Desk for this decisionId
 * may be committed. Approving Plan B NEVER unlocks Plan A (and vice versa),
 * and any rejected or pending plan stays strictly locked.
 */
export function isPlanCommitUnlocked(params: {
  decisionId: string | null | undefined;
  planId: string;
  requiresSalesSignOff: boolean;
  handshakes: PlanHandshakeMap;
}): {
  allowed: boolean;
  approvedOtherPlanId: 'A' | 'B' | null;
  record: PlanHandshakeRecord | null;
} {
  const { decisionId, planId, requiresSalesSignOff, handshakes } = params;
  const record = getPlanHandshake(handshakes, decisionId, planId);
  if (planId !== 'A' && planId !== 'B') {
    return { allowed: false, approvedOtherPlanId: null, record };
  }
  if (!requiresSalesSignOff) {
    return { allowed: true, approvedOtherPlanId: null, record };
  }
  if (record?.verdict === 'approved') {
    return { allowed: true, approvedOtherPlanId: null, record };
  }
  const otherId: 'A' | 'B' = planId === 'A' ? 'B' : 'A';
  const otherRecord = getPlanHandshake(handshakes, decisionId, otherId);
  const approvedOtherPlanId = otherRecord?.verdict === 'approved' ? otherId : null;
  return { allowed: false, approvedOtherPlanId, record };
}
