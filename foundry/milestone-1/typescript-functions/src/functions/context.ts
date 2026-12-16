import { AuditEvent, Customer, OperationalState, Order, ScheduledService, solveNetworkRecovery } from '@ontology/sdk';
import type { Client, Osdk } from '@osdk/client';
import { UserFacingError } from '@osdk/functions';
import seed from '../recovery/scenario.json';
import { RecoveryInputError, type Audit, type Snapshot, type SolverResult } from '../recovery/action-plans.js';
import { finalizeNoticeValidation, validateCarrierNotice } from '../recovery/carrier-notice.js';

export function properties<T extends object>(instance: object, template: T): T {
  const source = instance as Record<string, unknown>;
  return Object.fromEntries(Object.keys(template).map(key => [key, source[key] ?? null])) as T;
}

export async function loadSnapshot(client: Client, state: Osdk.Instance<OperationalState>): Promise<Snapshot> {
  if (state.stateId !== seed.state.stateId) throw new UserFacingError('Choose the Cost Frontier operational state.');
  const [orderResult, serviceResult, customerResult] = await Promise.all([
    client(Order).where({ orderId: { $in: seed.orders.map(order => order.orderId) } }).fetchPage({ $pageSize: 100 }),
    client(ScheduledService).where({ serviceId: { $in: seed.services.map(service => service.serviceId) } }).fetchPage({ $pageSize: 100 }),
    client(Customer).where({ customerId: { $in: seed.customers.map(customer => customer.customerId) } }).fetchPage({ $pageSize: 100 }),
  ]);
  if (orderResult.data.length !== seed.orders.length || serviceResult.data.length !== seed.services.length ||
      customerResult.data.length !== seed.customers.length) throw new UserFacingError('The Cost Frontier scenario is incomplete.');
  return {
    state: properties(state, seed.state),
    orders: orderResult.data.map(instance => properties(instance, seed.orders[0])),
    services: serviceResult.data.map(instance => properties(instance, seed.services[0])),
    customers: customerResult.data.map(instance => properties(instance, seed.customers[0])),
  };
}

export async function loadAudit(client: Client, eventId: string): Promise<Audit | undefined> {
  const { data } = await client(AuditEvent).where({ eventId: { $eq: eventId } }).fetchPage({ $pageSize: 1 });
  return data[0] as unknown as Audit | undefined;
}

export function strategy(value: string): 'A' | 'B' {
  if (value !== 'A' && value !== 'B') throw new UserFacingError('Choose Strategy A or B.');
  return value;
}

export function operationalDay(state: Osdk.Instance<OperationalState>, _now: string) {
  const lastReset = state.lastResetAt && Date.parse(state.lastResetAt);
  if (typeof lastReset !== 'number' || !Number.isFinite(lastReset)) throw new UserFacingError('The scenario clock is unavailable.');
  return seed.asOfDay;
}

export function raiseUserError(error: unknown): never {
  if (error instanceof RecoveryInputError) throw new UserFacingError(error.message);
  throw error;
}

export async function calculateFromNotice(client: Client, snapshot: Snapshot, rawNotice: string, asOfDay: number, asOfIso: string) {
  const notice = validateCarrierNotice(rawNotice, snapshot, asOfIso);
  if (!notice.serviceId || notice.capacityDeltaFeu === null) return { notice: finalizeNoticeValidation(notice, snapshot), result: null };
  const { maxAutoLossUsd, maxAutoSpendUsd, cumulativeSpendUsd } = snapshot.state;
  const requestJson = JSON.stringify({
    orders: snapshot.orders.map(order => ({
      ...order, strategicProtectFlag: snapshot.customers.some(customer =>
        customer.customerId === order.customerId && customer.strategicProtectFlag),
    })),
    services: snapshot.services,
    policy: { maxAutoLossUsd, maxAutoSpendUsd, cumulativeSpendUsd },
    asOfDay, asOfIso,
    disruption: { serviceId: notice.serviceId, capacityDeltaFeu: notice.capacityDeltaFeu },
  });
  const result = JSON.parse(await client(solveNetworkRecovery).executeFunction({ requestJson })) as SolverResult;
  return { notice: finalizeNoticeValidation(notice, snapshot, result), result };
}
