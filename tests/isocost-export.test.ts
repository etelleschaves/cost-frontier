import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envelopeSha256, EXPECTED_COUNTS, extractIsocost, ISOCOST_RELEASE, ISOCOST_REVISION, safeOsdkDiagnostic, writeIsocostArtifacts, type Envelope, type IsocostSource } from '../tools/export-isocost/index';

const DATE = '2026-11-23T12:00:00.000Z';
const UPSTREAM = 'fcf-2026-11-22-r1';
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

function fixture() {
  const point = (id: string) => ({ id, name: id, longitude: -90, latitude: 40 });
  const gateways = ['la', 'sav', 'ny'].map((code, i) => ({ ...point(`${UPSTREAM}:gateway-${code}`), baseFreight: 3000 + i * 100, perMile: 1, baseDays: 24 + i }));
  const destinations = Array.from({ length: 24 }, (_, i) => point(`${UPSTREAM}:market-${i}`));
  const metadata = {
    version: ISOCOST_REVISION, sourceReleaseId: ISOCOST_RELEASE, upstreamReleaseId: UPSTREAM, upstreamSnapshotId: `${UPSTREAM}-osdk-fixture`, sourceSnapshotId: 'pending-osdk-export', sourceAsOfDate: '2026-10-31',
    gateways, destinations, origin: point(`${UPSTREAM}:origin-shanghai`),
    mainlandGeometry: { type: 'MultiPolygon', coordinates: [[[[-125, 24], [-66, 24], [-66, 50], [-125, 24]]]] },
    grid: { width: 200, height: 120, bounds: [-125, 24, -66, 50], projection: 'mercator' },
    assumptions: { distanceFactor: 1.18, inlandMilesPerDay: 480, currency: 'USD', equipment: '40ft-dry', freightPerspective: 'assumed-customer-charge', capitalPeriod: 'departure-to-arrival', scope: 'Test fixture', exclusions: [] },
    provenance: { kind: 'foundry-osdk-export', locations: 'foundry-location-dataset', geography: 'Test fixture', statement: 'Synthetic test-only transport fixture, not an executed Foundry release.' },
    transport: { schemaVersion: 'isocost-transport-1', gatewayOrder: gateways.map(g => g.id), chunkLayout: 'gateway-major', floatDecimals: 9, baseTransitDaysExcludeScenarioDelay: true, offshoreSamplesIncluded: true },
  };
  const envelope = (entityType: Envelope['entityType'], suffix: string, payload: unknown): Envelope => ({ id: `${ISOCOST_RELEASE}:${suffix}`, entityId: `${ISOCOST_RELEASE}:${suffix}`, releaseId: ISOCOST_RELEASE, entityType, payloadJson: JSON.stringify(payload) });
  const rows = [envelope('isocostModel', 'model', metadata)];
  for (let row = 0; row < 120; row++) {
    const values = Array.from({ length: 3 }, (_, g) => Array.from({ length: 200 }, (_, column) => 1000 * g + 200 * row + column));
    rows.push(envelope('isocostGridChunk', `grid:${String(row).padStart(3, '0')}`, { row, startIndex: row * 200, land: Array.from({ length: 200 }, (_, c) => c % 2 === 0), freight: values, transitDays: values, inlandMiles: values }));
  }
  for (const d of destinations) rows.push(envelope('isocostDestination', `destination:${d.id}`, { destinationId: d.id, freight: [5000, 4600, 4700], transitDays: [30, 37, 35], inlandMiles: [1000, 900, 800] }));
  const control = { id: `${ISOCOST_RELEASE}:release-control`, releaseId: ISOCOST_RELEASE, status: 'ready', countsJson: JSON.stringify(EXPECTED_COUNTS), sourceRevision: ISOCOST_REVISION, sourcePayloadSha256: envelopeSha256(rows), sourceAsOfDate: '2026-10-31', note: 'Test-only frozen release' };
  let reads = 0;
  const source: IsocostSource = { readControl: async () => { reads++; return [{ ...control }]; }, readRecords: async () => [...rows].reverse() };
  return { rows, control, source, controlReads: () => reads, rehash: () => { control.sourcePayloadSha256 = envelopeSha256(rows); } };
}
function changePayload(row: Envelope, mutation: (payload: Record<string, any>) => void) { const payload = JSON.parse(row.payloadJson); mutation(payload); row.payloadJson = JSON.stringify(payload); }

describe('dense Foundry export integrity', () => {
  it('reports only bounded SDK error identifiers/status and omits message, headers, body, cause and parameters', () => {
    const error = {
      name: 'PalantirApiError', errorName: 'ViewObjectPermissionDenied', errorCode: 'PERMISSION_DENIED', statusCode: 403,
      message: 'sensitive-canary', errorDescription: 'sensitive-canary', parameters: { secret: 'sensitive-canary' },
      request: { headers: { Authorization: 'sensitive-canary' }, body: 'sensitive-canary' }, cause: { token: 'sensitive-canary' },
    };
    expect(safeOsdkDiagnostic(error)).toBe('HTTP 403; name=PalantirApiError; errorName=ViewObjectPermissionDenied; errorCode=PERMISSION_DENIED');
    expect(safeOsdkDiagnostic({ name: 'Bearer sensitive-canary', errorName: '{"body":"sensitive-canary"}', errorCode: 'sensitive-canary', status: 'sensitive-canary' })).toBe('incomplete traversal');
    expect(safeOsdkDiagnostic(null)).toBe('incomplete traversal');
  });

  it('assembles every row in index order and preserves every gateway value without recomputing prices', async () => {
    const f = fixture();
    const result = await extractIsocost(f.source, DATE);
    expect(f.controlReads()).toBe(2);
    expect(result.model.dense.land).toHaveLength(24000);
    expect(result.model.dense.freight[2][23999]).toBe(25999);
    expect(Object.keys(result.model.dense.destinations)).toHaveLength(24);
    expect(result.model.sourceSnapshotId).toBe(`${ISOCOST_RELEASE}-osdk-2026-11-23T12-00-00-000Z`);
    expect(result.model.provenance.locations).toBe('foundry-osdk-export');
    expect(result.model.export.counts).toEqual(EXPECTED_COUNTS);
    expect(result.report.landCells).toBe(12000);
  });

  it('hashes exact original JSON text in ASCII ID order, independent of traversal order', () => {
    const a = [{ entityId: 'a:2', payloadJson: '{ "x": 1 }' }, { entityId: 'a:10', payloadJson: '{"x":2}' }];
    const expected = createHash('sha256').update('a:10\n{"x":2}\na:2\n{ "x": 1 }\n').digest('hex');
    expect(envelopeSha256(a)).toBe(expected);
    expect(envelopeSha256(a.reverse())).toBe(expected);
    expect(envelopeSha256([{ entityId: 'a:2', payloadJson: '{"x":1}' }, a[0]])).not.toBe(expected);
  });

  it('rejects even semantically identical payload changes when the original-text hash differs', async () => {
    const f = fixture(); f.rows[1].payloadJson = ` ${f.rows[1].payloadJson}`;
    await expect(extractIsocost(f.source, DATE)).rejects.toThrow('SHA-256 mismatch');
  });

  it('rejects incomplete and unexpected collection counts', async () => {
    const missing = fixture(); missing.rows.pop();
    await expect(extractIsocost(missing.source, DATE)).rejects.toThrow('expected 145');
    const wrong = fixture(); wrong.rows[1].entityType = 'isocostDestination'; wrong.rehash();
    await expect(extractIsocost(wrong.source, DATE)).rejects.toThrow('count mismatch');
    const control = fixture(); control.control.countsJson = JSON.stringify({ ...EXPECTED_COUNTS, extra: 1 });
    await expect(extractIsocost(control.source, DATE)).rejects.toThrow('unexpected keys');
  });

  it('rejects duplicates, cross-release records and unknown entity types', async () => {
    const duplicate = fixture(); duplicate.rows[1] = duplicate.rows[2]; duplicate.rehash();
    await expect(extractIsocost(duplicate.source, DATE)).rejects.toThrow('Duplicate');
    const foreign = fixture(); foreign.rows[1].releaseId = UPSTREAM;
    await expect(extractIsocost(foreign.source, DATE)).rejects.toThrow('release ID');
    const unknown = fixture(); (unknown.rows[1] as { entityType: string }).entityType = 'financialData';
    await expect(extractIsocost(unknown.source, DATE)).rejects.toThrow('Unexpected dense entity type');
  });

  it('rejects corrupt chunk dimensions, nonfinite values and index mismatches even with a recomputed digest', async () => {
    for (const mutate of [
      (p: Record<string, any>) => p.freight[0].pop(),
      (p: Record<string, any>) => { p.transitDays[2][0] = -1; },
      (p: Record<string, any>) => { p.inlandMiles[1][199] = Infinity; },
      (p: Record<string, any>) => { p.startIndex = 1; },
      (p: Record<string, any>) => { p.land[0] = 1; },
    ]) {
      const f = fixture(); changePayload(f.rows[1], mutate); f.rehash();
      await expect(extractIsocost(f.source, DATE)).rejects.toThrow();
    }
  });

  it('rejects row gaps/duplicates and destination IDs not present in metadata', async () => {
    const duplicate = fixture(); changePayload(duplicate.rows[2], p => { p.row = 0; p.startIndex = 0; }); duplicate.rehash();
    await expect(extractIsocost(duplicate.source, DATE)).rejects.toThrow(/row|mismatch/);
    const unknown = fixture(); changePayload(unknown.rows[144], p => { p.destinationId = 'unknown'; }); unknown.rehash();
    await expect(extractIsocost(unknown.source, DATE)).rejects.toThrow('Unknown or duplicate destination');
  });

  it('rejects unsupported grid bounds and changed transport gateway ordering', async () => {
    const bounds = fixture(); changePayload(bounds.rows[0], p => { p.grid.bounds[0] = -126; }); bounds.rehash();
    await expect(extractIsocost(bounds.source, DATE)).rejects.toThrow('grid bounds');
    const order = fixture(); changePayload(order.rows[0], p => p.transport.gatewayOrder.reverse()); order.rehash();
    await expect(extractIsocost(order.source, DATE)).rejects.toThrow('gateway order');
  });

  it('rejects metadata that the browser cannot consume', async () => {
    const coefficient = fixture(); changePayload(coefficient.rows[0], p => { p.assumptions.distanceFactor = 0; }); coefficient.rehash();
    await expect(extractIsocost(coefficient.source, DATE)).rejects.toThrow('Distance factor');
    const duplicate = fixture(); changePayload(duplicate.rows[0], p => { p.origin.id = p.gateways[0].id; }); duplicate.rehash();
    await expect(extractIsocost(duplicate.source, DATE)).rejects.toThrow('Duplicate location');
    await expect(extractIsocost(fixture().source, DATE, { sdkPackage: '@test/sdk', sdkVersion: 'unknown' })).rejects.toThrow('semver');
  });

  it('rejects an unready control or a control that changes after complete extraction', async () => {
    const unready = fixture(); unready.control.status = 'prepared-local';
    await expect(extractIsocost(unready.source, DATE)).rejects.toThrow('not ready');
    const changed = fixture(); let count = 0;
    changed.source.readControl = async () => [{ ...changed.control, sourcePayloadSha256: ++count === 1 ? changed.control.sourcePayloadSha256 : '0'.repeat(64) }];
    await expect(extractIsocost(changed.source, DATE)).rejects.toThrow('control changed');
    const note = fixture(); let noteReads = 0;
    note.source.readControl = async () => [{ ...note.control, note: ++noteReads === 1 ? 'Frozen' : 'Changed during export' }];
    await expect(extractIsocost(note.source, DATE)).rejects.toThrow('control changed');
    const cutoff = fixture(); cutoff.control.sourceAsOfDate = '2026-11-01';
    await expect(extractIsocost(cutoff.source, DATE)).rejects.toThrow('cutoff mismatch');
  });

  it('does not serialize configuration or OAuth fields into export metadata', async () => {
    const f = fixture();
    const sdk = { sdkPackage: '@fcf-snapshot-exporter/sdk', sdkVersion: '0.1.0', oauth: { clientId: 'public-configuration' }, baseUrl: 'https://example.test' };
    const result = await extractIsocost(f.source, DATE, sdk);
    expect(Object.keys(result.model.export).sort()).toEqual(['counts', 'exportedAt', 'releaseId', 'sdkPackage', 'sdkVersion', 'sourcePayloadSha256', 'sourceRevision'].sort());
  });

  it('writes validated immutable files and atomically selects one complete model', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fcf-isocost-export-')); temporary.push(directory);
    const modelPath = join(directory, 'current.json'); await writeFile(modelPath, 'previous accepted model');
    const options = { outputRoot: join(directory, 'versions'), modelPath, publishCurrent: true };
    const invalid = fixture(); invalid.rows.pop();
    await expect(extractIsocost(invalid.source, DATE).then(result => writeIsocostArtifacts(result, options))).rejects.toThrow();
    expect(await readFile(modelPath, 'utf8')).toBe('previous accepted model');
    expect(await readdir(directory)).toEqual(['current.json']);
    const result = await extractIsocost(fixture().source, DATE);
    const receipt = await writeIsocostArtifacts(result, options);
    expect(receipt.publishedCurrent).toBe(true);
    const manifest = JSON.parse(await readFile(join(receipt.outputDirectory, 'manifest.json'), 'utf8'));
    const body = await readFile(modelPath);
    expect(manifest.files.find((f: { path: string }) => f.path === 'model.json')).toMatchObject({ bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') });
    expect(await readFile(join(receipt.outputDirectory, 'model.json'))).toEqual(body);
    await expect(writeIsocostArtifacts(result, options)).rejects.toThrow('already exists');
    expect(await readFile(modelPath)).toEqual(body);
  });
});
