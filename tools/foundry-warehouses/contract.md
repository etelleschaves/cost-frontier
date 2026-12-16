# Public warehouse catalog: Foundry contract

Release `fcf-warehouses-2026-11-22-r1`; schema/revision `warehouses-1.0.0`; as-of date `2026-11-22`. This release is independent of all frozen pricing/financial releases. The shared browser/Node schema is `packages/warehouse-catalog/src/index.ts`.

Input: one public-source seed dataset, exactly one row with strings `id,releaseId,configJson`. Parse `configJson` and call `produce_warehouses(configJson)` from `producer.py` in an actual declared Foundry transform. No API/network call or dense pricing input is required. The source seed has `schemaVersion,releaseId,asOfDate,retrievedAt,scopeNote,facilities,sources`. Its research citations describe public listings, not an assertion of complete current operations or company ownership.

The function returns four outputs:

- `facilities`: normalized public facility rows for lineage. All source facility fields are retained as scalars/nullables except arrays serialized as `sourceIdsJson`, `facilityCodesJson` and `aliasesJson`; `releaseId` is added. Coordinates are nullable doubles. No new Ontology type is necessary.
- `records`: one `warehouseCatalog` metadata envelope and N `warehouseFacility` envelopes. Use the existing five-string envelope schema `id,releaseId,entityType,entityId,payloadJson`.
- `control`: one dictionary with the existing control schema `id,releaseId,status,sourceAsOfDate,countsJson,sourceRevision,sourcePayloadSha256,note`.
- `validation`: one dictionary recording count, reference, precision, source and identity validation. Nested count fields may be serialized as JSON strings by the wrapper for a flat Spark schema.

Write these to separate new datasets, then update the existing union transforms to append this release's records/control while preserving the 23,079 existing records and three controls. Keep the existing union **output RIDs** and object backing schemas unchanged. The new producer reads only its seed, never the union outputs. The union must read the producer outputs as upstream inputs and reject primary-key collisions and any change in frozen prior-release content. Do not introduce a read/write cycle or replace old records with a warehouse-only dataset. No new SDK, object type or OAuth scope is required.

Metadata envelope identity is `${releaseId}:catalog`; payload contains all seed fields except `facilities`, replaced by ordered `facilityIds`. It retains the complete source register. Facility envelope identity is `${releaseId}:facility:${facility.id}`; payload is the exact validated source facility object. Facility IDs are stable ASCII identifiers, distinct from the release-scoped envelope IDs.

Control counts are exactly `{warehouseCatalog:1,warehouseFacility:N}`. N must be positive and agree with metadata identities and extracted facilities. Status becomes `ready` only after validation. Hash original UTF-8 `entityId + '\n' + payloadJson + '\n'` sorted by ASCII entity ID. JSON is canonical Python `json.dumps(sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)`. Never parse/reserialize the payload to verify that source hash.

The website loads the accepted `maps/warehouses.json` independently of pricing. It contains the source fields, facilities and sources, plus actual `snapshotId`, `provenance:'foundry-osdk-export'` and export receipt. Null-coordinate facilities remain list-only; city/region coordinates require clearly approximate marker labels. `current` means currently published in the cited source, not independently verified operations. `associated` does not imply ownership. Historical and uncertain entries remain visibly distinct. Research should merge duplicate physical addresses and preserve alternate codes/names as arrays.

The exporter reads complete release-filtered pages through existing `FcfReleaseRecord`/`FcfReleaseControl`, checks identical controls before/after, exact count/ID/source/coordinate contracts and original payload hash, then writes immutable `snapshots/warehouses/<snapshotId>/{catalog.json,manifest.json,validation-report.json}`. Explicit publication atomically selects the complete catalog at `maps/warehouses.json`. Local producer fixtures never count as a completed Foundry export.
