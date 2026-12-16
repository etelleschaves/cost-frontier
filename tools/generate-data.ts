import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { parseSnapshot, SCHEMA_VERSION, MODEL_VERSION, ENGINE_VERSION, type Snapshot } from '../packages/contracts/src/index.js';
import { REFERENCE_MARKETS } from './geography.js';
import { sourceDataSha256 } from './snapshot-integrity.js';

export const RELEASE_ID = 'fcf-2026-11-22-r1';
const SEED = 20261122;
const key = (value: string) => `${RELEASE_ID}:${value}`;
const source = { geography: key('source-natural-earth'), generator: key('source-seeded-model'), finance: key('source-hypothetical-finance') };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
const cents = (usd: number) => Math.round(usd * 100);
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
function mulberry32(seed: number) { return () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function distanceKm(a: { longitude: number; latitude: number }, b: { longitude: number; latitude: number }) { const rad = Math.PI / 180; const p = (b.latitude - a.latitude) * rad; const q = (b.longitude - a.longitude) * rad; const h = Math.sin(p / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(q / 2) ** 2; return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); }
const historyMonths = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(2025, 10 + i, 1)); return iso(d).slice(0, 7); });
const forecastMonths = ['2026-12', '2027-01', '2027-02'];
const departures = ['2026-11-10', '2026-12-11', '2027-01-11'];
const seasons = [1.14, 1.22, 0.83, 0.82, 0.94, 1.01, 1.05, 1.07, 1.12, 1.18, 1.24, 1.31];

export function generateSnapshot(): Snapshot {
  const random = mulberry32(SEED);
  const between = (min: number, max: number) => Math.round(min + random() * (max - min));
  const markets = REFERENCE_MARKETS.filter(m => m.slug !== 'shanghai');
  const shanghai = REFERENCE_MARKETS.find(m => m.slug === 'shanghai')!;
  const locations: Snapshot['locations'] = markets.map(m => ({ id: key(`market-${m.slug}`), name: m.name, kind: 'destination', longitude: m.longitude, latitude: m.latitude, region: m.region, sourceId: source.geography }));
  locations.push({ id: key('origin-shanghai'), name: 'Shanghai', kind: 'origin', longitude: shanghai.longitude, latitude: shanghai.latitude, region: 'China', sourceId: source.geography });
  const gatewaySpecs = [{ code: 'la', slug: 'los-angeles', name: 'Los Angeles / Long Beach', ocean: 18 }, { code: 'ny', slug: 'new-york', name: 'New York / New Jersey', ocean: 31 }, { code: 'sav', slug: 'savannah', name: 'Savannah', ocean: 29 }];
  for (const g of gatewaySpecs) { const m = markets.find(m => m.slug === g.slug)!; locations.push({ id: key(`gateway-${g.code}`), name: g.name, kind: 'gateway', longitude: m.longitude, latitude: m.latitude, region: m.region, sourceId: source.geography }); }
  const routes: Snapshot['routes'] = [];
  const rateComponents: Snapshot['rateComponents'] = [];
  const routeBuy = new Map<string, number>();
  for (const m of markets) for (const g of gatewaySpecs) {
    const gateway = locations.find(l => l.id === key(`gateway-${g.code}`))!;
    const km = distanceKm(m, gateway);
    const inlandMode = km > 1800 ? 'rail' : 'truck';
    let inlandDays = Math.max(1, Math.ceil(km / 650) + (inlandMode === 'rail' ? 3 : 0));
    if (m.slug === 'chicago') inlandDays = g.code === 'la' ? 9 : g.code === 'sav' ? 5 : 4;
    const id = key(`route-${m.slug}-${g.code}`);
    const available = !(m.slug === 'seattle' && g.code === 'sav');
    routes.push({ id, name: `Shanghai → ${g.name} → ${m.name}`, originId: key('origin-shanghai'), gatewayId: key(`gateway-${g.code}`), destinationId: key(`market-${m.slug}`), inlandMode, oceanDays: g.ocean, dwellDays: 3, inlandDays, available, ...(available ? {} : { unavailableReason: 'No modeled contracted inland service for this route.' }), equipment: '40ft-dry', serviceScope: 'origin-port-to-warehouse', sourceId: source.generator });
    let total = cents((g.code === 'la' ? 2550 : g.code === 'sav' ? 2300 : 2650) + 700 + km * 0.36);
    if (m.slug === 'chicago') total = g.code === 'la' ? 410000 : g.code === 'sav' ? 350000 : 390000;
    const values = [25000, total - 150000, 45000, 80000];
    routeBuy.set(id, total);
    for (const [i, component] of ['origin-handling', 'ocean', 'destination-terminal-drayage', 'inland'].entries()) {
      const missing = m.slug === 'miami' && g.code === 'ny' && component === 'inland';
      rateComponents.push({ id: key(`rate-${m.slug}-${g.code}-${component}`), routeId: id, code: component, label: ['Origin terminal handling', 'Ocean purchased freight', 'Destination terminal and drayage', `${inlandMode === 'rail' ? 'Rail' : 'Truck'} inland purchased service`][i], amountCents: missing ? null : values[i], required: true, ...(missing ? { missingReason: 'Designed data-completeness case: no valid inland purchase assumption.' } : {}), validFrom: '2025-01-01', validTo: '2027-12-31', sourceId: source.generator });
    }
  }
  const customers: Snapshot['customers'] = [];
  const customerOffers: Snapshot['customerOffers'] = [];
  const servicingAssumptions: Snapshot['servicingAssumptions'] = [];
  const baseVolume = new Map<string, number>();
  const labels = ['Prairie Home', 'Lakeside Supply', 'Cedar & Loom', 'Harbor House', 'Meadow Goods', 'Northline Living', 'Elm Market', 'Canyon Home', 'Willow Retail', 'Summit Furnishings', 'Birch Trading', 'Bluebird Imports', 'Stonebridge Home', 'Maple Merchants', 'Hearth Collective', 'Oakwell Supply', 'Juniper Living', 'Fieldstone Retail', 'Westward Goods', 'Clearwater Home'];
  for (let n = 0; n < 75; n++) {
    const demo = n < 20;
    const highComparison = n === 20;
    const m = demo || highComparison ? markets.find(m => m.slug === 'chicago')! : markets[(n - 21) % markets.length];
    const segment = demo ? 'Home & household' : n < 35 ? 'High-value goods' : n < 50 ? 'Bulky & flexible' : n < 65 ? 'Frequent / low-margin' : 'High-touch specialty';
    const id = key(demo ? `customer-demo-${String(n + 1).padStart(2, '0')}` : highComparison ? 'customer-high-value' : `customer-${String(n + 1).padStart(2, '0')}`);
    const eastern = m.longitude > -90;
    const baselineGateway = demo || highComparison || m.slug === 'miami' ? 'la' : eastern ? 'ny' : 'la';
    const baseline = routes.find(r => r.id === key(`route-${m.slug}-${baselineGateway}`))!;
    const baselineDays = baseline.oceanDays + baseline.dwellDays + baseline.inlandDays;
    const inventory = demo ? 5000000 : highComparison ? 20000000 : n < 35 ? cents(between(150000, 300000)) : cents(between(20000, n < 50 ? 80000 : 125000));
    const c: Snapshot['customers'][number] = { id, name: demo ? `${labels[n]} · Fictional` : highComparison ? 'Meridian Electronics · Fictional' : `${['Atlas', 'Evergreen', 'Northstar', 'Coastal', 'Pioneer', 'Orchard', 'Sterling', 'Riverton'][n % 8]} ${['Supply', 'Merchants', 'Imports', 'Trading', 'Goods'][n % 5]} ${n + 1} · Fictional`, segment, destinationId: key(`market-${m.slug}`), baselineRouteId: baseline.id, inventoryValueCents: inventory, annualCapitalRate: 0.12, maxTransitDays: demo || highComparison ? 45 : baselineDays + (n < 35 ? 2 : 10), inventoryHoldingDays: demo || highComparison ? 0 : between(7, 30), collectionDays: demo || highComparison ? 0 : [0, 15, 30][n % 3], supplierPaymentOffsetDays: demo || highComparison ? 0 : -between(0, 14), financingEligible: n !== 21 && n % 19 !== 0 || demo, financingEligibilityReason: n === 21 ? 'Designed ineligible case: insufficient modeled operating history.' : 'Hypothetical eligibility label for this fictional case; not a credit decision.', demoCohort: demo, sourceId: source.generator };
    customers.push(c);
    baseVolume.set(id, demo || highComparison ? 4 : n >= 65 ? between(2, 4) : n >= 50 ? between(8, 12) : between(2, 8));
    for (const route of routes.filter(r => r.destinationId === c.destinationId)) {
      let price = routeBuy.get(route.id)! + cents(n >= 50 && n < 65 ? 450 : between(800, 1500));
      let service = cents(n >= 65 ? between(400, 700) : between(140, 280));
      if (demo || highComparison) { price = route.gatewayId === key('gateway-la') ? 500000 : route.gatewayId === key('gateway-sav') ? 460000 : 490000; service = route.gatewayId === key('gateway-la') ? 20000 : route.gatewayId === key('gateway-sav') ? 25000 : 24000; }
      const suffix = `${id.split(':').at(-1)}-${route.id.split(':').at(-1)}`;
      customerOffers.push({ id: key(`offer-${suffix}`), customerId: id, routeId: route.id, priceCents: price, validFrom: '2025-01-01', validTo: '2027-12-31', sourceId: source.generator });
      servicingAssumptions.push({ id: key(`service-${suffix}`), customerId: id, routeId: route.id, costCents: service, validFrom: '2025-01-01', validTo: '2027-12-31', sourceId: source.generator });
    }
  }
  const forecastCohorts: Snapshot['forecastCohorts'] = [];
  for (const c of customers) {
    const r = routes.find(r => r.id === c.baselineRouteId)!;
    for (let i = 0; i < 3; i++) { const departure = departures[i]; const completion = addDays(departure, r.oceanDays + r.dwellDays + r.inlandDays); forecastCohorts.push({ id: key(`cohort-${c.id.split(':').at(-1)}-${forecastMonths[i]}`), customerId: c.id, baselineRouteId: r.id, departureDate: departure, baselineCompletionDate: completion, adoptionPeriod: completion.slice(0, 7), containers: baseVolume.get(c.id)!, eligibleContainers: baseVolume.get(c.id)!, locked: false, sourceId: source.generator }); }
  }
  // Locked lead-in work remains visible outside the three forecast columns.
  const lockedCustomer = customers[30]; const lockedRoute = routes.find(r => r.id === lockedCustomer.baselineRouteId)!;
  const lockedCompletion = addDays('2026-10-25', lockedRoute.oceanDays + lockedRoute.dwellDays + lockedRoute.inlandDays);
  forecastCohorts.push({ id: key('cohort-locked-leadin'), customerId: lockedCustomer.id, baselineRouteId: lockedRoute.id, departureDate: '2026-10-25', baselineCompletionDate: lockedCompletion, adoptionPeriod: lockedCompletion.slice(0, 7), containers: 2, eligibleContainers: 0, locked: true, sourceId: source.generator });
  const capacity: Snapshot['capacity'] = gatewaySpecs.flatMap(g => ['2026-11', ...forecastMonths, '2027-03', '2027-04', '2027-05'].map(month => ({ id: key(`capacity-${g.code}-${month}`), gatewayId: key(`gateway-${g.code}`), period: month, dateBasis: 'completion' as const, headroomContainers: g.code === 'ny' && month === '2027-01' ? 0 : 1000, sourceId: source.generator })));
  const shipments: Snapshot['shipments'] = []; const shipmentCharges: Snapshot['shipmentCharges'] = [];
  for (const [monthIndex, month] of historyMonths.entries()) for (const c of customers) {
    const r = routes.find(r => r.id === c.baselineRouteId)!; const offer = customerOffers.find(o => o.customerId === c.id && o.routeId === r.id)!; const servicing = servicingAssumptions.find(s => s.customerId === c.id && s.routeId === r.id)!;
    const count = Math.max(1, Math.round(baseVolume.get(c.id)! * seasons[monthIndex] * (0.85 + random() * 0.3)));
    for (let n = 0; n < count; n++) {
      const sid = key(`shipment-${month}-${c.id.split(':').at(-1)}-${String(n + 1).padStart(2, '0')}`);
      const completion = `${month}-${String(5 + n % 22).padStart(2, '0')}`;
      shipments.push({ id: sid, customerId: c.id, routeId: r.id, departureDate: addDays(completion, -(r.oceanDays + r.dwellDays + r.inlandDays)), completionDate: completion, containerCount: 1, status: 'completed', sourceId: source.generator });
      const buy = Math.round(routeBuy.get(r.id)! * (0.94 + monthIndex * 0.012));
      const price = Math.round(offer.priceCents * (monthIndex < 6 ? 0.97 : 1));
      const missingInvoice = month === '2026-10' && c.demoCohort && c.id.endsWith('customer-demo-01') && n === 0;
      for (const [classification, label, amount] of [['revenue', 'Customer logistics revenue', price], ['purchased_cost', 'Purchased transportation', buy], ['direct_service', 'Direct operational servicing', servicing.costCents]] as const) shipmentCharges.push({ id: `${sid}:${classification}`, shipmentId: sid, classification, label, expectedCents: amount, invoicedCents: missingInvoice && classification === 'purchased_cost' ? null : amount, bookedAccrualCents: missingInvoice && classification === 'purchased_cost' ? 100000 : 0, sourceId: source.generator });
    }
  }
  const snapshot: Snapshot = {
    manifest: { snapshotId: 'seeded-local-20261122-v1', releaseId: RELEASE_ID, schemaVersion: SCHEMA_VERSION, modelVersion: MODEL_VERSION, engineVersion: ENGINE_VERSION, sourceAsOfDate: '2026-10-31', exportedAt: '2026-11-22T00:00:00.000Z', provenance: 'seeded-development', seed: SEED, currency: 'USD', equipment: '40ft-dry', forecastMonths, leadInMonths: ['2026-11'], historyMonths, sourceDescription: 'Reproducible local development seed. Public-domain Natural Earth city coordinates; fictional operating assumptions. NOT exported from Foundry. Fixed generation timestamp is a reproducibility marker.' },
    locations, routes, rateComponents, customers, customerOffers, servicingAssumptions, forecastCohorts, capacity,
    financingTerms: [{ id: key('finance-standard'), name: 'Illustrative inventory finance', advanceFraction: 0.8, annualBorrowingRate: 0.12, originationFeeBps: 75, fixedFeeCents: 0, retainedFeeShare: 0.2, retainedInterestShare: 0, fundingCostBorne: false, annualFundingRate: 0.08, servicingCostCents: 2500, annualProbabilityOfDefault: 0.03, lossGivenDefault: 0.45, retainedLossShare: 0, sourceId: source.finance }],
    shipments, shipmentCharges,
    sources: [{ id: source.geography, title: 'Natural Earth reference geography', classification: 'public_observed', url: 'https://www.naturalearthdata.com/about/terms-of-use/', description: 'Public-domain Natural Earth city centers matched by name and region. These are representative metro coordinates, not surveyed terminal or warehouse positions. World boundaries use the 1:110m geography.', retrievedAt: '2026-11-22' }, { id: source.generator, title: 'FCF reproducible synthetic operating model', classification: 'synthetic', description: 'Mulberry32 seed 20261122. Rates, service availability, customer names, volumes, timings, capacities and all commercial economics are deliberately fictional. The 20-account Chicago fixture is authored; other profiles use documented conditional generation.' }, { id: source.finance, title: 'Hypothetical financing sensitivity', classification: 'synthetic', description: 'Authored borrowing, fee retention, funding and loss assumptions. No claim about actual Flexport Capital contractual terms or credit eligibility.' }],
  };
  return parseSnapshot(snapshot);
}

export function csv(records: Record<string, unknown>[]): string {
  if (!records.length) return '';
  const columns = [...new Set(records.flatMap(r => Object.keys(r)))];
  const escape = (value: unknown) => { const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
  return `${columns.map(escape).join(',')}\n${records.map(r => columns.map(c => escape(r[c])).join(',')).join('\n')}\n`;
}

export async function writeGeneratedSnapshot() {
  const snapshot = generateSnapshot();
  const root = resolve(import.meta.dirname, '..'); let out = resolve(root, 'apps/web/public/snapshots/current'); const upload = resolve(root, 'tools/generated/foundry-upload');
  try { const current = JSON.parse(await readFile(resolve(out, 'snapshot.json'), 'utf8')) as Snapshot; if (current.manifest.provenance === 'foundry-osdk-export') out = resolve(root, 'apps/web/public/snapshots/development'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(out, { recursive: true }); await mkdir(upload, { recursive: true });
  const body = `${JSON.stringify(snapshot)}\n`;
  await writeFile(resolve(out, 'snapshot.json'), body);
  const collections = Object.entries(snapshot).filter(([name, rows]) => name !== 'manifest' && Array.isArray(rows)) as [string, Record<string, unknown>[]][];
  const records = collections.flatMap(([entityType, rows]) => rows.map(row => ({ id: `${entityType}:${row.id}`, releaseId: RELEASE_ID, entityType, entityId: row.id, payloadJson: JSON.stringify(row) })));
  const controls = { id: key('release-control'), releaseId: RELEASE_ID, status: 'prepared-local', sourceAsOfDate: snapshot.manifest.sourceAsOfDate, countsJson: JSON.stringify(Object.fromEntries(collections.map(([name, rows]) => [name, rows.length]))), sourceRevision: 'seed-20261122-v1', sourcePayloadSha256: sourceDataSha256(snapshot), note: 'Canonical-contract-v1 hash excludes manifest and sorts collection rows by id and object keys. Local preparation only; mark ready after upload, validation and indexing.' };
  await writeFile(resolve(upload, 'fcf-release-records.csv'), csv(records));
  await writeFile(resolve(upload, 'fcf-release-control.csv'), csv([controls]));
  await writeFile(resolve(upload, 'fcf-source-manifest.json'), `${JSON.stringify(snapshot.manifest, null, 2)}\n`);
  for (const [name, rows] of collections) await writeFile(resolve(upload, `${name}.csv`), csv(rows.map(row => ({ ...row, releaseId: RELEASE_ID }))));
  const sliceCustomer = snapshot.customers[0]; const sliceRouteIds = snapshot.routes.filter(r => r.destinationId === sliceCustomer.destinationId).map(r => r.id);
  const smoke = records.filter(r => (r.entityType === 'customers' && r.entityId === sliceCustomer.id) || (r.entityType === 'routes' && sliceRouteIds.includes(String(r.entityId))) || r.entityType === 'sources');
  await writeFile(resolve(upload, 'fcf-smoke-records.csv'), csv(smoke));
  const metadata = { status: 'development-fixture', source: 'seeded-local', releaseId: RELEASE_ID, snapshotSha256: hash(body), bytes: Buffer.byteLength(body), counts: Object.fromEntries(collections.map(([name, rows]) => [name, rows.length])), generatedWith: 'Mulberry32/20261122', money: 'USD integer cents', historyMonths, forecastMonths };
  await writeFile(resolve(out, 'manifest.json'), `${JSON.stringify({ ...snapshot.manifest, files: [{ path: 'snapshot.json', bytes: Buffer.byteLength(body), sha256: hash(body), required: true }] }, null, 2)}\n`);
  await writeFile(resolve(upload, 'generation-report.json'), `${JSON.stringify(metadata, null, 2)}\n`);
  console.log(JSON.stringify({ ...metadata, snapshotPath: resolve(out, 'snapshot.json'), uploadPath: resolve(upload, 'fcf-release-records.csv'), smokePath: resolve(upload, 'fcf-smoke-records.csv') }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await writeGeneratedSnapshot();
