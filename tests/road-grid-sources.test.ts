import { expect, test } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { SurfaceSourceWriter } from '../apps/web/src/isocost/surfaceSources';
import type { SurfaceResult } from '../apps/web/src/isocost/surface';

const layer = () => ({ type: 'FeatureCollection' as const, features: [] });
const result = (key: string): SurfaceResult => ({ costFieldKey: key, costBands: layer(), gatewayRegions: layer(), gatewayFrontier: layer(), budgetBoundary: layer(), budgetFrontier: layer(), unaffordable: layer(), unavailable: layer(), noRoad: layer(), stats: { landCells: 1, feasibleCells: 1, affordableCells: 1 } });
function mapSources() {
  const sources = Object.fromEntries(['cost-bands', 'gateway-regions', 'gateway-frontier', 'budget-boundary', 'unaffordable', 'unavailable', 'no-road'].map(id => [id, { calls: [] as FeatureCollection[], setData(data: FeatureCollection) { this.calls.push(data); } }]));
  return { sources, getSource(id: string) { return sources[id]; } };
}

test('budget updates send only affordability geometry; changed cost inputs refresh every fixed source', () => {
  const writer = new SurfaceSourceWriter(), map = mapSources();
  const first = result('snapshot-a:origin-a:cargo-80000'); writer.update(map, first);
  // A worker reply has new object references even when the fixed field is equal.
  const budgetOnly = result(first.costFieldKey!); writer.update(map, budgetOnly);
  expect(map.sources['cost-bands'].calls).toEqual([first.costBands]);
  expect(map.sources['gateway-frontier'].calls).toEqual([first.gatewayFrontier]);
  expect(map.sources['no-road'].calls).toEqual([first.noRoad]);
  expect(map.sources['budget-boundary'].calls).toEqual([first.budgetFrontier, budgetOnly.budgetFrontier]);
  const changed = result('snapshot-a:origin-b:cargo-80000'); writer.update(map, changed);
  expect(map.sources['cost-bands'].calls).toEqual([first.costBands, changed.costBands]);
});

test('map recreation, style reset and replaced sources are refilled even with the same field key', () => {
  const writer = new SurfaceSourceWriter(), surface = result('same-key'), first = mapSources(), recreated = mapSources();
  writer.update(first, surface); writer.update(recreated, surface);
  expect(recreated.sources['cost-bands'].calls).toEqual([surface.costBands]);
  writer.reset(); writer.update(recreated, surface);
  expect(recreated.sources['cost-bands'].calls).toHaveLength(2);
  recreated.sources['no-road'] = mapSources().sources['no-road']; writer.update(recreated, surface);
  expect(recreated.sources['no-road'].calls).toEqual([surface.noRoad]);
});

test('unavailable and legacy replies cannot leave stale cached colors behind', () => {
  const writer = new SurfaceSourceWriter(), map = mapSources(), surface = result('same-key');
  writer.update(map, surface); writer.update(map, null);
  expect(map.sources['cost-bands'].calls.at(-1)?.features).toEqual([]);
  writer.update(map, surface);
  expect(map.sources['cost-bands'].calls).toHaveLength(3);
  const legacy = { ...surface, costFieldKey: undefined }; writer.update(map, legacy); writer.update(map, legacy);
  expect(map.sources['cost-bands'].calls).toHaveLength(5);
});
