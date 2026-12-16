# Road-grid release: Foundry and OSDK contract

Release `fcf-isocost-road-grid-2026-11-23-r1`; model `isocost-4.2.0`; source cutoff `2026-11-23`. The existing 200 × 120 Mercator grid, 38 named destinations, three origins, nine marine paths and 114 named road paths remain. R3 named metrics, geometry and source facts are preserved except release-scoped identifiers. This release replaces grid distance-proxy prices with frozen OSRM Table road-distance inputs. It does not claim truck access, live traffic, domestic-only matrix paths or a routed distance for every point inside a sampled cell.

## Five declared inputs and nine outputs

`producer_r4.py` exports the pure stdlib function:

```python
produce_routing(base_config, locations, warehouse_config, routing_config, road_grid_config)
```

The first three inputs are the original geography/config seed, normalized locations and frozen public warehouse catalog seed. The fourth is `road-grid-routing-seed.parquet`; the fifth is `road-grid-matrix-seed.parquet`. Each Parquet file has exactly one row and three explicit non-null String columns: `id`, `releaseId`, `configJson`. Collect the full string, verify its UTF-8 length/SHA-256 from `seed-receipt.json`, then parse it or pass it directly. JSON/CSV companions record the same logical values; the JSON files add a trailing LF and have different file digests. Parquet readback was checked against the entire source row. No network call occurs inside the producer. It imports unchanged geographic/JSON helpers from the existing `producer.py` module.

Persist all nine outputs using explicit Spark schemas; convert Python numeric values to floats for DoubleType fields. Numeric nulls are intentional and must remain null, never zero or a large sentinel.

| Output key | Rows | Exact schema or serialization rule |
| --- | ---: | --- |
| `cells` | 24,000 | `id,releaseId` String; `cellIndex,row,column` Long; `longitude,latitude` Double; `land` Boolean |
| `inland_options` | 72,000 | `id,releaseId,gatewayId,distanceMethod,status` String; `cellIndex` Long; `distanceMeters,inlandFreight,inlandDays,inlandMiles` nullable Double |
| `destination_options` | 114 | `id,releaseId,destinationId,gatewayId,distanceMethod` String; `inlandFreight,inlandDays,inlandMiles` Double |
| `origin_options` | 9 | `id,releaseId,originId,gatewayId` String; `baseFreight,baseTransitDays` Double |
| `ocean_routes` | 9 | Preserve the r3 normalized schema; serialize geometry and array values as JSON strings; `distanceKm` Double |
| `road_routes` | 114 | Preserve r3 source fields, nullable `facilityId,dataVersion`; serialize geometry/endpoints/snap arrays/`geometryDetail` as JSON strings; `distanceMeters,durationSeconds` Double |
| `records` | 285 | `id,releaseId,entityType,entityId,payloadJson` all String; original `payloadJson` is authoritative |
| `control` | 1 dict | `id,releaseId,status,countsJson,sourceRevision,sourcePayloadSha256,note` String; `sourceAsOfDate` DateType |
| `validation` | 1 dict | Wrap as `releaseId,status,validationJson` String |

Existing normalized route wrappers may retain their established `...Json` output column names; do not alter the transport payload. Expected union totals are **24,101 records and eight ready controls**. Preserve all 23,816 previous records and seven controls byte-for-value with zero bidirectional `EXCEPT ALL` differences. Use new output identities; append to existing union RIDs without recomputing old releases or introducing a self-dependency. No additional Ontology types, SDK generation or OAuth scopes are required.

## Source matrix

The exact source keys are `schemaVersion,grid,gatewayIds,gatewayRoadAccess,land,distanceMeters,durationSeconds,status,snappedDestinations,snapDistancesMeters,source`. Schema is `road-grid-source-1`. `grid` is the original 200 × 120 Mercator definition; cell order is row-major, and each target is the mathematically derived cell center. Gateway arrays are LA/SAV/NY. The original source audit records gateway snapping, request hashes, input model identity and cached response evidence.

`land`, `snappedDestinations` and `snapDistancesMeters` contain 24,000 entries. Land cells have a resolved snapped `[longitude,latitude]` and finite nonnegative snap distance. Offshore entries have null snaps. `distanceMeters`, `durationSeconds` and `status` are gateway-major arrays of shape 3 × 24,000. Completed statuses have strict precedence:

- `offshore`: not a sampled mainland center; distance/duration are null.
- `snap-too-far`: mainland center whose nearest returned road point is over 2,000 metres away; distance/duration are null.
- `no-route`: acceptable snap, but Table returned a confirmed null route; distance/duration are null.
- `routed`: acceptable snap and finite nonnegative distance/duration. Zero is valid.

Every batch must finish successfully. HTTP/network/parse errors, pending work, missing cells and unknown statuses block source freeze and the ready control. There is no fallback speed, straight-line calculation, offshore padding, extrapolation or coercion of missing values to zero. All three statuses are resolved before gateway comparison; a confirmed unavailable gateway can be excluded, while unresolved acquisition cannot enter a release.

`source` has exactly `serviceUrl,profile,retrievedAt,completedAt,maxSnapDistanceMeters,dataVersions,requestCount,sourceResponseDigestSha256,note`. The method is OSRM Table driving, with no `fallback_speed`. Its response digest hashes the canonical ordered request receipts; the source folder retains original response hashes and compressed evidence. A missing server data version is explicitly null. Table and Route are distinct frozen source methods and may choose different paths; the 114 named Route records are not overwritten to force agreement.

The completed acquisition has **11,991 routed, 1,444 snap-too-far, three no-route and 10,562 offshore cells per gateway**: 35,973 routed pairs, 4,332 rejected-snap pairs, nine no-route pairs and 31,686 offshore pairs. All 139 batches completed. See `source/README.md`, `source/validation.json` and `source/request-receipts.json` for independent source checks and limitations.

## Foundry calculation and transport

For each routed pair, Foundry derives miles = source metres / 1609.344, inland charge = miles × the existing gateway per-mile coefficient, and elapsed days = miles / 480, rounded to nine decimals. OSRM driving duration remains diagnostic. Unavailable pairs have null values in every computed inland field. Ocean/handling profiles, selected-origin arithmetic, LA delay, transit capital, delivery filtering and budget affordability remain unchanged.

Transport counts stay `{isocostModel:1,isocostGridChunk:120,isocostDestination:38,isocostOrigin:3,isocostOceanRoute:9,isocostRoadRoute:114}`. Each grid chunk has exactly `row,startIndex,land,inlandFreight,inlandDays,inlandMiles,distanceMeters,durationSeconds,status,snappedDestinations,snapDistancesMeters`, with gateway-major 3 × 200 matrices and 200-entry cell arrays as applicable. Named destination vectors remain finite and complete. Metadata adds `roadGrid`: all source fields plus `schemaVersion,gridCellLocation:'mercator-center',sourceMatrixSha256,statusCounts`. The matrix hash covers canonical source JSON. Transport schema becomes `isocost-transport-4`, retains the factorization and gateway order, and declares `offshoreSamplesIncluded:false`.

The release control hashes original text: sort records by ASCII `entityId`, then SHA-256 UTF-8 `entityId + LF + payloadJson + LF`. The exporter reads the full unchanged control before and after complete release-filtered paging, checks exact counts and raw-text hash, and reconciles every routed price to its raw metres. It rejects status/null mismatches and incomplete coverage before writing any immutable artifact. A final shared consumer validator applies the same contract. Atomic selection happens only after those gates.

## Runtime and actual acceptance

`isRoadGridModel` identifies v4.2. `evaluateFoundryRoadGridRoute` returns a normal route option or null for a resolved unavailable pair; the legacy evaluator never invents a value. R4 uses categorical, unsmoothed cell-footprint coverage for prices, winning gateways, budgets and separate no-road/deadline masks. Each sampled center must agree with its exported inputs. Legacy rendering stays unchanged. Arbitrary clicked-point live OSRM remains separately labeled and does not replace frozen grid values.

Run `build_seed.py`, `run_reference.py`, `test_producer_r4.py` and the dedicated exporter/surface tests before source freeze. Local fixtures are never promoted. After the actual Foundry build/index, use `tools/export-road-grid/index.ts` and then `compare_export.py`. The actual audit verifies metadata/source geometry exactly, reconciles computed floats within 1e-8, reconstructs the source hash, checks raw matrix fields and its digest, immutable/selected file digests, unchanged accepted r1/r2/r3 artifacts, named inputs and the independent warehouse catalog. Website publication remains a separate verified step.
