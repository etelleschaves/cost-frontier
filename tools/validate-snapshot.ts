import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSnapshot, type Snapshot, type EvaluationResult, type ScenarioInput } from '../packages/contracts/src/index.js';

export type ValidationReport = { status: 'passed' | 'failed'; level: 'structural' | 'financial'; provenance: Snapshot['manifest']['provenance']; snapshotId: string; checks: string[]; warnings: string[]; counts: Record<string, number>; errors: string[]; golden?: Record<string, number> };
const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

export function validateSnapshotStructure(input: unknown): { snapshot: Snapshot; report: ValidationReport } {
  const snapshot = parseSnapshot(input);
  const report: ValidationReport = { status: 'passed', level: 'structural', provenance: snapshot.manifest.provenance, snapshotId: snapshot.manifest.snapshotId, checks: [], warnings: [], counts: {}, errors: [] };
  const check = (ok: boolean, message: string) => { if (!ok) report.errors.push(message); };
  const collections = Object.entries(snapshot).filter(([, x]) => Array.isArray(x)) as [string, { id: string }[]][];
  for (const [name, rows] of collections) { report.counts[name] = rows.length; check(new Set(rows.map(r => r.id)).size === rows.length, `Duplicate ${name} IDs`); for (const row of rows) check(row.id.startsWith(`${snapshot.manifest.releaseId}:`), `${name} ID outside source release: ${row.id}`); }
  report.checks.push('Schema versions, field types, safe integer cents, unique release-scoped IDs');
  const sourceIds = new Set(snapshot.sources.map(x => x.id)); const locations = new Map(snapshot.locations.map(x => [x.id, x])); const routes = new Map(snapshot.routes.map(x => [x.id, x])); const customers = new Map(snapshot.customers.map(x => [x.id, x])); const shipments = new Map(snapshot.shipments.map(x => [x.id, x]));
  for (const [name, rows] of collections) for (const row of rows as { id: string; sourceId?: string }[]) if (row.sourceId) check(sourceIds.has(row.sourceId), `${name} ${row.id} refers to an absent source`);
  for (const r of snapshot.routes) { check(locations.get(r.originId)?.kind === 'origin', `${r.id} missing origin`); check(locations.get(r.gatewayId)?.kind === 'gateway', `${r.id} missing gateway`); check(locations.get(r.destinationId)?.kind === 'destination', `${r.id} missing destination`); if (!r.available) check(Boolean(r.unavailableReason), `${r.id} unavailable without explanation`); }
  for (const c of snapshot.customers) { check(locations.has(c.destinationId), `${c.id} missing destination`); check(routes.get(c.baselineRouteId)?.destinationId === c.destinationId, `${c.id} baseline route has wrong destination`); }
  for (const collection of [snapshot.customerOffers, snapshot.servicingAssumptions]) for (const x of collection) { check(customers.has(x.customerId), `${x.id} missing customer`); check(routes.get(x.routeId)?.destinationId === customers.get(x.customerId)?.destinationId, `${x.id} route/customer destination mismatch`); }
  for (const x of snapshot.rateComponents) { check(routes.has(x.routeId), `${x.id} missing route`); if (x.amountCents === null) check(Boolean(x.missingReason), `${x.id} null cost without reason`); }
  for (const x of snapshot.shipments) { check(customers.has(x.customerId) && routes.has(x.routeId), `${x.id} broken references`); check(x.departureDate <= x.completionDate, `${x.id} invalid shipment dates`); check(x.containerCount === 1, `${x.id} violates this release's one-container fixture`); if (x.status === 'completed') check(x.completionDate <= snapshot.manifest.sourceAsOfDate, `${x.id} completed after source cutoff`); }
  for (const x of snapshot.shipmentCharges) { check(shipments.has(x.shipmentId), `${x.id} missing shipment`); if (x.invoicedCents !== null) check(x.bookedAccrualCents === 0, `${x.id} received invoice still has booked accrual`); }
  for (const x of snapshot.capacity) check(locations.get(x.gatewayId)?.kind === 'gateway', `${x.id} missing capacity gateway`);
  report.checks.push('Source references, route/customer/charge joins, nullable costs with reason codes, invoice/accrual separation');
  const intervalGroups = new Map<string, { id: string; validFrom: string; validTo: string }[]>();
  for (const [name, rows] of [['rates', snapshot.rateComponents], ['offers', snapshot.customerOffers], ['service', snapshot.servicingAssumptions]] as const) for (const r of rows) { const grouping = 'code' in r ? `${name}:${r.routeId}:${r.code}` : `${name}:${r.customerId}:${r.routeId}`; const list = intervalGroups.get(grouping) ?? []; list.push(r); intervalGroups.set(grouping, list); check(r.validFrom <= r.validTo, `${r.id} invalid effective dates`); }
  for (const rows of intervalGroups.values()) { rows.sort((a, b) => a.validFrom.localeCompare(b.validFrom)); for (let i = 1; i < rows.length; i++) check(rows[i - 1].validTo < rows[i].validFrom, `Overlapping effective intervals: ${rows[i - 1].id} / ${rows[i].id}`); }
  for (const x of snapshot.forecastCohorts) {
    const r = routes.get(x.baselineRouteId); check(Boolean(r) && customers.has(x.customerId), `${x.id} broken cohort references`); check(x.eligibleContainers <= x.containers, `${x.id} eligible volume exceeds baseline`); check(!x.locked || x.eligibleContainers === 0, `${x.id} locked cohort is eligible for migration`);
    if (r) check(addDays(x.departureDate, r.oceanDays + r.dwellDays + r.inlandDays) === x.baselineCompletionDate, `${x.id} baseline completion does not match route`);
    check(x.adoptionPeriod === x.baselineCompletionDate.slice(0, 7), `${x.id} adoption period is not anchored to baseline completion`);
    if (!x.locked && x.eligibleContainers > 0) check(x.departureDate > snapshot.manifest.sourceAsOfDate, `${x.id} retrospectively reroutes departed work`);
    const applicable = snapshot.rateComponents.filter(t => t.routeId === x.baselineRouteId && t.validFrom <= x.departureDate && t.validTo >= x.departureDate); check(applicable.length > 0 && applicable.every(t => !t.required || t.amountCents !== null), `${x.id} baseline lacks complete purchase inputs`);
    check(snapshot.customerOffers.some(t => t.customerId === x.customerId && t.routeId === x.baselineRouteId && t.validFrom <= x.departureDate && t.validTo >= x.departureDate), `${x.id} baseline offer absent`);
    check(snapshot.servicingAssumptions.some(t => t.customerId === x.customerId && t.routeId === x.baselineRouteId && t.validFrom <= x.departureDate && t.validTo >= x.departureDate), `${x.id} baseline service cost absent`);
  }
  report.checks.push('Effective-date uniqueness, baseline cost completeness, cohort conservation, fixed adoption periods and lead-in dates');
  const dates: string[] = [];
  for (const [, rows] of collections) for (const row of rows) for (const [name, value] of Object.entries(row)) if ((name.endsWith('Date') || ['validFrom', 'validTo', 'retrievedAt'].includes(name)) && typeof value === 'string') dates.push(value);
  for (const date of dates) { const parsed = new Date(`${date}T00:00:00Z`); check(!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date, `Invalid calendar date: ${date}`); }
  const demo = snapshot.customers.filter(x => x.demoCohort); check(snapshot.customers.length === 75, 'Expected 75 fictional customers'); check(demo.length === 20, 'Expected exactly 20 demonstration accounts'); check(snapshot.locations.filter(x => x.kind === 'destination').length === 24, 'Expected 24 modeled destination markets'); check(snapshot.manifest.historyMonths.length === 12, 'Expected twelve historical months');
  for (const month of snapshot.manifest.forecastMonths) check(snapshot.forecastCohorts.filter(x => demo.some(c => c.id === x.customerId) && x.adoptionPeriod === month).reduce((sum, x) => sum + x.containers, 0) === 80, `Golden cohort ${month} does not total 80 containers`);
  report.checks.push('Calendar validity, required release population, 80 eligible golden containers per forecast month');
  if (snapshot.manifest.provenance === 'seeded-development') report.warnings.push('This is a locally seeded development fixture; the real Foundry OSDK integration gate is not yet satisfied.');
  report.status = report.errors.length ? 'failed' : 'passed';
  return { snapshot, report };
}

type FinanceModule = { createBaselineScenario(s: Snapshot): ScenarioInput; createProposalScenario(s: Snapshot): ScenarioInput; evaluateScenario(s: Snapshot, p: ScenarioInput): EvaluationResult };
export async function validateFinancialSnapshot(input: unknown): Promise<{ snapshot: Snapshot; report: ValidationReport; baseline: EvaluationResult; proposal: EvaluationResult }> {
  const { snapshot, report } = validateSnapshotStructure(input);
  if (report.errors.length) throw new Error(`Snapshot failed structural checks:\n${report.errors.join('\n')}`);
  const modulePath = pathToFileURL(resolve(import.meta.dirname, '../packages/finance/src/index.ts')).href;
  const engine = await import(modulePath) as FinanceModule;
  const baseline = engine.evaluateScenario(snapshot, engine.createBaselineScenario(snapshot));
  const proposal = engine.evaluateScenario(snapshot, engine.createProposalScenario(snapshot));
  const equal = (actual: number, expected: number, label: string) => { if (actual !== expected) report.errors.push(`${label}: expected ${expected}, received ${actual}`); };
  equal(baseline.adoptedContainers, 0, 'Baseline migrated containers'); equal(baseline.deltaContributionCents, 0, 'Baseline contribution delta'); equal(proposal.adoptedContainers, 120, 'Golden migrated containers'); equal(proposal.deltaContributionCents, 1600000, 'Golden quarterly contribution cents'); equal(proposal.proposed.revenueCents - proposal.baseline.revenueCents, -4800000, 'Golden revenue delta cents'); equal(proposal.bridgeResidualCents, 0, 'Forecast bridge residual');
  report.level = 'financial'; report.golden = { migratedContainers: proposal.adoptedContainers, contributionDeltaCents: proposal.deltaContributionCents, revenueDeltaCents: proposal.proposed.revenueCents - proposal.baseline.revenueCents, bridgeResidualCents: proposal.bridgeResidualCents }; report.checks.push('Shared-engine baseline reset and independently specified 120-container / $16,000 contribution / -$48,000 revenue fixture'); report.status = report.errors.length ? 'failed' : 'passed';
  return { snapshot, report, baseline, proposal };
}

export async function validateArtifactManifest(snapshotPath: string, snapshot: Snapshot, report: ValidationReport, allowMissingDevelopment = false): Promise<void> {
  const folder = dirname(resolve(snapshotPath)); const manifestPath = resolve(folder, 'manifest.json');
  let manifest: Record<string, unknown>;
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && allowMissingDevelopment && snapshot.manifest.provenance === 'seeded-development') { report.warnings.push('Development structural-only check: no external artifact manifest was checked.'); return; } throw new Error('A readable artifact manifest is required for release validation.'); }
  for (const name of ['snapshotId', 'releaseId', 'schemaVersion', 'modelVersion', 'engineVersion', 'sourceAsOfDate', 'provenance'] as const) if (manifest[name] !== snapshot.manifest[name]) report.errors.push(`Artifact manifest ${name} disagrees with the snapshot.`);
  if (!Array.isArray(manifest.files)) { report.errors.push('Artifact manifest has no file list.'); return; }
  const files = manifest.files as { path?: unknown; bytes?: unknown; sha256?: unknown; required?: unknown }[];
  if (files.filter(f => f.path === 'snapshot.json').length !== 1) report.errors.push('Artifact manifest must identify snapshot.json exactly once.');
  const seen = new Set<string>();
  for (const file of files) {
    if (typeof file.path !== 'string' || seen.has(file.path) || file.path === 'manifest.json') { report.errors.push('Invalid, duplicate, or self-referential manifest file path.'); continue; }
    seen.add(file.path); const target = resolve(folder, file.path);
    if (!target.startsWith(`${folder}${sep}`)) { report.errors.push('Artifact file path escapes its snapshot directory.'); continue; }
    if (!Number.isSafeInteger(file.bytes) || (file.bytes as number) < 0 || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) { report.errors.push(`Invalid bytes/hash declaration for ${file.path}.`); continue; }
    let content: Buffer;
    try { content = await readFile(target); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && file.required === false) { report.warnings.push(`Optional artifact file absent: ${file.path}`); continue; } report.errors.push(`Required artifact file unavailable: ${file.path}`); continue; }
    if (content.byteLength !== file.bytes) report.errors.push(`Artifact byte count mismatch: ${file.path}`);
    if (createHash('sha256').update(content).digest('hex') !== file.sha256) report.errors.push(`Artifact SHA-256 mismatch: ${file.path}`);
  }
  report.checks.push('External manifest identity, required file list, declared bytes and SHA-256 payload integrity');
}

async function main() {
  const args = process.argv.slice(2); const index = args.indexOf('--snapshot'); const input = resolve(index >= 0 ? args[index + 1] : 'apps/web/public/snapshots/current/snapshot.json'); const path = input.endsWith('.json') ? input : resolve(input, 'snapshot.json');
  const bytes = await readFile(path); const raw = JSON.parse(bytes.toString());
  const result = args.includes('--structural-only') ? validateSnapshotStructure(raw) : await validateFinancialSnapshot(raw);
  await validateArtifactManifest(path, result.snapshot, result.report, args.includes('--structural-only'));
  result.report.status = result.report.errors.length ? 'failed' : 'passed';
  const reportIndex = args.indexOf('--report'); if (reportIndex >= 0) { const output = resolve(args[reportIndex + 1]); if (output.startsWith(`${dirname(path)}${sep}`)) throw new Error('Write validation output outside the immutable artifact directory.'); await mkdir(dirname(output), { recursive: true }); await writeFile(output, `${JSON.stringify(result.report, null, 2)}\n`); }
  console.log(JSON.stringify(result.report, null, 2)); if (result.report.status === 'failed') process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
