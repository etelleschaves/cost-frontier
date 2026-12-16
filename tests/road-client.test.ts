import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { parseRoadResponse, RoadRouteClient, RouteRequestGate, roadRequestUrl, routeSelectionKey } from '../apps/web/src/isocost/roadClient';
import type { Destination, Gateway } from '../apps/web/src/isocost/model';

const gateway: Gateway = { id: 'gateway-la', name: 'Los Angeles', longitude: -118, latitude: 33, roadAccess: [-118.2, 33.7], baseFreight: 3000, baseDays: 24, perMile: .9 };
const point: Destination = { id: 'point-test', name: 'Map point', longitude: -87.6, latitude: 41.9 };
const response = () => ({ code: 'Ok', data_version: '2026-11-23', waypoints: [{ location: [-118.2, 33.7], distance: 1 }, { location: [-87.6, 41.9], distance: 12 }], routes: [{ distance: 3200000, duration: 100000, geometry: { type: 'LineString', coordinates: [[-118.2, 33.7], [-100, 39], [-87.6, 41.9]] } }] });

describe('live road response integrity', () => {
  test('stale selection and retry replies cannot be accepted, including returning to the same point', () => {
    const gate = new RouteRequestGate(); gate.select('A'); const first = gate.start();
    expect(gate.accepts(first)).toBe(true);
    gate.select('B'); expect(gate.accepts(first)).toBe(false);
    gate.select('A'); const current = gate.start();
    expect(gate.accepts(first)).toBe(false); expect(gate.accepts(current)).toBe(true);
    gate.invalidate(); expect(gate.accepts(current)).toBe(false);
  });
  test('keeps service distance, full geometry, snap precision and live provenance together', () => {
    const value = parseRoadResponse(response(), gateway, point, roadRequestUrl(gateway, point), '2026-11-23T12:00:00.000Z');
    expect(value.distanceMeters).toBe(3200000);
    expect(value.geometry.coordinates).toHaveLength(3);
    expect(value.requestedStart).toEqual(gateway.roadAccess);
    expect(value.snapDistancesMeters).toEqual([1, 12]);
    expect(value.destinationKind).toBe('grid');
    expect(value.sourceUrl).toContain('overview=full');
  });
  test('rejects missing routes, invalid geometry and excessive snapping', () => {
    expect(() => parseRoadResponse({ code: 'NoRoute' }, gateway, point, '', '')).toThrow();
    const bad = response(); bad.routes[0].geometry.coordinates[1][0] = NaN;
    expect(() => parseRoadResponse(bad, gateway, point, '', '')).toThrow();
    const far = response(); far.waypoints[1].distance = 2001;
    expect(() => parseRoadResponse(far, gateway, point, '', '')).toThrow(/2 km/);
    const mismatch = response(); mismatch.routes[0].geometry.coordinates[0][0] -= 1;
    expect(() => parseRoadResponse(mismatch, gateway, point, '', '')).toThrow(/endpoints/);
  });
  test('request keys change with destination, release or road reference, not scenario inputs', () => {
    const original = routeSelectionKey('release', point, [gateway]);
    expect(routeSelectionKey('release2', point, [gateway])).not.toBe(original);
    expect(routeSelectionKey('release', { ...point, longitude: point.longitude + .1 }, [gateway])).not.toBe(original);
    expect(routeSelectionKey('release', point, [{ ...gateway, roadAccess: [-118.3, 33.7] }])).not.toBe(original);
    expect(() => roadRequestUrl({ ...gateway, roadAccess: undefined }, point)).toThrow();
  });
});

describe('road request queue and cache', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-23T12:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  test('default browser fetch keeps its global receiver', async () => {
    const fetcher = vi.fn(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(new Response(JSON.stringify(response()), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetcher);
    const pending = new RoadRouteClient().route('release', gateway, point, new AbortController().signal);
    await vi.runAllTimersAsync(); await pending;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  test('spaces network starts globally by at least 1.1 seconds and reuses valid cached input', async () => {
    const starts: number[] = [];
    const fetcher = vi.fn(async () => { starts.push(Date.now()); return new Response(JSON.stringify(response()), { status: 200 }); });
    const client = new RoadRouteClient(fetcher as typeof fetch), signal = new AbortController().signal;
    const a = client.route('release', gateway, point, signal);
    const b = client.route('release', { ...gateway, id: 'gateway-second' }, point, signal);
    await vi.runAllTimersAsync(); await Promise.all([a, b]);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1100);
    await client.route('release', gateway, point, signal);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  test('aborted queued work never reaches the public service', async () => {
    const fetcher = vi.fn(), client = new RoadRouteClient(fetcher), controller = new AbortController();
    controller.abort();
    await expect(client.route('release', gateway, point, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  test('a late response after abort is rejected and never cached', async () => {
    let release!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const client = new RoadRouteClient(fetcher as typeof fetch), controller = new AbortController();
    const pending = client.route('release', gateway, point, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0); controller.abort();
    release(new Response(JSON.stringify(response()), { status: 200 })); await rejected;
    fetcher.mockImplementation(async () => new Response(JSON.stringify(response()), { status: 200 }));
    const retry = client.route('release', gateway, point, new AbortController().signal);
    await vi.runAllTimersAsync(); await retry;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  test('failed gateways remain absent and can be retried without refetching successes', async () => {
    let failed = true;
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('-118.3') && failed) return new Response('', { status: 503 });
      const value = response(); if (String(url).includes('-118.3')) { value.waypoints[0].location[0] = -118.3; value.routes[0].geometry.coordinates[0][0] = -118.3; }
      return new Response(JSON.stringify(value), { status: 200 });
    });
    const client = new RoadRouteClient(fetcher as typeof fetch), signal = new AbortController().signal;
    const gateways = [gateway, { ...gateway, id: 'gateway-second', roadAccess: [-118.3, 33.7] as [number, number] }];
    const first = client.routes('release', gateways, point, signal); await vi.runAllTimersAsync();
    expect((await first).routes).toHaveLength(1);
    failed = false;
    const second = client.routes('release', gateways, point, signal); await vi.runAllTimersAsync();
    expect((await second).routes).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
