import { describe, expect, test } from 'vitest';
import polygonClipping from 'polygon-clipping';
import { readFile } from 'node:fs/promises';
import { buildSurface, cellBudgetFrontier, cellCategoryFrontier, cellFootprintRegions, pointInGeometry, type SurfaceResult } from '../apps/web/src/isocost/surface';
import { assertIsocostModel, COST_LEVELS, DEFAULT_SCENARIO, evaluateFoundryRoadGridRoute, isRoadGridModel, type IsocostModel, type RoadGridIsocostModel } from '../apps/web/src/isocost/model';
import { extractRoadGridIsocost } from '../tools/export-road-grid';
import { extractRoadGridIsocost as extractHighResolutionIsocost } from '../tools/export-road-grid-hires';

const grid = (width: number, height: number): IsocostModel['grid'] => ({ width, height, bounds: [0, 0, width, height], projection: 'mercator' });
const center = (g: IsocostModel['grid'], cell: number): [number, number] => {
  const [west, south, east, north] = g.bounds;
  const m = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const y = m(north) - (m(north) - m(south)) * (Math.floor(cell / g.width) + .5) / g.height;
  return [west + (east - west) * (cell % g.width + .5) / g.width, (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI];
};
function assertClassification(g: IsocostModel['grid'], labels: number[]) {
  const regions = cellFootprintRegions(g, labels);
  labels.forEach((label, cell) => {
    const [x, y] = center(g, cell);
    const containing = [...regions].filter(([, coordinates]) => pointInGeometry(x, y, { type: 'MultiPolygon', coordinates })).map(([category]) => category);
    expect(containing).toEqual(label < 0 ? [] : [label]);
  });
  for (const coordinates of regions.values()) for (const polygon of coordinates) for (const ring of polygon) {
    expect(ring.length).toBeGreaterThanOrEqual(5);
    expect(ring[0]).toEqual(ring.at(-1));
    expect(ring.flat().every(Number.isFinite)).toBe(true);
    for (let i = 0; i < ring.length - 1; i++) {
      // Every segment is an original cell edge: no diagonal smoothing shortcut.
      expect(ring[i][0] === ring[i + 1][0] || ring[i][1] === ring[i + 1][1]).toBe(true);
    }
  }
  return regions;
}

describe('exact road-grid cell regions', () => {
  test.each([[200, 120], [400, 240]])('merges a %i×%i grid into one rectangle without internal outlines', (width, height) => {
    const g = { ...grid(width, height), bounds: [-125, 24, -66, 50] as [number, number, number, number] };
    const result = cellFootprintRegions(g, new Int32Array(width * height).fill(2));
    expect(result.size).toBe(1); expect(result.get(2)).toHaveLength(1);
    expect(result.get(2)![0]).toHaveLength(1); expect(result.get(2)![0][0]).toHaveLength(5);
  });
  test('keeps isolated samples, exclusions, null holes and nested islands distinct', () => {
    const labels = [
      0, 0, 0, 0, 0, 0, 0,
      0, 1, 1, 1, 1, 1, 0,
      0, 1, -1, -1, -1, 1, 0,
      0, 1, -1, 0, -1, 1, 0,
      0, 1, -1, -1, -1, 1, 0,
      0, 1, 1, 1, 1, 1, 0,
      0, 0, 0, 0, 0, 0, 0,
    ];
    const result = assertClassification(grid(7, 7), labels);
    expect(result.get(0)).toHaveLength(2);
    expect(result.get(1)![0]).toHaveLength(2);
  });
  test('handles every 3×3 binary topology, including diagonal point contacts', () => {
    for (let bits = 0; bits < 512; bits++) assertClassification(grid(3, 3), Array.from({ length: 9 }, (_, cell) => (bits >> cell) & 1));
  });
  test('handles every 2×2 three-category boundary without overlaps at centers', () => {
    for (let value = 0; value < 81; value++) assertClassification(grid(2, 2), Array.from({ length: 4 }, (_, cell) => Math.floor(value / 3 ** cell) % 3));
  });
  test('coast clipping preserves cell classifications without painting outside land', () => {
    const g = grid(5, 5), labels = Array.from({ length: 25 }, (_, i) => (i * 7) % 3);
    const coast: polygonClipping.MultiPolygon = [[[[.1, .1], [4.9, .1], [4.9, 1.9], [2.6, 1.9], [2.6, 4.9], [.1, 4.9], [.1, .1]], [[.9, .9], [.9, 1.7], [1.7, 1.7], [1.7, .9], [.9, .9]]]];
    const raw = cellFootprintRegions(g, labels);
    const clipped = [...raw].map(([category, coordinates]) => ({ category, geometry: { type: 'MultiPolygon' as const, coordinates: polygonClipping.intersection(coordinates, coast) } }));
    labels.forEach((label, cell) => {
      const [x, y] = center(g, cell), insideLand = pointInGeometry(x, y, { type: 'MultiPolygon', coordinates: coast });
      expect(clipped.filter(region => pointInGeometry(x, y, region.geometry)).map(region => region.category)).toEqual(insideLand ? [label] : []);
    });
  });
  test('rejects a matrix that does not cover the declared grid', () => {
    expect(() => cellFootprintRegions(grid(2, 2), [0, 1, 2])).toThrow(/shape/);
  });
});

describe('known-sample budget frontiers', () => {
  test('does not outline an unknown hole, an outer perimeter, or an entirely over-budget field', () => {
    for (const known of [0, 1]) {
      const labels = new Int32Array(9).fill(known); labels[4] = -1;
      expect(cellBudgetFrontier(grid(3, 3), labels).features).toEqual([]);
    }
  });
  test('keeps real affordable/over-budget edges and stops them at unavailable samples', () => {
    const g = grid(4, 3);
    const whole = cellBudgetFrontier(g, [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]);
    expect(whole.features[0].geometry.coordinates).toHaveLength(1);
    expect(whole.features[0].geometry.coordinates[0].map(point => point[0])).toEqual([2, 2]);
    const broken = cellBudgetFrontier(g, [0, 0, 1, 1, 0, -1, 1, 1, 0, 0, 1, 1]);
    expect(broken.features[0].geometry.coordinates).toHaveLength(2);
    for (const line of broken.features[0].geometry.coordinates) expect(line.map(point => point[0])).toEqual([2, 2]);
    // Only the two known interfaces remain; neither edge of the missing center
    // sample is rendered as if it were a budget transition.
    const ys = broken.features[0].geometry.coordinates.flat().map(point => point[1]);
    expect(Math.max(...ys)).toBeCloseTo(3); expect(Math.min(...ys)).toBeCloseTo(0);
  });
  test('clips an actual budget edge to land without adding the clipping perimeter', () => {
    const coast = { type: 'Polygon' as const, coordinates: [[[.2, .2], [3.8, .2], [3.8, 2.8], [.2, 2.8], [.2, .2]]] };
    const result = cellBudgetFrontier(grid(4, 3), [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1], coast);
    const lines = result.features[0].geometry.coordinates;
    expect(lines).toHaveLength(1);
    expect(lines[0][0][0]).toBe(2); expect(lines[0][1][0]).toBe(2);
    expect(lines[0][0][1]).toBeCloseTo(2.8); expect(lines[0][1][1]).toBeCloseTo(.2);
  });
});

test('gateway borders separate all three winners without outlining unavailable holes', () => {
  const g = grid(3, 2);
  const full = cellCategoryFrontier(g, [0, 1, 2, 0, 1, 2]);
  const lines = full.features[0].geometry.coordinates;
  expect(lines).toHaveLength(2);
  expect(lines.map(line => line.map(point => point[0]))).toEqual([[1, 1], [2, 2]]);
  expect(cellCategoryFrontier(g, [0, -1, 2, 0, -1, 2]).features).toEqual([]);
  const high = { ...grid(400, 240), bounds: [-125, 24, -66, 50] as [number, number, number, number] };
  const labels = Int32Array.from({ length: 96000 }, (_, cell) => cell % 400 < 200 ? 0 : 2);
  expect(cellCategoryFrontier(high, labels).features[0].geometry.coordinates).toHaveLength(1);
});

let reference: RoadGridIsocostModel | undefined;
async function roadGridModel() {
  if (reference) return reference;
  const directory = 'tools/foundry-road-grid/fixtures/';
  const [records, control] = await Promise.all(['reference-records.json', 'reference-control.json'].map(file => readFile(directory + file, 'utf8').then(JSON.parse)));
  const { model } = await extractRoadGridIsocost({ readControl: async () => [control], readRecords: async () => records }, '2026-11-23T18:00:00.000Z');
  assertIsocostModel(model);
  if (!isRoadGridModel(model)) throw new Error('Reference fixture is not a road grid.');
  reference = model; return model;
}
let highResolutionReference: RoadGridIsocostModel | undefined;
async function highResolutionModel() {
  if (highResolutionReference) return highResolutionReference;
  const directory = 'tools/foundry-road-grid-hires/fixtures/';
  const [records, control] = await Promise.all(['reference-records.json', 'reference-control.json'].map(file => readFile(directory + file, 'utf8').then(JSON.parse)));
  const { model } = await extractHighResolutionIsocost({ readControl: async () => [control], readRecords: async () => records }, '2026-11-23T21:00:00.000Z');
  assertIsocostModel(model);
  if (!isRoadGridModel(model) || model.version !== 'isocost-4.3.0') throw new Error('High-resolution fixture is not an approved 4.3 road grid.');
  highResolutionReference = model; return model;
}
function containing<P>(layer: { features: Array<{ properties: P; geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: any } }> }) {
  const polygons = layer.features.flatMap(feature => (feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates).map((coordinates: number[][][]) => {
    const ys = coordinates[0].map(point => point[1]);
    return { property: feature.properties, coordinates, south: Math.min(...ys), north: Math.max(...ys) };
  }));
  // Each grid row shares a latitude. Independent scanline intersections check
  // every center without rescanning thousands of hole rings for each point.
  const rows = new Map<number, Array<{ left: number; right: number; property: P }>>();
  return ([x, y]: [number, number]): P[] => {
    let intervals = rows.get(y);
    if (!intervals) {
      intervals = [];
      for (const polygon of polygons) {
        if (y <= polygon.south || y >= polygon.north) continue;
        const crossings: number[] = [];
        for (const ring of polygon.coordinates) for (let index = 1; index < ring.length; index++) {
          const [ax, ay] = ring[index - 1], [bx, by] = ring[index];
          if ((ay > y) !== (by > y)) crossings.push(ax + (y - ay) * (bx - ax) / (by - ay));
        }
        crossings.sort((a, b) => a - b);
        expect(crossings.length % 2).toBe(0);
        for (let index = 0; index < crossings.length; index += 2) intervals.push({ left: crossings[index], right: crossings[index + 1], property: polygon.property });
      }
      rows.set(y, intervals);
    }
    return intervals.filter(interval => x > interval.left && x < interval.right).map(interval => interval.property);
  };
}
function assertCenters(model: RoadGridIsocostModel, result: SurfaceResult, scenario = DEFAULT_SCENARIO) {
  const bandAt = containing(result.costBands), gatewayAt = containing(result.gatewayRegions), noRoadAt = containing(result.noRoad!), deadlineAt = containing(result.unavailable), affordableAt = containing(result.budgetBoundary), aboveAt = containing(result.unaffordable);
  let land = 0, feasible = 0, routed = 0, affordable = 0;
  for (let cell = 0; cell < model.dense.land.length; cell++) {
    if (!model.dense.land[cell]) continue;
    land++;
    const options = model.gateways.map((_, index) => evaluateFoundryRoadGridRoute(model, index, cell, scenario)).filter(route => route !== null);
    const winner = options.filter(route => route.feasible).sort((a, b) => a.total - b.total)[0];
    const point = center(model.grid, cell);
    if (options.length) routed++;
    if (!winner) {
      expect(bandAt(point)).toEqual([]); expect(gatewayAt(point)).toEqual([]);
      expect(noRoadAt(point).length).toBe(options.length ? 0 : 1);
      expect(deadlineAt(point).length).toBe(options.length ? 1 : 0);
      expect(affordableAt(point)).toEqual([]); expect(aboveAt(point)).toEqual([]);
      continue;
    }
    feasible++;
    const bands = bandAt(point); expect(bands).toHaveLength(1);
    const expectedBand = [...COST_LEVELS].reverse().find(value => winner.total >= value)!;
    expect(bands[0].cost).toBe(expectedBand);
    expect(gatewayAt(point).map(row => row.gatewayId)).toEqual([winner.gatewayId]);
    expect(noRoadAt(point)).toEqual([]); expect(deadlineAt(point)).toEqual([]);
    const within = winner.total <= scenario.budget;
    if (within) affordable++;
    expect(affordableAt(point).length).toBe(within ? 1 : 0);
    expect(aboveAt(point).length).toBe(within ? 0 : 1);
  }
  expect(result.stats).toEqual({ landCells: land, routableCells: routed, noRoadCells: land - routed, feasibleCells: feasible, affordableCells: affordable });
}

describe('actual 400×240 road-source surface', () => {
  test.each([
    { sourceCode: 'CNSGH', cargoValue: 80000, maxDays: 45, budget: 5000, laDelayDays: 0 },
    { sourceCode: 'DEHAM', cargoValue: 300000, maxDays: 30, budget: 5500, laDelayDays: 7 },
    { sourceCode: 'BRSSZ', cargoValue: 80000, maxDays: 0, budget: 7000, laDelayDays: 0 },
  ])('matches every real land center for $sourceCode with a $budget budget and $maxDays-day limit', async ({ sourceCode, ...changes }) => {
    const model = await highResolutionModel();
    const originId = model.origins.find(origin => origin.sourceCode === sourceCode)!.id;
    const scenario = { ...DEFAULT_SCENARIO, ...changes, originId };
    const result = buildSurface(model, scenario);
    expect(result.stats.landCells).toBe(53946); expect(result.stats.routableCells).toBe(48060); expect(result.stats.noRoadCells).toBe(5886);
    assertCenters(model, result, scenario);
    expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity/);
  }, 60000);
  test('keeps real high-resolution geometry stable under budget changes and omits unknown-hole outlines', async () => {
    const model = await highResolutionModel();
    const high = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 20000 });
    const low = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 5000 });
    expect(low.costFieldKey).toBe(high.costFieldKey);
    expect(low.costBands).toBe(high.costBands); expect(low.gatewayRegions).toBe(high.gatewayRegions);
    expect(low.gatewayFrontier).toBe(high.gatewayFrontier); expect(low.noRoad).toBe(high.noRoad);
    expect(high.stats.affordableCells).toBe(48060); expect(high.budgetFrontier!.features).toHaveLength(0);
    expect(low.budgetFrontier!.features[0].geometry.coordinates.length).toBeGreaterThan(0);
  }, 20000);
});

describe('accepted road-source surface arithmetic', () => {
  test('agrees at every land center with independently evaluated unrounded costs, winner and masks', async () => {
    const model = await roadGridModel(), result = buildSurface(model, DEFAULT_SCENARIO);
    expect(result.stats.routableCells).toBe(11991); expect(result.stats.noRoadCells).toBe(1447);
    assertCenters(model, result);
    expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity/);
  }, 20000);
  test('budget changes reuse cost/winner geometry and separate all road failures from deadline failures', async () => {
    const model = await roadGridModel();
    const high = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 20000 });
    const low = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 0 });
    expect(low.costBands).toBe(high.costBands); expect(low.gatewayRegions).toBe(high.gatewayRegions);
    expect(low.costFieldKey).toBe(high.costFieldKey);
    expect(low.gatewayFrontier).toBe(high.gatewayFrontier);
    expect(low.noRoad).toBe(high.noRoad); expect(low.unavailable).toBe(high.unavailable);
    expect(low.stats.affordableCells).toBe(0); expect(low.budgetBoundary.features).toHaveLength(0);
    expect(low.unaffordable.features).toHaveLength(1);
    const alsoAllOver = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 1 });
    expect(alsoAllOver.unaffordable).toBe(low.unaffordable);
    expect(low.budgetFrontier!.features).toHaveLength(0);
    expect(high.stats.affordableCells).toBe(high.stats.feasibleCells);
    expect(high.budgetFrontier!.features).toHaveLength(0);
    const frontier = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 5000 });
    expect(frontier.budgetFrontier!.features[0].geometry.coordinates.length).toBeGreaterThan(0);
    expect(frontier.noRoad).toBe(high.noRoad); expect(frontier.costBands).toBe(high.costBands);
    const blocked = buildSurface(model, { ...DEFAULT_SCENARIO, maxDays: 0 });
    expect(blocked.costFieldKey).not.toBe(high.costFieldKey);
    expect(blocked.noRoad).toBe(high.noRoad);
    expect(blocked.costBands.features).toHaveLength(0); expect(blocked.gatewayRegions.features).toHaveLength(0);
    expect(blocked.stats.routableCells).toBe(11991); expect(blocked.stats.feasibleCells).toBe(0);
    expect(blocked.noRoad!.features.length).toBeGreaterThan(0); expect(blocked.unavailable.features.length).toBeGreaterThan(0);
    assertCenters(model, blocked, { ...DEFAULT_SCENARIO, maxDays: 0 });
  }, 20000);
  test('honors exact cost/budget/deadline ties and a sole resolved gateway without smoothing across its neighbors', async () => {
    // Synthetic edge-case source values stay in memory; the accepted fixture is
    // never edited and its production artifact is never promoted by a test.
    const model = structuredClone(await roadGridModel());
    const cell = model.dense.land.findIndex((land, index) => land && index % 200 > 80 && index % 200 < 120 && Math.floor(index / 200) > 40 && Math.floor(index / 200) < 70 && model.dense.status.every(row => row[index] === 'routed'));
    expect(cell).toBeGreaterThan(0);
    model.origins[0].baseFreight = [5000, 5000, 5000];
    for (let gateway = 0; gateway < 3; gateway++) for (const field of ['distanceMeters', 'durationSeconds', 'inlandMiles', 'inlandDays', 'inlandFreight'] as const) model.dense[field][gateway][cell] = 0;
    const scenario = { ...DEFAULT_SCENARIO, cargoValue: 0, budget: 5000, maxDays: 60 };
    const tied = buildSurface(model, scenario), point = center(model.grid, cell);
    expect(containing(tied.gatewayRegions)(point).map(p => p.gatewayId)).toEqual([model.gateways[0].id]);
    expect(containing(tied.costBands)(point)[0].cost).toBe(5000);
    expect(containing(tied.budgetBoundary)(point)).toHaveLength(1);
    const deadline = buildSurface(model, { ...scenario, maxDays: model.origins[0].baseTransitDays[0] });
    expect(containing(deadline.gatewayRegions)(point).map(p => p.gatewayId)).toEqual([model.gateways[0].id]);
    const sole = structuredClone(model);
    for (const gateway of [0, 2]) {
      sole.dense.status[gateway][cell] = 'no-route';
      for (const field of ['distanceMeters', 'durationSeconds', 'inlandMiles', 'inlandDays', 'inlandFreight'] as const) sole.dense[field][gateway][cell] = null;
      sole.roadGrid.statusCounts.routed--; sole.roadGrid.statusCounts['no-route']++;
    }
    const one = buildSurface(sole, scenario);
    expect(containing(one.gatewayRegions)(point).map(p => p.gatewayId)).toEqual([sole.gateways[1].id]);
    expect(containing(one.noRoad!)(point)).toEqual([]);
  });
});
