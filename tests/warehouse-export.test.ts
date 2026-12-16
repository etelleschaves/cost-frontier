import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractWarehouseCatalog, writeWarehouseArtifacts, envelopeSha256, type WarehouseSourceReader } from '../tools/export-warehouses/index';
import { assertWarehouseCatalog, parseWarehouseCatalog, WAREHOUSE_RELEASE_ID, type WarehouseCatalog } from '../packages/warehouse-catalog/src/index';

type Row = Record<string, any>;
const directory = new URL('../tools/foundry-warehouses/', import.meta.url);
const seed = JSON.parse(readFileSync(new URL('catalog.json', directory), 'utf8'));
const originalRows: Row[] = JSON.parse(readFileSync(new URL('fixtures/reference-records.json', directory), 'utf8'));
const originalControl: Row = JSON.parse(readFileSync(new URL('fixtures/reference-control.json', directory), 'utf8'));
const DATE = '2026-11-23T12:00:00.000Z';
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
function fixture() {
  const rows = structuredClone(originalRows), control = structuredClone(originalControl);
  const source: WarehouseSourceReader = { readControl: async () => [{ ...control }], readRecords: async () => [...rows].reverse() };
  return { rows, control, source, rehash: () => { control.sourcePayloadSha256 = envelopeSha256(rows as Array<{ entityId: string; payloadJson: string }>); } };
}
function mutate(row: Row, change: (payload: Row) => void) { const payload = JSON.parse(row.payloadJson); change(payload); row.payloadJson = JSON.stringify(payload); }
function firstFacility(rows: Row[]) { return rows.find(row => row.entityType === 'warehouseFacility')!; }

describe('public warehouse catalog export', () => {
  it('accepts the research producer contract and preserves every source field without normalization', async () => {
    const result = await extractWarehouseCatalog(fixture().source, DATE);
    assertWarehouseCatalog(result.catalog);
    expect(parseWarehouseCatalog(result.catalog)).toEqual(result.catalog);
    expect(result.catalog.facilities).toEqual(seed.facilities);
    expect(result.catalog.sources).toEqual(seed.sources);
    for (const key of ['schemaVersion', 'releaseId', 'asOfDate', 'retrievedAt', 'scopeNote'] as const) expect(result.catalog[key]).toBe(seed[key]);
    expect(result.report.counts).toEqual({ warehouseCatalog: 1, warehouseFacility: 25 });
    expect(result.report.sourceCount).toBe(37);
    expect(result.report.geolocatedFacilities).toBe(24);
    expect(result.report.precisionCounts).toEqual({ address: 6, metro: 18, unlocated: 1 });
    expect(result.report.statusCounts).toEqual({ current: 15, uncertain: 9, historical: 1 });
    expect(result.catalog.export.sourcePayloadSha256).toBe('fe282054ff9650fc8fbaf9e385d3de1d68f4305975f8166604c3cdd34da36af3');
    expect(result.catalog.snapshotId).toBe(`${WAREHOUSE_RELEASE_ID}-osdk-2026-11-23T12-00-00-000Z`);
  });

  it('rejects original-text changes without accepting a reserialized equivalent', async () => {
    const f = fixture(); f.rows[0].payloadJson += ' ';
    await expect(extractWarehouseCatalog(f.source, DATE)).rejects.toThrow('SHA-256 mismatch');
  });

  it('rejects missing, extra, duplicate and foreign envelopes', async () => {
    const missing = fixture(); missing.rows.pop();
    await expect(extractWarehouseCatalog(missing.source, DATE)).rejects.toThrow('count is incomplete');
    const extra = fixture(); extra.rows.push(structuredClone(extra.rows[1]));
    await expect(extractWarehouseCatalog(extra.source, DATE)).rejects.toThrow('count is incomplete');
    const duplicate = fixture(); duplicate.rows[1] = duplicate.rows[2]; duplicate.rehash();
    await expect(extractWarehouseCatalog(duplicate.source, DATE)).rejects.toThrow('Duplicate');
    const foreign = fixture(); firstFacility(foreign.rows).releaseId = 'fcf-other-release'; foreign.rehash();
    await expect(extractWarehouseCatalog(foreign.source, DATE)).rejects.toThrow('release/primary-key');
    const unrelated = fixture(); firstFacility(unrelated.rows).entityType = 'isocostOrigin'; unrelated.rehash();
    await expect(extractWarehouseCatalog(unrelated.source, DATE)).rejects.toThrow('Unexpected warehouse entity');
  });

  it('rejects wrong identities and unexpected facility fields despite a recomputed digest', async () => {
    const wrong = fixture(); mutate(firstFacility(wrong.rows), facility => { facility.id = 'warehouse-other'; }); wrong.rehash();
    await expect(extractWarehouseCatalog(wrong.source, DATE)).rejects.toThrow('facility payload ID');
    const extra = fixture(); mutate(firstFacility(extra.rows), facility => { facility.unapprovedField = 'not-exportable'; }); extra.rehash();
    await expect(extractWarehouseCatalog(extra.source, DATE)).rejects.toThrow();
    const metadata = fixture(); mutate(metadata.rows.find(row => row.entityType === 'warehouseCatalog')!, payload => { payload.facilityIds.pop(); }); metadata.rehash();
    await expect(extractWarehouseCatalog(metadata.source, DATE)).rejects.toThrow('facility count differs');
  });

  it('rejects missing or duplicate evidence and coordinate references', async () => {
    for (const change of [
      (f: Row) => { f.sourceIds = ['missing-source']; },
      (f: Row) => { f.sourceIds.push(f.sourceIds[0]); },
      (f: Row) => { f.coordinateSourceId = 'missing-coordinate-source'; },
    ]) {
      const f = fixture(); mutate(firstFacility(f.rows), change); f.rehash();
      await expect(extractWarehouseCatalog(f.source, DATE)).rejects.toThrow();
    }
    const sources = fixture(); mutate(sources.rows.find(row => row.entityType === 'warehouseCatalog')!, m => m.sources.push(m.sources[0])); sources.rehash();
    await expect(extractWarehouseCatalog(sources.source, DATE)).rejects.toThrow('Duplicate source');
  });

  it('rejects fabricated or inconsistent coordinate precision and malformed public URLs', async () => {
    for (const change of [
      (f: Row) => { f.latitude = 91; },
      (f: Row) => { f.longitude = null; },
      (f: Row) => { f.locationPrecision = 'unlocated'; },
      (f: Row) => { f.locationPrecision = 'address'; f.address = null; },
      (f: Row) => { f.latitude = NaN; },
    ]) {
      const f = fixture(); mutate(firstFacility(f.rows), change); f.rehash();
      await expect(extractWarehouseCatalog(f.source, DATE)).rejects.toThrow();
    }
    const credentials = fixture(); mutate(credentials.rows.find(row => row.entityType === 'warehouseCatalog')!, m => { m.sources[0].url = 'https://user:password@example.org/source'; }); credentials.rehash();
    await expect(extractWarehouseCatalog(credentials.source, DATE)).rejects.toThrow('without credentials');
  });

  it('requires the exact ready control, cutoff, count keys and unchanged note', async () => {
    for (const change of [
      (c: Row) => { c.status = 'prepared-local'; }, (c: Row) => { delete c.sourceAsOfDate; },
      (c: Row) => { c.sourceAsOfDate = '2026-10-31'; }, (c: Row) => { c.sourceRevision = 'warehouses-2.0.0'; },
      (c: Row) => { c.countsJson = JSON.stringify({ warehouseCatalog: 1, warehouseFacility: 25, extra: 1 }); },
    ]) {
      const f = fixture(); change(f.control);
      await expect(extractWarehouseCatalog(f.source, DATE)).rejects.toThrow();
    }
    const changed = fixture(); let reads = 0;
    changed.source.readControl = async () => [{ ...changed.control, note: ++reads === 1 ? 'Original frozen note' : 'Changed note' }];
    await expect(extractWarehouseCatalog(changed.source, DATE)).rejects.toThrow('control changed');
  });

  it('retains an unlocated facility without creating a map coordinate', async () => {
    const { catalog } = await extractWarehouseCatalog(fixture().source, DATE);
    const unlocated = catalog.facilities.filter(facility => facility.locationPrecision === 'unlocated');
    expect(unlocated).toHaveLength(1);
    expect(unlocated[0]).toMatchObject({ latitude: null, longitude: null, coordinateSourceId: null, status: 'uncertain' });
  });

  it('rejects inconsistent affiliation and runtime export identity', async () => {
    const f = fixture(); mutate(firstFacility(f.rows), row => { row.affiliation = 'former'; row.status = 'current'; }); f.rehash();
    await expect(extractWarehouseCatalog(f.source, DATE)).rejects.toThrow('Former affiliation');
    const { catalog } = await extractWarehouseCatalog(fixture().source, DATE);
    const invalid: WarehouseCatalog = structuredClone(catalog); invalid.snapshotId = 'unrelated';
    expect(() => assertWarehouseCatalog(invalid)).toThrow('Snapshot identity');
  });

  it('writes a complete immutable catalog and atomically selects only a validated result', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fcf-warehouses-')); temporary.push(root);
    const catalogPath = join(root, 'warehouses.json'); await writeFile(catalogPath, 'previous catalog');
    const options = { outputRoot: join(root, 'versions'), catalogPath, publishCurrent: true };
    const f = fixture(); firstFacility(f.rows).payloadJson += ' ';
    await expect(extractWarehouseCatalog(f.source, DATE).then(result => writeWarehouseArtifacts(result, options))).rejects.toThrow();
    expect(await readFile(catalogPath, 'utf8')).toBe('previous catalog');
    expect(await readdir(root)).toEqual(['warehouses.json']);
    const result = await extractWarehouseCatalog(fixture().source, DATE);
    const receipt = await writeWarehouseArtifacts(result, options);
    const current = await readFile(catalogPath);
    const manifest = JSON.parse(await readFile(join(receipt.outputDirectory, 'manifest.json'), 'utf8'));
    expect(manifest.files.find((file: Row) => file.path === 'catalog.json')).toMatchObject({ bytes: current.length, sha256: createHash('sha256').update(current).digest('hex') });
    expect(await readFile(join(receipt.outputDirectory, 'catalog.json'))).toEqual(current);
    await expect(writeWarehouseArtifacts(result, options)).rejects.toThrow('already exists');
    expect(await readFile(catalogPath)).toEqual(current);
  });
});
