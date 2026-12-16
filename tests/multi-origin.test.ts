import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractMultiOriginIsocost } from '../tools/export-multi-origin/index';
import { assertIsocostModel, DEFAULT_SCENARIO, evaluateDestination, evaluateDistance, getFoundryRouteOptions, isMultiOriginIsocostModel, nearestGridSample, resolveOrigin, type MultiOriginIsocostModel } from '../apps/web/src/isocost/model';
import { buildSurface, pointInGeometry } from '../apps/web/src/isocost/surface';
import { routeBounds, schematicConnection } from '../apps/web/src/isocost/mapGeometry';

// Local reference fixtures only. Extraction is in memory and never publishes data.
const directory = new URL('../tools/foundry-multi-origin/fixtures/', import.meta.url);
const records = JSON.parse(readFileSync(new URL('reference-records.json', directory), 'utf8'));
const control = JSON.parse(readFileSync(new URL('reference-control.json', directory), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('reference-validation.json', directory), 'utf8'));
const extracted = await extractMultiOriginIsocost({ readControl: async () => [{ ...control }], readRecords: async () => [...records].reverse() }, '2026-11-23T05:00:00.000Z');
const candidate: unknown = extracted.model;
assertIsocostModel(candidate);
if (!isMultiOriginIsocostModel(candidate)) throw new Error('Reference fixture must use v3.');
const model = candidate;
const chicago = model.destinations.find(destination => destination.name === 'Chicago')!;
const shanghai = model.origins.find(origin => origin.sourceCode === 'CNSGH')!;
const mundra = model.origins.find(origin => origin.sourceCode === 'INMUN')!;
const scenario = { ...DEFAULT_SCENARIO, originId: shanghai.id };
const winningRoute = (originId: string, cargoValue = 80000, maxDays = 45) => evaluateDestination(model, chicago, { ...scenario, originId, cargoValue, maxDays }).filter(route => route.feasible).sort((a, b) => a.total - b.total)[0];

describe('factorized multi-origin Foundry consumption', () => {
  it('matches the complete producer/exporter contract, default origin and published scope', () => {
    expect(() => assertIsocostModel(model)).not.toThrow();
    expect(model.origins).toHaveLength(25);
    expect(model.originIds).toEqual(model.origins.map(origin => origin.id));
    expect(model.defaultOriginId).toBe(shanghai.id);
    expect(resolveOrigin(model, DEFAULT_SCENARIO)).toBe(shanghai);
    expect(model.originCatalog.excludedLclOnlyCount).toBe(14);
    expect(model.export.counts).toEqual({ isocostModel: 1, isocostGridChunk: 120, isocostDestination: 24, isocostOrigin: 25 });
    expect(model.dense.land.filter(Boolean)).toHaveLength(13438);
    expect(model.export.sourcePayloadSha256).toBe(control.sourcePayloadSha256);
  });

  it('changes actual route costs, transit and gateway choice when origin changes', () => {
    const fromShanghai = winningRoute(shanghai.id), fromMundra = winningRoute(mundra.id);
    expect(fromShanghai.gatewayId).toBe(expected.chicagoShanghai80000.gatewayId);
    expect(fromShanghai.total).toBeCloseTo(expected.chicagoShanghai80000.total, 8);
    expect(fromShanghai.transitDays).toBeCloseTo(expected.chicagoShanghai80000.transitDays, 8);
    expect(fromMundra.gatewayId).toBe(expected.chicagoMundra80000.gatewayId);
    expect(fromMundra.total).toBeCloseTo(expected.chicagoMundra80000.total, 8);
    expect(fromMundra.transitDays).toBeCloseTo(expected.chicagoMundra80000.transitDays, 8);
    expect(fromMundra.total).not.toBe(fromShanghai.total);
    expect(winningRoute(shanghai.id, 300000).gatewayId).toBe(expected.chicagoShanghai300000.gatewayId);
    expect(winningRoute(shanghai.id, 80000, 30).gatewayId).toMatch(/gateway-la$/);
    expect(winningRoute(mundra.id, 80000, 30).gatewayId).toMatch(/gateway-ny$/);
  });

  it('adds exported factors for exact city records without using legacy pricing coefficients', () => {
    const changed = structuredClone(model);
    const values = changed.dense.destinations[chicago.id];
    values.inlandFreight = [111, 222, 333]; values.inlandDays = [1, 2, 3]; values.inlandMiles = [17, 19, 23];
    changed.gateways.forEach(gateway => { gateway.baseFreight = 999999; gateway.perMile = 999; gateway.baseDays = 999; });
    changed.assumptions.distanceFactor = 99; changed.assumptions.inlandMilesPerDay = 1;
    const routes = evaluateDestination(changed, chicago, scenario);
    expect(routes.map(route => route.freight)).toEqual([3111, 3422, 3783]);
    expect(routes.map(route => route.transitDays)).toEqual([25, 37, 36]);
    expect(routes.map(route => route.inlandMiles)).toEqual([17, 19, 23]);
    expect(routes[0].capital).toBeCloseTo(80000 * .12 * 25 / 365, 10);
    expect(() => evaluateDistance(changed, changed.gateways[0], 100, scenario)).toThrow('local pricing reconstruction');
  });

  it('uses exported grid factors for clicks and applies delay only to LA', () => {
    const changed = structuredClone(model);
    const point = { id: 'point-test', name: 'Grid sample', longitude: -98.2, latitude: 39.4 };
    const sample = nearestGridSample(changed, point);
    changed.dense.inlandFreight[0][sample.index] = 123;
    changed.dense.inlandDays[0][sample.index] = 2;
    changed.dense.inlandMiles[0][sample.index] = 25;
    const before = evaluateDestination(changed, point, scenario);
    const delayed = evaluateDestination(changed, point, { ...scenario, laDelayDays: 7 });
    expect(before).toEqual(getFoundryRouteOptions(changed, sample.index, scenario));
    expect(before[0]).toMatchObject({ freight: 3123, transitDays: 26, inlandMiles: 25 });
    expect(delayed[0].transitDays).toBe(33);
    expect(delayed[0].freight).toBe(before[0].freight);
    expect(delayed.slice(1)).toEqual(before.slice(1));
  });

  it('never silently substitutes Shanghai for an unknown explicit origin or a missing city record', () => {
    const unknown = { ...scenario, originId: 'not-in-this-release' };
    expect(() => resolveOrigin(model, unknown)).toThrow('Unknown origin');
    expect(() => evaluateDestination(model, chicago, unknown)).toThrow('Unknown origin');
    expect(() => buildSurface(model, unknown)).toThrow('Unknown origin');
    const changed = structuredClone(model); delete changed.dense.destinations[chicago.id];
    expect(() => evaluateDestination(changed, chicago, scenario)).toThrow('missing destination');
  });

  it('invalidates the geographic field for origin changes but keeps budget-only updates invariant', () => {
    const fromShanghai = buildSurface(model, scenario);
    const fromMundra = buildSurface(model, { ...scenario, originId: mundra.id });
    const smallerBudget = buildSurface(model, { ...scenario, originId: mundra.id, budget: 4000 });
    expect(fromMundra.costBands).not.toBe(fromShanghai.costBands);
    expect(fromMundra.gatewayRegions).not.toBe(fromShanghai.gatewayRegions);
    expect(smallerBudget.costBands).toBe(fromMundra.costBands);
    expect(smallerBudget.gatewayRegions).toBe(fromMundra.gatewayRegions);
    expect(smallerBudget.stats.affordableCells).toBeLessThan(fromMundra.stats.affordableCells);
    const winner = fromMundra.gatewayRegions.features.find(feature => pointInGeometry(chicago.longitude, chicago.latitude, feature.geometry));
    expect(winner?.properties.gatewayId).toBe(expected.chicagoMundra80000.gatewayId);
  });

  it('rejects incomplete or mismatched origin/factor metadata', () => {
    const mutations: Array<(value: MultiOriginIsocostModel) => void> = [
      value => { value.origins.pop(); },
      value => { value.originIds.reverse(); },
      value => { value.defaultOriginId = 'missing'; },
      value => { value.origin.longitude = 0; },
      value => { value.origins[0].baseFreight.pop(); },
      value => { value.origins[0].baseTransitDays[0] = -1; },
      value => { value.origins[0].coordinateSourceUrl = ''; },
      value => { value.originCatalog.excludedLclOnlyCount = 0; },
      value => { value.transport!.factorization = 'recompute-locally'; },
      value => { value.dense.inlandFreight[0].pop(); },
      value => { value.dense.inlandDays[2][1] = NaN; },
      value => { value.dense.destinations[chicago.id].inlandFreight.pop(); },
      value => { delete value.export.counts.isocostOrigin; },
    ];
    for (const mutate of mutations) { const changed = structuredClone(model); mutate(changed); expect(() => assertIsocostModel(changed)).toThrow(); }
  });
});

describe('origin route geometry and camera bounds', () => {
  it('splits eastbound and westbound Pacific connections at the antimeridian', () => {
    expect(schematicConnection({ longitude: 170, latitude: 10 }, { longitude: -170, latitude: 30 })).toEqual([[[170, 10], [180, 20]], [[-180, 20], [-170, 30]]]);
    expect(schematicConnection({ longitude: -170, latitude: 30 }, { longitude: 170, latitude: 10 })).toEqual([[[-170, 30], [-180, 20]], [[180, 20], [170, 10]]]);
    expect(schematicConnection({ longitude: 5, latitude: 50 }, { longitude: -75, latitude: 40 })).toHaveLength(1);
  });

  it('fits the shortest wrapped longitude interval containing Shanghai and the US route', () => {
    const points = [shanghai, model.gateways[0], chicago];
    const [[west, south], [east, north]] = routeBounds(points);
    expect(east - west).toBeLessThan(180);
    for (const point of points) {
      // Longitude wrapping can round interval endpoints slightly.
      expect([point.longitude - 360, point.longitude, point.longitude + 360].some(value => value >= west - 1e-10 && value <= east + 1e-10)).toBe(true);
      expect(point.latitude).toBeGreaterThanOrEqual(south);
      expect(point.latitude).toBeLessThanOrEqual(north);
    }
  });
});
