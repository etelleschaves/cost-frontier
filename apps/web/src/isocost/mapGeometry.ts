import type { Destination } from './model';
import type { LineString, MultiLineString } from 'geojson';

type Point = Pick<Destination, 'longitude' | 'latitude'>;
const longitude = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;

/** Camera bounds must include the exported sea/road path, not only its endpoints. */
export function routeGeometryPoints(geometry?: LineString | MultiLineString): Point[] {
  if (!geometry) return [];
  const points = geometry.type === 'LineString' ? geometry.coordinates : geometry.coordinates.flat();
  return points.map(point => ({ longitude: point[0], latitude: point[1] }));
}

/** A schematic connection, split at ±180° so it never draws across the map. */
export function schematicConnection(start: Point, end: Point): [number, number][][] {
  const from = longitude(start.longitude), to = from + longitude(end.longitude - start.longitude);
  const first: [number, number] = [from, start.latitude];
  if (to >= -180 && to <= 180) return [[first, [to, end.latitude]]];
  const edge = to > 180 ? 180 : -180;
  const latitude = start.latitude + (end.latitude - start.latitude) * (edge - from) / (to - from);
  return [[first, [edge, latitude]], [[-edge, latitude], [longitude(to), end.latitude]]];
}

/** Smallest longitude interval containing all route points, possibly unwrapped. */
export function routeBounds(points: Point[]): [[number, number], [number, number]] {
  if (!points.length) throw new Error('A route camera needs at least one location.');
  const values = points.map(point => ((point.longitude % 360) + 360) % 360).sort((a, b) => a - b);
  let largest = -1, start = values[0];
  for (let index = 0; index < values.length; index++) {
    const next = values[(index + 1) % values.length] + (index === values.length - 1 ? 360 : 0);
    if (next - values[index] > largest) { largest = next - values[index]; start = next % 360; }
  }
  const unwrapped = values.map(value => value < start ? value + 360 : value);
  let west = Math.min(...unwrapped), east = Math.max(...unwrapped);
  if ((west + east) / 2 > 180) { west -= 360; east -= 360; }
  return [[west, Math.min(...points.map(point => point.latitude))], [east, Math.max(...points.map(point => point.latitude))]];
}
