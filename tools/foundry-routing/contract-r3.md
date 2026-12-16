# All named US destinations use road inputs: r3

Release `fcf-isocost-warehouse-routes-2026-11-23-r3`, model `isocost-4.1.0`, cutoff `2026-11-23`. This changes the 24 city options from a distance proxy to sourced road-distance inputs and supplies detailed road geometry for all 38 named destinations. It is an additive release; r1/r2 and all earlier records remain immutable.

## Foundry wrapper

New module `producer_routing_r3.py` exposes the same pure function:

`produce_routing(base_config, locations, warehouse_config, routing_config)`

Inputs are the existing original geography/config seed, existing normalized location rows, existing frozen warehouse seed, and new one-row r3 seed with string columns `id,releaseId,configJson`. The frozen CSV/JSON are the logical source; Foundry ingestion uses the equivalent `seed-r3.parquet` container because CSV auto-inference treated the large row as one column. Full Parquet readback equals the CSV row, so this changes the transport container, not the configuration or producer. JSON arguments may be strings or parsed dictionaries. The function imports unchanged helpers from the existing `producer.py` module and has no network/file I/O. No new Foundry library, SDK, object type or authorization scope is required.

Returned keys: `cells`, `inland_options`, `destination_options`, `origin_options`, `ocean_routes`, `road_routes`, `records`, `control`, `validation`. Persist the same seven authoritative output tables used in r2, with new output dataset identities:

| Output | Grain / schema guidance |
| --- | --- |
| records | 285 rows; `id,releaseId,entityType,entityId,payloadJson` all strings |
| control | One dict; `id,releaseId,status,countsJson,sourceRevision,sourcePayloadSha256,note` strings; convert `sourceAsOfDate` to Spark DateType |
| validation | One row `releaseId,status,validationJson` strings |
| destination_options | 114 rows; `id,releaseId,destinationId,gatewayId,distanceMethod` strings; `inlandFreight,inlandDays,inlandMiles` doubles |
| origin_options | Nine rows; `id,releaseId,originId,gatewayId` strings; `baseFreight,baseTransitDays` doubles |
| ocean_routes | Nine rows; same r2 route source fields; serialize geometry/array fields as JSON strings for normalized inspection |
| road_routes | 114 rows; add `destinationKind`, nullable `facilityId`, nullable `dataVersion` and `geometryDetailJson`; retain geometry/source/endpoints/distance/duration fields |

Cast Python numeric values to float before creating explicit Spark DoubleType columns. The transport `payloadJson` retains native JSON arrays/objects and is authoritative. Auxiliary cells/inland options may be persisted separately if desired, but their complete values are always present in the row-chunk payloads.

Append these new outputs to the unchanged record/control union RIDs. Expected main totals: 23,816 records and seven controls. Both-direction preservation checks must find zero differences for all 23,531 previous records and six controls. Do not read a transform's own outputs or regenerate older releases.

## Exact source contract

Counts: `{isocostModel:1,isocostGridChunk:120,isocostDestination:38,isocostOrigin:3,isocostOceanRoute:9,isocostRoadRoute:114}`. All envelopes retain the existing five-string schema and release-scoped primary keys. Original-text SHA-256 remains sorted ASCII `entityId + LF + payloadJson + LF`. Controls are read unchanged before and after complete extraction.

Cities retain the 24 authoritative financial-release market IDs and coordinates, with explicit `kind:'city'` and `locationPrecision:'metro'`. Warehouse IDs move to the new release prefix and retain facility ID, catalog link, precision and listing status. Origin and marine envelope IDs also move to r3; all three origin bundles and corrected r2 marine geometry/annotations remain unchanged.

Every destination has exactly one road route from each gateway. City route IDs are `${release}:road:city:${marketBusinessId}:${gatewaySuffix}`; warehouse IDs are `${release}:road:${facilityId}:${gatewaySuffix}`. Source road records retain requested/snapped endpoints, snap distances, full-source network distance/duration, HTTPS source URL, retrieval time and `profile:'driving'`. Add `destinationKind:'city'|'warehouse'`, `facilityId:null` for cities, and `dataVersion:string|null` (use null if OSRM does not publish it). City endpoint precision is `metro`, not a customer address.

`geometryDetail` contains exactly these nine keys: `sourceOverview:'full'`, `displaySimplification:'RDP'`, `toleranceMeters:20`, `projection:'EPSG:3857'`, `sourceVertexCount`, `displayVertexCount`, `sourceGeometrySha256`, `sourceResponseSha256`, `maxDeviationMeters`. Full network geometry is acquired first; the displayed line is simplified with an explicitly measured bound. Numerical route distance always comes from the source route response, not displayed-polyline length. The source audit verifies hashes, endpoints, simplification and domestic route coverage before seed freeze. The transform validates declared metadata and exact references. Marine geometry remains separately sourced.

## Pricing and runtime distinction

Foundry computes all 114 named-destination options from OSRM route metres /1609.344, multiplying miles by the gateway rate and dividing miles by480 for elapsed inland days. Driving duration is diagnostic; routes are passenger-car network proxies, not HGV certification or observed shipments. Missing named inputs are hard failures; no city/warehouse price or line falls back to straight distance.

The 24,000-cell continuous grid is unchanged from r2 and remains great-circle miles ×1.18. Its isocost contours must remain labeled as regional distance-proxy estimates. Named road-based prices may differ from the contour at that location.

Arbitrary map clicks may separately request three live OSRM routes in the browser. `evaluateRoadRoutes` locally combines those distances with exported synthetic origin bundles/per-mile rates/transit assumptions; it marks results `inputSource:'live-osrm'`. This is explicitly not a Foundry-produced snapshot price. No winner is shown until all three gateway routes succeed. Network failure produces unavailable/retry state without a straight-line or partial-winner fallback. The Foundry snapshot and dense surface do not become live-synchronized.

## Preparation and export

`python3 tools/foundry-routing/build_seed_r3.py` prepares `seed-r3.csv/json` from approved sources. `python3 tools/foundry-routing/run_reference_r3.py` writes local-only acceptance fixtures under `fixtures-r3`. Run `python3 -m unittest discover -s tools/foundry-routing -p 'test_producer_r3.py'` and the r3 exporter tests before freezing/uploading. Never select a local fixture as actual provenance.

The dedicated actual exporter is `tools/export-road-destinations/index.ts`; it reuses the existing config and in-memory PKCE launcher. Promotion requires a complete actual indexed source, original-payload hash, route and pricing reconciliation, then immutable artifacts and one atomic selected-file rename. The actual audit also verifies that accepted r1/r2 snapshots and the separate warehouse catalog remain unchanged.

## Seed transport integrity

The explicit three-string Parquet input is 3,429,511 bytes, SHA-256 `d3c95dc185134e05342a682b93ee3d0f60aad48a8ed4340de4d75b94d25e9569`. The collected `configJson` value must remain 6,063,647 characters/UTF-8 bytes, SHA-256 `8dbb35bdb133b8d17fbe4f0bec1867317f7f50f1f185e2b239ab921d93278ac4`. The frozen `seed-r3.json` file has one additional trailing LF and therefore a different file hash. Validate the collected value before calling the producer; no truncation or parsing repair is acceptable.
