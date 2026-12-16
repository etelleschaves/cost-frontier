# Higher-resolution road grid: model 4.3

Release `fcf-isocost-road-grid-2026-11-23-r2`, model `isocost-4.3.0`, cutoff `2026-11-23`. This is an additive 400 × 240 release with 96,000 cell centers, of which 53,946 land centers are independently sampled and 42,054 offshore centers are excluded. Earlier artifacts, producers, seeds and controls remain immutable. Only the road grid and release-scoped identifiers change; the 38 named destinations, 114 named road inputs and prices, nine marine routes, three origin profiles and warehouse catalog stay exact.

The new centers do not coincide with the previous 200 × 120 centers. No upsampling, interpolated road distance or copied coarse-grid value is an acquired input. The land mask contains 53,946 new mainland centers. A strict 2,000-metre snap rule and explicit null statuses remain; higher resolution reduces cell dimensions without guaranteeing removal of genuine no-data holes.

## Frozen source and local acceptance

All 557 source batches and 13 independent checks completed. Each gateway has 48,060 routed centers, 5,876 excessive snaps, 10 confirmed no-route centers and 42,054 excluded centers. The [frozen input/reference receipt](freeze-receipt.json) records exact Parquet bytes, collected-string hashes, finalized deployment bindings and all nine normalized-output schemas/grains. The original source matrix SHA-256 is `7c65244f7c85b293d7ebe2493625f4cfbfd6a62c230d007387e445794c19816e`; its canonical payload SHA-256 is `c90cd276a06735685eb081cdb118810b4de790dd133d181a2466cc05b855a5b4`.

The local reference passed full 288,000-option reconciliation and all nine typed adapters. Its expected original-payload digest is `689e47b7bf2f218da321281d5fbf1dbb1836df8d0e37b4d01e3f2bd74af6aa1a`. The [independent pricing review](../../docs/road-grid-hires-pricing-review.json) and real-source exporter tests use in-memory assembly only; they do not establish actual Foundry execution, OSDK extraction or website publication. The largest individual payload is 128,349 UTF-8 bytes. The exporter uses explicit 25-object snapshot pages, with full-traversal retries and repeated-token rejection.

## Frozen logic and deployment bindings

`producer_r5.py`, `serialization_r5.py` and `wrapper_r5.py` are the logical implementation. Their hashes and compressed transports are in `logic-freeze-receipt.json` and `transfer/`. Eleven deterministic producer, normalized-output and schema tests passed with synthetic in-memory unit inputs before source acquisition completed. Those tests are not acquired source or actual Foundry evidence.

Install all three modules in the same Foundry package, alongside the unchanged existing geographic helper `producer.py`. `wrapper_r5.py` imports a separate `bindings_r5.py`; only this deployment binding file receives the new actual seed RIDs and collected-string hashes after acquisition and seed freeze. The three existing input RIDs and nine output paths are already explicit. Do not activate or build the wrapper with pending bindings, and do not use test inputs to complete them.

The wrapper uses `transforms.api.Input`, `Output`, `transform` and explicit Spark schemas. It verifies one-row seed identities and complete UTF-8 string lengths/digests before calling the producer, normalizes all nine collections through a tested adapter, creates every typed frame before any output write, then writes each output. Null Double fields are preserved and no all-null schema inference is used. Original transport `payloadJson` strings pass through byte-for-text unchanged.

## Five inputs and nine outputs

Pure function:

```python
produce_routing(base_config, locations, warehouse_config, routing_config, road_grid_config)
```

The original geography input remains its accepted `isocost-1.0.0` / 200 × 120 configuration, and is validated unchanged. It supplies coefficients, original market references and the mainland geometry. A separate approved output-grid constant is 400 × 240 with the same bounds `[-125,24,-66,50]` and Mercator projection. The new fifth matrix must match that exact grid. The producer computes every new cell coordinate and independently reconciles its land flag with the mainland geometry.

Input datasets are the original geography seed, normalized locations, frozen warehouse seed, new `road-grid-hires-routing-seed.parquet`, and new `road-grid-hires-matrix-seed.parquet`. Both new Parquet files contain one row with explicit String columns `id,releaseId,configJson`. CSV/JSON companions describe the same logical input. Verify collected UTF-8 bytes, not JSON file bytes with their trailing newline. Actual new source hashes are supplied only after acquisition completes.

Nine outputs live under `/YOUR-FOUNDRY-ORG/Flexport Cost Frontier/10_road_grid_hires_dev/`, using the names in `bindings_r5.py`:

| Output | Rows | Schema |
| --- | ---: | --- |
| cells | 96,000 | `id,releaseId` String; `cellIndex,row,column` Long; longitude/latitude Double; land Boolean |
| inland_options | 288,000 | Identity/method/status String; cellIndex Long; nullable Double distanceMeters/inlandFreight/inlandDays/inlandMiles |
| destination_options | 114 | Identity/method String; finite Double inlandFreight/inlandDays/inlandMiles |
| origin_options | 9 | Identity String; finite Double baseFreight/baseTransitDays |
| ocean_routes | 9 | Exact source fields; arrays/geometry serialized to explicit `...Json` String columns; distanceKm Double |
| road_routes | 114 | Exact source fields; nullable facilityId/dataVersion String; geometry/endpoints/detail arrays as `...Json`; distanceMeters/durationSeconds Double |
| records | 405 | `id,releaseId,entityType,entityId,payloadJson` String |
| control | 1 | Existing String fields plus sourceAsOfDate DateType |
| validation | 1 | `releaseId,status,validationJson` String |

`serialization_r5.py::SCHEMAS` is the complete ordered column/nullability specification. Normalized inspection Double values use nine-decimal precision where calculations are normalized; raw matrix inputs and source geometry in transport are not rounded or changed. The producer reconciles all 288,000 normalized options to their source chunks and checks normalized destination/origin/route values before creating a ready control. The adapter additionally verifies exact route JSON round trips and original payload-text preservation.

Append only the new release to the unchanged union output RIDs. Expected union totals are **24,506 records/nine controls**; all 24,101 prior records/eight controls must have zero bidirectional `EXCEPT ALL` differences on branch and Main. Existing five Ontology types, SDK 0.1.0 and read-only OAuth scope suffice. No source transform reads its own output.

## Matrix and transport contract

Source schema remains `road-grid-source-1`; transport remains `isocost-transport-4`. Field shapes and meanings are unchanged, while grid dimensions are explicit in metadata and locked by model version: 4.2 permits 200 × 120 and 4.3 permits 400 × 240. Arbitrary unapproved dimensions are rejected.

The source matrix has exactly the existing keys: schemaVersion, grid, gatewayIds, gatewayRoadAccess, land, distanceMeters, durationSeconds, status, snappedDestinations, snapDistancesMeters and source. Gateway order is LA/SAV/NY. Cell arrays contain 96,000 values and matrices are 3 × 96,000. Status precedence is offshore → snap-too-far → no-route → routed; only completed, resolved source states are accepted. Missing or failed requests block freeze. All unavailable raw/computed values remain null. The configured snap threshold, response-digest evidence and acquisition timestamp/data-version fields remain unchanged in meaning.

There are **405 envelopes**: model 1, grid chunks 240, destinations 38, origins 3, marine routes 9 and road routes 114. Chunk row `y` has `startIndex = y * 400`, with 400 cell values and gateway-major 3 × 400 matrices. IDs use three-digit row suffixes `000`–`239`. Computed inland miles equal raw metres /1609.344, charges equal miles × the existing per-mile rate, and elapsed inland days equal miles /480, rounded to nine decimals. Driving duration is diagnostic; ocean assumptions and local scenario arithmetic do not change.

Ready controls and OSDK extraction use complete original payload strings sorted by ASCII entityId, hashing `entityId + LF + payloadJson + LF`. Exact counts, unchanged before/after controls, complete nullable matrix consistency and price-distance reconciliation are required before immutable artifact creation and atomic current-file selection.

## Runtime and verification

The runtime uses the dimension-driven `isRoadGridModel` / `evaluateFoundryRoadGridRoute` APIs. Cost and winner values remain tied to actual sampled centers. No smoothing may invent a route across an unavailable sample; visual edge treatment does not change exported values or coverage. Named destination routes and arbitrary live clicked-point routes retain their existing distinct source contracts.

Run the final real-source builder and reference producer only after the source agent freezes `source/matrix.json`. Perform high-resolution exporter/consumer tests and full-center/performance checks without writing public assets. Local reference output remains test evidence. The actual Foundry build, index and OSDK extraction have separate acceptance gates, followed by `compare_export.py`. That audit checks raw matrix fields/digest, computed values, exact named-source preservation, old immutable artifacts and manifest/selected equality. Publication and production browser QA are separate final steps.
