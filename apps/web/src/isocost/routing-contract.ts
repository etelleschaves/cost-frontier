import type { LineString, MultiLineString } from 'geojson';
import type { IsocostModel } from './model';
export const ROUTING_RELEASE = 'fcf-isocost-warehouse-routes-2026-11-23-r3';
const SUPPORTED_ROUTING_RELEASES = ['fcf-isocost-warehouse-routes-2026-11-23-r2', 'fcf-isocost-warehouse-routes-2026-11-23-r1'];
export type Coordinate = [number, number];
interface RouteReference {
  id: string; gatewayId: string; sourceUrl: string; retrievedAt: string; note: string;
  requestedStart: Coordinate; requestedEnd: Coordinate; snappedStart: Coordinate; snappedEnd: Coordinate;
}
export interface OceanRoute extends RouteReference {
  originId: string; geometry: LineString | MultiLineString; distanceKm: number; via: string[];
  algorithm: string; algorithmVersion: string; networkSourceUrl: string; license: string; licenseUrl: string;
  snapDistancesKm: [number, number];
}
export interface RoadRoute extends RouteReference {
  destinationId: string; destinationKind?: 'city' | 'warehouse' | 'grid'; facilityId: string | null; geometry: LineString; distanceMeters: number; durationSeconds: number;
  profile: 'driving'; snapDistancesMeters: [number, number]; endpointPrecision: 'address' | 'metro' | 'point';
  dataVersion?: string | null;
  geometryDetail?: { sourceOverview: 'full'; displaySimplification: 'RDP' | 'none'; toleranceMeters: number; projection: 'EPSG:3857' | 'none'; sourceVertexCount: number; displayVertexCount: number; sourceGeometrySha256: string; sourceResponseSha256: string; maxDeviationMeters: number };
}
export interface WarehouseCatalogReference {
  releaseId: string; snapshotId: string; sourcePayloadSha256: string; selectedSha256: string;
  seedPayloadSha256: string; asOfDate: string; retrievedAt: string; scopeNote: string;
}
const must = (condition: unknown, message: string): void => { if (!condition) throw new Error(`Routing model: ${message}`); };
const nonempty = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const url = (v: unknown) => { try { const x = new URL(String(v)); return x.protocol === 'https:' && !x.username && !x.password; } catch { return false; } };
const coordinate = (v: unknown): v is Coordinate => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x)) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90;
const near = (a: Coordinate, b: Coordinate) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
export function assertRoutingModel(model: IsocostModel): void {
  const release = model.sourceReleaseId;
  const roadGrid = model.version === 'isocost-4.2.0' || model.version === 'isocost-4.3.0';
  const allRoad = model.version === 'isocost-4.1.0' || roadGrid;
  must(((model.version === 'isocost-4.2.0' && release === 'fcf-isocost-road-grid-2026-11-23-r1') || (model.version === 'isocost-4.3.0' && release === 'fcf-isocost-road-grid-2026-11-23-r2') || (model.version === 'isocost-4.1.0' && release === ROUTING_RELEASE) || (model.version === 'isocost-4.0.0' && SUPPORTED_ROUTING_RELEASES.includes(release))) && model.sourceAsOfDate === '2026-11-23', 'release/version/cutoff mismatch');
  must(model.origins?.map(o => o.sourceCode).join(',') === 'CNSGH,DEHAM,BRSSZ', 'exactly Shanghai, Hamburg and Santos are required in order');
  for (const gateway of model.gateways) {
    const g = gateway as unknown as { portSourceUrl: string; coordinateSourceUrl: string; roadCoordinateSourceUrl: string; coordinateNote: string; seaAccess: Coordinate; roadAccess: Coordinate };
    must(url(g.portSourceUrl) && url(g.coordinateSourceUrl) && url(g.roadCoordinateSourceUrl) && nonempty(g.coordinateNote), 'missing gateway public provenance');
    must(coordinate(g.seaAccess) && coordinate(g.roadAccess) && near(g.seaAccess, [gateway.longitude, gateway.latitude]), 'invalid gateway sea/road reference points');
  }
  for (const origin of model.origins ?? []) {
    const o = origin as unknown as { coordinateNote: string; locationPrecision: string; seaAccess: Coordinate };
    must(nonempty(o.coordinateNote) && nonempty(o.locationPrecision) && coordinate(o.seaAccess) && near(o.seaAccess, [origin.longitude, origin.latitude]), 'missing origin port precision or inconsistent sea reference');
  }
  const warehouse = model.destinations.filter(d => d.kind === 'warehouse');
  must(warehouse.length === 14 && new Set(warehouse.map(d => d.facilityId)).size === 14, '14 unique warehouse destinations required');
  const catalog = model.warehouseCatalog;
  must(catalog?.releaseId === 'fcf-warehouses-2026-11-22-r1' && nonempty(catalog.snapshotId) && nonempty(catalog.scopeNote) && nonempty(catalog.retrievedAt), 'warehouse catalog provenance is missing');
  for (const field of ['sourcePayloadSha256', 'selectedSha256', 'seedPayloadSha256'] as const) must(/^[a-f0-9]{64}$/.test(catalog?.[field] ?? ''), `invalid warehouse ${field}`);
  for (const d of warehouse) must(d.id === `${release}:warehouse:${d.facilityId}` && d.warehouseCatalogReleaseId === catalog?.releaseId && ['address', 'metro'].includes(d.locationPrecision ?? '') && ['current', 'uncertain'].includes(d.status ?? '') && d.longitude >= -125 && d.longitude <= -66 && d.latitude >= 24 && d.latitude <= 50, 'invalid warehouse identity, precision, status or geography');
  if (allRoad) must(model.destinations.filter(d => d.kind === 'city' && d.locationPrecision === 'metro' && d.id.startsWith('fcf-2026-11-22-r1:market-')).length === 24, '24 explicit source city references required');
  must(model.oceanRoutes?.length === 9 && model.roadRoutes?.length === (allRoad ? 114 : 42), 'complete ocean and road route arrays required');
  const seen = new Set<string>(), pairs = new Set<string>();
  const validateRoute = (route: OceanRoute | RoadRoute, ocean: boolean) => {
    must(nonempty(route.id) && !seen.has(route.id) && url(route.sourceUrl) && nonempty(route.note) && Number.isFinite(Date.parse(route.retrievedAt)), 'invalid route identity/source/date'); seen.add(route.id);
    for (const key of ['requestedStart', 'requestedEnd', 'snappedStart', 'snappedEnd'] as const) must(coordinate(route[key]), `invalid ${key}`);
    const geometry = route.geometry;
    must(geometry && (geometry.type === 'LineString' || (ocean && geometry.type === 'MultiLineString')), 'invalid route geometry type');
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    must(Array.isArray(lines) && lines.length > 0, 'empty route geometry');
    for (const line of lines) {
      must(Array.isArray(line) && line.length >= 2, 'route segment needs at least two points');
      line.forEach((p, i) => { must(coordinate(p), 'invalid route point'); if (i) must(Math.abs(p[0] - line[i - 1][0]) <= 180, 'route crosses antimeridian without a split'); });
    }
    must(near(lines[0][0] as Coordinate, route.snappedStart) && near(lines.at(-1)!.at(-1)! as Coordinate, route.snappedEnd), 'route geometry endpoints disagree with snapped coordinates');
    const gateway = model.gateways.find(g => g.id === route.gatewayId); must(gateway, 'unknown route gateway');
    const gatewayCode = route.gatewayId.split('-').at(-1);
    if (ocean) {
      const r = route as OceanRoute, origin = model.origins?.find(o => o.id === r.originId);
      must(origin && route.id === `${release}:ocean:${origin.sourceCode}:${gatewayCode}`, 'unknown origin or ocean route identity');
      must(near(r.requestedStart, [origin!.longitude, origin!.latitude]) && near(r.requestedEnd, [gateway!.longitude, gateway!.latitude]), 'sea endpoints differ from port references');
      must(finite(r.distanceKm) && r.distanceKm > 0 && Array.isArray(r.via) && r.via.every(nonempty) && nonempty(r.algorithm) && nonempty(r.algorithmVersion) && nonempty(r.license) && url(r.networkSourceUrl) && url(r.licenseUrl), 'ocean route method/provenance invalid');
      must(Array.isArray(r.snapDistancesKm) && r.snapDistancesKm.length === 2 && r.snapDistancesKm.every(finite), 'invalid sea snap distances');
      const pair = `o:${r.originId}:${r.gatewayId}`; must(!pairs.has(pair), 'duplicate ocean pair'); pairs.add(pair);
    } else {
      const r = route as RoadRoute, d = (allRoad ? model.destinations : warehouse).find(x => x.id === r.destinationId);
      const city = allRoad && d?.kind === 'city';
      const key = city ? `city:${d!.id.split(':').at(-1)}` : r.facilityId;
      must(d && r.facilityId === (city ? null : d.facilityId) && r.endpointPrecision === d.locationPrecision && r.id === `${release}:road:${key}:${gatewayCode}`, 'road destination or precision mismatch');
      if (allRoad) {
        must(Array.isArray(r.snapDistancesMeters) && r.snapDistancesMeters.every(value => finite(value) && value <= 2000), 'road snap exceeds2000metre acceptance bound');
        must(r.destinationKind === d!.kind && (r.dataVersion === null || nonempty(r.dataVersion)), 'road destination kind or data version missing');
        const detail = r.geometryDetail;
        must(detail && Object.keys(detail).sort().join(',') === ['sourceOverview','displaySimplification','toleranceMeters','projection','sourceVertexCount','displayVertexCount','sourceGeometrySha256','sourceResponseSha256','maxDeviationMeters'].sort().join(','), 'unexpected road geometry detail fields');
        must(detail?.sourceOverview === 'full' && detail.displaySimplification === 'RDP' && detail.toleranceMeters === 20 && detail.projection === 'EPSG:3857', 'road geometry detail must identify full-source RDP20m');
        must(Number.isInteger(detail?.sourceVertexCount) && Number.isInteger(detail?.displayVertexCount) && detail!.displayVertexCount >= 2 && detail!.sourceVertexCount >= detail!.displayVertexCount && detail!.displayVertexCount === r.geometry.coordinates.length, 'road vertex counts differ');
        must(finite(detail?.maxDeviationMeters) && detail!.maxDeviationMeters <= 20.000001 && /^[a-f0-9]{64}$/.test(detail?.sourceGeometrySha256 ?? '') && /^[a-f0-9]{64}$/.test(detail?.sourceResponseSha256 ?? ''), 'road simplification deviation or source hash invalid');
      }
      const roadAccess = (gateway as unknown as { roadAccess: Coordinate }).roadAccess;
      must(coordinate(roadAccess) && near(r.requestedStart, roadAccess), 'road start differs from port road-access reference');
      must(near(r.requestedEnd, [d!.longitude, d!.latitude]), 'road endpoint differs from published catalog coordinate');
      must(r.profile === 'driving' && finite(r.distanceMeters) && r.distanceMeters > 0 && finite(r.durationSeconds) && Array.isArray(r.snapDistancesMeters) && r.snapDistancesMeters.length === 2 && r.snapDistancesMeters.every(finite), 'invalid OSRM distance/profile');
      const pair = `r:${r.destinationId}:${r.gatewayId}`; must(!pairs.has(pair), 'duplicate road pair'); pairs.add(pair);
      const g = model.gateways.indexOf(gateway!), values = model.dense?.destinations[r.destinationId];
      must(values && 'inlandFreight' in values, 'missing exact road destination input');
      if (values && 'inlandFreight' in values) {
        const miles = r.distanceMeters / 1609.344;
        must(Math.abs(values.inlandMiles[g] - miles) < 1e-6 && Math.abs(values.inlandFreight[g] - miles * gateway!.perMile) < 1e-6 && Math.abs(values.inlandDays[g] - miles / model.assumptions.inlandMilesPerDay) < 1e-6, 'destination costs do not reconcile to exported road distance');
      }
    }
  };
  for (const route of model.oceanRoutes ?? []) validateRoute(route, true);
  for (const route of model.roadRoutes ?? []) validateRoute(route, false);
}
