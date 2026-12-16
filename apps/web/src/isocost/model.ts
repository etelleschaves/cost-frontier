import type { FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson';
import polygonClipping from 'polygon-clipping';
import type { Snapshot } from '@fcf/contracts';
import { assertRoutingModel } from './routing-contract';
import { assertRoadGridInputs } from './road-grid-contract';
import type { OceanRoute, RoadRoute, WarehouseCatalogReference } from './routing-contract';
export type { OceanRoute, RoadRoute, WarehouseCatalogReference } from './routing-contract';

/** Customer-facing USD per standard 40-foot dry container. No provider margin. */
export interface IsocostScenario {
  originId?: string;
  budget: number;
  cargoValue: number;
  maxDays: number;
  annualRate: number;
  laDelayDays: number;
  costBasis: 'freight' | 'economic';
}
export interface Destination { id: string; name: string; longitude: number; latitude: number; kind?: 'city' | 'warehouse'; facilityId?: string; locationPrecision?: 'address' | 'metro'; status?: 'current' | 'uncertain' | 'historical'; warehouseCatalogReleaseId?: string }
export interface Gateway extends Destination { baseFreight: number; perMile: number; baseDays: number; roadAccess?: [number, number] }
export interface ExportedRouteInputs { freight: number[]; transitDays: number[]; inlandMiles: number[] }
export interface OriginPort extends Destination {
  country: string; sourceCode: string; aliases: string[];
  sourceUrl: string; coverageNote: string; coordinateSourceUrl: string;
  baseFreight: number[]; baseTransitDays: number[];
}
export interface ExportedInlandInputs { inlandFreight: number[]; inlandDays: number[]; inlandMiles: number[] }
export interface MultiOriginDenseInputs {
  land: boolean[]; inlandFreight: number[][]; inlandDays: number[][]; inlandMiles: number[][];
  destinations: Record<string, ExportedInlandInputs>;
}
export type RoadGridStatus = 'routed' | 'no-route' | 'snap-too-far' | 'offshore';
export interface RoadGridDenseInputs {
  land: boolean[];
  inlandFreight: (number | null)[][]; inlandDays: (number | null)[][]; inlandMiles: (number | null)[][];
  distanceMeters: (number | null)[][]; durationSeconds: (number | null)[][]; status: RoadGridStatus[][];
  snappedDestinations: ([number, number] | null)[]; snapDistancesMeters: (number | null)[];
  destinations: Record<string, ExportedInlandInputs>;
}
export interface RoadGridMetadata {
  schemaVersion: 'road-grid-source-1'; gridCellLocation: 'mercator-center';
  serviceUrl: string; profile: 'driving'; retrievedAt: string; completedAt: string;
  maxSnapDistanceMeters: 2000; dataVersions: (string | null)[]; requestCount: number;
  sourceResponseDigestSha256: string; sourceMatrixSha256: string; note: string;
  statusCounts: Record<RoadGridStatus, number>;
}
export interface OriginCatalog { sourceUrl: string; scope: string; retrievedAt: string; excludedLclOnlyCount: number }
export interface DenseIsocostInputs {
  land: boolean[];
  freight: number[][];
  transitDays: number[][];
  inlandMiles: number[][];
  destinations: Record<string, ExportedRouteInputs>;
}
export interface IsocostExportMetadata {
  exportedAt: string;
  releaseId: string;
  sourceRevision: string;
  sourcePayloadSha256: string;
  sdkPackage: string;
  sdkVersion: string;
  counts: { isocostModel: number; isocostGridChunk: number; isocostDestination: number; isocostOrigin?: number; isocostOceanRoute?: number; isocostRoadRoute?: number };
}
export interface IsocostModel {
  version: string;
  sourceReleaseId: string;
  sourceSnapshotId: string;
  sourceAsOfDate: string;
  upstreamReleaseId?: string;
  dense?: DenseIsocostInputs | MultiOriginDenseInputs | RoadGridDenseInputs;
  roadGrid?: RoadGridMetadata;
  export?: IsocostExportMetadata;
  oceanRoutes?: OceanRoute[];
  roadRoutes?: RoadRoute[];
  warehouseCatalog?: WarehouseCatalogReference;
  origins?: OriginPort[];
  originIds?: string[];
  defaultOriginId?: string;
  originCatalog?: OriginCatalog;
  transport?: { schemaVersion: string; gatewayOrder: string[]; factorization?: string };
  gateways: Gateway[];
  destinations: Destination[];
  origin: Destination;
  mainlandGeometry: MultiPolygon;
  grid: { width: number; height: number; bounds: [number, number, number, number]; projection: 'mercator' };
  assumptions: {
    distanceFactor: number;
    inlandMilesPerDay: number;
    currency: 'USD';
    equipment: '40ft-dry';
    freightPerspective: 'assumed-customer-charge';
    capitalPeriod: 'departure-to-arrival';
    scope: string;
    exclusions: string[];
  };
  provenance: {
    kind: 'local-illustrative-model' | 'foundry-osdk-export';
    locations: 'foundry-osdk-export';
    geography: string;
    statement: string;
    sourceSnapshotSha256?: string;
  };
}
export interface FoundryIsocostModel extends IsocostModel {
  version: 'isocost-2.0.0';
  dense: DenseIsocostInputs;
  export: IsocostExportMetadata;
  provenance: IsocostModel['provenance'] & { kind: 'foundry-osdk-export' };
}
export interface LegacyMultiOriginIsocostModel extends IsocostModel {
  version: 'isocost-3.0.0' | 'isocost-4.0.0' | 'isocost-4.1.0';
  dense: MultiOriginDenseInputs; origins: OriginPort[]; originIds: string[];
  defaultOriginId: string; originCatalog: OriginCatalog;
  export: IsocostExportMetadata;
  provenance: IsocostModel['provenance'] & { kind: 'foundry-osdk-export' };
}
export interface RoadGridIsocostModel extends IsocostModel {
  version: 'isocost-4.2.0' | 'isocost-4.3.0'; dense: RoadGridDenseInputs; roadGrid: RoadGridMetadata;
  origins: OriginPort[]; originIds: string[]; defaultOriginId: string; originCatalog: OriginCatalog;
  export: IsocostExportMetadata;
  provenance: IsocostModel['provenance'] & { kind: 'foundry-osdk-export' };
}
export type MultiOriginIsocostModel = LegacyMultiOriginIsocostModel | RoadGridIsocostModel;
export type MultiOriginFamily = MultiOriginIsocostModel;
export type ExportedIsocostModel = FoundryIsocostModel | MultiOriginFamily;
export interface RouteOption {
  gatewayId: string; gatewayName: string;
  freight: number; originFreight?: number; inlandFreight?: number; capital: number; total: number;
  transitDays: number; feasible: boolean;
  inlandMiles: number;
  inputSource?: 'live-osrm';
}

export const DEFAULT_SCENARIO: IsocostScenario = {
  budget: 7000, cargoValue: 80000, maxDays: 45, annualRate: 0.12,
  laDelayDays: 0, costBasis: 'economic',
};
export const GRID_BOUNDS: [number, number, number, number] = [-125, 24, -66, 50];
export const GRID_WIDTH = 200;
export const GRID_HEIGHT = 120;
export const COST_LEVELS = [0, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000, 8000, 9000, 10000, 12000, 15000, 20000, 30000, 50000, 100000];
const RADIANS = Math.PI / 180;
const EARTH_RADIUS_MILES = 3958.7613;

export function assertIsocostScenario(scenario: IsocostScenario): void {
  for (const key of ['budget', 'cargoValue', 'maxDays', 'annualRate', 'laDelayDays'] as const) {
    const value = scenario[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`Invalid isocost input: ${key}`);
  }
  if (scenario.costBasis !== 'freight' && scenario.costBasis !== 'economic') throw new Error('Unknown isocost cost basis.');
  if (scenario.annualRate > 1) throw new Error('Annual capital rate must be a decimal fraction between zero and one.');
  if (scenario.originId !== undefined && (typeof scenario.originId !== 'string' || !scenario.originId.trim())) throw new Error('Origin ID must be nonempty text.');
}

export function greatCircleMiles(a: Pick<Destination, 'longitude' | 'latitude'>, b: Pick<Destination, 'longitude' | 'latitude'>): number {
  const dLat = (b.latitude - a.latitude) * RADIANS;
  const dLon = (b.longitude - a.longitude) * RADIANS;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * RADIANS) * Math.cos(b.latitude * RADIANS) * Math.sin(dLon / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, h));
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

export function isLosAngeles(gateway: Gateway): boolean {
  return gateway.id.endsWith(':gateway-la') || gateway.id === 'la' || /Los Angeles/i.test(gateway.name);
}

export function isFoundryIsocostModel(model: IsocostModel): model is ExportedIsocostModel {
  return ['isocost-2.0.0', 'isocost-3.0.0', 'isocost-4.0.0', 'isocost-4.1.0', 'isocost-4.2.0', 'isocost-4.3.0'].includes(model.version) && model.provenance.kind === 'foundry-osdk-export' && Boolean(model.dense && model.export);
}

export function isMultiOriginIsocostModel(model: IsocostModel): model is MultiOriginFamily {
  return ['isocost-3.0.0', 'isocost-4.0.0', 'isocost-4.1.0', 'isocost-4.2.0', 'isocost-4.3.0'].includes(model.version) && isFoundryIsocostModel(model) && Boolean(model.origins && model.defaultOriginId);
}

export function isRoadGridModel(model: IsocostModel): model is RoadGridIsocostModel {
  return ['isocost-4.2.0', 'isocost-4.3.0'].includes(model.version) && isFoundryIsocostModel(model);
}

export function resolveOrigin(model: MultiOriginFamily, scenario: IsocostScenario): OriginPort;
export function resolveOrigin(model: IsocostModel, scenario: IsocostScenario): Destination;
export function resolveOrigin(model: IsocostModel, scenario: IsocostScenario): Destination {
  const id = scenario.originId ?? (isMultiOriginIsocostModel(model) ? model.defaultOriginId : model.origin.id);
  const origin = isMultiOriginIsocostModel(model) ? model.origins.find(candidate => candidate.id === id) : model.origin.id === id ? model.origin : undefined;
  if (!origin) throw new Error(`Unknown origin in this snapshot: ${id}`);
  return origin;
}

/** Scenario-only arithmetic. A component breakdown is emitted only when supplied
 * explicitly; v2 totals do not contain separate ocean/inland charge inputs. */
function applyScenario(gateway: Gateway, freight: number, baseTransitDays: number, inlandMiles: number, scenario: IsocostScenario, originFreight?: number): RouteOption {
  const transitDays = baseTransitDays + (isLosAngeles(gateway) ? scenario.laDelayDays : 0);
  const capital = scenario.cargoValue * scenario.annualRate * transitDays / 365;
  return { gatewayId: gateway.id, gatewayName: gateway.name, freight, ...(originFreight === undefined ? {} : { originFreight, inlandFreight: freight - originFreight }), capital, total: freight + (scenario.costBasis === 'economic' ? capital : 0), transitDays, feasible: transitDays <= scenario.maxDays, inlandMiles };
}

/** Live OSRM distances are evaluated locally with exported synthetic assumptions.
 * This output is explicitly not a Foundry-produced destination price. A complete
 * set of all three gateways is mandatory; partial results cannot yield a winner. */
export interface LiveRoadInput { gatewayId: string; distanceMeters: number }
export function evaluateRoadRoutes(model: IsocostModel, roads: ReadonlyArray<LiveRoadInput>, scenario: IsocostScenario): RouteOption[] {
  assertIsocostScenario(scenario);
  if (!isMultiOriginIsocostModel(model)) throw new Error('Live road evaluation requires exported origin and inland assumptions.');
  const origin = resolveOrigin(model, scenario), byGateway = new Map<string, LiveRoadInput>();
  if (roads.length !== 3 || model.gateways.length !== 3) throw new Error('All three road routes are required before comparing gateways.');
  for (const road of roads) {
    if (!road || !model.gateways.some(g => g.id === road.gatewayId) || byGateway.has(road.gatewayId) || !Number.isFinite(road.distanceMeters) || road.distanceMeters < 0) throw new Error('Road routes must contain exactly three unique known gateways and finite nonnegative distances.');
    byGateway.set(road.gatewayId, road);
  }
  if (!Number.isFinite(model.assumptions.inlandMilesPerDay) || model.assumptions.inlandMilesPerDay <= 0) throw new Error('Invalid exported inland transit assumption.');
  return model.gateways.map((gateway, index) => {
    if (![gateway.perMile, origin.baseFreight[index], origin.baseTransitDays[index]].every(v => Number.isFinite(v) && v >= 0)) throw new Error('Invalid exported road pricing assumption.');
    const miles = byGateway.get(gateway.id)!.distanceMeters / 1609.344;
    const option = applyScenario(gateway, origin.baseFreight[index] + miles * gateway.perMile, origin.baseTransitDays[index] + miles / model.assumptions.inlandMilesPerDay, miles, scenario, origin.baseFreight[index]);
    if (![option.freight, option.capital, option.total, option.transitDays, option.inlandMiles].every(Number.isFinite)) throw new Error('Live road calculation overflowed; no gateway comparison is available.');
    return { ...option, inputSource: 'live-osrm' };
  });
}

/** Legacy v1 illustration only. Foundry v2 must consume exported route inputs. */
export function evaluateDistance(model: IsocostModel, gateway: Gateway, inlandMiles: number, scenario: IsocostScenario): RouteOption {
  if (model.version !== 'isocost-1.0.0') throw new Error('Foundry routes require exported freight and transit inputs; local pricing reconstruction is disabled.');
  const transitDays = gateway.baseDays + inlandMiles / model.assumptions.inlandMilesPerDay;
  const freight = gateway.baseFreight + gateway.perMile * inlandMiles;
  return applyScenario(gateway, freight, transitDays, inlandMiles, scenario, gateway.baseFreight);
}

/** Nearest fixed Mercator cell center; no distance or freight model is run here. */
export function nearestGridSample(model: IsocostModel, destination: Pick<Destination, 'longitude' | 'latitude'>): { index: number; column: number; row: number; longitude: number; latitude: number } {
  const { width, height, bounds: [west, south, east, north] } = model.grid;
  const mercatorY = (latitude: number) => Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360));
  const top = mercatorY(north), bottom = mercatorY(south);
  const column = Math.max(0, Math.min(width - 1, Math.round((destination.longitude - west) / (east - west) * width - .5)));
  const boundedLatitude = Math.max(south, Math.min(north, destination.latitude));
  const row = Math.max(0, Math.min(height - 1, Math.round((top - mercatorY(boundedLatitude)) / (top - bottom) * height - .5)));
  const y = top - (top - bottom) * (row + .5) / height;
  return { index: row * width + column, row, column, longitude: west + (east - west) * (column + .5) / width, latitude: (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI };
}

/** A resolved unavailable sample is null; there is no distance or price fallback. */
export function evaluateFoundryRoadGridRoute(model: RoadGridIsocostModel, gatewayIndex: number, cell: number, scenario: IsocostScenario): RouteOption | null {
  if (!Number.isInteger(cell) || cell < 0 || cell >= model.grid.width * model.grid.height || !Number.isInteger(gatewayIndex) || gatewayIndex < 0 || gatewayIndex >= 3) throw new Error('Exported road grid route index is invalid.');
  const status = model.dense.status[gatewayIndex][cell];
  if (status !== 'routed') {
    if (!['no-route', 'snap-too-far', 'offshore'].includes(status)) throw new Error('Road grid source has an unresolved status.');
    return null;
  }
  const freight = model.dense.inlandFreight[gatewayIndex][cell], days = model.dense.inlandDays[gatewayIndex][cell], miles = model.dense.inlandMiles[gatewayIndex][cell];
  if (freight === null || days === null || miles === null || ![freight, days, miles].every(v => Number.isFinite(v) && v >= 0)) throw new Error('Routed grid sample is missing its exported numeric values.');
  const origin = resolveOrigin(model, scenario);
  return applyScenario(model.gateways[gatewayIndex], origin.baseFreight[gatewayIndex] + freight, origin.baseTransitDays[gatewayIndex] + days, miles, scenario, origin.baseFreight[gatewayIndex]);
}

/** One exported grid route, used by both the dense surface and point inspector. */
export function evaluateFoundryGridRoute(model: ExportedIsocostModel, gatewayIndex: number, cell: number, scenario: IsocostScenario): RouteOption {
  if (isRoadGridModel(model)) throw new Error('Road grids require the nullable road-grid evaluator; unavailable samples cannot be priced.');
  if (!Number.isInteger(cell) || cell < 0 || cell >= model.grid.width * model.grid.height || !Number.isInteger(gatewayIndex) || gatewayIndex < 0 || gatewayIndex >= model.gateways.length) throw new Error('Exported grid route index is invalid.');
  if (isMultiOriginIsocostModel(model)) {
    const origin = resolveOrigin(model, scenario);
    return applyScenario(model.gateways[gatewayIndex], origin.baseFreight[gatewayIndex] + model.dense.inlandFreight[gatewayIndex][cell], origin.baseTransitDays[gatewayIndex] + model.dense.inlandDays[gatewayIndex][cell], model.dense.inlandMiles[gatewayIndex][cell], scenario, origin.baseFreight[gatewayIndex]);
  }
  return applyScenario(model.gateways[gatewayIndex], model.dense.freight[gatewayIndex][cell], model.dense.transitDays[gatewayIndex][cell], model.dense.inlandMiles[gatewayIndex][cell], scenario);
}

export function getFoundryRouteOptions(model: ExportedIsocostModel, cell: number, scenario: IsocostScenario): RouteOption[] {
  assertIsocostScenario(scenario);
  resolveOrigin(model, scenario);
  if (isRoadGridModel(model)) return model.gateways.map((_, index) => evaluateFoundryRoadGridRoute(model, index, cell, scenario)).filter((route): route is RouteOption => route !== null);
  return model.gateways.map((_, index) => evaluateFoundryGridRoute(model, index, cell, scenario));
}

export function evaluateDestination(model: IsocostModel, destination: Destination, scenario: IsocostScenario): RouteOption[] {
  assertIsocostScenario(scenario);
  resolveOrigin(model, scenario);
  if (!Number.isFinite(destination.longitude) || !Number.isFinite(destination.latitude) || Math.abs(destination.longitude) > 180 || Math.abs(destination.latitude) > 90) throw new Error('Invalid destination coordinates.');
  if (['isocost-2.0.0', 'isocost-3.0.0', 'isocost-4.0.0', 'isocost-4.1.0', 'isocost-4.2.0', 'isocost-4.3.0'].includes(model.version)) {
    if (!isFoundryIsocostModel(model)) throw new Error('Foundry model is missing exported route inputs.');
    const knownDestination = model.destinations.some(candidate => candidate.id === destination.id);
    if (knownDestination) {
      if (isMultiOriginIsocostModel(model)) {
        const inputs = model.dense.destinations[destination.id], origin = resolveOrigin(model, scenario);
        if (!inputs) throw new Error(`Foundry export is missing destination ${destination.id}.`);
        return model.gateways.map((gateway, index) => applyScenario(gateway, origin.baseFreight[index] + inputs.inlandFreight[index], origin.baseTransitDays[index] + inputs.inlandDays[index], inputs.inlandMiles[index], scenario, origin.baseFreight[index]));
      }
      const inputs = model.dense.destinations[destination.id];
      if (!inputs) throw new Error(`Foundry export is missing destination ${destination.id}.`);
      return model.gateways.map((gateway, index) => applyScenario(gateway, inputs.freight[index], inputs.transitDays[index], inputs.inlandMiles[index], scenario));
    }
    if (destination.kind === 'warehouse' || destination.facilityId) throw new Error('Warehouse pricing requires an exact exported destination; grid fallback is disabled.');
    return getFoundryRouteOptions(model, nearestGridSample(model, destination).index, scenario);
  }
  return model.gateways.map(gateway => evaluateDistance(model, gateway, greatCircleMiles(destination, gateway) * model.assumptions.distanceFactor, scenario));
}

function toMultiPolygon(geometry: Geometry): MultiPolygon['coordinates'] {
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  throw new Error('The US reference boundary must be a Polygon or MultiPolygon.');
}

export function createIsocostModel(snapshot: Snapshot, world: FeatureCollection<Geometry>): IsocostModel {
  if (snapshot.manifest.provenance !== 'foundry-osdk-export') throw new Error('Build this isocost release from the accepted Foundry OSDK location snapshot.');
  const usa = world.features.find(f => f.properties?.iso === 'USA' || f.properties?.name === 'United States of America');
  if (!usa) throw new Error('Natural Earth US boundary is missing.');
  const [west, south, east, north] = GRID_BOUNDS;
  const rectangle = [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]];
  const mainlandCoordinates = polygonClipping.intersection(toMultiPolygon(usa.geometry) as polygonClipping.MultiPolygon, rectangle as polygonClipping.MultiPolygon);
  if (!mainlandCoordinates.length) throw new Error('The contiguous US clipping geometry is empty.');
  const config = [
    { suffix: ':gateway-la', baseFreight: 3000, perMile: 0.9, baseDays: 24 },
    { suffix: ':gateway-sav', baseFreight: 3200, perMile: 1.4, baseDays: 35 },
    { suffix: ':gateway-ny', baseFreight: 3450, perMile: 1.5, baseDays: 33 },
  ];
  const gateways: Gateway[] = config.map(({ suffix, ...coefficients }) => {
    const row = snapshot.locations.find(l => l.kind === 'gateway' && l.id.endsWith(suffix));
    if (!row) throw new Error(`Source snapshot is missing gateway ${suffix}.`);
    return { id: row.id, name: row.name, longitude: row.longitude, latitude: row.latitude, ...coefficients };
  });
  const origin = snapshot.locations.find(l => l.kind === 'origin');
  if (!origin) throw new Error('Source snapshot is missing the origin.');
  return {
    version: 'isocost-1.0.0', sourceReleaseId: snapshot.manifest.releaseId,
    sourceSnapshotId: snapshot.manifest.snapshotId, sourceAsOfDate: snapshot.manifest.sourceAsOfDate,
    gateways,
    destinations: snapshot.locations.filter(l => l.kind === 'destination').map(({ id, name, longitude, latitude }) => ({ id, name, longitude, latitude })),
    origin: { id: origin.id, name: origin.name, longitude: origin.longitude, latitude: origin.latitude },
    mainlandGeometry: { type: 'MultiPolygon', coordinates: mainlandCoordinates },
    grid: { width: GRID_WIDTH, height: GRID_HEIGHT, bounds: [...GRID_BOUNDS], projection: 'mercator' },
    assumptions: {
      distanceFactor: 1.18, inlandMilesPerDay: 480, currency: 'USD', equipment: '40ft-dry',
      freightPerspective: 'assumed-customer-charge', capitalPeriod: 'departure-to-arrival',
      scope: 'Illustrative origin-port-gate to destination delivery charge: gateway base charge plus distance-proxy inland charge.',
      exclusions: ['Duties and taxes', 'Pre-departure and post-arrival capital exposure', 'Inventory purchase price', 'Provider margin', 'Network routing, capacity, schedules, and reliability', 'Additional accessorials unless included in the illustrative gateway base'],
    },
    provenance: {
      kind: 'local-illustrative-model', locations: 'foundry-osdk-export',
      geography: 'Natural Earth 1:110m world boundary, clipped to the contiguous United States. Public domain.',
      statement: 'Gateway and destination coordinates are sourced from the accepted Foundry OSDK snapshot. Freight coefficients, distance multiplier, transit assumptions, and the fixed dense grid are authored locally for illustration. The dense cost surface is not a Foundry-exported dataset, freight quote, or road-network model.',
    },
  };
}

export function assertIsocostModel(input: unknown): asserts input is IsocostModel {
  if (!input || typeof input !== 'object') throw new Error('Isocost model is missing.');
  const model = input as IsocostModel;
  const legacy = model.version === 'isocost-1.0.0' && model.provenance?.kind === 'local-illustrative-model';
  const roadGrid = model.version === 'isocost-4.2.0' || model.version === 'isocost-4.3.0';
  const roadDestinations = model.version === 'isocost-4.1.0' || roadGrid;
  const routing = model.version === 'isocost-4.0.0' || roadDestinations;
  const multiOrigin = model.version === 'isocost-3.0.0' || routing;
  const foundry = (model.version === 'isocost-2.0.0' || multiOrigin) && model.provenance?.kind === 'foundry-osdk-export';
  const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
  if ((!legacy && !foundry) || !nonempty(model.sourceReleaseId) || !nonempty(model.sourceSnapshotId)) throw new Error('Unsupported isocost model version or provenance.');
  if (legacy && (model.dense !== undefined || model.export !== undefined)) throw new Error('A legacy local model cannot carry Foundry dense-export metadata.');
  if (model.grid?.projection !== 'mercator' || !Number.isInteger(model.grid.width) || !Number.isInteger(model.grid.height) || model.grid.width < 2 || model.grid.height < 2 || model.grid.width * model.grid.height > 250000) throw new Error('Invalid fixed-grid specification.');
  if (!Array.isArray(model.grid.bounds) || model.grid.bounds.length !== 4 || !model.grid.bounds.every(Number.isFinite)) throw new Error('Invalid fixed-grid bounds.');
  const [west, south, east, north] = model.grid.bounds;
  if (west < -180 || east > 180 || west >= east || south <= -90 || north >= 90 || south >= north) throw new Error('Invalid fixed-grid bounds.');
  if (!Array.isArray(model.gateways) || model.gateways.length !== 3 || model.mainlandGeometry?.type !== 'MultiPolygon' || !Array.isArray(model.destinations)) throw new Error('Isocost geography is incomplete.');
  if (!Number.isFinite(model.assumptions?.distanceFactor) || !(model.assumptions.distanceFactor > 0) || !Number.isFinite(model.assumptions.inlandMilesPerDay) || !(model.assumptions.inlandMilesPerDay > 0)) throw new Error('Isocost modeling coefficients are invalid.');
  if (!Array.isArray(model.mainlandGeometry.coordinates) || !model.mainlandGeometry.coordinates.length) throw new Error('Isocost clipping geometry is empty.');
  const locationIds = new Set<string>();
  for (const destination of [...model.gateways, ...model.destinations, model.origin]) {
    if (!destination || !nonempty(destination.id) || !nonempty(destination.name) || !Number.isFinite(destination.longitude) || !Number.isFinite(destination.latitude) || Math.abs(destination.longitude) > 180 || Math.abs(destination.latitude) > 90 || locationIds.has(destination.id)) throw new Error('Isocost locations have invalid coordinates or duplicate identifiers.');
    locationIds.add(destination.id);
  }
  for (const g of model.gateways) for (const value of [g.baseFreight, g.perMile, g.baseDays]) if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid gateway coefficient on ${g.id}.`);
  if (!foundry) return;

  const metadata = model.export, dense = model.dense;
  if (!metadata || !dense) throw new Error('Foundry model is missing export metadata or dense route inputs.');
  const approvedWidth = model.version === 'isocost-4.3.0' ? 400 : GRID_WIDTH, approvedHeight = model.version === 'isocost-4.3.0' ? 240 : GRID_HEIGHT;
  if (model.grid.width !== approvedWidth || model.grid.height !== approvedHeight || model.grid.bounds.some((value, index) => value !== GRID_BOUNDS[index])) throw new Error('Foundry dense export grid does not match its approved model-version dimensions.');
  if (!isLosAngeles(model.gateways[0]) || !(/gateway-sav$/.test(model.gateways[1].id) || /Savannah/i.test(model.gateways[1].name)) || !(/gateway-ny$/.test(model.gateways[2].id) || /New York/i.test(model.gateways[2].name))) throw new Error('Foundry gateway arrays must be ordered Los Angeles, Savannah, New York.');
  if (metadata.releaseId !== model.sourceReleaseId || metadata.sourceRevision !== model.version || !nonempty(metadata.exportedAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(metadata.exportedAt) || !Number.isFinite(Date.parse(metadata.exportedAt)) || !/^[a-f0-9]{64}$/.test(metadata.sourcePayloadSha256) || !nonempty(metadata.sdkPackage) || !/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(metadata.sdkVersion)) throw new Error('Foundry export release, revision, timestamp, SDK or source hash is invalid.');
  if (model.sourceSnapshotId !== `${metadata.releaseId}-osdk-${metadata.exportedAt.replace(/[:.]/g, '-')}`) throw new Error('Foundry source snapshot identifier does not match the export timestamp.');
  const expectedCounts = { isocostModel: 1, isocostGridChunk: approvedHeight, isocostDestination: routing ? 38 : 24, ...(multiOrigin ? { isocostOrigin: routing ? 3 : 25 } : {}), ...(routing ? { isocostOceanRoute: 9, isocostRoadRoute: roadDestinations ? 114 : 42 } : {}) };
  if (!metadata.counts || Object.keys(metadata.counts).length !== Object.keys(expectedCounts).length || Object.entries(expectedCounts).some(([key, value]) => metadata.counts[key as keyof IsocostExportMetadata['counts']] !== value)) throw new Error('Foundry export object counts are incomplete.');
  const size = approvedWidth * approvedHeight;
  if (!Array.isArray(dense.land) || dense.land.length !== size) throw new Error('Foundry land mask must match the approved grid cell count.');
  for (let cell = 0; cell < size; cell++) if (typeof dense.land[cell] !== 'boolean') throw new Error('Foundry land mask contains a non-boolean cell.');
  const numericVector = (vector: unknown, length: number, name: string, nullable = false) => {
    if (!Array.isArray(vector) || vector.length !== length) throw new Error(`Foundry ${name} has the wrong array length.`);
    for (let i = 0; i < vector.length; i++) if (!(nullable && vector[i] === null) && (!Number.isFinite(vector[i]) || vector[i] < 0)) throw new Error(`Foundry ${name} contains an invalid value.`);
  };
  const valueNames = multiOrigin ? ['inlandFreight', 'inlandDays', 'inlandMiles'] : ['freight', 'transitDays', 'inlandMiles'];
  for (const name of valueNames) {
    const matrix = (dense as unknown as Record<string, unknown>)[name];
    if (!Array.isArray(matrix) || matrix.length !== 3) throw new Error(`Foundry ${name} must contain three gateway arrays.`);
    for (let gateway = 0; gateway < 3; gateway++) numericVector(matrix[gateway], size, `${name} gateway ${gateway}`, roadGrid);
  }
  const destinationIds = model.destinations.map(destination => destination.id);
  if (destinationIds.length !== (routing ? 38 : 24) || !dense.destinations || typeof dense.destinations !== 'object' || Array.isArray(dense.destinations) || Object.keys(dense.destinations).length !== destinationIds.length || Object.keys(dense.destinations).some(id => !destinationIds.includes(id))) throw new Error('Foundry destination inputs must exactly match all 24 source markets.');
  for (const id of destinationIds) {
    const inputs = dense.destinations[id];
    if (!inputs || typeof inputs !== 'object') throw new Error(`Foundry destination inputs are missing for ${id}.`);
    for (const name of valueNames) numericVector((inputs as unknown as Record<string, unknown>)[name], 3, `${id} ${name}`);
  }
  if (multiOrigin) {
    if (!Array.isArray(model.origins) || model.origins.length !== (routing ? 3 : 25) || !Array.isArray(model.originIds) || model.originIds.length !== (routing ? 3 : 25) || !nonempty(model.defaultOriginId)) throw new Error('Multi-origin export must contain 25 ordered origin ports and a default origin.');
    const originIds = new Set<string>();
    const httpsUrl = (value: unknown) => { try { return typeof value === 'string' && new URL(value).protocol === 'https:'; } catch { return false; } };
    for (const [index, origin] of model.origins.entries()) {
      if (!origin || !nonempty(origin.id) || !nonempty(origin.name) || !nonempty(origin.country) || !nonempty(origin.sourceCode) || originIds.has(origin.id) || origin.id !== model.originIds[index] || !Number.isFinite(origin.longitude) || !Number.isFinite(origin.latitude) || Math.abs(origin.longitude) > 180 || Math.abs(origin.latitude) > 90) throw new Error('Origin port identity, order or coordinates are invalid.');
      if (model.gateways.some(gateway => gateway.id === origin.id) || model.destinations.some(destination => destination.id === origin.id)) throw new Error('An origin ID collides with a US location.');
      originIds.add(origin.id);
      if (!Array.isArray(origin.aliases) || origin.aliases.some(alias => !nonempty(alias)) || !httpsUrl(origin.sourceUrl) || !httpsUrl(origin.coordinateSourceUrl) || !nonempty(origin.coverageNote)) throw new Error('Origin port source metadata is incomplete.');
      numericVector(origin.baseFreight, 3, `${origin.id} base freight`);
      numericVector(origin.baseTransitDays, 3, `${origin.id} base transit`);
    }
    const defaultOrigin = model.origins.find(origin => origin.id === model.defaultOriginId);
    if (!defaultOrigin || model.origin.id !== defaultOrigin.id || model.origin.name !== defaultOrigin.name || model.origin.longitude !== defaultOrigin.longitude || model.origin.latitude !== defaultOrigin.latitude) throw new Error('The default origin alias must match its catalog record.');
    if (!model.originCatalog || !httpsUrl(model.originCatalog.sourceUrl) || !nonempty(model.originCatalog.scope) || !nonempty(model.originCatalog.retrievedAt) || !Number.isFinite(Date.parse(model.originCatalog.retrievedAt)) || model.originCatalog.excludedLclOnlyCount !== (routing ? 0 : 14)) throw new Error('Published origin catalog scope or provenance is invalid.');
    if (model.transport?.schemaVersion !== (roadGrid ? 'isocost-transport-4' : routing ? 'isocost-transport-3' : 'isocost-transport-2') || model.transport.factorization !== 'origin-gateway-plus-inland' || !Array.isArray(model.transport.gatewayOrder) || model.transport.gatewayOrder.length !== 3 || model.transport.gatewayOrder.some((id, index) => id !== model.gateways[index].id)) throw new Error('Unsupported multi-origin factorization or gateway order.');
  }
  if (routing) assertRoutingModel(model);
  if (roadGrid) assertRoadGridInputs(model as RoadGridIsocostModel);
}

export async function loadIsocostModel(): Promise<IsocostModel> {
  const base = import.meta.env?.BASE_URL ?? '/';
  const response = await fetch(`${base}maps/isocost-grid.json`);
  if (!response.ok) throw new Error(`Isocost model could not be loaded (${response.status}).`);
  const model: unknown = await response.json();
  assertIsocostModel(model);
  return model;
}

export type IsocostGeometry = Polygon | MultiPolygon;
