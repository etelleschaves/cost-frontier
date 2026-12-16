import type { RoadGridIsocostModel, RoadGridStatus } from './model';
const STATUSES: RoadGridStatus[] = ['no-route', 'offshore', 'routed', 'snap-too-far'];
const keys = (value: object, expected: string[]) => Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const must = (value: unknown, message: string): void => { if (!value) throw new Error(`Road grid: ${message}`); };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const point = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v)) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
const nonempty = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function assertRoadGridInputs(model: RoadGridIsocostModel): void {
  const source = model.roadGrid, dense = model.dense, width = model.version === 'isocost-4.3.0' ? 400 : 200, height = model.version === 'isocost-4.3.0' ? 240 : 120, size = width * height;
  must(model.grid.width === width && model.grid.height === height, 'grid dimensions do not match model version');
  must(source && keys(source, ['schemaVersion','gridCellLocation','serviceUrl','profile','retrievedAt','completedAt','maxSnapDistanceMeters','dataVersions','requestCount','sourceResponseDigestSha256','sourceMatrixSha256','note','statusCounts']), 'source metadata keys differ');
  must(source.schemaVersion === 'road-grid-source-1' && source.gridCellLocation === 'mercator-center' && source.serviceUrl === 'https://router.project-osrm.org/table/v1/driving/' && source.profile === 'driving' && source.maxSnapDistanceMeters === 2000, 'source method or snap bound differs');
  must([source.retrievedAt, source.completedAt].every(v => typeof v === 'string' && v.endsWith('Z') && Number.isFinite(Date.parse(v))) && Date.parse(source.retrievedAt) <= Date.parse(source.completedAt), 'acquisition interval invalid');
  must(Number.isInteger(source.requestCount) && source.requestCount > 0 && Array.isArray(source.dataVersions) && source.dataVersions.length > 0 && source.dataVersions.every(v => v === null || nonempty(v)) && nonempty(source.note), 'request/source evidence missing');
  must(hash(source.sourceResponseDigestSha256) && hash(source.sourceMatrixSha256), 'source digest invalid');
  must(dense && keys(dense, ['land','inlandFreight','inlandDays','inlandMiles','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters','destinations']), 'dense matrix fields differ');
  for (const field of ['distanceMeters','durationSeconds','status'] as const) must(Array.isArray(dense[field]) && dense[field].length === 3 && dense[field].every(row => Array.isArray(row) && row.length === size), `incomplete ${field} matrix`);
  must(Array.isArray(dense.snappedDestinations) && dense.snappedDestinations.length === size && Array.isArray(dense.snapDistancesMeters) && dense.snapDistancesMeters.length === size, 'incomplete cell snap evidence');
  must(source.statusCounts && keys(source.statusCounts, STATUSES), 'status coverage missing');
  const counts = Object.fromEntries(STATUSES.map(s => [s, 0])) as Record<RoadGridStatus, number>;
  const routedByGateway = [0, 0, 0];
  for (let cell = 0; cell < size; cell++) {
    const land = dense.land[cell], snap = dense.snapDistancesMeters[cell], snapped = dense.snappedDestinations[cell];
    must(land ? point(snapped) && finite(snap) : snapped === null && snap === null, 'land/offshore snap evidence mismatch');
    for (let gateway = 0; gateway < 3; gateway++) {
      const status = dense.status[gateway][cell], metres = dense.distanceMeters[gateway][cell], seconds = dense.durationSeconds[gateway][cell];
      must(STATUSES.includes(status), 'unresolved or invalid acquisition status'); counts[status]++;
      must(!land ? status === 'offshore' : snap! > 2000 ? status === 'snap-too-far' : status === 'routed' || status === 'no-route', 'land/snap status mismatch');
      const values = [dense.inlandFreight[gateway][cell], dense.inlandDays[gateway][cell], dense.inlandMiles[gateway][cell]];
      if (status === 'routed') {
        must(finite(metres) && finite(seconds) && values.every(finite), 'routed sample has invalid numeric inputs');
        const miles = metres! / 1609.344;
        must(Math.abs(values[0]! - miles * model.gateways[gateway].perMile) < 1e-6 && Math.abs(values[1]! - miles / model.assumptions.inlandMilesPerDay) < 1e-6 && Math.abs(values[2]! - miles) < 1e-6, 'computed costs do not reconcile to road metres');
        routedByGateway[gateway]++;
      } else must(metres === null && seconds === null && values.every(v => v === null), 'unavailable sample contains fabricated values');
    }
  }
  must(routedByGateway.every(count => count > 0), 'no routable samples for a gateway');
  for (const status of STATUSES) must(Number.isInteger(source.statusCounts[status]) && source.statusCounts[status] === counts[status], `status count mismatch: ${status}`);
}
