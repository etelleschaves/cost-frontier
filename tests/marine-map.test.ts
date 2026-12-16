import { describe, expect, it } from 'vitest';
import { routeBounds, routeGeometryPoints } from '../apps/web/src/isocost/mapGeometry';

describe('full-journey camera bounds', () => {
  it('keeps the Panama passage visible rather than fitting only northern endpoints', () => {
    const path = routeGeometryPoints({ type: 'MultiLineString', coordinates: [
      [[122, 31], [180, 35]], [[-180, 35], [-79.6, 8.9], [-79.9, 9.3], [-81, 32]],
    ] });
    const bounds = routeBounds(path);
    expect(bounds[0][1]).toBe(8.9);
    expect(bounds[1][1]).toBe(35);
    expect(bounds[1][0] - bounds[0][0]).toBeLessThan(180);
    expect(path).toHaveLength(6);
  });

  it('preserves inland road bends beyond the port and warehouse endpoints', () => {
    const path = routeGeometryPoints({ type: 'LineString', coordinates: [[-74, 40.7], [-74.3, 40.5], [-75.2, 40.7]] });
    expect(routeBounds(path)[0][1]).toBe(40.5);
    expect(routeGeometryPoints()).toEqual([]);
  });
});
