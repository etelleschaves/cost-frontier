import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertIsocostModel, createIsocostModel, DEFAULT_SCENARIO, evaluateDestination,
  evaluateDistance, getFoundryRouteOptions, nearestGridSample, type FoundryIsocostModel,
} from '../apps/web/src/isocost/model';
import { buildSurface, pointInGeometry } from '../apps/web/src/isocost/surface';
import { extractIsocost } from '../tools/export-isocost/index';

const snapshot = JSON.parse(readFileSync(new URL('../apps/web/public/snapshots/current/snapshot.json', import.meta.url), 'utf8'));
const world = JSON.parse(readFileSync(new URL('../apps/web/public/maps/world.geojson', import.meta.url), 'utf8'));
const legacy = createIsocostModel(snapshot, world);
const cells = 24000;

/** Test-only fixture deliberately contradicts the legacy distance formulas. */
function fixture(): FoundryIsocostModel {
  const releaseId = 'fcf-isocost-test-fixture';
  const exportedAt = '2026-11-22T12:00:00.000Z';
  return {
    ...structuredClone(legacy), version: 'isocost-2.0.0', sourceReleaseId: releaseId,
    sourceSnapshotId: `${releaseId}-osdk-${exportedAt.replace(/[:.]/g, '-')}`,
    upstreamReleaseId: legacy.sourceReleaseId,
    provenance: { ...legacy.provenance, kind: 'foundry-osdk-export', statement: 'TEST FIXTURE ONLY; not an actual Foundry export.' },
    export: { exportedAt, releaseId, sourceRevision: 'isocost-2.0.0', sourcePayloadSha256: 'a'.repeat(64), sdkPackage: '@test/isocost-sdk', sdkVersion: '0.1.0', counts: { isocostModel: 1, isocostGridChunk: 120, isocostDestination: 24 } },
    dense: {
      // This intentionally differs from a locally recomputed US polygon mask.
      land: Array.from({ length: cells }, (_, index) => index % 2 === 0),
      freight: [4200, 3800, 6100].map(value => Array(cells).fill(value)),
      transitDays: [27, 35, 30].map(value => Array(cells).fill(value)),
      inlandMiles: [123, 456, 789].map(value => Array(cells).fill(value)),
      destinations: Object.fromEntries(legacy.destinations.map(destination => [destination.id, { freight: [7777, 8888, 9999], transitDays: [12, 20, 25], inlandMiles: [17, 19, 23] }])),
    },
  };
}

describe('Foundry dense OSDK snapshot consumption', () => {
  it('accepts the assembled local producer reference contract before any live export', async () => {
    // These are explicitly local reference fixtures. Extraction stays in memory;
    // this test never publishes a model or constitutes evidence of an OSDK read.
    const fixtureUrl = new URL('../tools/foundry-isocost/fixtures/', import.meta.url);
    const records = JSON.parse(readFileSync(new URL('reference-records.json', fixtureUrl), 'utf8'));
    const control = JSON.parse(readFileSync(new URL('reference-control.json', fixtureUrl), 'utf8'));
    const expected = JSON.parse(readFileSync(new URL('reference-validation.json', fixtureUrl), 'utf8'));
    const result = await extractIsocost({ readControl: async () => [{ ...control }], readRecords: async () => [...records].reverse() }, '2026-11-22T12:00:00.000Z');
    expect(() => assertIsocostModel(result.model)).not.toThrow();
    const assembled: unknown = result.model;
    assertIsocostModel(assembled);
    const chicago = assembled.destinations.find(destination => destination.name === 'Chicago')!;
    const winner = evaluateDestination(assembled, chicago, DEFAULT_SCENARIO).filter(route => route.feasible).sort((a, b) => a.total - b.total)[0];
    expect(winner.gatewayId).toBe(expected.chicago80000.gatewayId);
    expect(winner.total).toBeCloseTo(expected.chicago80000.total, 8);
    expect(winner.transitDays).toBe(expected.chicago80000.transitDays);
    expect(result.model.dense.land.filter(Boolean)).toHaveLength(expected.landCells);
    expect(result.model.export.sourcePayloadSha256).toBe(control.sourcePayloadSha256);
  });

  it('validates the version, provenance, export identity and complete fixed-grid contract', () => {
    expect(() => assertIsocostModel(fixture())).not.toThrow();
    const malformed: Array<(model: FoundryIsocostModel) => void> = [
      model => { model.provenance.kind = 'local-illustrative-model' as never; },
      model => { model.export.sourceRevision = 'isocost-1.0.0'; },
      model => { model.export.sourcePayloadSha256 = ''; },
      model => { model.export.releaseId = 'other-release'; },
      model => { model.sourceSnapshotId = 'unrelated-snapshot'; },
      model => { model.export.exportedAt = 'not-a-timestamp'; },
      model => { model.export.counts.isocostGridChunk = 119; },
      model => { model.grid.width = 199; },
      model => { model.gateways.reverse(); },
      model => { model.dense.land.pop(); },
      model => { model.dense.land[0] = 1 as never; },
      model => { model.dense.freight.pop(); },
      model => { model.dense.freight[0].pop(); },
      model => { model.dense.freight[0][0] = NaN; },
      model => { model.dense.transitDays[1][10] = Infinity; },
      model => { model.dense.inlandMiles[2][10] = -1; },
      model => { delete model.dense.freight[0][12]; },
      model => { delete model.dense.destinations[model.destinations[0].id]; },
      model => { model.dense.destinations.extra = { freight: [1, 2, 3], transitDays: [1, 2, 3], inlandMiles: [1, 2, 3] }; },
      model => { model.dense.destinations[model.destinations[0].id].freight.pop(); },
      model => { model.destinations[1].id = model.destinations[0].id; },
    ];
    for (const mutate of malformed) {
      const model = fixture(); mutate(model);
      expect(() => assertIsocostModel(model)).toThrow();
    }
  });

  it('uses exact destination records instead of reconstructing freight, distance or transit', () => {
    const model = fixture(), chicago = model.destinations.find(destination => destination.name === 'Chicago')!;
    const rows = evaluateDestination(model, chicago, DEFAULT_SCENARIO);
    expect(rows.map(row => row.freight)).toEqual([7777, 8888, 9999]);
    for (const row of rows) {
      expect(row).not.toHaveProperty('originFreight');
      expect(row).not.toHaveProperty('inlandFreight');
    }
    expect(rows.map(row => row.transitDays)).toEqual([12, 20, 25]);
    expect(rows.map(row => row.inlandMiles)).toEqual([17, 19, 23]);
    expect(rows[0].capital).toBeCloseTo(80000 * .12 * 12 / 365, 10);
    expect(rows[0].total).toBeCloseTo(7777 + 80000 * .12 * 12 / 365, 10);
    // Coefficients remain provenance documentation, never runtime v2 pricing inputs.
    model.gateways.forEach(gateway => { gateway.baseFreight = 500000; gateway.perMile = 999; gateway.baseDays = 100; });
    model.assumptions.distanceFactor = 25; model.assumptions.inlandMilesPerDay = 2;
    expect(evaluateDestination(model, chicago, DEFAULT_SCENARIO)).toEqual(rows);
    expect(() => evaluateDistance(model, model.gateways[0], 0, DEFAULT_SCENARIO)).toThrow('local pricing reconstruction');
  });

  it('uses the nearest exported Mercator cell for a map point and never falls back for a missing city', () => {
    const model = fixture();
    const point = { id: 'clicked-point', name: 'Grid sample', longitude: -97.32, latitude: 38.71 };
    const sample = nearestGridSample(model, point);
    expect(sample.index).toBe(sample.row * 200 + sample.column);
    expect(nearestGridSample(model, sample).index).toBe(sample.index);
    model.dense.freight[0][sample.index] = 1111;
    model.dense.transitDays[0][sample.index] = 9;
    model.dense.inlandMiles[0][sample.index] = 42;
    const routes = evaluateDestination(model, point, DEFAULT_SCENARIO);
    expect(routes).toEqual(getFoundryRouteOptions(model, sample.index, DEFAULT_SCENARIO));
    expect(routes[0]).toMatchObject({ freight: 1111, transitDays: 9, inlandMiles: 42 });
    const city = model.destinations[0]; delete model.dense.destinations[city.id];
    expect(() => evaluateDestination(model, city, DEFAULT_SCENARIO)).toThrow('missing destination');
  });

  it('only applies browser scenario capital, LA delay and deadline to the exported base inputs', () => {
    const model = fixture(), city = model.destinations[0];
    const before = evaluateDestination(model, city, DEFAULT_SCENARIO);
    const after = evaluateDestination(model, city, { ...DEFAULT_SCENARIO, laDelayDays: 7, maxDays: 18 });
    expect(after[0].freight).toBe(before[0].freight);
    expect(after[0].inlandMiles).toBe(before[0].inlandMiles);
    expect(after[0].transitDays).toBe(19);
    expect(after[0].capital - before[0].capital).toBeCloseTo(80000 * .12 * 7 / 365, 10);
    expect(after.every(row => !row.feasible)).toBe(true);
    expect(after.slice(1).map(row => row.transitDays)).toEqual([20, 25]);
    expect(evaluateDestination(model, city, { ...DEFAULT_SCENARIO, costBasis: 'freight', cargoValue: 400000 }).map(row => row.total)).toEqual([7777, 8888, 9999]);
  });

  it('builds contours and counts from exported grid inputs and preserves budget invariance', () => {
    const model = fixture();
    model.gateways.forEach(gateway => { gateway.baseFreight = 500000; gateway.baseDays = 100; });
    const high = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 5000 });
    const low = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 4500 });
    expect(high.stats).toEqual({ landCells: 12000, feasibleCells: 12000, affordableCells: 12000 });
    expect(low.stats).toEqual({ landCells: 12000, feasibleCells: 12000, affordableCells: 0 });
    expect(low.costBands).toBe(high.costBands);
    expect(low.gatewayRegions).toBe(high.gatewayRegions);
    expect(low.unavailable).toBe(high.unavailable);
    const chicago = model.destinations.find(destination => destination.name === 'Chicago')!;
    const band = high.costBands.features.find(feature => pointInGeometry(chicago.longitude, chicago.latitude, feature.geometry));
    expect(band?.properties).toEqual({ cost: 4500, upperCost: 5000 });
    const winner = high.gatewayRegions.features.find(feature => pointInGeometry(chicago.longitude, chicago.latitude, feature.geometry));
    expect(winner?.properties.gatewayId).toBe(model.gateways[1].id);
    expect(buildSurface(model, { ...DEFAULT_SCENARIO, maxDays: 26 }).stats.feasibleCells).toBe(0);
  });
});
