import { describe, expect, it } from 'vitest';
import {
  isPlanCommitUnlocked,
  setPlanHandshake,
  type PlanHandshakeMap,
} from '../apps/web/src/operations/handshake';
import { evaluateOrderViews } from '../apps/web/src/operations/ImpactedOrdersInspector';
import {
  BASELINE_SEED,
  type OpService,
  type SolverPlan,
} from '../apps/web/src/operations/types';
import {
  applyAiSolverPatch,
  buildConsequenceBrief,
  normalizeShadowSolverOutcome,
} from '../apps/web/src/operations/whatIf';

const postWave1Services: OpService[] = BASELINE_SEED.services.map(service => {
  const allocated: Record<string, number> = {
    'SVC-LAX-01': 7,
    'SVC-LAX-02': 4,
    'SVC-SAV-01': 5,
    'SVC-NYC-01': 3,
    'SVC-LAX-SPOT-A': 1,
  };
  return {
    ...service,
    totalCapacityFeu: service.serviceId === 'SVC-LAX-01' ? 7 : service.totalCapacityFeu,
    allocatedFeu: allocated[service.serviceId] ?? service.allocatedFeu,
    status: service.serviceId === 'SVC-LAX-01' ? 'DISRUPTED' : service.status,
  };
});

describe('Cost Frontier OS QA regression tests (multi-wave, shadow capacity cuts, consequence brief, order views)', () => {
  it('promotes post-commit capacity cuts below allocatedFeu into solver disruption cleanly', () => {
    // Post-Wave 1: SVC-SAV-01 has totalCapacityFeu=8, allocatedFeu=5, disruption=null.
    // Cutting Savannah to 4 FEU must NOT clamp to 5 FEU — it must become disruption delta -4.
    const patched = applyAiSolverPatch({
      prompt: 'What if Savannah drops to 4 FEU after Wave 1?',
      patch: {
        serviceCapacityOverrides: [{ serviceId: 'SVC-SAV-01', totalCapacityFeu: 4 }],
      },
      protectStrategic: true,
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: postWave1Services,
      disruption: null,
    });

    expect(patched.disruption).toEqual({ serviceId: 'SVC-SAV-01', capacityDeltaFeu: -4 });
    const sav = patched.modifiedServices.find(s => s.serviceId === 'SVC-SAV-01')!;
    expect(sav.totalCapacityFeu).toBe(8);
    expect(sav.allocatedFeu).toBe(5);
    expect(patched.shadowServices).toBeUndefined();
  });

  it('uses shadow replacement service for simultaneous multi-wave cuts below allocatedFeu and normalizes back cleanly', () => {
    // Active disruption on SVC-LAX-01 (-5), AND simultaneously cut SVC-SAV-01 (allocatedFeu=4) down to 2 FEU!
    const patched = applyAiSolverPatch({
      prompt: 'What if Savannah ALSO drops to 2 FEU while LA Fast is at 7?',
      patch: {
        serviceCapacityOverrides: [{ serviceId: 'SVC-SAV-01', totalCapacityFeu: 2 }],
      },
      protectStrategic: true,
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      disruption: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -5 },
    });

    // Original SVC-SAV-01 keeps pre_capacity >= allocatedFeu for HiGHS reference check and is marked CLOSED
    const origSav = patched.modifiedServices.find(s => s.serviceId === 'SVC-SAV-01')!;
    expect(origSav.totalCapacityFeu).toBeGreaterThanOrEqual(origSav.allocatedFeu);
    expect(origSav.status).toBe('CLOSED');

    // Shadow service holds the exact 2 FEU reduced cap
    const shadowSav = patched.modifiedServices.find(s => s.serviceId === 'SVC-SHADOW-SVC-SAV-01')!;
    expect(shadowSav).toBeDefined();
    expect(shadowSav.totalCapacityFeu).toBe(2);
    expect(shadowSav.allocatedFeu).toBe(0);
    expect(shadowSav.status).toBe('OPEN');
    expect(patched.shadowServices).toEqual([
      { shadowId: 'SVC-SHADOW-SVC-SAV-01', originalServiceId: 'SVC-SAV-01', targetCapacityFeu: 2 },
    ]);

    // Simulate HiGHS assigning CF-012 (2 FEU, originally SVC-SAV-01) to shadow service and CF-009 to NYC
    const fakeSolverPlan: SolverPlan = {
      solverStatus: 'OPTIMAL',
      orderAssignments: [
        {
          orderId: 'CF-012',
          fromServiceId: 'SVC-SAV-01',
          toServiceId: 'SVC-SHADOW-SVC-SAV-01',
          feuCount: 2,
          arrivalDay: 27.5,
          late: false,
          revenueUsd: 24000,
          oceanBuyUsd: 15600,
          inlandBuyUsd: 1800,
          directServicingUsd: 350,
          writtenLateCreditsUsd: 0,
          cashOutlayUsd: 17750,
          contributionUsd: 6250,
        },
        {
          orderId: 'CF-009',
          fromServiceId: 'SVC-SAV-01',
          toServiceId: 'SVC-NYC-01',
          feuCount: 1,
          arrivalDay: 30.6,
          late: true,
          revenueUsd: 12000,
          oceanBuyUsd: 7600,
          inlandBuyUsd: 2200,
          directServicingUsd: 350,
          writtenLateCreditsUsd: 400,
          cashOutlayUsd: 10150,
          contributionUsd: 1450,
        },
      ],
      allocatedFeu: {
        'SVC-LAX-01': 7,
        'SVC-LAX-02': 4,
        'SVC-SAV-01': 0,
        'SVC-SHADOW-SVC-SAV-01': 2,
        'SVC-NYC-01': 5,
        'SVC-LAX-SPOT-A': 2,
      },
      lateStrategicOrderIds: [],
    };

    const normalized = normalizeShadowSolverOutcome(
      fakeSolverPlan,
      patched.modifiedServices,
      patched.disruption,
      patched.shadowServices,
    );

    // CF-012 stays on canonical SVC-SAV-01 (NOT counted as a fake move in reassignments!)
    expect(normalized.plan.orderAssignments?.find(a => a.orderId === 'CF-012')?.toServiceId).toBe('SVC-SAV-01');
    expect(normalized.plan.reassignments?.map(r => r.orderId)).toEqual(['CF-009']);
    expect(normalized.plan.allocatedFeu?.['SVC-SAV-01']).toBe(2);
    expect(normalized.plan.allocatedFeu?.['SVC-SHADOW-SVC-SAV-01']).toBeUndefined();

    // Projected services contain only canonical SVC-SAV-01 at 2/2 DISRUPTED (no shadow leak)
    expect(normalized.projectedServices.find(s => s.serviceId === 'SVC-SHADOW-SVC-SAV-01')).toBeUndefined();
    const projSav = normalized.projectedServices.find(s => s.serviceId === 'SVC-SAV-01')!;
    expect(projSav.totalCapacityFeu).toBe(2);
    expect(projSav.allocatedFeu).toBe(2);
    expect(projSav.status).toBe('DISRUPTED');
  });

  it('reports accurate warning & port shock in buildConsequenceBrief when Savannah sells out standalone', () => {
    const savSoldOutOnly: OpService[] = BASELINE_SEED.services.map(s =>
      s.serviceId === 'SVC-SAV-01' ? { ...s, totalCapacityFeu: 4, allocatedFeu: 4, status: 'DISRUPTED' } : s,
    );
    const plan: SolverPlan = {
      solverStatus: 'OPTIMAL',
      pnl: {
        revenueUsd: 231700,
        oceanBuyUsd: 130000,
        inlandBuyUsd: 42000,
        directServicingUsd: 6292,
        writtenLateCreditsUsd: 0,
        cashOutlayUsd: 178292,
        contributionUsd: 53408.32,
      },
      orderAssignments: [],
      lateStrategicOrderIds: [],
    };

    const brief = buildConsequenceBrief({
      label: 'Plan A (Max Short-Term Profit)',
      plan,
      referencePnl: plan.pnl!,
      projectedServices: savSoldOutOnly,
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
    });

    expect(brief.severity).toBe('warn');
    expect(brief.headline).toContain('sells out Savannah');
    expect(brief.headline).not.toContain('zero U.S. pricing shockwave');
    expect(brief.bullets.some(b => b.label === 'Port capacity shock' && b.text.includes('Savannah hits SOLD OUT'))).toBe(
      true,
    );
  });

  it('tracks Plan C shifted order deadlines in applyAiSolverPatch and evaluateOrderViews (and resets in Before mode)', () => {
    const patched = applyAiSolverPatch({
      prompt: 'Extend Denver CF-004 +4 days',
      patch: {
        orderDeadlineShifts: [{ orderId: 'CF-004', deltaDays: 4 }],
      },
      protectStrategic: true,
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      disruption: { serviceId: 'SVC-LAX-01', capacityDeltaFeu: -12 },
    });

    expect(patched.orderDeadlineOverrides).toEqual({ 'CF-004': 24 });

    const planC: SolverPlan = {
      solverStatus: 'OPTIMAL',
      orderAssignments: [
        {
          orderId: 'CF-004',
          fromServiceId: 'SVC-LAX-01',
          toServiceId: 'SVC-LAX-02',
          feuCount: 2,
          arrivalDay: 23.2,
          late: false,
          revenueUsd: 25000,
          oceanBuyUsd: 14000,
          inlandBuyUsd: 5000,
          directServicingUsd: 350,
          writtenLateCreditsUsd: 0,
          cashOutlayUsd: 19350,
          contributionUsd: 5650,
        },
      ],
    };

    const afterViews = evaluateOrderViews({
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      activePlan: planC,
      disruptedServiceId: 'SVC-LAX-01',
      isBeforeMode: false,
      deadlineOverrides: patched.orderDeadlineOverrides,
    });
    const cf004After = afterViews.find(v => v.order.orderId === 'CF-004')!;
    expect(cf004After.effectiveDeadlineDay).toBe(24);
    expect(cf004After.deadlineDeltaDays).toBe(4);
    expect(cf004After.late).toBe(false);

    const beforeViews = evaluateOrderViews({
      orders: BASELINE_SEED.orders,
      customers: BASELINE_SEED.customers,
      services: BASELINE_SEED.services,
      activePlan: planC,
      disruptedServiceId: 'SVC-LAX-01',
      isBeforeMode: true,
      deadlineOverrides: patched.orderDeadlineOverrides,
    });
    const cf004Before = beforeViews.find(v => v.order.orderId === 'CF-004')!;
    expect(cf004Before.effectiveDeadlineDay).toBe(20);
    expect(cf004Before.deadlineDeltaDays).toBe(0);
  });

  it('enforces strict per-plan Ops-Sales sign-off invariants so Ops can never commit the wrong plan', () => {
    const decisionId = 'DEC-WAVE-1';
    let handshakes: PlanHandshakeMap = {};

    // 1. Before Sales responds, both Plan A and Plan B are locked when sign-off is required
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'B', requiresSalesSignOff: true, handshakes }).allowed,
    ).toBe(false);
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'A', requiresSalesSignOff: true, handshakes }).allowed,
    ).toBe(false);

    // 2. Routine auto-eligible plan (requiresSalesSignOff: false) unlocks cleanly
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'A', requiresSalesSignOff: false, handshakes }).allowed,
    ).toBe(true);

    // 3. Sales approves Plan B -> ONLY Plan B unlocks; Plan A remains locked AND flags approvedOtherPlanId='B'
    handshakes = setPlanHandshake(handshakes, {
      planId: 'B',
      decisionId,
      verdict: 'approved',
      cityName: 'Kansas City',
      justification: 'Buyer OK with Savannah floor; protect $4.2M RFP',
      tribalNote: '[Sales Desk · Plan B · Kansas City] Buyer OK',
      updatedAtLabel: '12:55 PM',
    });
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'B', requiresSalesSignOff: true, handshakes }).allowed,
    ).toBe(true);
    const planACheck = isPlanCommitUnlocked({
      decisionId,
      planId: 'A',
      requiresSalesSignOff: true,
      handshakes,
    });
    expect(planACheck.allowed).toBe(false);
    expect(planACheck.approvedOtherPlanId).toBe('B');

    // 4. Sales counter-proposes & approves Plan A while rejecting Plan B -> ONLY Plan A unlocks, Plan B is blocked
    handshakes = setPlanHandshake(handshakes, {
      planId: 'B',
      decisionId,
      verdict: 'rejected',
      cityName: 'Kansas City',
      justification: 'Buyer refused Savannah surcharge',
      tribalNote: '[Sales Disagreed · Plan B · Kansas City] Buyer refused',
      updatedAtLabel: '12:56 PM',
    });
    handshakes = setPlanHandshake(handshakes, {
      planId: 'A',
      decisionId,
      verdict: 'approved',
      cityName: 'Kansas City',
      justification: 'Proceed with Plan A max profit',
      tribalNote: '[Sales Desk · Plan A · Kansas City] Proceed with Plan A',
      updatedAtLabel: '12:56 PM',
    });
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'A', requiresSalesSignOff: true, handshakes }).allowed,
    ).toBe(true);
    const planBCheck = isPlanCommitUnlocked({
      decisionId,
      planId: 'B',
      requiresSalesSignOff: true,
      handshakes,
    });
    expect(planBCheck.allowed).toBe(false);
    expect(planBCheck.record?.verdict).toBe('rejected');
    expect(planBCheck.approvedOtherPlanId).toBe('A');

    // 5. Endorsing proposed Plan C1 never allows direct Foundry commit on C1 or leaks to another decisionId
    handshakes = setPlanHandshake(handshakes, {
      planId: 'C1',
      decisionId,
      verdict: 'approved',
      cityName: 'Kansas City',
      justification: 'Charter C protects LA floor',
      tribalNote: '[Sales Desk · Plan C1 · Kansas City] Charter C',
      updatedAtLabel: '12:57 PM',
    });
    expect(
      isPlanCommitUnlocked({ decisionId, planId: 'C1', requiresSalesSignOff: true, handshakes }).allowed,
    ).toBe(false);
    expect(
      isPlanCommitUnlocked({
        decisionId: 'DEC-WAVE-2',
        planId: 'A',
        requiresSalesSignOff: true,
        handshakes,
      }).allowed,
    ).toBe(false);
  });
});
