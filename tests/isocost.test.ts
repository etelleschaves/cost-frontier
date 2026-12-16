import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertIsocostModel, createIsocostModel, DEFAULT_SCENARIO, evaluateDestination, greatCircleMiles, type IsocostModel, type IsocostScenario } from '../apps/web/src/isocost/model';
import { buildSurface, pointInGeometry } from '../apps/web/src/isocost/surface';

// Keep the v1 development illustration independent of the production v2 artifact.
const sourceText = readFileSync(new URL('../apps/web/public/snapshots/current/snapshot.json', import.meta.url), 'utf8');
const world = JSON.parse(readFileSync(new URL('../apps/web/public/maps/world.geojson', import.meta.url), 'utf8'));
const model: IsocostModel = createIsocostModel(JSON.parse(sourceText), world);
model.provenance.sourceSnapshotSha256 = createHash('sha256').update(sourceText).digest('hex');
const chicago = model.destinations.find(d => d.name === 'Chicago')!;
const winner = (scenario: IsocostScenario) => evaluateDestination(model, chicago, scenario).filter(r => r.feasible).sort((a, b) => a.total - b.total)[0];

describe('illustrative isocost economics and provenance', () => {
  it('uses the accepted OSDK location release and identifies locally authored assumptions', () => {
    expect(() => assertIsocostModel(model)).not.toThrow();
    expect(model.provenance.kind).toBe('local-illustrative-model');
    expect(model.provenance.locations).toBe('foundry-osdk-export');
    expect(model.provenance.sourceSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(model.provenance.statement).toContain('not a Foundry-exported dataset');
    expect(model.destinations).toHaveLength(24);
    expect(model.grid).toEqual({ width: 200, height: 120, bounds: [-125, 24, -66, 50], projection: 'mercator' });
    expect(model.assumptions.freightPerspective).toBe('assumed-customer-charge');
    expect(model.assumptions.capitalPeriod).toBe('departure-to-arrival');
  });

  it('does not promote a seeded source to Foundry provenance', () => {
    const source = JSON.parse(readFileSync(new URL('../apps/web/public/snapshots/current/snapshot.json', import.meta.url), 'utf8'));
    source.manifest.provenance = 'seeded-local';
    expect(() => createIsocostModel(source, { type: 'FeatureCollection', features: [] })).toThrow('accepted Foundry');
  });

  it('uses miles and customer USD, adding only departure-to-arrival capital in economic mode', () => {
    expect(greatCircleMiles({ longitude: 0, latitude: 0 }, { longitude: 1, latitude: 0 })).toBeCloseTo(69.0934189855, 7);
    const la = model.gateways[0];
    const route = evaluateDestination(model, la, DEFAULT_SCENARIO)[0];
    expect(route.inlandMiles).toBe(0);
    expect(route.freight).toBe(3000);
    expect(route.transitDays).toBe(24);
    expect(route.capital).toBeCloseTo(80000 * 0.12 * 24 / 365, 10);
    expect(route.total).toBeCloseTo(3631.232876712329, 9);
    const freightOnly = evaluateDestination(model, la, { ...DEFAULT_SCENARIO, costBasis: 'freight' })[0];
    expect(freightOnly.total).toBe(3000);
    expect(freightOnly.capital).toBe(route.capital);
  });

  it('switches Chicago from Savannah to LA as cargo value makes time more expensive', () => {
    const low = winner(DEFAULT_SCENARIO), high = winner({ ...DEFAULT_SCENARIO, cargoValue: 400000 });
    expect(low.gatewayId).toMatch(/gateway-sav$/);
    expect(low.total).toBeCloseTo(5439.0949637123895, 7);
    expect(low.transitDays).toBeCloseTo(36.88822058127363, 7);
    expect(high.gatewayId).toMatch(/gateway-la$/);
    expect(high.total).toBeCloseTo(8568.284479597254, 7);
  });

  it('filters deadlines before minimizing and applies disruption only to LA', () => {
    expect(winner({ ...DEFAULT_SCENARIO, maxDays: 30 }).gatewayId).toMatch(/gateway-la$/);
    expect(winner({ ...DEFAULT_SCENARIO, maxDays: 30, laDelayDays: 10 })).toBeUndefined();
    const before = evaluateDestination(model, chicago, DEFAULT_SCENARIO);
    const after = evaluateDestination(model, chicago, { ...DEFAULT_SCENARIO, laDelayDays: 7 });
    expect(after[0].transitDays - before[0].transitDays).toBe(7);
    expect(after[0].freight).toBe(before[0].freight);
    expect(after[0].capital - before[0].capital).toBeCloseTo(80000 * 0.12 * 7 / 365, 9);
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  it('rejects invalid and incomplete scenario inputs', () => {
    for (const invalid of [{ budget: NaN }, { cargoValue: -1 }, { annualRate: 12 }, { maxDays: undefined }]) {
      expect(() => evaluateDestination(model, chicago, { ...DEFAULT_SCENARIO, ...invalid } as IsocostScenario)).toThrow();
    }
  });
});

describe('fixed geographic dense surface', () => {
  it('covers mainland land samples and agrees with the independent Chicago route calculation', () => {
    const result = buildSurface(model, DEFAULT_SCENARIO);
    expect(result.stats).toEqual({ landCells: 13438, feasibleCells: 13438, affordableCells: 13438 });
    expect(result.unavailable.features).toHaveLength(0);
    expect(result.unaffordable.features).toHaveLength(0);
    const atChicago = result.costBands.features.filter(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry));
    expect(atChicago).toHaveLength(1);
    expect(atChicago[0].properties).toEqual({ cost: 5000, upperCost: 5500 });
    const service = result.gatewayRegions.features.filter(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry));
    expect(service).toHaveLength(1);
    expect(service[0].properties.gatewayId).toMatch(/gateway-sav$/);
    // Offshore is modeled for interpolation, then clipped out of rendered geography.
    for (const layer of [result.costBands, result.gatewayRegions, result.budgetBoundary]) {
      expect(layer.features.some(f => pointInGeometry(-75, 30, f.geometry))).toBe(false);
    }
  });

  it('changes only budget masks and affordable counts when budget moves', () => {
    const high = buildSurface(model, DEFAULT_SCENARIO);
    const low = buildSurface(model, { ...DEFAULT_SCENARIO, budget: 5000 });
    expect(low.costBands).toBe(high.costBands);
    expect(low.gatewayRegions).toBe(high.gatewayRegions);
    expect(low.unavailable).toBe(high.unavailable);
    expect(low.stats.feasibleCells).toBe(high.stats.feasibleCells);
    expect(low.stats.affordableCells).toBe(9233);
    expect(low.stats.affordableCells).toBeLessThan(high.stats.affordableCells);
    expect(low.unaffordable.features.some(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry))).toBe(true);
    expect(low.budgetBoundary.features.some(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry))).toBe(false);
  });

  it('renders no-service separately without creating monetary sentinel contours', () => {
    const result = buildSurface(model, { ...DEFAULT_SCENARIO, maxDays: 1, budget: 1000000 });
    expect(result.costBands.features).toHaveLength(0);
    expect(result.gatewayRegions.features).toHaveLength(0);
    expect(result.budgetBoundary.features).toHaveLength(0);
    expect(result.unaffordable.features).toHaveLength(0);
    expect(result.stats.feasibleCells).toBe(0);
    expect(result.stats.affordableCells).toBe(0);
    expect(result.unavailable.features).toHaveLength(1);
    expect(pointInGeometry(chicago.longitude, chicago.latitude, result.unavailable.features[0].geometry)).toBe(true);
  });

  it('shows a feasible but non-cheapest unrestricted route when the deadline removes Savannah', () => {
    const result = buildSurface(model, { ...DEFAULT_SCENARIO, maxDays: 30 });
    const gateway = result.gatewayRegions.features.find(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry));
    expect(gateway?.properties.gatewayId).toMatch(/gateway-la$/);
    const band = result.costBands.features.find(f => pointInGeometry(chicago.longitude, chicago.latitude, f.geometry));
    expect(band?.properties).toEqual({ cost: 5500, upperCost: 6000 });
    expect(result.stats.feasibleCells).toBeLessThan(result.stats.landCells);
    expect(result.unavailable.features).not.toHaveLength(0);
  });

  it('keeps freight-only surfaces invariant to cargo value and capital rate', () => {
    const a = buildSurface(model, { ...DEFAULT_SCENARIO, costBasis: 'freight' });
    const b = buildSurface(model, { ...DEFAULT_SCENARIO, costBasis: 'freight', cargoValue: 500000, annualRate: 0.3 });
    expect(b.costBands).toEqual(a.costBands);
    expect(b.gatewayRegions).toEqual(a.gatewayRegions);
    expect(b.stats).toEqual(a.stats);
  });
});
