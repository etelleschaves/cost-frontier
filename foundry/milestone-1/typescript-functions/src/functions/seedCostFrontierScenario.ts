import { Customer, OperationalState, Order, ScheduledService } from '@ontology/sdk';
import type { Client } from '@osdk/client';
import { createEditBatch, type Edits } from '@osdk/functions';
import seed from '../recovery/scenario.json';
import { loadSnapshot } from './context.js';

type OntologyEdit = Edits.Object<Customer> | Edits.Object<OperationalState> | Edits.Object<Order> |
  Edits.Object<ScheduledService>;

export default async function seedCostFrontierScenario(client: Client): Promise<OntologyEdit[]> {
  const { data } = await client(OperationalState).where({ stateId: { $eq: seed.state.stateId } }).fetchPage({ $pageSize: 1 });
  if (data.length) {
    await loadSnapshot(client, data[0]!);
    return [];
  }
  const batch = createEditBatch<OntologyEdit>(client);
  batch.create(OperationalState, seed.state);
  for (const customer of seed.customers) batch.create(Customer, customer);
  for (const order of seed.orders) batch.create(Order, order);
  for (const service of seed.services) batch.create(ScheduledService, service);
  return batch.getEdits();
}
