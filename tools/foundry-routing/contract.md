# Three-origin warehouse routing release (v4)

Release `fcf-isocost-warehouse-routes-2026-11-23-r2`, model `isocost-4.0.0`, source cutoff `2026-11-23`. R2 corrects source route annotations only; the pricing algorithm/version stays4.0.0. Accepted v4r1 and earlier financial, v2, v3 and warehouse-catalog releases stay immutable. This release adds 213 transport rows and one ready control to the existing union datasets: final expected totals 23,531 rows and six controls.

Call `produce_routing(base_config, locations, warehouse_config, routing_config)` in Foundry with four explicitly declared inputs:

1. Existing one-row v1 geography/configuration seed (`tools/foundry-isocost/seed.csv`).
2. Existing normalized location dataset; the 24 US city references come from this input.
3. Existing frozen public warehouse catalog seed (`tools/foundry-warehouses/seed.csv`), not an inferred network. Its canonical JSON digest must match the v4 source reference.
4. New one-row `tools/foundry-routing/seed.csv`, columns `id,releaseId,configJson`. This contains public reference coordinates, nine computed marine-network geometries, 42 cached OSRM driving-route results and provenance. It contains no grid or priced warehouse options.

The stdlib producer imports unchanged geography/hash helpers from `producer.py`. It performs no network or filesystem I/O inside `produce_routing`. The local reference fallback import is only for local use. Put the new module alongside the existing producer in the Foundry repository and import it relatively. No new Python library is needed for the Foundry build; marine/road acquisition is frozen, declared reference input.

Outputs are `cells` (24,000), `inland_options` (72,000), `destination_options` (114), `origin_options` (nine), `ocean_routes` (nine), `road_routes` (42), `records` (213), `control` (one dict), `validation` (one dict). For the minimal wrapper, publish records, control, validation and normalized destination/origin options. Optional route tables can serialize geometry/array fields as JSON strings; the authoritative envelope payload retains native JSON arrays. Normalized cells/options are inspectable auxiliary outputs. Control `sourceAsOfDate` must use Spark DateType, converted from the explicit date string; all other control fields are strings. Record envelope fields are all strings. Validation can be one row `releaseId,status,validationJson`. Destination numeric values use DoubleType; IDs/method use StringType.

The existing generic OSDK object types and app are reused. Append the new records/control to the unchanged union output RIDs. Validate both-direction `EXCEPT ALL` for all 23,318 previous records and five controls. Avoid reading a transform's own output. No new SDK generation, ontology types or authorization scope is required.

## Transport and runtime

Counts are exactly `{isocostModel:1,isocostGridChunk:120,isocostDestination:38,isocostOrigin:3,isocostOceanRoute:9,isocostRoadRoute:42}`. The source digest is SHA-256 over original `entityId + '\n' + payloadJson + '\n'`, sorted ASCII by entityId. Do not parse/reserialize before hashing. Metadata uses `sourceSnapshotId:'pending-osdk-export'` until a verified export supplies the timestamped ID.

The model retains the v3 factorization: 200×120 mainland grid, three gateway arrays, three origin bundles. Gateway ordering stays LA/SAV/NY and their IDs remain from the financial location release, but coordinates now identify sourced port/approach reference points, including New York/New Jersey instead of Manhattan. This intentional change recomputes v4 grid/city inland proxies. Original v3 geometry and results remain untouched.

Origins are exactly Shanghai `CNSGH`, Hamburg `DEHAM`, Santos `BRSSZ`, in that order. IDs are `${release}:origin:${code}`. The default is Shanghai. Metadata includes `originIds`, `defaultOriginId`, `originCatalog`, `warehouseCatalog` and transport schema `isocost-transport-3`. Warehouse catalog provenance names its actual OSDK snapshot, source hash, selected artifact hash, frozen canonical seed hash, as-of date and scope note.

There are 38 exact destinations: the original 24 cities plus all 14 mapped US warehouse catalog entries. Warehouse IDs are `${release}:warehouse:${facilityId}`; metadata carries `kind:'warehouse'`, `facilityId`, `locationPrecision`, `status` and `warehouseCatalogReleaseId`. Six address points are Census interpolations, not surveyed rooftops; eight points approximate a metro. Nine are currently listed and five have uncertain current status. The release makes no claim of current commercial service or exhaustive private-network coverage. Non-US and unlocated facilities stay informational only.

Grid chunks and exact destination payloads retain v3 `inlandFreight`, `inlandDays`, `inlandMiles` vectors. Warehouse options must exist for all three gateways: missing road input fails the producer/export, with no nearest-grid fallback. Ocean and road payloads match the exported interfaces in `apps/web/src/isocost/routing-contract.ts`. Geometry is normalized GeoJSON; ocean dateline crossings use MultiLineString, with no segment jump over180degrees. Every origin/gateway and warehouse/gateway pair appears exactly once. Source URLs, retrieval times, method/profile, requested and snapped endpoints, snap distances, precision and notes accompany geometry.

## Economics and geometry

Foundry computes warehouse miles = OSRM distance metres /1609.344, inland charge = miles × gateway coefficient, inland transit = miles /480. OSRM driving duration is retained as source diagnostics, not interpreted as freight elapsed transit or an HGV-approved route. Cities and grid continue to use great-circle miles ×1.18. Warehouse precision labels describe source coordinates; an exact exported record does not make a metro coordinate exact.

The authored ocean+handling bundles are: Shanghai `[3000,3200,3450]` USD and `[24,35,33]` days; Hamburg `[4100,2700,2550]` and `[29,16,13]`; Santos `[3900,2800,2950]` and `[25,17,19]`. Gateway order is LA/SAV/NY. These are explicit illustrative assumptions, not measured quotes/schedules. The Atlantic origins deliberately favor Atlantic gateways under the assumed bases. Ocean geometry does not silently change rates or timing.

Browser arithmetic adds selected origin base plus exported inland charge, computes capital on complete transit, applies LA delay, filters the delivery deadline before minimizing, and uses budget only for affordability. Ocean+handling and inland transport are separate displayed components. Route geometry follows a public sea network and road network; it is not a carrier voyage, navigation instruction, or live vehicle track.

## Local preparation and actual export

After maritime and road acquisition finish: `python3 tools/foundry-routing/build_seed.py`, then `python3 tools/foundry-routing/run_reference.py`, then `python3 -m unittest discover -s tools/foundry-routing -p 'test_producer.py'`. Local fixtures are acceptance references, never actual Foundry-export evidence. Freeze the seed/producer digests before uploading/building. After the successful Foundry build/index, run the dedicated OSDK exporter and verify the actual selected artifact against source controls before publication.
