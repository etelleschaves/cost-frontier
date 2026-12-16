import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envelopeSha256, EXPECTED_COUNTS, extractMultiOriginIsocost, ISOCOST_RELEASE, ISOCOST_REVISION, safeOsdkDiagnostic, writeMultiOriginArtifacts, type Envelope, type MultiOriginSource } from '../tools/export-multi-origin/index';

const DATE = '2026-11-23T12:00:00.000Z';
const UPSTREAM = 'fcf-2026-11-22-r1';
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

function fixture() {
  const point = (id: string) => ({ id, name: id, longitude: -90, latitude: 40 });
  const gateways = ['la', 'sav', 'ny'].map((code, i) => ({ ...point(`${UPSTREAM}:gateway-${code}`), baseFreight: 3000 + i * 100, perMile: 1, baseDays: 24 + i }));
  const destinations = Array.from({ length: 24 }, (_, i) => point(`${UPSTREAM}:market-${i}`));
  const origins = Array.from({ length: 25 }, (_, i) => {
    const sourceCode = i === 0 ? 'CNSGH' : `XX${String(i).padStart(3, '0')}`;
    return { ...point(`${ISOCOST_RELEASE}:origin:${sourceCode}`), sourceCode, country: 'Fixture country', aliases: [`Port ${i}`], sourceUrl: 'https://www.flexport.com/help/test-ports/', coverageNote: 'Synthetic test inputs, not observed service availability', coordinateSourceUrl: 'https://example.org/coordinates', baseFreight: [3000 + i, 3200 + i, 3450 + i], baseTransitDays: [24 + i, 35 + i, 33 + i] };
  });
  const metadata = {
    version: ISOCOST_REVISION, sourceReleaseId: ISOCOST_RELEASE, upstreamReleaseId: UPSTREAM, upstreamSnapshotId: `${UPSTREAM}-osdk-fixture`, sourceSnapshotId: 'pending-osdk-export', sourceAsOfDate: '2026-10-31',
    gateways, destinations, origin: point(`${ISOCOST_RELEASE}:origin:CNSGH`),
    originIds: origins.map(o => o.id), defaultOriginId: origins[0].id,
    originCatalog: { sourceUrl: 'https://www.flexport.com/help/test-ports/', scope: 'Synthetic fixture port identities only', retrievedAt: '2026-11-23', excludedLclOnlyCount: 14 },
    mainlandGeometry: { type: 'MultiPolygon', coordinates: [[[[-125, 24], [-66, 24], [-66, 50], [-125, 24]]]] },
    grid: { width: 200, height: 120, bounds: [-125, 24, -66, 50], projection: 'mercator' },
    assumptions: { distanceFactor: 1.18, inlandMilesPerDay: 480, currency: 'USD', equipment: '40ft-dry', freightPerspective: 'assumed-customer-charge', capitalPeriod: 'departure-to-arrival', scope: 'Test fixture', exclusions: [] },
    provenance: { kind: 'foundry-osdk-export', locations: 'foundry-location-dataset', geography: 'Test fixture', statement: 'Synthetic test-only transport fixture, not an executed Foundry release.' },
    transport: { schemaVersion: 'isocost-transport-2', factorization: 'origin-gateway-plus-inland', gatewayOrder: gateways.map(g => g.id), chunkLayout: 'gateway-major', floatDecimals: 9, baseTransitDaysExcludeScenarioDelay: true, offshoreSamplesIncluded: true },
  };
  const envelope = (entityType: Envelope['entityType'], suffix: string, payload: unknown): Envelope => ({ id: `${ISOCOST_RELEASE}:${suffix}`, entityId: `${ISOCOST_RELEASE}:${suffix}`, releaseId: ISOCOST_RELEASE, entityType, payloadJson: JSON.stringify(payload) });
  const rows = [envelope('isocostModel', 'model', metadata)];
  for (let row = 0; row < 120; row++) {
    const values = Array.from({ length: 3 }, (_, g) => Array.from({ length: 200 }, (_, column) => 1000 * g + 200 * row + column));
    rows.push(envelope('isocostGridChunk', `grid:${String(row).padStart(3, '0')}`, { row, startIndex: row * 200, land: Array.from({ length: 200 }, (_, c) => c % 2 === 0), inlandFreight: values, inlandDays: values, inlandMiles: values }));
  }
  for (const d of destinations) rows.push(envelope('isocostDestination', `destination:${d.id}`, { destinationId: d.id, inlandFreight: [5000, 4600, 4700], inlandDays: [30, 37, 35], inlandMiles: [1000, 900, 800] }));
  for (const origin of origins) rows.push(envelope('isocostOrigin', `origin:${origin.sourceCode}`, origin));
  const control = { id: `${ISOCOST_RELEASE}:release-control`, releaseId: ISOCOST_RELEASE, status: 'ready', countsJson: JSON.stringify(EXPECTED_COUNTS), sourceRevision: ISOCOST_REVISION, sourcePayloadSha256: envelopeSha256(rows), sourceAsOfDate: '2026-10-31', note: 'Test-only frozen release' };
  let reads = 0;
  const source: MultiOriginSource = { readControl: async () => { reads++; return [{ ...control }]; }, readRecords: async () => [...rows].reverse() };
  return { rows, control, source, controlReads: () => reads, rehash: () => { control.sourcePayloadSha256 = envelopeSha256(rows); } };
}
function changePayload(row: Envelope, mutation: (payload: Record<string, any>) => void) { const payload = JSON.parse(row.payloadJson); mutation(payload); row.payloadJson = JSON.stringify(payload); }

describe('factorized multi-origin Foundry export integrity', () => {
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
    const result = await extractMultiOriginIsocost(f.source, DATE);
    expect(f.controlReads()).toBe(2);
    expect(result.model.dense.land).toHaveLength(24000);
    expect(result.model.dense.inlandFreight[2][23999]).toBe(25999);
    expect(Object.keys(result.model.dense.destinations)).toHaveLength(24);
    expect(result.model.origins).toHaveLength(25);
    expect(result.model.origins.map(o => o.id)).toEqual(result.model.originIds);
    expect(result.model.origins[0].baseFreight).toEqual([3000, 3200, 3450]);
    expect(result.model.origins[24].baseTransitDays).toEqual([48, 59, 57]);
    expect(result.report.originGatewayOptions).toBe(75);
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
    await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow('SHA-256 mismatch');
  });

  it('rejects incomplete and unexpected collection counts', async () => {
    const missing = fixture(); missing.rows.pop();
    await expect(extractMultiOriginIsocost(missing.source, DATE)).rejects.toThrow('expected 170');
    const wrong = fixture(); wrong.rows[1].entityType = 'isocostDestination'; wrong.rehash();
    await expect(extractMultiOriginIsocost(wrong.source, DATE)).rejects.toThrow('count mismatch');
    const control = fixture(); control.control.countsJson = JSON.stringify({ ...EXPECTED_COUNTS, extra: 1 });
    await expect(extractMultiOriginIsocost(control.source, DATE)).rejects.toThrow('unexpected keys');
  });

  it('rejects duplicates, cross-release records and unknown entity types', async () => {
    const duplicate = fixture(); duplicate.rows[1] = duplicate.rows[2]; duplicate.rehash();
    await expect(extractMultiOriginIsocost(duplicate.source, DATE)).rejects.toThrow('Duplicate');
    const foreign = fixture(); foreign.rows[1].releaseId = UPSTREAM;
    await expect(extractMultiOriginIsocost(foreign.source, DATE)).rejects.toThrow('release ID');
    const unknown = fixture(); (unknown.rows[1] as { entityType: string }).entityType = 'financialData';
    await expect(extractMultiOriginIsocost(unknown.source, DATE)).rejects.toThrow('Unexpected dense entity type');
  });

  it('rejects corrupt chunk dimensions, nonfinite values and index mismatches even with a recomputed digest', async () => {
    for (const mutate of [
      (p: Record<string, any>) => p.inlandFreight[0].pop(),
      (p: Record<string, any>) => { p.inlandDays[2][0] = -1; },
      (p: Record<string, any>) => { p.inlandMiles[1][199] = Infinity; },
      (p: Record<string, any>) => { p.startIndex = 1; },
      (p: Record<string, any>) => { p.land[0] = 1; },
    ]) {
      const f = fixture(); changePayload(f.rows[1], mutate); f.rehash();
      await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow();
    }
  });

  it('rejects row gaps/duplicates and destination IDs not present in metadata', async () => {
    const duplicate = fixture(); changePayload(duplicate.rows[2], p => { p.row = 0; p.startIndex = 0; }); duplicate.rehash();
    await expect(extractMultiOriginIsocost(duplicate.source, DATE)).rejects.toThrow(/row|mismatch/);
    const unknown = fixture(); changePayload(unknown.rows[144], p => { p.destinationId = 'unknown'; }); unknown.rehash();
    await expect(extractMultiOriginIsocost(unknown.source, DATE)).rejects.toThrow('Unknown or duplicate destination');
  });

  it('rejects unsupported grid bounds and changed transport gateway ordering', async () => {
    const bounds = fixture(); changePayload(bounds.rows[0], p => { p.grid.bounds[0] = -126; }); bounds.rehash();
    await expect(extractMultiOriginIsocost(bounds.source, DATE)).rejects.toThrow('grid bounds');
    const order = fixture(); changePayload(order.rows[0], p => p.transport.gatewayOrder.reverse()); order.rehash();
    await expect(extractMultiOriginIsocost(order.source, DATE)).rejects.toThrow('gateway order');
  });

  it('rejects origin sets that differ from the frozen ordered catalog', async () => {
    const missing = fixture(); changePayload(missing.rows[0], p => p.originIds.pop()); missing.rehash();
    await expect(extractMultiOriginIsocost(missing.source, DATE)).rejects.toThrow('25 ordered origin');
    const unknown = fixture();
    const origin = unknown.rows[169];
    changePayload(origin, p => { p.sourceCode = 'ZZ999'; p.id = `${ISOCOST_RELEASE}:origin:ZZ999`; });
    origin.id = origin.entityId = `${ISOCOST_RELEASE}:origin:ZZ999`; unknown.rehash();
    await expect(extractMultiOriginIsocost(unknown.source, DATE)).rejects.toThrow('origin payload ID');
    const duplicate = fixture(); duplicate.rows[169] = duplicate.rows[168]; duplicate.rehash();
    await expect(extractMultiOriginIsocost(duplicate.source, DATE)).rejects.toThrow('Duplicate');
  });

  it('rejects malformed gateway bases and unsafe or incomplete origin provenance', async () => {
    for (const mutate of [
      (p: Record<string, any>) => p.baseFreight.pop(),
      (p: Record<string, any>) => { p.baseTransitDays[1] = -1; },
      (p: Record<string, any>) => { p.baseFreight[2] = Infinity; },
      (p: Record<string, any>) => { p.sourceUrl = 'http://example.org/ports'; },
      (p: Record<string, any>) => { p.coordinateSourceUrl = 'https://user:password@example.org/ports'; },
      (p: Record<string, any>) => { p.aliases = ['alias', 'alias']; },
      (p: Record<string, any>) => { p.latitude = 91; },
      (p: Record<string, any>) => { p.coverageNote = ''; },
    ]) {
      const f = fixture(); changePayload(f.rows[146], mutate); f.rehash();
      await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow();
    }
  });

  it('rejects inconsistent default origin, catalog cutoff/exclusion or factorization metadata', async () => {
    for (const mutate of [
      (p: Record<string, any>) => { p.origin.longitude += 1; },
      (p: Record<string, any>) => { p.defaultOriginId = p.originIds[1]; },
      (p: Record<string, any>) => { p.originCatalog.retrievedAt = '2026-02-31'; },
      (p: Record<string, any>) => { p.originCatalog.excludedLclOnlyCount = 0; },
      (p: Record<string, any>) => { p.transport.factorization = 'total-freight'; },
    ]) {
      const f = fixture(); changePayload(f.rows[0], mutate); f.rehash();
      await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow();
    }
  });

  it('does not accept v2 total freight fields as a v3 inland basis', async () => {
    const f = fixture(); changePayload(f.rows[1], p => { p.freight = p.inlandFreight; delete p.inlandFreight; }); f.rehash();
    await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow('Grid chunk has missing or unexpected keys');
  });

  it('rejects metadata that the browser cannot consume', async () => {
    const coefficient = fixture(); changePayload(coefficient.rows[0], p => { p.assumptions.distanceFactor = 0; }); coefficient.rehash();
    await expect(extractMultiOriginIsocost(coefficient.source, DATE)).rejects.toThrow('Distance factor');
    const duplicate = fixture(); changePayload(duplicate.rows[0], p => { p.origin.id = p.gateways[0].id; }); duplicate.rehash();
    await expect(extractMultiOriginIsocost(duplicate.source, DATE)).rejects.toThrow('Duplicate location');
    await expect(extractMultiOriginIsocost(fixture().source, DATE, { sdkPackage: '@test/sdk', sdkVersion: 'unknown' })).rejects.toThrow('semver');
  });

  it('rejects an unready control or a control that changes after complete extraction', async () => {
    const unready = fixture(); unready.control.status = 'prepared-local';
    await expect(extractMultiOriginIsocost(unready.source, DATE)).rejects.toThrow('not ready');
    const changed = fixture(); let count = 0;
    changed.source.readControl = async () => [{ ...changed.control, sourcePayloadSha256: ++count === 1 ? changed.control.sourcePayloadSha256 : '0'.repeat(64) }];
    await expect(extractMultiOriginIsocost(changed.source, DATE)).rejects.toThrow('control changed');
    const note = fixture(); let noteReads = 0;
    note.source.readControl = async () => [{ ...note.control, note: ++noteReads === 1 ? 'Frozen' : 'Changed during export' }];
    await expect(extractMultiOriginIsocost(note.source, DATE)).rejects.toThrow('control changed');
    const cutoff = fixture(); cutoff.control.sourceAsOfDate = '2026-11-01';
    await expect(extractMultiOriginIsocost(cutoff.source, DATE)).rejects.toThrow('cutoff must');
    for (const sourceAsOfDate of [undefined, null, 20261031]) {
      const malformed = fixture(); malformed.source.readControl = async () => [{ ...malformed.control, sourceAsOfDate }];
      await expect(extractMultiOriginIsocost(malformed.source, DATE)).rejects.toThrow('cutoff must');
    }
  });

  it('rejects all-land and all-water masks even with a matching source digest', async () => {
    for (const land of [true, false]) {
      const f = fixture();
      for (const row of f.rows.filter(row => row.entityType === 'isocostGridChunk')) changePayload(row, p => { p.land = Array(200).fill(land); });
      f.rehash();
      await expect(extractMultiOriginIsocost(f.source, DATE)).rejects.toThrow('both mainland and offshore');
    }
  });

  it('does not serialize configuration or OAuth fields into export metadata', async () => {
    const f = fixture();
    const sdk = { sdkPackage: '@fcf-snapshot-exporter/sdk', sdkVersion: '0.1.0', oauth: { clientId: 'public-configuration' }, baseUrl: 'https://example.test' };
    const result = await extractMultiOriginIsocost(f.source, DATE, sdk);
    expect(Object.keys(result.model.export).sort()).toEqual(['counts', 'exportedAt', 'releaseId', 'sdkPackage', 'sdkVersion', 'sourcePayloadSha256', 'sourceRevision'].sort());
  });

  it('writes validated immutable files and atomically selects one complete model', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fcf-multi-origin-export-')); temporary.push(directory);
    const modelPath = join(directory, 'current.json'); await writeFile(modelPath, 'previous accepted model');
    const options = { outputRoot: join(directory, 'versions'), modelPath, publishCurrent: true };
    const invalid = fixture(); invalid.rows.pop();
    await expect(extractMultiOriginIsocost(invalid.source, DATE).then(result => writeMultiOriginArtifacts(result, options))).rejects.toThrow();
    expect(await readFile(modelPath, 'utf8')).toBe('previous accepted model');
    expect(await readdir(directory)).toEqual(['current.json']);
    const result = await extractMultiOriginIsocost(fixture().source, DATE);
    const receipt = await writeMultiOriginArtifacts(result, options);
    expect(receipt.publishedCurrent).toBe(true);
    const manifest = JSON.parse(await readFile(join(receipt.outputDirectory, 'manifest.json'), 'utf8'));
    const body = await readFile(modelPath);
    expect(manifest.files.find((f: { path: string }) => f.path === 'model.json')).toMatchObject({ bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') });
    expect(await readFile(join(receipt.outputDirectory, 'model.json'))).toEqual(body);
    await expect(writeMultiOriginArtifacts(result, options)).rejects.toThrow('already exists');
    expect(await readFile(modelPath)).toEqual(body);
  });
});
