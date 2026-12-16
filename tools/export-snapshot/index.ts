import { mkdir, readFile, writeFile, rename, rm, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { snapshotSchema, type Snapshot } from '../../packages/contracts/src/index.js';
import { validateFinancialSnapshot } from '../validate-snapshot.js';
import { sourceDataSha256 } from '../snapshot-integrity.js';

export type CollectionName = Exclude<keyof Snapshot, 'manifest'>;
export type AuthProvider = () => Promise<string>;
type ReadObject = Record<string, unknown>;
type ObjectSet = { where(filter: Record<string, unknown>): ObjectSet; asyncIter(options: { $select: string[] }): AsyncIterable<ReadObject> };
type SdkClient = (definition: unknown) => ObjectSet;
type CollectionMapping = { exportName: string; releaseProperty: string; properties: Record<string, string> };
export type ExportConfig = {
  baseUrl: string; ontologyRid: string; sdkPackage: string; sdkVersion: string; releaseId: string;
  sourceManifestPath: string; outputDirectory?: string; publishCurrent?: boolean;
  collections: Partial<Record<CollectionName, CollectionMapping>>;
  recordBundle?: { exportName: string; releaseProperty: string; entityTypeProperty: string; entityIdProperty: string; payloadProperty: string; collections: CollectionName[] };
  releaseControl: { exportName: string; releaseProperty: string; statusProperty: string; countsProperty: string; revisionProperty: string; payloadHashProperty?: string; readyValue: string };
  oauth?: { clientId: string; redirectUri?: string; scopes?: string[]; timeoutMs?: number };
};
const collectionNames = Object.keys(snapshotSchema.shape).filter(n => n !== 'manifest') as CollectionName[];
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const stable = (value: unknown): string => JSON.stringify(value, (_key, val: unknown) => val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function assertConfig(config: ExportConfig) {
  if (!/^https:\/\//.test(config.baseUrl)) throw new Error('Foundry baseUrl must be HTTPS.');
  if (!config.ontologyRid || !config.sdkPackage || !config.sdkVersion || !config.releaseId || !config.sourceManifestPath || !config.releaseControl) throw new Error('Missing explicit SDK, Ontology, release, manifest, or release-control configuration.');
  const bundled = config.recordBundle?.collections ?? [];
  for (const name of collectionNames) if (Number(Boolean(config.collections[name])) + Number(bundled.includes(name)) !== 1) throw new Error(`Map ${name} exactly once, either as a typed object collection or record-bundle collection.`);
  for (const name of Object.keys(config.collections)) if (!collectionNames.includes(name as CollectionName)) throw new Error(`Unexpected collection mapping ${name}`);
  for (const [name, mapping] of Object.entries(config.collections)) {
    if (!mapping) continue;
    const fields = Object.keys(snapshotSchema.shape[name as CollectionName].element.shape);
    for (const field of Object.keys(mapping.properties)) if (!fields.includes(field)) throw new Error(`Property ${field} is not an allowed ${name} export field.`);
  }
}

function definition(sdk: Record<string, unknown>, name: string): unknown { const found = sdk[name]; if (!found) throw new Error(`Generated SDK has no export named ${name}. Use the actual generated package reference.`); return found; }

function allowedRecord(collection: CollectionName, raw: ReadObject): ReadObject {
  const shape = snapshotSchema.shape[collection].element.shape as Record<string, { isOptional(): boolean }>;
  return Object.fromEntries(Object.entries(shape).filter(([field, schema]) => raw[field] !== undefined && !(raw[field] === null && schema.isOptional())).map(([field]) => [field, raw[field]]));
}

async function readAll(client: SdkClient, sdk: Record<string, unknown>, exportName: string, releaseProperty: string, releaseId: string, fields: string[]): Promise<ReadObject[]> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const rows: ReadObject[] = [];
      const set = client(definition(sdk, exportName)).where({ [releaseProperty]: { $eq: releaseId } });
      // Current OSDK asyncIter performs complete, snapshot-consistent pagination for
      // this traversal. The frozen release contract provides cross-type coherence.
      for await (const object of set.asyncIter({ $select: [...new Set([releaseProperty, ...fields])] })) {
        if (object[releaseProperty] !== releaseId) throw new Error('ReleaseFilterMismatch');
        rows.push(Object.fromEntries([...new Set([releaseProperty, ...fields])].map(field => [field, object[field]])));
      }
      return rows;
    } catch (error) {
      const e = error as { status?: number; statusCode?: number; name?: string; message?: string };
      const status = e.status ?? e.statusCode;
      const snapshotFailure = /PagingInconsistency|snapshot.*expir|snapshot.*inconsisten/i.test(`${e.name ?? ''} ${e.message ?? ''}`);
      const retryable = status === 429 || (status !== undefined && status >= 500) || snapshotFailure || /ECONNRESET|ETIMEDOUT|fetch failed/i.test(e.message ?? '');
      if (!retryable || attempt === 3) throw new Error(`OSDK read failed for ${exportName}; ${status ? `HTTP ${status}` : e.name ?? 'unknown error'}. No partial collection was retained.`);
      await pause(250 * 2 ** attempt);
    }
  }
  throw new Error(`Failed to completely read ${exportName}`);
}

async function readControl(client: SdkClient, sdk: Record<string, unknown>, config: ExportConfig) {
  const c = config.releaseControl;
  const hashProperty = c.payloadHashProperty ?? 'sourcePayloadSha256';
  const rows = await readAll(client, sdk, c.exportName, c.releaseProperty, config.releaseId, [c.statusProperty, c.countsProperty, c.revisionProperty, hashProperty]);
  if (rows.length !== 1) throw new Error('Expected exactly one release control record.');
  if (rows[0][c.statusProperty] !== c.readyValue) throw new Error('Release is not export-ready. Complete Foundry builds, indexing and source controls first.');
  const countsRaw = rows[0][c.countsProperty];
  const counts = typeof countsRaw === 'string' ? JSON.parse(countsRaw) as Record<string, number> : countsRaw as Record<string, number>;
  for (const name of collectionNames) if (!Number.isSafeInteger(counts?.[name]) || counts[name] < 0) throw new Error(`Release control has no valid expected count for ${name}.`);
  const sourceHash = rows[0][hashProperty]; if (typeof sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(sourceHash)) throw new Error('Release control lacks the canonical source-data SHA-256.');
  return { signature: stable(rows[0]), counts, revision: String(rows[0][c.revisionProperty]), sourceHash };
}

/** Called by a local OAuth/PKCE launcher after sign-in; auth tokens remain in memory. */
export async function runSnapshotExport(config: ExportConfig, auth: AuthProvider) {
  assertConfig(config);
  const clientPackage = '@osdk/client';
  const { createClient } = await import(clientPackage) as { createClient: (baseUrl: string, ontologyRid: string, provider: AuthProvider) => SdkClient };
  const sdk = await import(config.sdkPackage) as Record<string, unknown>;
  const client = createClient(config.baseUrl, config.ontologyRid, auth);
  const before = await readControl(client, sdk, config);
  const extracted: Partial<Record<CollectionName, ReadObject[]>> = {};
  for (const name of collectionNames) {
    const mapping = config.collections[name]; if (!mapping) continue;
    const rows = await readAll(client, sdk, mapping.exportName, mapping.releaseProperty, config.releaseId, Object.values(mapping.properties));
    extracted[name] = rows.map(row => allowedRecord(name, Object.fromEntries(Object.entries(mapping.properties).map(([target, apiName]) => [target, row[apiName]]))));
    console.log(`Read ${name}: ${rows.length} records`);
  }
  if (config.recordBundle) {
    const b = config.recordBundle;
    const rows = await readAll(client, sdk, b.exportName, b.releaseProperty, config.releaseId, [b.entityTypeProperty, b.entityIdProperty, b.payloadProperty]);
    for (const name of b.collections) extracted[name] = [];
    for (const row of rows) {
      const name = String(row[b.entityTypeProperty]) as CollectionName;
      if (!b.collections.includes(name)) continue;
      const payload = row[b.payloadProperty]; if (typeof payload !== 'string') throw new Error(`Record bundle ${name} payload is not JSON text.`);
      const raw = JSON.parse(payload) as ReadObject;
      if (raw.id !== row[b.entityIdProperty]) throw new Error(`Record bundle ID mismatch in ${name}.`);
      const record = allowedRecord(name, raw);
      extracted[name]!.push(record);
    }
  }
  for (const name of collectionNames) {
    const rows = extracted[name]; if (!rows || rows.length !== before.counts[name]) throw new Error(`${name} incomplete: expected ${before.counts[name]}, received ${rows?.length ?? 0}.`);
    if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error(`${name} contains duplicate IDs.`);
    rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }
  const after = await readControl(client, sdk, config);
  if (before.signature !== after.signature) throw new Error('Release control changed during export; discard and retry a frozen release.');
  const sourceManifest = JSON.parse(await readFile(resolve(config.sourceManifestPath), 'utf8')) as Snapshot['manifest'];
  if (sourceManifest.releaseId !== config.releaseId) throw new Error('Source manifest and exported release IDs disagree.');
  const exportedAt = new Date().toISOString();
  const snapshotId = `${config.releaseId}-osdk-${exportedAt.replace(/[:.]/g, '-')}`;
  const input = { ...extracted, manifest: { ...sourceManifest, snapshotId, exportedAt, provenance: 'foundry-osdk-export', sourceDescription: 'Frozen public-reference and fictional operating release read through the generated Foundry OSDK. Financial scenarios execute locally; export does not imply observed Flexport operating data.' } };
  const { snapshot, report, baseline, proposal } = await validateFinancialSnapshot(input);
  if (report.status !== 'passed') throw new Error(`Financial export controls failed: ${report.errors.join('; ')}`);
  const actualSourceHash = sourceDataSha256(snapshot);
  if (actualSourceHash !== before.sourceHash) throw new Error('Exported source content differs from the frozen release digest. Counts alone are insufficient; no artifact was promoted.');
  report.checks.push('Canonical whole-source digest matches Foundry release control across every exported record');
  const output = resolve(config.outputDirectory ?? `apps/web/public/snapshots/${snapshotId}`); const temporary = `${output}.pending-${process.pid}`;
  await mkdir(temporary, { recursive: true });
  const payloads: Record<string, string> = { 'snapshot.json': `${JSON.stringify(snapshot)}\n`, 'validation-report.json': `${JSON.stringify(report, null, 2)}\n`, 'baseline-results.json': `${JSON.stringify({ baseline, proposal })}\n` };
  const files: { path: string; bytes: number; sha256: string; required: boolean }[] = [];
  try {
    for (const [path, body] of Object.entries(payloads)) { await writeFile(resolve(temporary, path), body); files.push({ path, bytes: Buffer.byteLength(body), sha256: digest(body), required: true }); }
    const manifest = { ...snapshot.manifest, sdkPackage: config.sdkPackage, sdkVersion: config.sdkVersion, exporterVersion: '1.0.0', releaseRevision: before.revision, sourceDataSha256: actualSourceHash, counts: before.counts, files };
    await writeFile(resolve(temporary, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    // A validated version directory is immutable. rename fails if a conflicting
    // directory exists, rather than replacing a previously accepted release.
    await rename(temporary, output);
    if (config.publishCurrent) { const current = resolve('apps/web/public/snapshots/current'); await mkdir(current, { recursive: true }); for (const path of [...Object.keys(payloads), 'manifest.json']) { const staging = resolve(current, `${path}.pending`); await copyFile(resolve(output, path), staging); await rename(staging, resolve(current, path)); } }
    return { snapshotId, releaseId: config.releaseId, outputDirectory: output, provenance: snapshot.manifest.provenance, counts: before.counts, publishedCurrent: Boolean(config.publishCurrent) };
  } catch (error) { await rm(temporary, { recursive: true, force: true }); throw error; }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || !args.includes('--config')) { console.log('Usage: node --import tsx tools/export-snapshot/index.ts --config <export-config.json> [--auth-module <local-module.ts>]\nAuthentication: in-memory auth module, FCF_FOUNDRY_TOKEN, or FCF_CLIENT_ID + FCF_CLIENT_SECRET. Never pass tokens as flags. The configuration must name the actual generated SDK and release controls.'); if (!args.includes('--help')) process.exitCode = 1; return; }
  const config = JSON.parse(await readFile(resolve(args[args.indexOf('--config') + 1]), 'utf8')) as ExportConfig;
  let auth: AuthProvider;
  if (args.includes('--auth-module')) { const modulePath = pathToFileURL(resolve(args[args.indexOf('--auth-module') + 1])).href; const launcher = await import(modulePath) as { createAuthProvider: (config: ExportConfig) => Promise<AuthProvider> }; auth = await launcher.createAuthProvider(config); }
  else if (process.env.FCF_FOUNDRY_TOKEN) { const token = process.env.FCF_FOUNDRY_TOKEN; auth = async () => token; }
  else if (process.env.FCF_CLIENT_ID && process.env.FCF_CLIENT_SECRET) { const oauthPackage = '@osdk/oauth'; const oauth = await import(oauthPackage) as { createConfidentialOauthClient: (id: string, secret: string, baseUrl: string) => AuthProvider }; auth = oauth.createConfidentialOauthClient(process.env.FCF_CLIENT_ID, process.env.FCF_CLIENT_SECRET, config.baseUrl); }
  else throw new Error('No local exporter authentication configured. Browser sign-in is not an API credential. Use a local OAuth launcher or supported scoped environment credential.');
  console.log(JSON.stringify(await runSnapshotExport(config, auth), null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main().catch(error => { console.error(error instanceof Error ? error.message : 'Snapshot export failed.'); process.exitCode = 1; });
