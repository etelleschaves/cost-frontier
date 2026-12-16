import type { Destination, Gateway, RoadRoute } from './model';

const SERVICE = 'https://router.project-osrm.org/route/v1/driving/';
const coordinate = (value: unknown): value is [number, number] => Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
const nonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const abortError = () => new DOMException('Route request cancelled', 'AbortError');

export function routeSelectionKey(revision: string, destination: Destination, gateways: Gateway[]): string {
  return JSON.stringify([revision, destination.id, destination.longitude, destination.latitude, gateways.map(g => [g.id, g.roadAccess])]);
}

/** Tokens reject late replies even after A → B → A or a same-point retry. */
export class RouteRequestGate {
  private key = ''; private revision = 0;
  select(key: string) { if (key !== this.key) { this.key = key; this.revision++; } }
  invalidate() { this.revision++; }
  start() { return { key: this.key, revision: ++this.revision }; }
  accepts(token: { key: string; revision: number }) { return token.key === this.key && token.revision === this.revision; }
}

export function roadRequestUrl(gateway: Gateway, destination: Destination): string {
  if (!coordinate(gateway.roadAccess) || !coordinate([destination.longitude, destination.latitude])) throw new Error('Road reference coordinates are unavailable.');
  return `${SERVICE}${gateway.roadAccess.join(',')};${destination.longitude},${destination.latitude}?overview=full&geometries=geojson&steps=false&alternatives=false&generate_hints=false&radiuses=2000;2000`;
}

/** Accept network distances and geometry together; never substitute a straight line. */
export function parseRoadResponse(value: unknown, gateway: Gateway, destination: Destination, sourceUrl: string, retrievedAt: string): RoadRoute {
  const data = value as { code?: string; data_version?: string; routes?: Array<{ distance?: number; duration?: number; geometry?: { type?: string; coordinates?: unknown[] } }>; waypoints?: Array<{ location?: unknown; distance?: number }> };
  const route = data?.routes?.[0], start = data?.waypoints?.[0], end = data?.waypoints?.[1];
  if (data?.code !== 'Ok' || !route || !nonnegative(route.distance) || !nonnegative(route.duration) || route.geometry?.type !== 'LineString' || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2 || !route.geometry.coordinates.every(coordinate) || !coordinate(start?.location) || !coordinate(end?.location)) throw new Error('No complete driving route was returned.');
  if (!Number.isFinite(start.distance) || !Number.isFinite(end.distance) || start.distance! < 0 || end.distance! < 0 || start.distance! > 2000 || end.distance! > 2000) throw new Error('This point is more than 2 km from the routable road network.');
  const points = route.geometry.coordinates as [number, number][];
  if (Math.abs(points[0][0] - start.location[0]) > .00001 || Math.abs(points[0][1] - start.location[1]) > .00001 || Math.abs(points.at(-1)![0] - end.location[0]) > .00001 || Math.abs(points.at(-1)![1] - end.location[1]) > .00001) throw new Error('Road geometry endpoints do not match the returned road references.');
  return {
    id: `live-osrm:${gateway.id}:${destination.longitude},${destination.latitude}`,
    gatewayId: gateway.id, destinationId: destination.id, destinationKind: 'grid', facilityId: null,
    geometry: { type: 'LineString', coordinates: points }, distanceMeters: route.distance, durationSeconds: route.duration,
    profile: 'driving', endpointPrecision: 'point', requestedStart: [...gateway.roadAccess!], requestedEnd: [destination.longitude, destination.latitude],
    snappedStart: start.location, snappedEnd: end.location, snapDistancesMeters: [start.distance!, end.distance!],
    sourceUrl, retrievedAt, dataVersion: typeof data.data_version === 'string' ? data.data_version : null,
    note: 'Live OSRM/OpenStreetMap general driving route. Not an HGV-approved route. Modeled inland days use road miles / 480, not OSRM driving duration. Not a Foundry snapshot record.',
  };
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const cleanup = () => signal.removeEventListener('abort', abort);
    const timer = setTimeout(() => { cleanup(); resolve(); }, milliseconds);
    const abort = () => { clearTimeout(timer); cleanup(); reject(abortError()); };
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** One queue for this browser session: no parallel requests or burst retries. */
export class RoadRouteClient {
  private queue: Promise<unknown> = Promise.resolve();
  private lastStarted = -Infinity;
  private cache = new Map<string, { route: RoadRoute; cachedAt: number }>();
  constructor(private fetcher: typeof fetch = (...args) => globalThis.fetch(...args), private now = () => Date.now()) {}

  async route(revision: string, gateway: Gateway, destination: Destination, signal: AbortSignal): Promise<RoadRoute> {
    const url = roadRequestUrl(gateway, destination), key = `${revision}:${gateway.id}:${url}`;
    const work = this.queue.catch(() => undefined).then(async () => {
      if (signal.aborted) throw abortError();
      const cached = this.cache.get(key);
      if (cached && this.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
        this.cache.delete(key); this.cache.set(key, cached);
        return { ...cached.route, destinationId: destination.id };
      }
      await pause(Math.max(0, 1100 - (this.now() - this.lastStarted)), signal);
      if (signal.aborted) throw abortError();
      this.lastStarted = this.now();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      const timeout = setTimeout(() => controller.abort(), 18000);
      try {
        const response = await this.fetcher(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' });
        if (!response.ok) throw new Error(`Road service unavailable (${response.status}).`);
        const route = parseRoadResponse(await response.json(), gateway, destination, url, new Date(this.now()).toISOString());
        if (signal.aborted) throw abortError();
        this.cache.set(key, { route, cachedAt: this.now() });
        while (this.cache.size > 36) this.cache.delete(this.cache.keys().next().value!);
        return route;
      } catch (error) {
        if (signal.aborted) throw abortError();
        if (controller.signal.aborted) throw new Error('Road service timed out. Try this point again.');
        throw error;
      } finally { clearTimeout(timeout); signal.removeEventListener('abort', cancel); }
    });
    this.queue = work.catch(() => undefined);
    return work;
  }

  async routes(revision: string, gateways: Gateway[], destination: Destination, signal: AbortSignal): Promise<{ routes: RoadRoute[]; errors: string[] }> {
    const routes: RoadRoute[] = [], errors: string[] = [];
    for (const gateway of gateways) {
      try { routes.push(await this.route(revision, gateway, destination, signal)); }
      catch (error) { if (signal.aborted) throw abortError(); errors.push(`${gateway.name}: ${error instanceof Error ? error.message : 'Route unavailable.'}`); }
    }
    return { routes, errors };
  }
}

export const roadRouteClient = new RoadRouteClient();
