import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AuthProvider, ExportConfig } from '../export-snapshot/index.js';
import { envelopeSha256, safeOsdkDiagnostic } from '../export-isocost/index.js';
import { WAREHOUSE_RELEASE_ID, WAREHOUSE_SCHEMA_VERSION, WAREHOUSE_AS_OF_DATE, warehouseCountsSchema, warehouseMetadataSchema, warehouseFacilitySchema, parseWarehouseCatalog, type WarehouseFacility } from '../../packages/warehouse-catalog/src/index.js';
export { envelopeSha256 } from '../export-isocost/index.js';

type Row = Record<string, unknown>;
export type WarehouseSourceReader = { readControl(): Promise<Row[]>; readRecords(): Promise<Row[]> };
type ObjectSet = { where(filter: Row): ObjectSet; asyncIter(options: { $select: string[] }): AsyncIterable<Row> };
type SdkClient = (definition: unknown) => ObjectSet;
export type WarehouseExportConfig = Pick<ExportConfig, 'baseUrl' | 'ontologyRid' | 'sdkPackage' | 'sdkVersion' | 'oauth'> & { outputRoot?: string; catalogPath?: string; publishCurrent?: boolean };
const hash = (body: string | Buffer) => createHash('sha256').update(body).digest('hex');
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function object(value: unknown, context: string): Row { check(value !== null && typeof value === 'object' && !Array.isArray(value), `${context} must be an object.`); return value as Row; }
function text(value: unknown, context: string): string { check(typeof value === 'string' && value.trim().length > 0, `${context} must be nonempty text.`); return value; }
function json(value: unknown, context: string): unknown { const raw = text(value, context); try { return JSON.parse(raw); } catch { throw new Error(`${context} is invalid JSON.`); } }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Row)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function validateControl(rows: Row[]) {
  check(rows.length === 1, 'Expected one warehouse release control.');
  const row = rows[0];
  check(row.id === `${WAREHOUSE_RELEASE_ID}:release-control` && row.releaseId === WAREHOUSE_RELEASE_ID, 'Warehouse control identity mismatch.');
  check(row.status === 'ready', 'Warehouse control is not ready.');
  check(row.sourceRevision === WAREHOUSE_SCHEMA_VERSION && row.sourceAsOfDate === WAREHOUSE_AS_OF_DATE, 'Warehouse control revision/cutoff mismatch.');
  text(row.note, 'Control note');
  const counts = warehouseCountsSchema.parse(json(row.countsJson, 'Control counts'));
  check(typeof row.sourcePayloadSha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sourcePayloadSha256), 'Warehouse control lacks original-payload SHA-256.');
  return { signature: stable(row), counts, sourceHash: row.sourcePayloadSha256 };
}

/** Source validation only; local fixtures never write or promote a catalog. */
export async function extractWarehouseCatalog(source: WarehouseSourceReader, exportedAt: string, sdk = { sdkPackage: '@fcf-snapshot-exporter/sdk', sdkVersion: '0.1.0' }) {
  check(Number.isFinite(Date.parse(exportedAt)) && new Date(exportedAt).toISOString() === exportedAt, 'Export timestamp must be canonical ISO UTC.');
  check(sdk.sdkPackage === '@fcf-snapshot-exporter/sdk' && sdk.sdkVersion === '0.1.0', 'Use the existing generated warehouse export SDK.');
  const before = validateControl(await source.readControl());
  const raw = await source.readRecords();
  check(raw.length === 1 + before.counts.warehouseFacility, 'Warehouse record count is incomplete.');
  const ids = new Set<string>();
  const records = raw.map(row => {
    const entityId = text(row.entityId, 'Entity ID');
    check(row.releaseId === WAREHOUSE_RELEASE_ID && row.id === entityId && entityId.startsWith(`${WAREHOUSE_RELEASE_ID}:`) && /^[\x20-\x7e]+$/.test(entityId), 'Warehouse envelope release/primary-key mismatch.');
    check(!ids.has(entityId), 'Duplicate warehouse envelope ID.'); ids.add(entityId);
    check(row.entityType === 'warehouseCatalog' || row.entityType === 'warehouseFacility', 'Unexpected warehouse entity type.');
    return { entityId, entityType: row.entityType, payloadJson: text(row.payloadJson, 'Payload JSON') };
  });
  const metadataRecords = records.filter(row => row.entityType === 'warehouseCatalog');
  check(metadataRecords.length === 1 && records.filter(row => row.entityType === 'warehouseFacility').length === before.counts.warehouseFacility, 'Warehouse entity counts disagree with control.');
  check(metadataRecords[0].entityId === `${WAREHOUSE_RELEASE_ID}:catalog`, 'Warehouse metadata ID mismatch.');
  const sourceHash = envelopeSha256(records);
  check(sourceHash === before.sourceHash, 'Warehouse original-payload SHA-256 mismatch; no artifact promoted.');
  const metadata = warehouseMetadataSchema.parse(json(metadataRecords[0].payloadJson, 'Warehouse metadata'));
  check(metadata.facilityIds.length === before.counts.warehouseFacility, 'Metadata facility count differs from control.');
  const expected = new Set(metadata.facilityIds);
  const byId = new Map<string, WarehouseFacility>();
  for (const row of records.filter(row => row.entityType === 'warehouseFacility')) {
    const facility = warehouseFacilitySchema.parse(json(row.payloadJson, 'Facility payload'));
    check(row.entityId === `${WAREHOUSE_RELEASE_ID}:facility:${facility.id}` && expected.has(facility.id) && !byId.has(facility.id), 'Unknown, duplicate or mismatched facility payload ID.');
    byId.set(facility.id, facility);
  }
  check(byId.size === expected.size, 'Incomplete warehouse facility coverage.');
  const after = validateControl(await source.readControl());
  check(before.signature === after.signature, 'Warehouse release control changed during extraction; discard this read.');
  const snapshotId = `${WAREHOUSE_RELEASE_ID}-osdk-${exportedAt.replace(/[:.]/g, '-')}`;
  const { facilityIds, ...sourceMetadata } = metadata;
  const catalog = parseWarehouseCatalog({
    ...sourceMetadata, snapshotId, provenance: 'foundry-osdk-export', facilities: facilityIds.map(id => byId.get(id)),
    export: { exportedAt, releaseId: WAREHOUSE_RELEASE_ID, sourceRevision: WAREHOUSE_SCHEMA_VERSION, sourcePayloadSha256: sourceHash, sdkPackage: sdk.sdkPackage, sdkVersion: sdk.sdkVersion, counts: before.counts },
  });
  const tally = (key: 'status' | 'locationPrecision') => Object.fromEntries([...new Set(catalog.facilities.map(f => f[key]))].sort().map(value => [value, catalog.facilities.filter(f => f[key] === value).length]));
  const report = { status: 'passed', snapshotId, releaseId: WAREHOUSE_RELEASE_ID, schemaVersion: WAREHOUSE_SCHEMA_VERSION, exportedAt, provenance: 'foundry-osdk-export', counts: before.counts, sourceCount: catalog.sources.length, geolocatedFacilities: catalog.facilities.filter(f => f.latitude !== null).length, statusCounts: tally('status'), precisionCounts: tally('locationPrecision'), sourcePayloadSha256: sourceHash, checks: ['Complete release-filtered OSDK traversal, exact counts and unique identities', 'Unchanged ready control including cutoff and note before/after extraction', 'Original payload text SHA-256 matches frozen control', 'Exact catalog/facility/source schemas, IDs and evidence references', 'Coordinate bounds, explicit precision, nullable unlocated entries and source attribution', 'Listing status and affiliation remain separate from ownership/operational assurance'], errors: [] as string[], warnings: [] as string[] };
  return { snapshotId, catalog, report };
}

function configFrom(input: unknown): WarehouseExportConfig {
  const inputConfig = object(input, 'Export configuration');
  const base = new URL(text(inputConfig.baseUrl, 'Foundry base URL'));
  check(base.protocol === 'https:' && !base.username && !base.password, 'Foundry URL must be HTTPS without credentials.');
  const ontologyRid = text(inputConfig.ontologyRid, 'Ontology RID');
  check(inputConfig.sdkPackage === '@fcf-snapshot-exporter/sdk' && inputConfig.sdkVersion === '0.1.0', 'Use the existing generated SDK0.1.0.');
  const oauth = inputConfig.oauth as ExportConfig['oauth'];
  if (oauth?.scopes) check(oauth.scopes.length === 1 && oauth.scopes[0] === 'api:use-ontologies-read', 'Use only the existing ontology-read scope.');
  return { baseUrl: base.origin, ontologyRid, sdkPackage: inputConfig.sdkPackage, sdkVersion: inputConfig.sdkVersion, oauth };
}

async function readAll(client: SdkClient, definition: unknown, fields: string[], phase: 'control' | 'records') {
  check(definition, 'Generated SDK lacks an existing warehouse transport type.');
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const rows: Row[] = [];
      const set = client(definition).where({ releaseId: { $eq: WAREHOUSE_RELEASE_ID } });
      for await (const item of set.asyncIter({ $select: fields })) {
        check(item.releaseId === WAREHOUSE_RELEASE_ID, 'OSDK warehouse release filter mismatch.');
        rows.push(Object.fromEntries(fields.map(field => [field, item[field]])));
      }
      return rows;
    } catch (error) {
      const e = error as { status?: number; statusCode?: number; name?: string; message?: string };
      const status = e.statusCode ?? e.status;
      const retryable = status === 429 || (status !== undefined && status >= 500) || /PagingInconsistency|snapshot.*expir|snapshot.*inconsisten|ECONNRESET|ETIMEDOUT|fetch failed/i.test(`${e.name ?? ''} ${e.message ?? ''}`);
      if (!retryable || attempt === 3) throw new Error(`Warehouse OSDK ${phase} read failed (${safeOsdkDiagnostic(error)}); no partial traversal retained.`);
      await new Promise(done => setTimeout(done, 250 * 2 ** attempt));
    }
  }
  throw new Error('Incomplete warehouse OSDK read.');
}

export async function writeWarehouseArtifacts(result: Awaited<ReturnType<typeof extractWarehouseCatalog>>, options: Pick<WarehouseExportConfig, 'outputRoot' | 'catalogPath' | 'publishCurrent'> = {}) {
  parseWarehouseCatalog(result.catalog);
  check(result.report.status === 'passed' && result.snapshotId === result.catalog.snapshotId, 'Refusing an unvalidated warehouse artifact.');
  const output = resolve(options.outputRoot ?? 'apps/web/public/snapshots/warehouses', result.snapshotId);
  try { await stat(output); throw new Error('Immutable warehouse snapshot already exists.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const stage = `${output}.pending-${randomUUID()}`;
  await mkdir(stage, { recursive: true });
  let currentStage: string | undefined;
  try {
    const payloads = { 'catalog.json': `${JSON.stringify(result.catalog)}\n`, 'validation-report.json': `${JSON.stringify(result.report, null, 2)}\n` };
    const files = [];
    for (const [path, body] of Object.entries(payloads)) {
      await writeFile(resolve(stage, path), body, { flag: 'wx' });
      const bytes = await readFile(resolve(stage, path));
      check(hash(bytes) === hash(body), 'Warehouse artifact write verification failed.');
      files.push({ path, bytes: bytes.length, sha256: hash(bytes), required: true });
    }
    const manifest = { snapshotId: result.snapshotId, schemaVersion: WAREHOUSE_SCHEMA_VERSION, provenance: 'foundry-osdk-export', asOfDate: result.catalog.asOfDate, ...result.catalog.export, files };
    await writeFile(resolve(stage, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    await rename(stage, output);
    if (options.publishCurrent) {
      const selected = resolve(options.catalogPath ?? 'apps/web/public/maps/warehouses.json');
      await mkdir(dirname(selected), { recursive: true });
      currentStage = `${selected}.pending-${randomUUID()}`;
      await writeFile(currentStage, payloads['catalog.json'], { flag: 'wx' });
      check(hash(await readFile(currentStage)) === hash(payloads['catalog.json']), 'Warehouse selection verification failed.');
      await rename(currentStage, selected); currentStage = undefined;
    }
    return { snapshotId: result.snapshotId, outputDirectory: output, counts: result.catalog.export.counts, sourcePayloadSha256: result.catalog.export.sourcePayloadSha256, provenance: 'foundry-osdk-export', publishedCurrent: Boolean(options.publishCurrent) };
  } catch (error) { await rm(stage, { recursive: true, force: true }); if (currentStage) await rm(currentStage, { force: true }); throw error; }
}

export async function runWarehouseExport(input: WarehouseExportConfig, auth: AuthProvider) {
  const config = configFrom(input);
  const clientPackage = '@osdk/client';
  const { createClient } = await import(clientPackage) as { createClient: (baseUrl: string, ontologyRid: string, provider: AuthProvider) => SdkClient };
  const sdk = await import(config.sdkPackage) as Record<string, unknown>;
  const client = createClient(config.baseUrl, config.ontologyRid, auth);
  const result = await extractWarehouseCatalog({
    readControl: () => readAll(client, sdk.FcfReleaseControl, ['id', 'releaseId', 'status', 'countsJson', 'sourceRevision', 'sourcePayloadSha256', 'sourceAsOfDate', 'note'], 'control'),
    readRecords: () => readAll(client, sdk.FcfReleaseRecord, ['id', 'releaseId', 'entityType', 'entityId', 'payloadJson'], 'records'),
  }, new Date().toISOString(), config);
  return writeWarehouseArtifacts(result, input);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || !args.includes('--config') || !args.includes('--auth-module')) {
    console.log('Usage: node --import tsx tools/export-warehouses/index.ts --config foundry-private/export-config.json --auth-module tools/export-snapshot/oauth-pkce.ts [--publish-current]\nReads only fcf-warehouses-2026-11-22-r1 using the existing SDK and read-only app. No token flags. Existing financial/pricing mapping and publication settings are ignored.');
    if (!args.includes('--help')) process.exitCode = 1; return;
  }
  const value = (flag: string) => { const found = args[args.indexOf(flag) + 1]; check(found && !found.startsWith('--'), `Missing ${flag} value.`); return found; };
  const config = configFrom(JSON.parse(await readFile(resolve(value('--config')), 'utf8')));
  const launcher = await import(pathToFileURL(resolve(value('--auth-module'))).href) as { createAuthProvider: (config: ExportConfig) => Promise<AuthProvider> };
  const auth = await launcher.createAuthProvider(config as ExportConfig);
  console.log(JSON.stringify(await runWarehouseExport({ ...config, publishCurrent: args.includes('--publish-current') }, auth), null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main().catch(error => { console.error(error instanceof Error ? error.message : 'Warehouse export failed.'); process.exitCode = 1; });
