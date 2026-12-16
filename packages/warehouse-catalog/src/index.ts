import { z } from 'zod';

export const WAREHOUSE_RELEASE_ID = 'fcf-warehouses-2026-11-22-r1';
export const WAREHOUSE_SCHEMA_VERSION = 'warehouses-1.0.0';
export const WAREHOUSE_AS_OF_DATE = '2026-11-22';
// Validate without normalizing source text; the exported public evidence must
// remain byte-for-byte equal in its string values to the frozen seed.
const nonempty = z.string().refine(value => value.trim().length > 0, 'Expected nonempty text.');
const identifier = nonempty.regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
const httpsUrl = z.string().refine(value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
}, 'Expected an HTTPS public source URL without credentials.');
const instant = z.string().refine(value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10), 'Expected an ISO UTC timestamp.');
const sourceDate = z.string().refine(value => /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10), 'Invalid source publication date.');
const distinctText = z.array(nonempty).refine(values => new Set(values).size === values.length, 'Duplicate array entries.');

export const warehouseSourceSchema = z.object({
  id: identifier, title: nonempty, url: httpsUrl, retrievedAt: instant, publishedAt: sourceDate.nullable(),
  kind: z.enum(['official-company', 'official-partner', 'public-authority', 'public-record', 'public-reference']),
}).strict();

export const warehouseFacilitySchema = z.object({
  id: identifier, name: nonempty,
  type: z.enum(['warehouse', 'fulfillment-center', 'cross-dock', 'container-freight-station', 'other']),
  operator: nonempty.nullable(), affiliation: z.enum(['flexport-operated', 'network-partner', 'associated', 'former']),
  affiliationNote: nonempty, status: z.enum(['current', 'historical', 'uncertain']),
  countryCode: z.string().regex(/^[A-Z]{2}$/), city: nonempty, region: nonempty.nullable(), address: nonempty.nullable(),
  latitude: z.number().finite().min(-90).max(90).nullable(), longitude: z.number().finite().min(-180).max(180).nullable(),
  locationPrecision: z.enum(['address', 'metro', 'region', 'unlocated']),
  coordinateSourceId: identifier.nullable(), sourceIds: z.array(identifier).min(1).refine(values => new Set(values).size === values.length, 'Duplicate source IDs.'),
  note: nonempty, facilityCodes: distinctText, aliases: distinctText,
}).strict().superRefine((facility, ctx) => {
  const located = facility.latitude !== null && facility.longitude !== null;
  if ((facility.latitude === null) !== (facility.longitude === null)) ctx.addIssue({ code: 'custom', message: 'Coordinates must be both present or both null.' });
  if (facility.locationPrecision === 'unlocated' && (located || facility.coordinateSourceId !== null)) ctx.addIssue({ code: 'custom', message: 'Unlocated facilities cannot have coordinates or a coordinate source.' });
  if (facility.locationPrecision !== 'unlocated' && (!located || facility.coordinateSourceId === null)) ctx.addIssue({ code: 'custom', message: 'Located facilities need coordinates and a coordinate source.' });
  if (facility.locationPrecision === 'address' && facility.address === null) ctx.addIssue({ code: 'custom', message: 'Address precision requires a published address.' });
  if (facility.affiliation === 'former' && facility.status === 'current') ctx.addIssue({ code: 'custom', message: 'Former affiliation cannot be presented as current.' });
});

export const warehouseCountsSchema = z.object({ warehouseCatalog: z.literal(1), warehouseFacility: z.number().int().positive() }).strict();
const metadataShape = {
  schemaVersion: z.literal(WAREHOUSE_SCHEMA_VERSION), releaseId: z.literal(WAREHOUSE_RELEASE_ID),
  asOfDate: z.literal(WAREHOUSE_AS_OF_DATE), retrievedAt: instant, scopeNote: nonempty,
};
const contentShape = { ...metadataShape, facilities: z.array(warehouseFacilitySchema).min(1), sources: z.array(warehouseSourceSchema).min(1) };

function referenceIssues(input: { facilities: WarehouseFacility[]; sources: WarehouseSource[] }, ctx: z.RefinementCtx) {
  const facilities = new Set(input.facilities.map(f => f.id));
  const sources = new Set(input.sources.map(s => s.id));
  if (facilities.size !== input.facilities.length) ctx.addIssue({ code: 'custom', message: 'Duplicate facility ID.' });
  if (sources.size !== input.sources.length) ctx.addIssue({ code: 'custom', message: 'Duplicate source ID.' });
  for (const facility of input.facilities) {
    if (facility.sourceIds.some(id => !sources.has(id))) ctx.addIssue({ code: 'custom', message: `Unknown evidence source on ${facility.id}.` });
    if (facility.coordinateSourceId !== null && !sources.has(facility.coordinateSourceId)) ctx.addIssue({ code: 'custom', message: `Unknown coordinate source on ${facility.id}.` });
  }
}

export const warehouseSeedSchema = z.object(contentShape).strict().superRefine(referenceIssues);
export const warehouseMetadataSchema = z.object({ ...metadataShape, facilityIds: z.array(identifier).min(1).refine(ids => new Set(ids).size === ids.length, 'Duplicate facility ID.'), sources: z.array(warehouseSourceSchema).min(1) }).strict();
export const warehouseCatalogSchema = z.object({
  ...contentShape, snapshotId: nonempty, provenance: z.literal('foundry-osdk-export'),
  export: z.object({ exportedAt: instant, releaseId: z.literal(WAREHOUSE_RELEASE_ID), sourceRevision: z.literal(WAREHOUSE_SCHEMA_VERSION), sourcePayloadSha256: z.string().regex(/^[a-f0-9]{64}$/), sdkPackage: z.literal('@fcf-snapshot-exporter/sdk'), sdkVersion: z.literal('0.1.0'), counts: warehouseCountsSchema }).strict(),
}).strict().superRefine((catalog, ctx) => {
  referenceIssues(catalog, ctx);
  if (catalog.export.counts.warehouseFacility !== catalog.facilities.length) ctx.addIssue({ code: 'custom', message: 'Catalog/control facility counts disagree.' });
  if (catalog.snapshotId !== `${catalog.releaseId}-osdk-${catalog.export.exportedAt.replace(/[:.]/g, '-')}`) ctx.addIssue({ code: 'custom', message: 'Snapshot identity does not match export timestamp.' });
});

export type WarehouseFacility = z.infer<typeof warehouseFacilitySchema>;
export type WarehouseSource = z.infer<typeof warehouseSourceSchema>;
export type WarehouseSeed = z.infer<typeof warehouseSeedSchema>;
export type WarehouseCatalog = z.infer<typeof warehouseCatalogSchema>;
export function parseWarehouseCatalog(input: unknown): WarehouseCatalog { return warehouseCatalogSchema.parse(input); }
export function assertWarehouseCatalog(input: unknown): asserts input is WarehouseCatalog { warehouseCatalogSchema.parse(input); }
