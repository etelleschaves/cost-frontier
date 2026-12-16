import { contours } from 'd3-contour';
import polygonClipping, { type MultiPolygon as ClipMultiPolygon } from 'polygon-clipping';
import type { FeatureCollection, MultiLineString, Position } from 'geojson';
import { assertIsocostModel, assertIsocostScenario, COST_LEVELS, evaluateDistance, evaluateFoundryGridRoute, evaluateFoundryRoadGridRoute, greatCircleMiles, isFoundryIsocostModel, isRoadGridModel, resolveOrigin, type IsocostGeometry, type IsocostModel, type IsocostScenario } from './model';
import { checkSailingEligibility, GATEWAY_CODE_BY_INDEX, GATEWAY_INDEX, SAILING_BUY_COST_LEVELS } from '../operations/frontier';
import { DRAYAGE_BASE_USD, LINEHAUL_USD_PER_MILE, type GatewayCode, type SailingSurfaceSpec, type WatershedSummary } from '../operations/types';

export interface SurfaceResult {
  /** Immutable snapshot + all scenario inputs except budget. */
  costFieldKey?: string;
  costBands: FeatureCollection<IsocostGeometry, { cost: number; upperCost?: number }>;
  gatewayRegions: FeatureCollection<IsocostGeometry, { gatewayId: string }>;
  /** Road grids: borders only between different known feasible gateways. */
  gatewayFrontier?: FeatureCollection<MultiLineString, Record<string, never>>;
  /** Affordable polygons; render their boundaries as lines. */
  budgetBoundary: FeatureCollection<IsocostGeometry, Record<string, never>>;
  /** r4: only shared affordable/over-budget edges, excluding unknown perimeters. */
  budgetFrontier?: FeatureCollection<MultiLineString, Record<string, never>>;
  unavailable: FeatureCollection<IsocostGeometry, Record<string, never>>;
  /** r4 only: no resolved routable sample, distinct from the delivery limit. */
  noRoad?: FeatureCollection<IsocostGeometry, Record<string, never>>;
  unaffordable: FeatureCollection<IsocostGeometry, Record<string, never>>;
  /** Fixed Mercator grid-center counts, not population or equal-area measurements. */
  stats: { landCells: number; feasibleCells: number; affordableCells: number; routableCells?: number; noRoadCells?: number };
  /** Present when calculated by buildSailingSurface (capacity-feasible next-container buy cost). */
  sailingStats?: WatershedSummary;
  /** High-contrast flipped-territory and spot-surge polygons vs baselineServices. */
  shockwaveRegions?: FeatureCollection<IsocostGeometry, { kind: 'gateway-flip' | 'spot-surge' }>;
  shockwaveFrontier?: FeatureCollection<MultiLineString, Record<string, never>>;
  /** Baseline (Before) gateway divide so After view shows where the border moved from. */
  baselineGatewayFrontier?: FeatureCollection<MultiLineString, Record<string, never>>;
}

interface Grid {
  land: boolean[];
  miles: number[][];
  coordinates: (x: number, y: number) => [number, number];
}
const gridCache = new WeakMap<IsocostModel, Grid>();
const surfaceCache = new WeakMap<IsocostModel, { key: string; field: Field }>();
type Field = {
  costs: number[][]; ranges: [number, number][]; feasibleByGateway: ClipMultiPolygon[];
  feasible: ClipMultiPolygon; costBands: SurfaceResult['costBands']; gatewayRegions: SurfaceResult['gatewayRegions'];
  unavailable: SurfaceResult['unavailable']; cheapest: number[]; landCells: number; feasibleCells: number;
};

const mercatorY = (latitude: number): number => Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360));
const inverseY = (y: number): number => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;

function insideRing(x: number, y: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Planar geographic containment; does not depend on GeoJSON ring winding. */
export function pointInGeometry(longitude: number, latitude: number, geometry: IsocostGeometry): boolean {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some(polygon => insideRing(longitude, latitude, polygon[0]) && !polygon.slice(1).some(hole => insideRing(longitude, latitude, hole)));
}

function getGrid(model: IsocostModel): Grid {
  const existing = gridCache.get(model); if (existing) return existing;
  assertIsocostModel(model);
  const { width, height, bounds: [west, south, east, north] } = model.grid;
  const top = mercatorY(north), bottom = mercatorY(south);
  const coordinates = (x: number, y: number): [number, number] => [west + (east - west) * x / width, inverseY(top - (top - bottom) * y / height)];
  if (isFoundryIsocostModel(model)) {
    const grid = { land: model.dense.land, miles: [], coordinates };
    gridCache.set(model, grid);
    return grid;
  }
  const land: boolean[] = [], miles = model.gateways.map(() => [] as number[]);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [longitude, latitude] = coordinates(x + 0.5, y + 0.5);
    land.push(pointInGeometry(longitude, latitude, model.mainlandGeometry));
    model.gateways.forEach((gateway, index) => miles[index].push(greatCircleMiles({ longitude, latitude }, gateway) * model.assumptions.distanceFactor));
  }
  const grid = { land, miles, coordinates }; gridCache.set(model, grid); return grid;
}

/** Exact cell footprints. Flood-fill and boundary tracing visit each cell/edge
 * once; internal same-category edges never reach the renderer. Negative labels
 * are excluded. No monetary values or artificial fill values enter geometry. */
export function cellFootprintRegions(grid: IsocostModel['grid'], categories: ArrayLike<number>): Map<number, ClipMultiPolygon> {
  const { width, height, bounds: [west, south, east, north] } = grid;
  if (categories.length !== width * height) throw new Error('Cell categories do not match the grid shape.');
  const visited = new Uint8Array(categories.length), output = new Map<number, ClipMultiPolygon>();
  const stride = width + 1, top = mercatorY(north), bottom = mercatorY(south);
  const geographic = ([x, y]: number[]): [number, number] => [west + (east - west) * x / width, inverseY(top - (top - bottom) * y / height)];
  type Edge = { start: number; end: number; direction: number };
  const area = (ring: number[][]) => ring.slice(0, -1).reduce((sum, point, i) => sum + point[0] * ring[i + 1][1] - ring[i + 1][0] * point[1], 0) / 2;
  for (let seed = 0; seed < categories.length; seed++) {
    if (visited[seed]) continue;
    const label = categories[seed]; visited[seed] = 1;
    if (label < 0) continue;
    const pending = [seed], edges: Edge[] = [], outgoing = new Map<number, number[]>();
    const addEdge = (start: number, end: number, direction: number) => {
      const indices = outgoing.get(start) ?? []; indices.push(edges.length); outgoing.set(start, indices);
      edges.push({ start, end, direction });
    };
    while (pending.length) {
      const cell = pending.pop()!, x = cell % width, y = Math.floor(cell / width), vertex = y * stride + x;
      const neighbors = [y > 0 ? cell - width : -1, x < width - 1 ? cell + 1 : -1, y < height - 1 ? cell + width : -1, x > 0 ? cell - 1 : -1];
      const boundary = [[vertex, vertex + 1], [vertex + 1, vertex + stride + 1], [vertex + stride + 1, vertex + stride], [vertex + stride, vertex]];
      for (let direction = 0; direction < 4; direction++) {
        const neighbor = neighbors[direction];
        if (neighbor >= 0 && categories[neighbor] === label) {
          if (!visited[neighbor]) { visited[neighbor] = 1; pending.push(neighbor); }
        } else addEdge(boundary[direction][0], boundary[direction][1], direction);
      }
    }
    const used = new Uint8Array(edges.length), rings: number[][][] = [];
    for (let first = 0; first < edges.length; first++) {
      if (used[first]) continue;
      const ring: number[][] = [], start = edges[first].start;
      let index = first;
      for (let steps = 0; steps <= edges.length; steps++) {
        const edge = edges[index];
        if (used[index]) throw new Error('Road-grid boundary is not closed.');
        used[index] = 1; ring.push([edge.start % stride, Math.floor(edge.start / stride)]);
        if (edge.end === start) break;
        const choices = (outgoing.get(edge.end) ?? []).filter(candidate => !used[candidate]);
        // Keep the component on the right at diagonal point contacts. This
        // splits touching rings without crossing or a bow-tie polygon.
        const priority = [1, 0, 3, 2];
        choices.sort((a, b) => priority.indexOf((edges[a].direction - edge.direction + 4) % 4) - priority.indexOf((edges[b].direction - edge.direction + 4) % 4));
        if (!choices.length) throw new Error('Road-grid boundary has a gap.');
        index = choices[0];
      }
      const corners = ring.filter((point, i) => {
        const previous = ring[(i + ring.length - 1) % ring.length], next = ring[(i + 1) % ring.length];
        return (point[0] - previous[0]) * (next[1] - point[1]) !== (point[1] - previous[1]) * (next[0] - point[0]);
      });
      if (corners.length >= 4) rings.push([...corners, corners[0]]);
    }
    const outers = rings.filter(ring => area(ring) > 0), holes = rings.filter(ring => area(ring) < 0);
    const polygons = outers.map(outer => [outer]);
    for (const hole of holes) {
      const [a, b] = hole, dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
      const point = [(a[0] + b[0]) / 2 + dy / length * .01, (a[1] + b[1]) / 2 - dx / length * .01];
      const owner = outers.length === 1 ? 0 : outers.findIndex(outer => insideRing(point[0], point[1], outer));
      if (owner < 0) throw new Error('Road-grid hole has no containing boundary.');
      polygons[owner].push(hole);
    }
    const result = output.get(label) ?? [];
    for (const polygon of polygons) result.push(polygon.map(ring => [...ring].reverse().map(geographic)));
    output.set(label, result);
  }
  return output;
}

/** Category borders need known feasible values on both sides. Merge straight
 * shared edges before clipping to land; never outline missing samples or coast.
 * Negative labels are unavailable; zero is a valid category. */
export function cellCategoryFrontier(grid: IsocostModel['grid'], labels: ArrayLike<number>, mainland?: IsocostGeometry): NonNullable<SurfaceResult['budgetFrontier']> {
  const { width, height, bounds: [west, south, east, north] } = grid;
  if (labels.length !== width * height) throw new Error('Boundary categories do not match the grid shape.');
  const top = mercatorY(north), bottom = mercatorY(south);
  const geographic = (x: number, y: number): [number, number] => [west + (east - west) * x / width, inverseY(top - (top - bottom) * y / height)];
  const coordinates: number[][][] = [];
  const rings = mainland ? (mainland.type === 'Polygon' ? [mainland.coordinates] : mainland.coordinates).flat() : [];
  const add = (a: [number, number], b: [number, number]) => {
    if (!mainland) { coordinates.push([a, b]); return; }
    const dx = b[0] - a[0], dy = b[1] - a[1], cuts = [0, 1];
    // Split at actual coast/hole intersections, then keep only land intervals.
    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
      const c = ring[i - 1], d = ring[i], ex = d[0] - c[0], ey = d[1] - c[1];
      const cx = c[0] - a[0], cy = c[1] - a[1], denominator = dx * ey - dy * ex;
      if (Math.abs(denominator) < 1e-12) {
        if (Math.abs(cx * dy - cy * dx) < 1e-12) for (const point of [c, d]) {
          const t = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy);
          if (t > 0 && t < 1) cuts.push(t);
        }
        continue;
      }
      const t = (cx * ey - cy * ex) / denominator, u = (cx * dy - cy * dx) / denominator;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    }
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      const start = cuts[i - 1], end = cuts[i]; if (end - start < 1e-10) continue;
      const middle = (start + end) / 2;
      if (pointInGeometry(a[0] + dx * middle, a[1] + dy * middle, mainland)) coordinates.push([[a[0] + dx * start, a[1] + dy * start], [a[0] + dx * end, a[1] + dy * end]]);
    }
  };
  const opposite = (a: number, b: number) => labels[a] >= 0 && labels[b] >= 0 && labels[a] !== labels[b];
  for (let x = 1; x < width; x++) {
    let start = -1;
    for (let y = 0; y <= height; y++) {
      const boundary = y < height && opposite(y * width + x - 1, y * width + x);
      if (boundary && start < 0) start = y;
      if (!boundary && start >= 0) { add(geographic(x, start), geographic(x, y)); start = -1; }
    }
  }
  for (let y = 1; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const boundary = x < width && opposite((y - 1) * width + x, y * width + x);
      if (boundary && start < 0) start = x;
      if (!boundary && start >= 0) { add(geographic(start, y), geographic(x, y)); start = -1; }
    }
  }
  return { type: 'FeatureCollection', features: coordinates.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates } }] : [] };
}

/** Budget labels are 0 (affordable), 1 (over budget), and -1 (unavailable). */
export const cellBudgetFrontier = cellCategoryFrontier;

const intersection = (a: ClipMultiPolygon, b: ClipMultiPolygon): ClipMultiPolygon => a.length && b.length ? polygonClipping.intersection(a, b) : [];
const difference = (a: ClipMultiPolygon, b: ClipMultiPolygon): ClipMultiPolygon => a.length && b.length ? polygonClipping.difference(a, b) : a;
const union = (polygons: ClipMultiPolygon[]): ClipMultiPolygon => {
  const nonempty = polygons.filter(p => p.length); return nonempty.length ? polygonClipping.union(nonempty[0], ...nonempty.slice(1)) : [];
};
function collection<P>(geometry: ClipMultiPolygon, properties: P): FeatureCollection<IsocostGeometry, P> {
  return { type: 'FeatureCollection', features: geometry.length ? [{ type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates: geometry } }] : [] };
}

function contour(model: IsocostModel, values: number[], threshold: number): ClipMultiPolygon {
  const grid = getGrid(model);
  const geometry = contours().size([model.grid.width, model.grid.height]).smooth(true).contour(values, threshold);
  const geographic = geometry.coordinates.map(polygon => polygon.map(ring => ring.map(([x, y]) => grid.coordinates(x, y))));
  return intersection(geographic, model.mainlandGeometry.coordinates as ClipMultiPolygon);
}

/** Each gateway cost is finite even offshore; availability is separate geometry. */
function affordableAt(model: IsocostModel, field: Pick<Field, 'costs' | 'ranges' | 'feasibleByGateway'>, budget: number): ClipMultiPolygon {
  return union(field.costs.map((values, index) => {
    const eligible = field.feasibleByGateway[index];
    if (!eligible.length || budget < field.ranges[index][0]) return [];
    if (budget >= field.ranges[index][1]) return eligible;
    return difference(eligible, contour(model, values, budget));
  }));
}

function buildField(model: IsocostModel, scenario: IsocostScenario): Field {
  const grid = getGrid(model), size = grid.land.length;
  const costs: number[][] = [], ranges: [number, number][] = [], feasibleByGateway: ClipMultiPolygon[] = [];
  const cheapest = Array<number>(size).fill(Infinity);
  for (const [index, gateway] of model.gateways.entries()) {
    const values: number[] = [], slack: number[] = [];
    let min = Infinity, max = -Infinity, minSlack = Infinity, maxSlack = -Infinity;
    for (let cell = 0; cell < size; cell++) {
      const route = isFoundryIsocostModel(model)
        ? evaluateFoundryGridRoute(model, index, cell, scenario)
        : evaluateDistance(model, gateway, grid.miles[index][cell], scenario);
      values.push(route.total); min = Math.min(min, route.total); max = Math.max(max, route.total);
      const remaining = scenario.maxDays - route.transitDays;
      slack.push(remaining); minSlack = Math.min(minSlack, remaining); maxSlack = Math.max(maxSlack, remaining);
      if (route.feasible) cheapest[cell] = Math.min(cheapest[cell], route.total);
    }
    costs.push(values); ranges.push([min, max]);
    feasibleByGateway.push(maxSlack < 0 ? [] : minSlack >= 0 ? model.mainlandGeometry.coordinates as ClipMultiPolygon : contour(model, slack, 0));
  }
  const feasible = union(feasibleByGateway);
  const gatewayRegions: SurfaceResult['gatewayRegions'] = { type: 'FeatureCollection', features: [] };
  // Pairwise cost comparisons have finite values everywhere. Filter the competitor
  // by its own deadline before removing its cheaper region. No cost sentinel.
  const comparisons = new Map<string, ClipMultiPolygon>();
  for (let i = 0; i < model.gateways.length; i++) for (let j = i + 1; j < model.gateways.length; j++) {
    if (feasibleByGateway[i].length && feasibleByGateway[j].length) comparisons.set(`${i}:${j}`, contour(model, costs[j].map((cost, cell) => cost - costs[i][cell]), 0));
  }
  for (let i = 0; i < model.gateways.length; i++) {
    let region = feasibleByGateway[i];
    for (let j = 0; j < model.gateways.length && region.length; j++) {
      if (i === j || !feasibleByGateway[j].length) continue;
      const firstWins = comparisons.get(`${Math.min(i, j)}:${Math.max(i, j)}`)!;
      const competitorWins = j < i ? firstWins : difference(model.mainlandGeometry.coordinates as ClipMultiPolygon, firstWins);
      region = difference(region, intersection(feasibleByGateway[j], competitorWins));
    }
    gatewayRegions.features.push(...collection(region, { gatewayId: model.gateways[i].id }).features);
  }
  const partial = { costs, ranges, feasibleByGateway };
  const costBands: SurfaceResult['costBands'] = { type: 'FeatureCollection', features: [] };
  // Min over feasible routes <= k is the union of feasible route sublevel sets.
  // Differences of these sets produce disjoint bands without filling no-service land.
  let previous: ClipMultiPolygon = [];
  for (let i = 0; i < COST_LEVELS.length; i++) {
    const upperCost = COST_LEVELS[i + 1];
    const next = upperCost === undefined ? feasible : affordableAt(model, partial, upperCost);
    const band = difference(next, previous);
    costBands.features.push(...collection(band, { cost: COST_LEVELS[i], ...(upperCost === undefined ? {} : { upperCost }) }).features);
    previous = next;
  }
  let landCells = 0, feasibleCells = 0;
  for (let cell = 0; cell < size; cell++) if (grid.land[cell]) { landCells++; if (Number.isFinite(cheapest[cell])) feasibleCells++; }
  return { costs, ranges, feasibleByGateway, feasible, costBands, gatewayRegions, cheapest, landCells, feasibleCells,
    unavailable: collection(difference(model.mainlandGeometry.coordinates as ClipMultiPolygon, feasible), {}) };
}

interface RoadGridField {
  cheapest: (number | null)[];
  costBands: SurfaceResult['costBands']; gatewayRegions: SurfaceResult['gatewayRegions'];
  gatewayFrontier: NonNullable<SurfaceResult['gatewayFrontier']>;
  unavailable: SurfaceResult['unavailable']; noRoad: NonNullable<SurfaceResult['noRoad']>;
  feasibleFootprint: SurfaceResult['budgetBoundary'];
  overBudgetFootprint?: SurfaceResult['unaffordable'];
  landCells: number; routableCells: number; feasibleCells: number;
}
const roadGridFieldCache = new WeakMap<IsocostModel, { key: string; field: RoadGridField }>();
// Availability of a road sample belongs to the immutable source, not to cargo,
// origin, budget or delivery assumptions. Keep its costly coast clip once.
const noRoadGeometryCache = new WeakMap<IsocostModel, NonNullable<SurfaceResult['noRoad']>>();

function clippedCellRegions(model: IsocostModel, labels: ArrayLike<number>): Map<number, ClipMultiPolygon> {
  const regions = cellFootprintRegions(model.grid, labels);
  for (const [label, polygons] of regions) regions.set(label, intersection(polygons, model.mainlandGeometry.coordinates as ClipMultiPolygon));
  return regions;
}

function buildRoadGridField(model: IsocostModel, scenario: IsocostScenario): RoadGridField {
  if (!isRoadGridModel(model)) throw new Error('Road-grid fields require a road-grid snapshot.');
  const grid = getGrid(model), size = grid.land.length;
  const bandLabels = new Int32Array(size).fill(-1), gatewayLabels = new Int32Array(size).fill(-1);
  // 0 = no routable sample; 1 = routed but outside the delivery limit. Offshore
  // cell footprints are clipped to the coast, marking unsampled coastal fringe
  // without inventing offshore route values.
  const unavailableLabels = new Int32Array(size);
  const cheapest: (number | null)[] = Array(size).fill(null);
  let landCells = 0, routableCells = 0, feasibleCells = 0;
  for (let cell = 0; cell < size; cell++) {
    if (!grid.land[cell]) continue;
    landCells++;
    let hasRoad = false, winner = -1, best: number | null = null;
    for (let index = 0; index < model.gateways.length; index++) {
      const route = evaluateFoundryRoadGridRoute(model, index, cell, scenario);
      if (!route) continue;
      hasRoad = true;
      // Strict comparison preserves gateway order for exact, unrounded ties.
      if (route.feasible && (best === null || route.total < best)) { best = route.total; winner = index; }
    }
    if (hasRoad) routableCells++;
    if (best === null) { unavailableLabels[cell] = hasRoad ? 1 : 0; continue; }
    feasibleCells++; cheapest[cell] = best; gatewayLabels[cell] = winner; unavailableLabels[cell] = -1;
    let band = 0;
    while (band + 1 < COST_LEVELS.length && best >= COST_LEVELS[band + 1]) band++;
    bandLabels[cell] = band;
  }
  const costBands: SurfaceResult['costBands'] = { type: 'FeatureCollection', features: [] };
  for (const [band, polygons] of clippedCellRegions(model, bandLabels)) {
    const upperCost = COST_LEVELS[band + 1];
    costBands.features.push(...collection(polygons, { cost: COST_LEVELS[band], ...(upperCost === undefined ? {} : { upperCost }) }).features);
  }
  const gatewayRegions: SurfaceResult['gatewayRegions'] = { type: 'FeatureCollection', features: [] };
  for (const [gateway, polygons] of clippedCellRegions(model, gatewayLabels)) gatewayRegions.features.push(...collection(polygons, { gatewayId: model.gateways[gateway].id }).features);
  let noRoad = noRoadGeometryCache.get(model);
  if (!noRoad) {
    const labels = Int32Array.from(unavailableLabels, value => value === 0 ? 0 : -1);
    noRoad = collection(clippedCellRegions(model, labels).get(0) ?? [], {});
    noRoadGeometryCache.set(model, noRoad);
  }
  const deadline = feasibleCells < routableCells ? clippedCellRegions(model, Int32Array.from(unavailableLabels, value => value === 1 ? 1 : -1)).get(1) ?? [] : [];
  // The disjoint cost bands already partition the exact feasible footprint.
  // Reuse those polygons instead of running another union/coast intersection.
  const feasibleFootprint: SurfaceResult['budgetBoundary'] = { type: 'FeatureCollection', features: costBands.features.map(feature => ({ type: 'Feature', properties: {}, geometry: feature.geometry })) };
  return { cheapest, costBands, gatewayRegions, gatewayFrontier: cellCategoryFrontier(model.grid, gatewayLabels, model.mainlandGeometry), noRoad, unavailable: collection(deadline, {}), feasibleFootprint, landCells, routableCells, feasibleCells };
}

function buildRoadGridSurface(model: IsocostModel, scenario: IsocostScenario): SurfaceResult {
  const { budget, ...costInputs } = scenario, key = JSON.stringify(costInputs);
  const cached = roadGridFieldCache.get(model);
  const field = cached?.key === key ? cached.field : buildRoadGridField(model, scenario);
  if (cached?.key !== key) roadGridFieldCache.set(model, { key, field });
  const labels = new Int32Array(field.cheapest.length).fill(-1);
  let affordableCells = 0;
  for (let cell = 0; cell < labels.length; cell++) {
    const cost = field.cheapest[cell];
    if (cost === null) continue;
    labels[cell] = cost <= budget ? 0 : 1;
    if (labels[cell] === 0) affordableCells++;
  }
  const allAffordable = affordableCells === field.feasibleCells, noneAffordable = affordableCells === 0;
  const masks = allAffordable || noneAffordable ? null : clippedCellRegions(model, labels);
  if (noneAffordable && !field.overBudgetFootprint) {
    // Unlike the non-rendered affordable polygons, the translucent fade must
    // stay unified so internal cost-band antialiasing cannot create seams.
    field.overBudgetFootprint = collection(field.feasibleCells ? clippedCellRegions(model, labels).get(1) ?? [] : [], {});
  }
  return {
    costFieldKey: JSON.stringify([model.version, model.sourceReleaseId, model.sourceSnapshotId, model.export?.sourcePayloadSha256 ?? null, key]),
    costBands: field.costBands, gatewayRegions: field.gatewayRegions, gatewayFrontier: field.gatewayFrontier,
    budgetBoundary: allAffordable ? field.feasibleFootprint : collection(masks?.get(0) ?? [], {}),
    unaffordable: noneAffordable ? field.overBudgetFootprint! : collection(masks?.get(1) ?? [], {}),
    budgetFrontier: masks ? cellBudgetFrontier(model.grid, labels, model.mainlandGeometry) : { type: 'FeatureCollection', features: [] },
    noRoad: field.noRoad, unavailable: field.unavailable,
    stats: { landCells: field.landCells, routableCells: field.routableCells, noRoadCells: field.landCells - field.routableCells, feasibleCells: field.feasibleCells, affordableCells },
  };
}

/** Pure, viewport-independent and worker-safe. Budget never changes the cost field. */
export function buildSurface(model: IsocostModel, scenario: IsocostScenario): SurfaceResult {
  assertIsocostScenario(scenario);
  resolveOrigin(model, scenario);
  if (isRoadGridModel(model)) return buildRoadGridSurface(model, scenario);
  const { budget, ...costInputs } = scenario;
  const key = JSON.stringify(costInputs);
  const cached = surfaceCache.get(model);
  const field = cached?.key === key ? cached.field : buildField(model, scenario);
  if (cached?.key !== key) surfaceCache.set(model, { key, field });
  const affordable = affordableAt(model, field, budget), grid = getGrid(model);
  let affordableCells = 0;
  for (let cell = 0; cell < grid.land.length; cell++) if (grid.land[cell] && field.cheapest[cell] <= budget) affordableCells++;
  return {
    costBands: field.costBands, gatewayRegions: field.gatewayRegions,
    budgetBoundary: collection(affordable, {}), unavailable: field.unavailable,
    unaffordable: collection(difference(field.feasible, affordable), {}),
    stats: { landCells: field.landCells, feasibleCells: field.feasibleCells, affordableCells },
  };
}

interface SailingField {
  cheapest: (number | null)[];
  costBands: SurfaceResult['costBands'];
  gatewayRegions: SurfaceResult['gatewayRegions'];
  gatewayFrontier: NonNullable<SurfaceResult['gatewayFrontier']>;
  shockwaveRegions: NonNullable<SurfaceResult['shockwaveRegions']>;
  shockwaveFrontier: NonNullable<SurfaceResult['shockwaveFrontier']>;
  baselineGatewayFrontier: NonNullable<SurfaceResult['baselineGatewayFrontier']>;
  unavailable: SurfaceResult['unavailable'];
  noRoad: NonNullable<SurfaceResult['noRoad']>;
  feasibleFootprint: SurfaceResult['budgetBoundary'];
  overBudgetFootprint?: SurfaceResult['unaffordable'];
  landCells: number;
  routableCells: number;
  feasibleCells: number;
  sailingStats: WatershedSummary;
}
const sailingFieldCache = new WeakMap<IsocostModel, { key: string; field: SailingField }>();

/** Sailing-aware capacity-feasible next-container buy-cost surface:
 *  C_next(x) = min_{s eligible & arrival <= deadline} [ C_ocean(s) + drayage[port_s] + 2.10 * inlandMiles(port_s, x) ]
 *  Never reads legacy inlandFreight. */
export function buildSailingSurface(model: IsocostModel, spec: SailingSurfaceSpec): SurfaceResult {
  if (!isRoadGridModel(model)) throw new Error('Sailing-aware surfaces require the 400x240 road-grid snapshot.');
  const serializeServices = (list: SailingSurfaceSpec['services']) =>
    list.map(s => [
      s.serviceId,
      s.gatewayPort,
      s.serviceType,
      s.status,
      s.oceanBuyRatePerFeu,
      s.cargoAvailableDay,
      s.bookingCutoffDay,
      s.totalCapacityFeu,
      s.allocatedFeu,
      s.expiresAtIso,
    ]);
  const fieldKey = JSON.stringify({
    revisionTag: spec.revisionTag,
    asOfDay: spec.asOfDay,
    asOfIso: spec.asOfIso,
    deadlineDay: spec.deadlineDay,
    services: serializeServices(spec.services),
    baselineServices: spec.baselineServices ? serializeServices(spec.baselineServices) : null,
  });
  const cached = sailingFieldCache.get(model);
  let field: SailingField;
  if (cached?.key === fieldKey) {
    field = cached.field;
  } else {
    const grid = getGrid(model);
    const size = grid.land.length;
    const bandLabels = new Int32Array(size).fill(-1);
    const gatewayLabels = new Int32Array(size).fill(-1);
    const baselineGatewayLabels = spec.baselineServices ? new Int32Array(size).fill(-1) : null;
    const shockwaveLabels = new Int32Array(size).fill(-1);
    const unavailableLabels = new Int32Array(size);
    const cheapest: (number | null)[] = Array(size).fill(null);

    const prepareEligible = (list: SailingSurfaceSpec['services']) =>
      list
        .filter(service => checkSailingEligibility(service, spec.asOfDay, spec.asOfIso).eligible)
        .map(service => ({
          service,
          gatewayIndex: GATEWAY_INDEX[service.gatewayPort],
          oceanPlusDray: service.oceanBuyRatePerFeu + DRAYAGE_BASE_USD[service.gatewayPort],
        }))
        .filter(item => item.gatewayIndex !== undefined);

    const eligibleSailings = prepareEligible(spec.services);
    const baselineEligible = spec.baselineServices ? prepareEligible(spec.baselineServices) : null;

    const gatewayCells: Record<GatewayCode, number> = { USLAX: 0, USSAV: 0, USNYC: 0 };
    const serviceCells: Record<string, number> = {};
    let landCells = 0;
    let routableCells = 0;
    let feasibleCells = 0;
    let flippedGatewayCells = 0;
    let laToEastCells = 0;
    let savToNycCells = 0;
    let spotSurgeCells = 0;
    let spotMinDeltaUsd = Number.POSITIVE_INFINITY;
    let spotMaxDeltaUsd = 0;

    const milesMatrix = model.dense.inlandMiles;
    const daysMatrix = model.dense.inlandDays;
    const statusMatrix = model.dense.status;

    for (let cell = 0; cell < size; cell++) {
      if (!grid.land[cell]) continue;
      landCells++;
      const hasRoad =
        statusMatrix[0][cell] === 'routed' ||
        statusMatrix[1][cell] === 'routed' ||
        statusMatrix[2][cell] === 'routed';
      if (hasRoad) routableCells++;

      let bestCost: number | null = null;
      let winnerGateway = -1;
      let winnerServiceId = '';
      let winnerIsSpot = false;

      for (let i = 0; i < eligibleSailings.length; i++) {
        const entry = eligibleSailings[i];
        const g = entry.gatewayIndex;
        if (statusMatrix[g][cell] !== 'routed') continue;
        const miles = milesMatrix[g][cell];
        const days = daysMatrix[g][cell];
        if (miles === null || days === null) continue;
        if (entry.service.cargoAvailableDay + days > spec.deadlineDay) continue;
        const cost = entry.oceanPlusDray + LINEHAUL_USD_PER_MILE * miles;
        if (bestCost === null || cost < bestCost) {
          bestCost = cost;
          winnerGateway = g;
          winnerServiceId = entry.service.serviceId;
          winnerIsSpot = entry.service.serviceType === 'SPOT_OFFER';
        }
      }

      if (bestCost === null) {
        unavailableLabels[cell] = hasRoad ? 1 : 0;
        continue;
      }
      feasibleCells++;
      cheapest[cell] = bestCost;
      gatewayLabels[cell] = winnerGateway;
      unavailableLabels[cell] = -1;
      gatewayCells[GATEWAY_CODE_BY_INDEX[winnerGateway]]++;
      serviceCells[winnerServiceId] = (serviceCells[winnerServiceId] ?? 0) + 1;

      if (baselineEligible) {
        let baseBestCost: number | null = null;
        let baseGateway = -1;
        let baseIsSpot = false;
        for (let i = 0; i < baselineEligible.length; i++) {
          const entry = baselineEligible[i];
          const g = entry.gatewayIndex;
          if (statusMatrix[g][cell] !== 'routed') continue;
          const miles = milesMatrix[g][cell];
          const days = daysMatrix[g][cell];
          if (miles === null || days === null) continue;
          if (entry.service.cargoAvailableDay + days > spec.deadlineDay) continue;
          const cost = entry.oceanPlusDray + LINEHAUL_USD_PER_MILE * miles;
          if (baseBestCost === null || cost < baseBestCost) {
            baseBestCost = cost;
            baseGateway = g;
            baseIsSpot = entry.service.serviceType === 'SPOT_OFFER';
          }
        }
        if (baselineGatewayLabels && baseGateway >= 0) {
          baselineGatewayLabels[cell] = baseGateway;
        }
        if (baseGateway >= 0 && baseGateway !== winnerGateway) {
          shockwaveLabels[cell] = 0;
          flippedGatewayCells++;
          if (GATEWAY_CODE_BY_INDEX[baseGateway] === 'USLAX' && GATEWAY_CODE_BY_INDEX[winnerGateway] !== 'USLAX') {
            laToEastCells++;
          } else if (GATEWAY_CODE_BY_INDEX[baseGateway] === 'USSAV' && GATEWAY_CODE_BY_INDEX[winnerGateway] === 'USNYC') {
            savToNycCells++;
          }
        } else if (baseGateway === winnerGateway && !baseIsSpot && winnerIsSpot && baseBestCost !== null && bestCost > baseBestCost + 1) {
          shockwaveLabels[cell] = 1;
          spotSurgeCells++;
          const delta = Math.round(bestCost - baseBestCost);
          if (delta < spotMinDeltaUsd) spotMinDeltaUsd = delta;
          if (delta > spotMaxDeltaUsd) spotMaxDeltaUsd = delta;
        }
      }

      let band = 0;
      while (band + 1 < SAILING_BUY_COST_LEVELS.length && bestCost >= SAILING_BUY_COST_LEVELS[band + 1]) band++;
      bandLabels[cell] = band;
    }

    // Visual nearest-neighbor infill for unrouted mainland wilderness cells (mountains/deserts)
    // so the rendered Buy Cost heatmap & shockwave frontiers are silky-continuous with zero white static.
    // Exact sailingStats & routed-cell counts computed above remain 100% untouched.
    const visualBandLabels = Int32Array.from(bandLabels);
    const visualGatewayLabels = Int32Array.from(gatewayLabels);
    const visualShockwaveLabels = Int32Array.from(shockwaveLabels);
    const visualBaselineGatewayLabels = baselineGatewayLabels ? Int32Array.from(baselineGatewayLabels) : null;
    const gridW = model.grid.width;
    const gridH = model.grid.height;
    const fillUnroutedLand = (labels: Int32Array, maxLabel: number, maxPasses = 14) => {
      const counts = new Int32Array(maxLabel + 1);
      const next = new Int32Array(labels.length);
      for (let pass = 0; pass < maxPasses; pass++) {
        next.set(labels);
        let changed = 0;
        for (let row = 0; row < gridH; row++) {
          const rowOff = row * gridW;
          for (let col = 0; col < gridW; col++) {
            const idx = rowOff + col;
            if (!grid.land[idx] || labels[idx] >= 0 || unavailableLabels[idx] !== 0) continue;
            counts.fill(0);
            let bestVal = -1;
            let bestWeight = 0;
            for (let dr = -1; dr <= 1; dr++) {
              const nr = row + dr;
              if (nr < 0 || nr >= gridH) continue;
              const nRowOff = nr * gridW;
              for (let dc = -1; dc <= 1; dc++) {
                if (dr === 0 && dc === 0) continue;
                const nc = col + dc;
                if (nc < 0 || nc >= gridW) continue;
                const v = labels[nRowOff + nc];
                if (v < 0 || v > maxLabel) continue;
                const w = counts[v] + (dr === 0 || dc === 0 ? 2 : 1);
                counts[v] = w;
                if (w > bestWeight) {
                  bestWeight = w;
                  bestVal = v;
                }
              }
            }
            if (bestVal >= 0) {
              next[idx] = bestVal;
              changed++;
            }
          }
        }
        labels.set(next);
        if (changed === 0) break;
      }
    };
    fillUnroutedLand(visualBandLabels, SAILING_BUY_COST_LEVELS.length);
    fillUnroutedLand(visualGatewayLabels, 3);
    if (flippedGatewayCells > 0 || spotSurgeCells > 0) {
      fillUnroutedLand(visualShockwaveLabels, 2);
    }
    if (visualBaselineGatewayLabels && flippedGatewayCells > 0) {
      fillUnroutedLand(visualBaselineGatewayLabels, 3);
    }

    const costBands: SurfaceResult['costBands'] = { type: 'FeatureCollection', features: [] };
    for (const [band, polygons] of clippedCellRegions(model, visualBandLabels)) {
      const upperCost = SAILING_BUY_COST_LEVELS[band + 1];
      costBands.features.push(
        ...collection(polygons, {
          cost: SAILING_BUY_COST_LEVELS[band],
          ...(upperCost === undefined ? {} : { upperCost }),
        }).features,
      );
    }

    const gatewayRegions: SurfaceResult['gatewayRegions'] = { type: 'FeatureCollection', features: [] };
    for (const [gateway, polygons] of clippedCellRegions(model, visualGatewayLabels)) {
      gatewayRegions.features.push(
        ...collection(polygons, { gatewayId: model.gateways[gateway].id }).features,
      );
    }

    const shockwaveRegions: NonNullable<SurfaceResult['shockwaveRegions']> = {
      type: 'FeatureCollection',
      features: [],
    };
    let shockwaveFrontier: NonNullable<SurfaceResult['shockwaveFrontier']> = {
      type: 'FeatureCollection',
      features: [],
    };
    if (flippedGatewayCells > 0 || spotSurgeCells > 0) {
      for (const [kindIdx, polygons] of clippedCellRegions(model, visualShockwaveLabels)) {
        shockwaveRegions.features.push(
          ...collection(polygons, {
            kind: kindIdx === 0 ? ('gateway-flip' as const) : ('spot-surge' as const),
          }).features,
        );
      }
      const flipBinary = Int32Array.from(visualShockwaveLabels, v => (v === 0 ? 1 : v === -1 ? 0 : 0));
      // Keep only land cells for clean inland perimeter around flipped gateway swath
      for (let i = 0; i < size; i++) if (visualGatewayLabels[i] < 0) flipBinary[i] = -1;
      shockwaveFrontier = cellCategoryFrontier(model.grid, flipBinary, model.mainlandGeometry);
    }

    const noRoad: SurfaceResult['noRoad'] = { type: 'FeatureCollection', features: [] };

    const deadlinePolygons =
      feasibleCells < routableCells
        ? clippedCellRegions(model, Int32Array.from(unavailableLabels, value => (value === 1 ? 1 : -1))).get(1) ?? []
        : [];

    const feasibleFootprint: SurfaceResult['budgetBoundary'] = {
      type: 'FeatureCollection',
      features: costBands.features.map(feature => ({ type: 'Feature', properties: {}, geometry: feature.geometry })),
    };

    const baselineGatewayFrontier: NonNullable<SurfaceResult['baselineGatewayFrontier']> =
      visualBaselineGatewayLabels && flippedGatewayCells > 0
        ? cellCategoryFrontier(model.grid, visualBaselineGatewayLabels, model.mainlandGeometry)
        : { type: 'FeatureCollection', features: [] };

    field = {
      cheapest,
      costBands,
      gatewayRegions,
      gatewayFrontier: cellCategoryFrontier(model.grid, visualGatewayLabels, model.mainlandGeometry),
      shockwaveRegions,
      shockwaveFrontier,
      baselineGatewayFrontier,
      noRoad,
      unavailable: collection(deadlinePolygons, {}),
      feasibleFootprint,
      landCells,
      routableCells,
      feasibleCells,
      sailingStats: {
        gatewayCells,
        serviceCells,
        routableCells,
        feasibleCells,
        infeasibleCells: routableCells - feasibleCells,
        flippedGatewayCells,
        spotSurgeCells,
        laToEastCells,
        savToNycCells,
        spotMinDeltaUsd: spotSurgeCells > 0 && Number.isFinite(spotMinDeltaUsd) ? spotMinDeltaUsd : 0,
        spotMaxDeltaUsd: spotSurgeCells > 0 ? spotMaxDeltaUsd : 0,
      },
    };
    sailingFieldCache.set(model, { key: fieldKey, field });
  }

  const labels = new Int32Array(field.cheapest.length).fill(-1);
  let affordableCells = 0;
  for (let cell = 0; cell < labels.length; cell++) {
    const cost = field.cheapest[cell];
    if (cost === null) continue;
    labels[cell] = cost <= spec.budgetUsd ? 0 : 1;
    if (labels[cell] === 0) affordableCells++;
  }
  const allAffordable = affordableCells === field.feasibleCells;
  const noneAffordable = affordableCells === 0;
  const masks = allAffordable || noneAffordable ? null : clippedCellRegions(model, labels);
  if (noneAffordable && !field.overBudgetFootprint) {
    field.overBudgetFootprint = collection(
      field.feasibleCells ? clippedCellRegions(model, labels).get(1) ?? [] : [],
      {},
    );
  }
  return {
    costFieldKey: JSON.stringify(['sailing', model.version, model.sourceReleaseId, fieldKey]),
    costBands: field.costBands,
    gatewayRegions: field.gatewayRegions,
    gatewayFrontier: field.gatewayFrontier,
    shockwaveRegions: field.shockwaveRegions,
    shockwaveFrontier: field.shockwaveFrontier,
    baselineGatewayFrontier: field.baselineGatewayFrontier,
    budgetBoundary: allAffordable ? field.feasibleFootprint : collection(masks?.get(0) ?? [], {}),
    unaffordable: noneAffordable ? field.overBudgetFootprint! : collection(masks?.get(1) ?? [], {}),
    budgetFrontier: masks
      ? cellBudgetFrontier(model.grid, labels, model.mainlandGeometry)
      : { type: 'FeatureCollection', features: [] },
    noRoad: field.noRoad,
    unavailable: field.unavailable,
    stats: {
      landCells: field.landCells,
      routableCells: field.routableCells,
      noRoadCells: field.landCells - field.routableCells,
      feasibleCells: field.feasibleCells,
      affordableCells,
    },
    sailingStats: field.sailingStats,
  };
}
