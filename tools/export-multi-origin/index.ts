import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AuthProvider, ExportConfig } from '../export-snapshot/index.js';
import { envelopeSha256, safeOsdkDiagnostic } from '../export-isocost/index.js';
export { envelopeSha256, safeOsdkDiagnostic } from '../export-isocost/index.js';

export const ISOCOST_RELEASE = 'fcf-isocost-multi-origin-2026-11-22-r1';
export const ISOCOST_REVISION = 'isocost-3.0.0';
export const EXPECTED_COUNTS = Object.freeze({ isocostModel: 1, isocostGridChunk: 120, isocostDestination: 24, isocostOrigin: 25 });
const UPSTREAM_RELEASE = 'fcf-2026-11-22-r1';
const LOCATION_RELEASE = 'fcf-2026-11-22-r1';
const WIDTH = 200, HEIGHT = 120, CELLS = WIDTH * HEIGHT;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
type Row = Record<string, unknown>;
export type Envelope = { id: string; releaseId: string; entityType: keyof typeof EXPECTED_COUNTS; entityId: string; payloadJson: string };
type Counts = typeof EXPECTED_COUNTS;
type Vector3 = [number, number, number];
type Matrix3 = [number[], number[], number[]];
type DestinationValues = { inlandFreight: Vector3; inlandDays: Vector3; inlandMiles: Vector3 };
export type OriginInputs = {
  id: string; name: string; country: string; sourceCode: string; aliases: string[];
  latitude: number; longitude: number; sourceUrl: string; coverageNote: string; coordinateSourceUrl: string;
  baseFreight: Vector3; baseTransitDays: Vector3;
};
export type MultiOriginIsocostModel = Row & {
  version: string; sourceReleaseId: string; sourceSnapshotId: string; upstreamReleaseId: string;
  grid: { width: number; height: number; bounds: number[]; projection: string };
  destinations: Array<Row & { id: string }>;
  originIds: string[]; defaultOriginId: string; origins: OriginInputs[];
  provenance: Row;
  dense: { land: boolean[]; inlandFreight: Matrix3; inlandDays: Matrix3; inlandMiles: Matrix3; destinations: Record<string, DestinationValues> };
  export: { exportedAt: string; releaseId: string; sourceRevision: string; sourcePayloadSha256: string; sdkPackage: string; sdkVersion: string; counts: Counts };
};
export type MultiOriginExportConfig = Pick<ExportConfig, 'baseUrl' | 'ontologyRid' | 'sdkPackage' | 'sdkVersion' | 'oauth'> & { publishCurrent?: boolean; outputRoot?: string; modelPath?: string };
export type MultiOriginSource = { readControl(): Promise<Row[]>; readRecords(): Promise<Row[]> };
type ObjectSet = { where(filter: Row): ObjectSet; asyncIter(options: { $select: string[] }): AsyncIterable<Row> };
type SdkClient = (definition: unknown) => ObjectSet;
const entityTypes = Object.keys(EXPECTED_COUNTS);

function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function object(value: unknown, context: string): Row {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), `${context} must be an object.`);
  return value as Row;
}
function exactKeys(value: Row, keys: readonly string[], context: string) {
  const actual = Object.keys(value).sort();
  check(actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]), `${context} has missing or unexpected keys.`);
}
function text(value: unknown, context: string): string { check(typeof value === 'string' && value.trim().length > 0, `${context} must be nonempty text.`); return value; }
function publicUrl(value: unknown, context: string): string {
  const raw = text(value, context); let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`${context} must be an HTTPS source URL.`); }
  check(url.protocol === 'https:' && !url.username && !url.password, `${context} must be an HTTPS source URL without credentials.`);
  return raw;
}
function finite(value: unknown, context: string, minimum = 0): number { check(typeof value === 'number' && Number.isFinite(value) && value >= minimum, `${context} must be a finite number >= ${minimum}.`); return value; }
function vector(value: unknown, length: number, context: string): number[] {
  check(Array.isArray(value) && value.length === length, `${context} must contain ${length} values.`);
  return value.map((n, i) => finite(n, `${context}[${i}]`));
}
function matrix(value: unknown, length: number, context: string): Matrix3 {
  check(Array.isArray(value) && value.length === 3, `${context} must contain three gateway arrays.`);
  return value.map((v, i) => vector(v, length, `${context}[${i}]`)) as Matrix3;
}
function booleanVector(value: unknown, length: number, context: string): boolean[] {
  check(Array.isArray(value) && value.length === length && value.every(v => typeof v === 'boolean'), `${context} must contain ${length} booleans.`);
  return [...value];
}
function parseJson(value: string, context: string): Row {
  try { return object(JSON.parse(value), context); } catch { throw new Error(`${context} is not a JSON object.`); }
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Row)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function validateControl(rows: Row[]) {
  check(rows.length === 1, 'Expected exactly one dense release control.');
  const row = rows[0];
  check(row.releaseId === ISOCOST_RELEASE, 'Dense release control ID mismatch.');
  check(row.id === `${ISOCOST_RELEASE}:release-control`, 'Dense release control primary key mismatch.');
  check(row.status === 'ready', 'Dense release control is not ready.');
  check(row.sourceRevision === ISOCOST_REVISION, 'Dense release control revision mismatch.');
  check(row.sourceAsOfDate === '2026-10-31', 'Dense release control cutoff must be the explicit date 2026-10-31.');
  const counts = typeof row.countsJson === 'string' ? parseJson(row.countsJson, 'Control counts') : object(row.countsJson, 'Control counts');
  exactKeys(counts, entityTypes, 'Control counts');
  for (const name of entityTypes) check(counts[name] === EXPECTED_COUNTS[name as keyof Counts], `Control count mismatch for ${name}.`);
  check(typeof row.sourcePayloadSha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sourcePayloadSha256), 'Control lacks sourcePayloadSha256.');
  return { signature: canonical(row), hash: row.sourcePayloadSha256, counts: { ...EXPECTED_COUNTS } };
}

function coordinate(value: unknown, context: string): Row & { id: string } {
  const p = object(value, context);
  const id = text(p.id, `${context}.id`);
  text(p.name, `${context}.name`);
  check(finite(p.longitude, `${context}.longitude`, -180) <= 180 && finite(p.latitude, `${context}.latitude`, -90) <= 90, `${context} coordinates out of range.`);
  return { ...p, id };
}

function validateMetadata(input: Row) {
  // The metadata is public case-study content. Reject unreviewed top-level fields.
  const allowed = ['version', 'sourceReleaseId', 'upstreamReleaseId', 'upstreamSnapshotId', 'sourceSnapshotId', 'sourceAsOfDate', 'gateways', 'destinations', 'origin', 'mainlandGeometry', 'grid', 'assumptions', 'provenance', 'transport', 'originIds', 'defaultOriginId', 'originCatalog'];
  exactKeys(input, allowed, 'Model metadata');
  check(input.version === ISOCOST_REVISION && input.sourceReleaseId === ISOCOST_RELEASE && input.upstreamReleaseId === UPSTREAM_RELEASE, 'Model release/version identity mismatch.');
  text(input.sourceSnapshotId, 'Source snapshot');
  text(input.upstreamSnapshotId, 'Upstream snapshot');
  check(input.sourceAsOfDate === '2026-10-31', 'Unexpected source cutoff.');
  const grid = object(input.grid, 'Grid');
  exactKeys(grid, ['width', 'height', 'bounds', 'projection'], 'Grid');
  check(grid.width === WIDTH && grid.height === HEIGHT && grid.projection === 'mercator', 'Expected a 200 × 120 Mercator grid.');
  check(Array.isArray(grid.bounds) && canonical(grid.bounds) === canonical([-125, 24, -66, 50]), 'Unexpected grid bounds.');
  check(Array.isArray(input.gateways) && input.gateways.length === 3, 'Expected three gateways.');
  const gateways = input.gateways.map((p, i) => coordinate(p, `Gateway ${i}`));
  ['la', 'sav', 'ny'].forEach((code, i) => {
    check(gateways[i].id === `${LOCATION_RELEASE}:gateway-${code}`, 'Gateway order must be LA, SAV, NY.');
    for (const key of ['baseFreight', 'perMile', 'baseDays']) finite(gateways[i][key], `Gateway ${i}.${key}`);
  });
  const transport = object(input.transport, 'Transport');
  exactKeys(transport, ['schemaVersion', 'gatewayOrder', 'chunkLayout', 'floatDecimals', 'baseTransitDaysExcludeScenarioDelay', 'offshoreSamplesIncluded', 'factorization'], 'Transport');
  check(transport.schemaVersion === 'isocost-transport-2' && transport.factorization === 'origin-gateway-plus-inland' && transport.chunkLayout === 'gateway-major' && transport.floatDecimals === 9 && transport.baseTransitDaysExcludeScenarioDelay === true && transport.offshoreSamplesIncluded === true, 'Unsupported factorized transport convention.');
  check(canonical(transport.gatewayOrder) === canonical(gateways.map(g => g.id)), 'Transport gateway order mismatch.');
  check(Array.isArray(input.destinations) && input.destinations.length === 24, 'Expected 24 destination metadata records.');
  const destinations = input.destinations.map((p, i) => coordinate(p, `Destination ${i}`));
  check(new Set(destinations.map(d => d.id)).size === 24, 'Duplicate destination metadata ID.');
  check(destinations.every(d => d.id.startsWith(`${LOCATION_RELEASE}:market-`) && /^[\x20-\x7e]+$/.test(d.id)), 'Unexpected destination metadata ID.');
  const origin = coordinate(input.origin, 'Origin');
  check(new Set([...gateways, ...destinations, origin].map(p => p.id)).size === 28, 'Duplicate location identifier across origin, gateways or destinations.');
  check(Array.isArray(input.originIds) && input.originIds.length === 25, 'Expected 25 ordered origin IDs.');
  const originIds = input.originIds.map((value, index) => text(value, `Origin ID ${index}`));
  check(new Set(originIds).size === 25 && originIds.every(id => id.startsWith(`${ISOCOST_RELEASE}:origin:`) && /^[\x20-\x7e]+$/.test(id)), 'Origin IDs must be unique and release scoped.');
  const defaultOriginId = text(input.defaultOriginId, 'Default origin ID');
  check(defaultOriginId === `${ISOCOST_RELEASE}:origin:CNSGH` && originIds.includes(defaultOriginId) && origin.id === defaultOriginId, 'Default origin must identify the catalog Shanghai record.');
  const originCatalog = object(input.originCatalog, 'Origin catalog');
  exactKeys(originCatalog, ['sourceUrl', 'scope', 'retrievedAt', 'excludedLclOnlyCount'], 'Origin catalog');
  publicUrl(originCatalog.sourceUrl, 'Origin catalog source'); text(originCatalog.scope, 'Origin catalog scope');
  const retrievedAt = text(originCatalog.retrievedAt, 'Origin catalog retrieval date');
  check(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(retrievedAt) && Number.isFinite(Date.parse(retrievedAt)) && new Date(retrievedAt).toISOString().slice(0, 10) === retrievedAt.slice(0, 10), 'Invalid origin catalog retrieval date.');
  check(originCatalog.excludedLclOnlyCount === 14, 'Expected 14 explicitly excluded LCL-only entries.');
  const geometry = object(input.mainlandGeometry, 'Mainland geometry');
  check(geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0, 'Expected mainland MultiPolygon geometry.');
  const walk = (value: unknown): void => { check(Array.isArray(value) && value.length > 0, 'Empty or malformed mainland geometry.'); if (typeof value[0] === 'number') { check(value.length >= 2 && value.every(v => typeof v === 'number' && Number.isFinite(v)), 'Nonfinite mainland coordinate.'); } else value.forEach(walk); };
  walk(geometry.coordinates);
  const assumptions = object(input.assumptions, 'Assumptions');
  check(assumptions.currency === 'USD' && assumptions.equipment === '40ft-dry' && assumptions.freightPerspective === 'assumed-customer-charge' && assumptions.capitalPeriod === 'departure-to-arrival', 'Unsupported cost units or perspective.');
  check(finite(assumptions.distanceFactor, 'Distance factor') > 0, 'Distance factor must be positive.');
  check(finite(assumptions.inlandMilesPerDay, 'Inland miles per day') > 0, 'Inland miles per day must be positive.');
  const provenance = object(input.provenance, 'Provenance');
  check(provenance.kind === 'foundry-osdk-export' && ['foundry-location-dataset', 'foundry-osdk-export'].includes(String(provenance.locations)), 'Dense metadata lacks declared Foundry provenance.');
  text(provenance.statement, 'Provenance statement');
  return { ...input, version: ISOCOST_REVISION, sourceReleaseId: ISOCOST_RELEASE, upstreamReleaseId: UPSTREAM_RELEASE, grid: { width: WIDTH, height: HEIGHT, bounds: [-125, 24, -66, 50], projection: 'mercator' }, destinations, provenance, origin, originIds, defaultOriginId, originCatalog };
}

function validateOrigin(payload: Row): OriginInputs {
  exactKeys(payload, ['id', 'name', 'country', 'sourceCode', 'aliases', 'latitude', 'longitude', 'sourceUrl', 'coverageNote', 'coordinateSourceUrl', 'baseFreight', 'baseTransitDays'], 'Origin payload');
  const point = coordinate(payload, 'Origin payload');
  const sourceCode = text(payload.sourceCode, 'Origin source code');
  check(/^[A-Z0-9]{3,12}$/.test(sourceCode) && point.id === `${ISOCOST_RELEASE}:origin:${sourceCode}`, 'Origin source code and release-scoped ID mismatch.');
  check(Array.isArray(payload.aliases), 'Origin aliases must be an array.');
  const aliases = payload.aliases.map((value, index) => text(value, `Origin alias ${index}`));
  check(new Set(aliases).size === aliases.length, 'Duplicate origin alias.');
  return {
    id: point.id, name: text(payload.name, 'Origin name'), country: text(payload.country, 'Origin country'), sourceCode, aliases,
    latitude: payload.latitude as number, longitude: payload.longitude as number,
    sourceUrl: publicUrl(payload.sourceUrl, 'Origin public source'), coverageNote: text(payload.coverageNote, 'Origin coverage note'), coordinateSourceUrl: publicUrl(payload.coordinateSourceUrl, 'Origin coordinate source'),
    baseFreight: vector(payload.baseFreight, 3, 'Origin gateway base freight') as Vector3,
    baseTransitDays: vector(payload.baseTransitDays, 3, 'Origin gateway base transit') as Vector3,
  };
}

/** Validate/extract only; no local price model is evaluated and no artifact is written. */
export async function extractMultiOriginIsocost(source: MultiOriginSource, exportedAt: string, sdk = { sdkPackage: '@fcf-snapshot-exporter/sdk', sdkVersion: '0.1.0' }) {
  check(new Date(exportedAt).toISOString() === exportedAt, 'Export time must be a canonical ISO UTC instant.');
  text(sdk.sdkPackage, 'SDK package');
  check(/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(sdk.sdkVersion), 'SDK version must be explicit semver.');
  const before = validateControl(await source.readControl());
  const rawRows = await source.readRecords();
  check(rawRows.length === 170, `Dense release incomplete: expected 170 records, received ${rawRows.length}.`);
  const seen = new Set<string>();
  const records: Envelope[] = rawRows.map(row => {
    check(row.releaseId === ISOCOST_RELEASE, 'Record release ID mismatch.');
    const entityId = text(row.entityId, 'Entity ID');
    check(/^[\x20-\x7e]+$/.test(entityId) && row.id === entityId && entityId.startsWith(`${ISOCOST_RELEASE}:`), 'Envelope primary key/entity ID mismatch.');
    check(!seen.has(entityId), 'Duplicate dense entity ID.'); seen.add(entityId);
    check(entityTypes.includes(String(row.entityType)), 'Unexpected dense entity type.');
    return { id: entityId, releaseId: ISOCOST_RELEASE, entityType: row.entityType as Envelope['entityType'], entityId, payloadJson: text(row.payloadJson, 'Payload JSON') };
  });
  for (const name of entityTypes) check(records.filter(r => r.entityType === name).length === EXPECTED_COUNTS[name as keyof Counts], `Extracted count mismatch for ${name}.`);
  const sourceHash = envelopeSha256(records);
  check(sourceHash === before.hash, 'Dense original-payload SHA-256 mismatch; no artifact promoted.');
  const modelRecord = records.find(r => r.entityType === 'isocostModel')!;
  check(modelRecord.entityId === `${ISOCOST_RELEASE}:model`, 'Model entity ID mismatch.');
  const metadata = validateMetadata(parseJson(modelRecord.payloadJson, 'Model metadata'));
  const dense: MultiOriginIsocostModel['dense'] = { land: [], inlandFreight: [[], [], []], inlandDays: [[], [], []], inlandMiles: [[], [], []], destinations: Object.create(null) as Record<string, DestinationValues> };
  const chunks = new Map<number, Row>();
  for (const record of records.filter(r => r.entityType === 'isocostGridChunk')) {
    const payload = parseJson(record.payloadJson, 'Grid chunk');
    exactKeys(payload, ['row', 'startIndex', 'land', 'inlandFreight', 'inlandDays', 'inlandMiles'], 'Grid chunk');
    check(Number.isInteger(payload.row) && Number(payload.row) >= 0 && Number(payload.row) < HEIGHT, 'Invalid grid chunk row.');
    const row = Number(payload.row);
    check(!chunks.has(row), 'Duplicate grid chunk row.');
    check(record.entityId === `${ISOCOST_RELEASE}:grid:${String(row).padStart(3, '0')}` && payload.startIndex === row * WIDTH, 'Grid row ID/startIndex mismatch.');
    chunks.set(row, payload);
  }
  for (let row = 0; row < HEIGHT; row++) {
    const payload = chunks.get(row); check(payload, `Missing grid row ${row}.`);
    dense.land.push(...booleanVector(payload.land, WIDTH, `Row ${row}.land`));
    for (const name of ['inlandFreight', 'inlandDays', 'inlandMiles'] as const) matrix(payload[name], WIDTH, `Row ${row}.${name}`).forEach((values, gateway) => dense[name][gateway].push(...values));
  }
  const destinationIds = new Set(metadata.destinations.map(d => d.id));
  for (const record of records.filter(r => r.entityType === 'isocostDestination')) {
    const payload = parseJson(record.payloadJson, 'Destination values');
    exactKeys(payload, ['destinationId', 'inlandFreight', 'inlandDays', 'inlandMiles'], 'Destination values');
    const id = text(payload.destinationId, 'Destination ID');
    check(destinationIds.has(id) && !Object.hasOwn(dense.destinations, id), 'Unknown or duplicate destination payload.');
    check(record.entityId === `${ISOCOST_RELEASE}:destination:${id}`, 'Destination envelope ID mismatch.');
    dense.destinations[id] = Object.fromEntries((['inlandFreight', 'inlandDays', 'inlandMiles'] as const).map(name => [name, vector(payload[name], 3, `Destination ${name}`)])) as DestinationValues;
  }
  check(Object.keys(dense.destinations).length === 24, 'Missing destination payload.');
  check(dense.land.length === CELLS && dense.land.some(Boolean) && dense.land.some(value => !value), 'Dense land mask must include both mainland and offshore cells.');
  const originIds = new Set(metadata.originIds);
  const originsById = new Map<string, OriginInputs>();
  for (const record of records.filter(r => r.entityType === 'isocostOrigin')) {
    const payload = validateOrigin(parseJson(record.payloadJson, 'Origin payload'));
    check(record.entityId === payload.id && originIds.has(payload.id) && !originsById.has(payload.id), 'Unknown, duplicate or mismatched origin payload ID.');
    originsById.set(payload.id, payload);
  }
  check(originsById.size === 25, 'Incomplete origin coverage.');
  const origins = metadata.originIds.map(id => originsById.get(id)!);
  const defaultOrigin = originsById.get(metadata.defaultOriginId)!;
  check(['id', 'name', 'longitude', 'latitude'].every(key => metadata.origin[key] === defaultOrigin[key as keyof OriginInputs]), 'Default origin alias disagrees with catalog payload.');
  const after = validateControl(await source.readControl());
  check(before.signature === after.signature, 'Dense release control changed during export; no artifact promoted.');
  const snapshotId = `${ISOCOST_RELEASE}-osdk-${exportedAt.replace(/[:.]/g, '-')}`;
  const model = {
    ...metadata, sourceSnapshotId: snapshotId,
    provenance: { ...object(metadata.provenance, 'Provenance'), kind: 'foundry-osdk-export', locations: 'foundry-osdk-export' },
    dense, origins, export: { exportedAt, releaseId: ISOCOST_RELEASE, sourceRevision: ISOCOST_REVISION, sourcePayloadSha256: sourceHash, sdkPackage: sdk.sdkPackage, sdkVersion: sdk.sdkVersion, counts: { ...EXPECTED_COUNTS } },
  } as MultiOriginIsocostModel;
  const report = { status: 'passed', snapshotId, releaseId: ISOCOST_RELEASE, exportedAt, provenance: 'foundry-osdk-export', counts: { ...EXPECTED_COUNTS }, cells: CELLS, landCells: dense.land.filter(Boolean).length, gatewayCount: 3, destinationCount: 24, originCount: 25, originGatewayOptions: 75, sourcePayloadSha256: sourceHash, checks: ['Exactly one ready, unchanged release control before and after full extraction', 'Complete release-filtered OSDK traversal with exact counts and no unexpected/duplicate records', 'SHA-256 of original payload text sorted by ASCII entity ID matches frozen control', 'Version, release, fixed grid, gateway ordering, factorization and destination references', 'Every row/cell and destination present; finite nonnegative inland freight, days and miles', 'Exactly 25 ordered public-source origins with 75 gateway base options and matching default origin alias'], errors: [] as string[], warnings: [] as string[] };
  return { snapshotId, model, report };
}

function validateConfig(input: unknown): MultiOriginExportConfig {
  const config = object(input, 'Export config');
  const base = new URL(text(config.baseUrl, 'baseUrl'));
  check(base.protocol === 'https:' && !base.username && !base.password, 'Foundry baseUrl must be HTTPS without embedded credentials.');
  check(config.sdkPackage === '@fcf-snapshot-exporter/sdk' && config.sdkVersion === '0.1.0', 'Use the existing generated @fcf-snapshot-exporter/sdk 0.1.0.');
  const ontologyRid = text(config.ontologyRid, 'Ontology RID');
  const oauth = config.oauth as ExportConfig['oauth'];
  if (oauth?.scopes) check(oauth.scopes.length === 1 && oauth.scopes[0] === 'api:use-ontologies-read', 'Dense export requires only the existing ontology read scope.');
  return { baseUrl: base.origin, ontologyRid, sdkPackage: config.sdkPackage, sdkVersion: config.sdkVersion, oauth };
}

async function readAll(client: SdkClient, definition: unknown, fields: string[], phase: 'control' | 'records'): Promise<Row[]> {
  check(definition, 'Generated SDK is missing a required release object type.');
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const rows: Row[] = [];
      const set = client(definition).where({ releaseId: { $eq: ISOCOST_RELEASE } });
      for await (const item of set.asyncIter({ $select: fields })) {
        check(item.releaseId === ISOCOST_RELEASE, 'OSDK release filter mismatch.');
        rows.push(Object.fromEntries(fields.map(field => [field, item[field]])));
      }
      return rows;
    } catch (error) {
      const e = error as { status?: number; statusCode?: number; name?: string; message?: string };
      const status = e.status ?? e.statusCode;
      const retryable = status === 429 || (status !== undefined && status >= 500) || /PagingInconsistency|snapshot.*expir|snapshot.*inconsisten|ECONNRESET|ETIMEDOUT|fetch failed/i.test(`${e.name ?? ''} ${e.message ?? ''}`);
      if (!retryable || attempt === 3) throw new Error(`Dense OSDK ${phase} read failed (${safeOsdkDiagnostic(error)}); no partial traversal retained.`);
      await new Promise(done => setTimeout(done, 250 * 2 ** attempt));
    }
  }
  throw new Error('Dense OSDK traversal failed.');
}

/** Called only after all source controls pass. Current is one atomic file rename. */
export async function writeMultiOriginArtifacts(result: Awaited<ReturnType<typeof extractMultiOriginIsocost>>, options: Pick<MultiOriginExportConfig, 'outputRoot' | 'modelPath' | 'publishCurrent'> = {}) {
  check(result.report.status === 'passed' && result.model.sourceSnapshotId === result.snapshotId, 'Refusing an unvalidated isocost artifact.');
  const output = resolve(options.outputRoot ?? 'apps/web/public/snapshots/isocost', result.snapshotId);
  try { await stat(output); throw new Error('Immutable isocost snapshot already exists.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const stage = `${output}.pending-${randomUUID()}`;
  await mkdir(stage, { recursive: true });
  let currentStage: string | undefined;
  try {
    const bodies = { 'model.json': `${JSON.stringify(result.model)}\n`, 'validation-report.json': `${JSON.stringify(result.report, null, 2)}\n` };
    const files = [];
    for (const [path, body] of Object.entries(bodies)) {
      await writeFile(resolve(stage, path), body, { flag: 'wx' });
      const bytes = await readFile(resolve(stage, path));
      check(hash(bytes) === hash(body), 'Artifact write verification failed.');
      files.push({ path, bytes: bytes.byteLength, sha256: hash(bytes), required: true });
    }
    const manifest = { snapshotId: result.snapshotId, provenance: 'foundry-osdk-export', modelVersion: ISOCOST_REVISION, ...result.model.export, files };
    await writeFile(resolve(stage, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    await rename(stage, output);
    if (options.publishCurrent) {
      const modelPath = resolve(options.modelPath ?? 'apps/web/public/maps/isocost-grid.json');
      await mkdir(dirname(modelPath), { recursive: true });
      currentStage = `${modelPath}.pending-${randomUUID()}`;
      await writeFile(currentStage, bodies['model.json'], { flag: 'wx' });
      check(hash(await readFile(currentStage)) === hash(bodies['model.json']), 'Current model write verification failed.');
      await rename(currentStage, modelPath); currentStage = undefined;
    }
    return { snapshotId: result.snapshotId, outputDirectory: output, provenance: 'foundry-osdk-export', counts: result.model.export.counts, sourcePayloadSha256: result.model.export.sourcePayloadSha256, publishedCurrent: Boolean(options.publishCurrent) };
  } catch (error) { await rm(stage, { recursive: true, force: true }); if (currentStage) await rm(currentStage, { force: true }); throw error; }
}

export async function runMultiOriginExport(input: MultiOriginExportConfig, auth: AuthProvider) {
  const config = validateConfig(input);
  const clientPackage = '@osdk/client';
  const { createClient } = await import(clientPackage) as { createClient: (url: string, rid: string, provider: AuthProvider) => SdkClient };
  const sdk = await import(config.sdkPackage) as Record<string, unknown>;
  const client = createClient(config.baseUrl, config.ontologyRid, auth);
  const source: MultiOriginSource = {
    readControl: () => readAll(client, sdk.FcfReleaseControl, ['id', 'releaseId', 'status', 'countsJson', 'sourceRevision', 'sourcePayloadSha256', 'sourceAsOfDate', 'note'], 'control'),
    readRecords: () => readAll(client, sdk.FcfReleaseRecord, ['id', 'releaseId', 'entityType', 'entityId', 'payloadJson'], 'records'),
  };
  const result = await extractMultiOriginIsocost(source, new Date().toISOString(), config);
  return writeMultiOriginArtifacts(result, input);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || !args.includes('--config') || !args.includes('--auth-module')) {
    console.log('Usage: node --import tsx tools/export-multi-origin/index.ts --config foundry-private/export-config.json --auth-module tools/export-snapshot/oauth-pkce.ts [--publish-current]\nReuses the existing generated SDK and read-only PKCE application. Always reads fcf-isocost-multi-origin-2026-11-22-r1; ignores financial collection mappings and its current-snapshot setting. No token flags.');
    if (!args.includes('--help')) process.exitCode = 1; return;
  }
  const value = (flag: string) => { const result = args[args.indexOf(flag) + 1]; check(result && !result.startsWith('--'), `Missing ${flag} value.`); return result; };
  const config = validateConfig(JSON.parse(await readFile(resolve(value('--config')), 'utf8')));
  const launcher = await import(pathToFileURL(resolve(value('--auth-module'))).href) as { createAuthProvider: (config: ExportConfig) => Promise<AuthProvider> };
  const auth = await launcher.createAuthProvider(config as ExportConfig);
  console.log(JSON.stringify(await runMultiOriginExport({ ...config, publishCurrent: args.includes('--publish-current') }, auth), null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main().catch(error => { console.error(error instanceof Error ? error.message : 'Isocost export failed.'); process.exitCode = 1; });
