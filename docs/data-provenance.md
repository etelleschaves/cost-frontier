# Data provenance and release operations

## High-resolution road grid: model 4.3

**The actual high-resolution Foundry main build, Ontology indexing, authenticated OSDK export and independent actual-artifact audit are complete.** Release `fcf-isocost-road-grid-2026-11-23-r2`, model `isocost-4.3.0`, is accepted as snapshot `fcf-isocost-road-grid-2026-11-23-r2-osdk-2026-11-23T20-52-32-875Z`, exported at `2026-11-23T20:52:32.875Z`. It adds a **400 × 240** grid while preserving earlier artifacts. Website publication and the deployed version are tracked separately in the [delivery receipt](../../docs/delivery-status.md).

The [execution receipt](foundry-road-grid-hires-execution.json), [actual-export comparison](foundry-road-grid-hires-comparison.json), [29-file preservation check](foundry-road-grid-hires-preservation.json) and [immutable manifest](../apps/web/public/snapshots/isocost/fcf-isocost-road-grid-2026-11-23-r2-osdk-2026-11-23T20-52-32-875Z/manifest.json) record acceptance. The selected model is **23,950,603 bytes**, SHA-256 `27671cfa2288fb6e56c860c3b691fd431afed69b3ea18b275931db791e215626`. Its original-payload SHA-256 is `689e47b7bf2f218da321281d5fbf1dbb1836df8d0e37b4d01e3f2bd74af6aa1a`, exactly matching the local reference. All **432,882 compared computed floats match exactly**; the raw matrix and source metadata/geometry match exactly. Selected/immutable bytes and manifest hashes/sizes agree, and all 29 prior baseline files remain unchanged.

The new grid has 96,000 centers, including **53,946 independently requested land centers**. All 557 acquisition batches and 13 independent checks passed. Per gateway, 48,060 centers have road distances, 5,876 exceed the unchanged 2 km snap limit, 10 have confirmed no route and 42,054 are excluded/offshore. New and old centers do not coincide; no coarse distances are copied or interpolated. Finer cells halve the displayed footprint dimensions while genuine missing-road samples remain unavailable. Road routes use a general driving network, not HGV approval or live traffic; freight and transit assumptions remain synthetic.

The Foundry contract retains five declared inputs and nine typed outputs, now including **96,000 cells and 288,000 gateway–cell options**. All normalized values reconcile to their authoritative chunks before a ready control is created. The 405 envelopes comprise one model, 240 rows of 400 cells, 38 destinations, three origins, nine marine routes and 114 named road routes. The existing five Ontology types, generated SDK 0.1.0 and read-only application remain. Main commit `efbba9b15a98590ade945dfe9d403aea7dcc57d4`, CI and the actual combined build passed. Main and the Ontology index contain **24,506 records and nine ready controls**. Both branch and main preserved all 24,101 prior records/eight controls with zero bidirectional differences; only the new producer and pure union executed. The new exporter uses explicit 25-object snapshot pages with token-loop detection, whole-traversal retries, unchanged before/after controls and original payload-text hashes.

All 38 named destination prices, 114 named road records, nine marine paths, three origin profiles and warehouse catalog remain exact apart from release identifiers. Runtime validators permit only the approved model/dimension pairs: 4.2 at 200 × 120 and 4.3 at 400 × 240. Cost bands, gateway winners, budget masks and unavailable coverage still use exact sample classifications. Road-grid cost-band outlines are hidden; cached frontier lines mark only shared edges between known feasible samples with different cheapest gateways. The visual treatment does not fill missing values or change any price.

The [source contract](../tools/foundry-road-grid-hires/contract.md), [frozen inputs and local reference](../tools/foundry-road-grid-hires/freeze-receipt.json), [source audit](../tools/foundry-road-grid-hires/source/README.md), [independent pricing review](road-grid-hires-pricing-review.json) and [export/audit runbook](../tools/export-road-grid-hires/README.md) record the evidence. Local verification passed 174 JavaScript tests with two workers, eleven producer/schema tests, seven acquisition tests and TypeScript checks. Surface tests checked all 53,946 land centers across three scenarios, including coverage and budget-cache behavior. The independent review checked all 288,000 pairs, 864 scenario evaluations, all 38 destination vectors and unchanged route sources. Actual branch/main SQL reconciled all 288,000 normalized distance/status pairs to the frozen matrix with zero mismatches and zero unavailable-price violations. Original text hashes match on branch, main, indexed control and OSDK extraction. Local references remain separate test evidence.

## Accepted r4 road-grid model

**The actual r4 Foundry main build, Ontology indexing, authenticated OSDK export and independent comparison are complete.** The preserved r4 snapshot is `fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z`, exported at `2026-11-23T18:53:07.898Z`. The [execution receipt](foundry-road-grid-execution.json), [actual-export comparison](foundry-road-grid-comparison.json) and [immutable manifest](../apps/web/public/snapshots/isocost/fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z/manifest.json) record acceptance. Website publication and production verification are separate release steps; the deployed version and its status are recorded in the workspace delivery receipt. No local fixture has been promoted. The [delivery receipt](../../docs/delivery-status.md) records the published version separately.

The preserved r4 model is **10,550,847 bytes**, SHA-256 `c77ffce16a92c0216c3073e62dc9d5c28cf5a4a68af992d4e704f17de0e1532c`. Its original payload SHA-256 is `e581dc84d0e7a3f5bc1052b826e57e07822e61847886d45e47e0daa6bddae127`, exactly matching the local reference digest. All **108,261 compared computed floats match exactly**, as do the raw road matrix, source metadata and geometry. At r4 acceptance, selected/immutable bytes and manifest sizes/hashes agreed. The accepted r1/r2/r3 artifacts, r3 named-route inputs and land mask, and separate warehouse catalog remain unchanged.

This amendment uses release `fcf-isocost-road-grid-2026-11-23-r1`, model `isocost-4.2.0`. It replaces the grid's great-circle distance multiplier with frozen OSRM Table driving distances at the same 200 × 120 Mercator cell centers. The three origin profiles, 38 named destinations, 114 named road routes and nine marine paths retain their r3 source facts and numerical values; only release-scoped identifiers change. Table and Route are separately sourced methods and may select different paths. Road routing is a general driving estimate, not HGV approval, live traffic or a guarantee of domestic-only grid paths.

Of 13,438 mainland sample centers, **11,991 have routed inputs from all three gateways**, 1,444 exceed the 2,000-metre road-snap limit and three have confirmed no route. The remaining 10,562 grid centers are offshore/not sampled. Unavailable pairs retain null distance, time and cost values. All 139 acquisition batches completed; network errors cannot be converted to no-route results. There is no straight-line substitution or fabricated offshore price.

The r4 pure producer has five declared inputs: the original geography seed, normalized locations, frozen warehouse catalog, rekeyed r3 routing-reference seed and separate frozen road-matrix seed. It derives miles from metres / 1609.344, inland charge from miles × the existing gateway coefficient, and inland elapsed days from miles / 480; driving duration is diagnostic. Nine inspectable outputs include 24,000 cells and 72,000 gateway–cell rows with explicit statuses and nullable values. The 285 transport envelopes reuse the existing five Ontology types, generated SDK 0.1.0 and read-only application. At r4 acceptance, Foundry main and the Ontology index contained 24,101 records/eight ready controls. All 23,816 prior records/seven controls were preserved with zero bidirectional differences on both branch and main. All 72,000 normalized grid-option values reconcile with their transport chunks; unavailable-price violations are zero.

R4 renders unsmoothed cell footprints for cost bands, gateway winners and affordability. No-road coverage is separate from delivery-deadline failure; each rendered cell represents its sampled center, so a different point inside it may have a different road distance. All gateway outcomes must be resolved before comparison. Legacy model rendering remains unchanged, and arbitrary clicked-point live OSRM estimates stay separately labeled. Budget changes affordability without changing the underlying cost field. Prices, ocean timing and capital assumptions remain synthetic.

Local verification passed **148 JavaScript tests, nine producer tests, five acquisition tests and TypeScript checks**. The [source contract](../tools/foundry-road-grid/contract.md), [frozen input receipt](../tools/foundry-road-grid/freeze-receipt.json), [acquisition audit](../tools/foundry-road-grid/source/README.md) and [export/audit runbook](../tools/export-road-grid/README.md) document the executed contract. Export passed unchanged controls, exact counts, original payload-text hashes, every status/null relationship and metre-to-price reconciliation before atomic selection; the independent actual audit confirmed preserved named inputs and accepted r1/r2/r3 artifacts.

### Frozen road-grid inputs — local preparation evidence

| Input / control | Frozen value |
| --- | --- |
| Producer | `tools/foundry-road-grid/producer_r4.py`; 25,401 bytes; SHA-256 `93a2d10ca0b54a2dc8b8c53d204f9cdd39aa63ee6001ec6a96908403b79beb73` |
| Routing seed Parquet | `road-grid-routing-seed.parquet`; 3,428,145 bytes; SHA-256 `fd5b74dd31a68db46923db72360360ca9dd289ad1c9166cd201a45aa1ea668b4` |
| Routing `configJson` | 6,062,401 UTF-8 bytes; SHA-256 `bcdde5f91b10f88291864dd2ec732160ce6fe90afe53d0cb838b1bb529b05261` |
| Matrix seed Parquet | `road-grid-matrix-seed.parquet`; 912,931 bytes; SHA-256 `cb69c190fc5cd03d46649e2e65e933b7f39530d1c488a1e86cebf2fdd8d0f93f` |
| Matrix `configJson` | 2,439,930 UTF-8 bytes; SHA-256 `12620bd756d712a0f57dc23dfcff53e6c2b2ea7f66661c73991a6d7ce58f77f7` |
| Grid pair status counts | Routed 35,973; snap-too-far 4,332; no-route 9; offshore 31,686 |
| Local reference payload digest | `e581dc84d0e7a3f5bc1052b826e57e07822e61847886d45e47e0daa6bddae127` — not an actual Foundry receipt |
| Actual main source commit | `de80e796ddf61a02d0d97fec59089bc46d567331` |
| Actual main CI / build | `ri.jemma.main.build.00000003-939f-4aaa-b219-ab86f9ef4dfe` / `ri.foundry.main.build.572f88f7-b2ad-4e5b-bb69-558bfd30c0b2` — succeeded |
| Actual main index | 24,101 records/eight controls; 285 r4 records |
| Actual source payload SHA-256 | `e581dc84d0e7a3f5bc1052b826e57e07822e61847886d45e47e0daa6bddae127` — exactly equals the reference digest |
| Actual OSDK snapshot | `fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z` |
| Selected model | 10,550,847 bytes; SHA-256 `c77ffce16a92c0216c3073e62dc9d5c28cf5a4a68af992d4e704f17de0e1532c` |
| Actual comparison | Passed; 108,261 computed values exact; raw matrix and preserved source inputs exact |
| Website publication and deployed version | Recorded separately in the [delivery receipt](../../docs/delivery-status.md) |

Both seed files use one row and explicit String columns `id,releaseId,configJson`. Full Parquet readback equals the frozen logical source. The collected strings have no trailing LF; JSON companion files do. The source matrix retains raw distance/duration, snapped coordinates, per-gateway statuses, acquisition interval, response digest and null server data version. Source responses and request receipts are preserved under `tools/foundry-road-grid/source/`; independent Route samples and comparisons against the frozen named source are documented there. Those acquisition checks remain distinct from the completed Foundry execution, which is established by the main build, index, export and comparison receipts above.

## Accepted r3 all-destination road model

**The r3 Foundry main build, Ontology indexing, authenticated OSDK export and independent actual-artifact audit are complete.** The preserved r3 snapshot is `fcf-isocost-warehouse-routes-2026-11-23-r3-osdk-2026-11-23T17-03-25-964Z`, exported at `2026-11-23T17:03:25.964Z`. The [execution receipt](foundry-road-destinations-execution.json), [comparison](foundry-road-destinations-comparison.json) and [immutable manifest](../apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r3-osdk-2026-11-23T17-03-25-964Z/manifest.json) record the accepted result. Website packaging, publication and browser verification are tracked separately in the [delivery receipt](../../docs/delivery-status.md); this export receipt does not itself establish deployment.

The accepted model is **9,182,178 bytes**, SHA-256 `afd5ae8da0198f5dbec05e11115169e4872328893e7372e96a0295070ffd2914`; its original source payload SHA-256 is `a16e4979f089b4f4ef390afd9d485274423cd49f78317523588616af4b00eaba`. The audit found zero metadata, geometry, origin or warehouse-reference differences. Of 216,342 computed floats, 34 differ from the local reference by at most `1.000444171950221e-9`; substituting the actual numeric values reconstructs the exact source hash. The selected model equals its immutable artifact, manifest sizes/hashes pass, and the accepted r1/r2 artifacts, separate warehouse catalog and r2 dense grid are unchanged.

Release `fcf-isocost-warehouse-routes-2026-11-23-r3`, model `isocost-4.1.0`, provides **114 road routes for all 24 city and 14 warehouse destinations**. It retains Shanghai/Hamburg/Santos and the corrected nine marine routes. Named-destination inland prices and elapsed days use full-source OSRM route metres, the exported synthetic per-mile rates and miles / 480; driving duration is diagnostic. Road display geometry is explicitly simplified at 20 projected metres from full network geometry, with source hashes, vertex counts and independently checked deviation. All 114 source and displayed paths passed the documented US boundary audit; road snapshots are not HGV certification or live traffic.

The 24,000-cell surface remains the unchanged regional distance proxy. Arbitrary map clicks request a separate set of three live OSRM road routes; locally calculated prices are labeled live OSRM and use the exported assumptions. No winner appears until all three succeed, and failure does not produce a straight-line, partial-result or silent proxy route. This network-dependent interaction is distinct from the frozen Foundry destination prices and does not make the surface live road-based.

The interface offers **Fit inland** and OpenStreetMap street detail at closer zoom levels for inspecting the road geometry; unavailable tiles leave the exported road lines visible. The immutable model is sent to the surface worker once per snapshot; later scenario requests send only assumptions and request identity.

Local verification passed 130 JavaScript tests, nine producer tests, seven road-source tests and TypeScript checks. Frozen r1/r2 producers, seeds, references, receipts and accepted artifacts remain preserved. No local fixture has been selected as actual provenance.

The [r3 source contract](../tools/foundry-routing/contract-r3.md), [road source audit](../tools/foundry-routing/roads-r3/README.md) and [dedicated OSDK exporter/audit](../tools/export-road-destinations/README.md) define the execution boundary. New transport counts are 285 records: one model, 120 chunks, 38 destinations, three origins, nine marine routes and 114 roads. The existing five Ontology types, SDK 0.1.0 and read-only application remain; At r3 acceptance, Foundry main and the Ontology index contained 23,816 records/seven controls. All 23,531 prior records/six controls were preserved with zero bidirectional differences on both branch and main.

| Frozen r3 input/control | Verified local value |
| --- | --- |
| Producer `producer_routing_r3.py` | 18,868 bytes; SHA-256 `1c3aa710b412c4b06f9db25a024dc748eba962f94c275acbb47b8650ad708e2e` |
| Seed CSV `seed-r3.csv` | 6,075,357 bytes; SHA-256 `66023977586e667135af44f2f48dedb4983e196d7a79447edd3e8ffe1c1be24a` |
| Equivalent Foundry input `seed-r3.parquet` | 3,429,511 bytes; SHA-256 `d3c95dc185134e05342a682b93ee3d0f60aad48a8ed4340de4d75b94d25e9569`; explicit three-string schema |
| Seed JSON file | 6,063,648 bytes including trailing LF; SHA-256 `51eaaa66170e89d4fdd699058ef7b768612e681b57b2b5c933a868438f07dfdb` |
| Collected `configJson` field | 6,063,647 characters/UTF-8 bytes; SHA-256 `8dbb35bdb133b8d17fbe4f0bec1867317f7f50f1f185e2b239ab921d93278ac4` |
| Road source file | 114 rows; SHA-256 `18554939e56aeca1b99ed54d4c8529579604f5291bc12866c57efa5104520754` |
| Source/display vertices | 1,927,024 / 251,369; maximum deviation 19.999865776 projected metres |
| Maximum source snap | 91.14087564 metres; strict acceptance bound 2,000 metres |
| Local reference source payload digest | `a018a7055d383bdf7992edd6198477abbea1f640695ab2cf80635bc7373dd3ed` — not an actual Foundry receipt |
| Actual main source commit | `3b79a46c7073014478bb24b22020c2f84f835018` |
| Actual main CI / build | `ri.jemma.main.build.00000003-937e-8a4a-96f2-b46ae0ef2ef3` / `ri.foundry.main.build.7abc7d94-2a21-4d75-9a92-00cb2886c63a` — succeeded |
| Actual source/index coverage | 285 r3 records; combined 23,816 records and seven controls |
| Actual source payload SHA-256 | `a16e4979f089b4f4ef390afd9d485274423cd49f78317523588616af4b00eaba` |
| Actual OSDK snapshot | `fcf-isocost-warehouse-routes-2026-11-23-r3-osdk-2026-11-23T17-03-25-964Z` |
| Selected model | 9,182,178 bytes; SHA-256 `afd5ae8da0198f5dbec05e11115169e4872328893e7372e96a0295070ffd2914` |
| Website publication status | See the [delivery receipt](../../docs/delivery-status.md) |

The new producer has four declared inputs: the original geography/config seed, normalized locations, frozen warehouse seed and r3 road-reference seed. The initial CSV import auto-inferred only one column from the large row, so Foundry ingestion uses an equivalent Parquet file with explicit `id`, `releaseId` and `configJson` string columns. Full Parquet readback equals the frozen CSV row; the configuration and producer are unchanged. The wrapper must verify the collected config field length/hash, which differs from the JSON file hash because the latter includes a trailing newline. Cached source responses were independently audited before freeze; the transform validates references, declared geometry metadata, complete coverage and computed costs. Same-release original-payload controls and all historical preservation checks remain mandatory. The actual audit additionally requires accepted r1/r2 snapshot bytes, warehouse catalog and the r2 dense grid to remain unchanged.

## Accepted r2 route-annotation correction

**The r2 Foundry main build, indexing and authenticated OSDK export are complete.** The preserved r2 snapshot is `fcf-isocost-warehouse-routes-2026-11-23-r2-osdk-2026-11-23T16-05-48-727Z`, exported at `2026-11-23T16:05:48.727Z`. The [execution receipt](foundry-routing-r2-execution.json), [actual-export comparison](foundry-routing-r2-comparison.json) and [immutable manifest](../apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r2-osdk-2026-11-23T16-05-48-727Z/manifest.json) passed. R2 was published successfully on 23 November 2026 at 16:09:23 UTC from Site commit `52e8b9ec3bcffbf3c83c080d15690113e9493b3e`; the workspace delivery receipt records the deployment. Current publication status is tracked in the [delivery receipt](../../docs/delivery-status.md).

R2 corrects Hamburg–Savannah and Hamburg–New York passage labels from English Channel to North of Scotland and removes adjacent duplicate passage labels. Geometry, distances, source timestamps and all numeric pricing inputs remain unchanged. Model version stays `isocost-4.0.0`. The [annotation audit](../tools/foundry-routing/maritime/correction-receipt.json) records the correction; the accepted r1 snapshot, rows, producer and prior receipts remain immutable.

| R2 evidence | Accepted result |
| --- | --- |
| Release | `fcf-isocost-warehouse-routes-2026-11-23-r2` |
| Main source commit | `ce99cbc333282873e509afc6f41efa5e6ea04400` |
| Main CI / build | `ri.jemma.main.build.00000003-936d-972a-8048-6b283b148e15` / `ri.foundry.main.build.ea3bf5c9-a24a-4d4c-8497-efba42809af1` |
| Actual source payload SHA-256 | `badb05e1d60a92763fa5fa6f3be1deb1482bbec188949a6ed4d5f983d64cf083` |
| Selected artifact | 3,246,832 bytes; SHA-256 `125d9a9683c1b68c874bc71a94eeae2b86b84b4ab9d0805f9c408a02d733b6fd` |
| Source/index coverage | 213 r2 records; combined 23,531 records and six controls |
| Preservation | All 23,318 prior records/five controls unchanged; r1 immutable files and separate warehouse catalog byte-identical |
| Local validation | 104 JavaScript tests, six producer tests, five marine tests and TypeScript checks passed |
| Matching website publication | Published 2026-11-23 16:09:23 UTC; Site commit `52e8b9ec3bcffbf3c83c080d15690113e9493b3e` |

The actual comparison checked 216,342 computed floats: 34 differ from the local reference, with maximum absolute difference `1.000444171950221e-09`. Source metadata, marine/road geometry, origin profiles, warehouse references and land flags match exactly; substituting the actual computed values reconstructs the original source hash. The selected model equals its immutable artifact and manifest sizes/hashes agree.

The frozen r2 seed SHA-256 is `180aedde54d14b625dd20dfb102a32313be07c7873242ffd4efbfc895932d7b2`; producer SHA-256 is `1b5755d51027d773487adea4930c5c17eba242e781344723cdafc9c46f78b17a`. Local reference digest `4e89cceb0b2827b3f1487fa5493d63e5c95fbb4338aa41e1869395209fef7513` remains test evidence, distinct from the actual digest above.

## Previously accepted v4 r1 warehouse routing release

**The v4 Foundry main build, Ontology indexing and authenticated OSDK export completed successfully.** The accepted r1 map is `fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z`, exported at `2026-11-23T15:18:27.744Z`. The [execution receipt](foundry-routing-r1-execution.json), [actual-export comparison](foundry-routing-r1-comparison.json), [immutable manifest](../apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z/manifest.json) and [validation report](../apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z/validation-report.json) record the accepted result. This historical source receipt remains preserved; the [delivery receipt](../../docs/delivery-status.md) records website publication history and current status. Local reference hashes remain separately identified below.

| Accepted v4 contract | Frozen or verified value |
| --- | --- |
| Release / version / cutoff | `fcf-isocost-warehouse-routes-2026-11-23-r1` / `isocost-4.0.0` / `2026-11-23` |
| Origins | Shanghai `CNSGH`, Hamburg `DEHAM`, Santos `BRSSZ`; Shanghai default |
| Destination coverage | 24 original cities plus all 14 mapped US facilities in the accepted warehouse catalog |
| US facility precision/status | 6 Census address-range estimates, 8 metro references; 9 currently listed, 5 uncertain |
| Computed options | 24,000 cells, 72,000 inland grid options, 114 exact destination options, 9 origin–gateway bundles |
| Transport counts | Model 1, grid chunks 120, destinations 38, origins 3, marine routes 9, road routes 42; total 213 |
| Frozen seed CSV | 133,121 bytes; SHA-256 `0be0f7540dbd04ecd358d6e73660b008bba3512a8665972be8c6929c602d8c20` |
| Frozen seed JSON | 129,542 bytes; SHA-256 `17b5545e9eb343ee503093d7c8c7b80b196ba5c60ce600e248a573286a1ff595` |
| Frozen producer | 17,006 bytes; SHA-256 `d3fe12f8c9b74e71a91b249131cc819b9c4bfa300eadfd983ec960f3c74669f7` |
| Local reference payload digest only | `13479ca695a4d09a15784ce433bb9c74890cd895cb87877aa8266021312f0b7e` |
| Local checks | 102 JavaScript tests, 6 v4 Python acceptance tests and TypeScript checks passed |

### V4 data and calculation boundary

Four declared inputs feed `produce_routing`: the original geography/configuration seed, normalized location dataset, frozen public warehouse catalog seed, and new routing-reference seed. The latter contains independently acquired marine-network and OSRM geometry, source metadata and coordinates; **it does not contain precomputed grid or priced warehouse options**. Sea-network acquisition happens before Foundry and is identified as reference preparation. The Foundry transform validates those inputs and computes every exported inland price/time option and origin bundle.

Gateway points now represent sourced marine approaches/port references, including Newark Bay rather than Manhattan. Separate road-access references start the warehouse routes. Sea and road endpoints may have a documented harbor-transfer gap; the map does not invent a connecting itinerary. The [marine audit](../tools/foundry-routing/maritime/README.md) records searoute 1.6.0, source/license notices, deliberate channel/detour choices, dateline splits, and independent Natural Earth 1:10m land checks with explicit Elbe/Panama exceptions. The [OSRM receipts](../tools/foundry-routing/roads/validation.json) cover 42 cached driving-route responses. Those are public road-distance estimates, not freight bookings or HGV feasibility certification.

For warehouse `d` and gateway `g`, Foundry computes inland miles = exported OSRM metres / 1609.344, charge = miles × the synthetic per-mile coefficient, and elapsed inland days = miles / 480. OSRM duration is diagnostic only. The continuous grid and 24 cities retain great-circle × 1.18 distances, recomputed for v4's port coordinates. Approximate warehouse points retain their precision and current/uncertain status; missing warehouse route records fail instead of falling back to the grid.

The authored origin bundles in LA/SAV/NY order are Shanghai `[3000,3200,3450]` USD / `[24,35,33]` days, Hamburg `[4100,2700,2550]` / `[29,16,13]`, and Santos `[3900,2800,2950]` / `[25,17,19]`. They include ocean plus origin/gateway handling, with inland transport added once. Geometry does not set these assumed prices or schedules. Browser arithmetic adds transit capital across total elapsed days, applies LA delay, filters deadlines before selecting the cheapest gateway and uses budget only for affordability.

The same five Ontology types, `@fcf-snapshot-exporter/sdk` 0.1.0, read-only PKCE app and union dataset RIDs were reused. At r1 acceptance, main and the Ontology index contained 23,318 records and five ready controls. All 23,105 previous rows and four controls were preserved with zero bidirectional `EXCEPT ALL` differences on both branch and main.

### Preserved r1 actual execution receipt

| Evidence | Accepted result |
| --- | --- |
| Main source commit | `30101d1d9c578cb0aad93d193c0ad90b5d411189` |
| Main CI | `ri.jemma.main.build.00000003-935f-3f3a-b27d-32114f786357` — succeeded |
| Integration source commit / CI | `1e23e5b70232af118cd750e0a0b3f629bf2def50` / `ri.jemma.main.build.00000003-935b-d9c3-8825-895fcc590f8a` |
| Branch build | `ri.foundry.main.build.64a02997-5b25-4d69-9ca3-2067b52105c7` — succeeded |
| Main build | `ri.foundry.main.build.b0f60146-0651-4c1b-9ee0-e4426ee4b93b` — succeeded |
| Prior-release preservation | Zero bidirectional differences for 23,105 records and four controls on branch and main |
| Main index and ready controls | 23,318 records / five controls, including 213 v4 records |
| Actual source payload SHA-256 | `dbd5f8db204ae06bca1781d49de77178357e3b31c47c094d2e86ca2ad034178c` |
| Actual OSDK snapshot | `fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z` |
| Export time | `2026-11-23T15:18:27.744Z` |
| Selected artifact | 3,246,878 bytes; SHA-256 `7c0009a7af958af99f59622e46a2950ff892acf880e802df42e4a2f7c7581264` |
| Independent actual comparison | Passed; selected equals immutable, manifest hashes/sizes verified, warehouse catalog unchanged |
| Website build, UI checks and publication history | See the [delivery receipt](../../docs/delivery-status.md) |

The actual comparison checked 216,342 computed floats: 34 differ from the local reference, with maximum absolute difference `1.000444171950221e-9`. All source metadata, marine/road geometry, origin profiles, warehouse references and land flags match exactly. Replacing only those computed float values while preserving the original JSON number types reconstructs the exact actual source hash `dbd5f8db204ae06bca1781d49de77178357e3b31c47c094d2e86ca2ad034178c`. These small differences fit the declared tolerance; the original source hash was verified directly during OSDK extraction, not inferred from the local fixture.

Use the [v4 exporter runbook](../tools/export-routing/README.md) for repeat extraction of a built and indexed source. It requires full paging, exact counts, unchanged full controls, original-text SHA-256, full geometry coverage, source provenance and road-distance/price reconciliation. Only then may it write immutable artifacts and atomically select the model. The independent comparison verifies all metadata, routes, origin assumptions, land flags and warehouse-source bytes exactly, permits at most 1e-8 in computed inland floats, reconstructs the actual source hash and checks selected/immutable equality plus manifest hashes. Frozen earlier releases and the independent warehouse catalog remain intact.

## Accepted public warehouse catalog

The separate warehouse Foundry build and authenticated OSDK export completed successfully. `apps/web/public/maps/warehouses.json` now selects snapshot `fcf-warehouses-2026-11-22-r1-osdk-2026-11-23T04-55-04-728Z`, exported at `2026-11-23T04:55:04.728Z` from release `fcf-warehouses-2026-11-22-r1`, schema `warehouses-1.0.0`. The [immutable manifest](../apps/web/public/snapshots/warehouses/fcf-warehouses-2026-11-22-r1-osdk-2026-11-23T04-55-04-728Z/manifest.json), [validation report](../apps/web/public/snapshots/warehouses/fcf-warehouses-2026-11-22-r1-osdk-2026-11-23T04-55-04-728Z/validation-report.json) and [independent actual-export comparison](foundry-warehouses-comparison.json) passed. Publication of the catalog-backed website is recorded in the workspace delivery receipt; the v4 routing update remains separate.

| Warehouse evidence | Accepted result |
| --- | --- |
| Public catalog | 25 facilities and 37 sources; 15 currently listed, 9 uncertain and 1 historical |
| Location precision | 6 address-geocoded estimates, 18 approximate metro points and 1 unlocated list entry; 24 mapped facilities |
| Transport | 1 `warehouseCatalog` metadata envelope plus 25 `warehouseFacility` envelopes; 1 ready release control |
| Source payload SHA-256 | `fe282054ff9650fc8fbaf9e385d3de1d68f4305975f8166604c3cdd34da36af3` |
| Selected catalog | 32,853 bytes; SHA-256 `6edf2198feea8ebaec7009a14f809ce0c5a982c88e23b25a40a989751fec47e0` |
| Frozen seed CSV SHA-256 | `a3d8d6079199637193ef168317f500454a82927ca8b1c0d359834bbbb457f3ba` |
| Executed producer SHA-256 | `a36fffc185a56174f2dd71e4c947ac187239eee61a5888e775b9c3c685dbb718` |

The [research audit](warehouse-research/evidence.md) records public directory, support and announcement evidence, duplicate-address consolidation, source affiliations and coordinate references. `current` means currently published in the cited source, not independently verified operations. Address geocodes are Census address-range estimates rather than surveyed building positions; other mapped entries are explicitly approximate locality points. The unresolved second Manchester facility remains list-only. This catalog does not claim exhaustive access to Flexport's private network or infer ownership from a public listing.

### Warehouse execution and preservation

- Main Foundry commit: `1e8e0fc5be6a60104ac35485fa1cae5daff1a972`.
- Passed CI: `ri.jemma.main.build.00000003-90da-1117-ac92-89c2ea890798`.
- Passed branch build: `ri.foundry.main.build.40d069e5-0efa-4d2f-b68a-4575510edec0`.
- Passed main build: `ri.foundry.main.build.5445e7ca-35f1-4846-a4f4-504dc6ff91ff`.
- Main index: 23,105 transport records and four ready controls. All 23,079 prior records and three prior controls were preserved, with zero bidirectional `EXCEPT ALL` differences on both branch and main.

The warehouse producer reads one frozen public-source seed and writes normalized facility lineage, transport records, control and validation outputs. Existing union output RIDs, five Ontology types, SDK `0.1.0` and read-only OAuth scope were retained. The new input is appended without a dependency cycle; frozen pricing and financial releases are not regenerated or overwritten.

The actual-export comparison found **zero differences in every seed metadata, facility and source field**, including source string whitespace. The selected catalog equals its immutable artifact byte-for-byte; manifest payload sizes/hashes and validation identity agree. At warehouse-catalog acceptance, the selected v3 pricing file was unchanged at SHA-256 `373606ea3990c6e70fdc4303f4cc9fb68e8013db95473b9d23a3a7706d22f4b9`. This acceptance receipt covers the separate informational catalog. V4 adds explicitly joined US warehouse pricing through a new routing release; it does not change this frozen catalog or its source evidence.

See [the warehouse transport contract](../tools/foundry-warehouses/contract.md) and [export/audit runbook](../tools/export-warehouses/README.md) for repeat operations. Only a complete, consistent actual OSDK extraction may atomically replace the selected catalog; local reference fixtures are test evidence only.

## Previously accepted v3 multi-origin map release

Before v4 acceptance, `apps/web/public/maps/isocost-grid.json` selected the actual OSDK export of Foundry release `fcf-isocost-multi-origin-2026-11-22-r1`, revision `isocost-3.0.0`. Export completed at **2026-11-23T04:11:40.839Z** with snapshot ID `fcf-isocost-multi-origin-2026-11-22-r1-osdk-2026-11-23T04-11-40-839Z`. All release controls, 170 envelopes, dimensions, identities, source references and the original-text digest passed. The selected file matches the immutable model byte-for-byte.

The [manifest](../apps/web/public/snapshots/isocost/fcf-isocost-multi-origin-2026-11-22-r1-osdk-2026-11-23T04-11-40-839Z/manifest.json) and [validation report](../apps/web/public/snapshots/isocost/fcf-isocost-multi-origin-2026-11-22-r1-osdk-2026-11-23T04-11-40-839Z/validation-report.json) record the extraction. Original-payload SHA-256: `b7aa6440427dff67bbc82992ecf332595cf4e0589dda534a058aaf7cb5a1e69b`. The assembled model is **3,129,773 bytes**, SHA-256 `373606ea3990c6e70fdc4303f4cc9fb68e8013db95473b9d23a3a7706d22f4b9`.

### Foundry execution and preservation

- Main commit: `6edb3c1f296e44555c66744ed593411fce19d3e9`.
- Passed CI: `ri.jemma.main.build.00000003-90ce-b9de-995a-b4b817a9009b`.
- Passed main build: `ri.foundry.main.build.c6c82ab5-2137-4e03-ae28-83df13869d33`.
- Outputs: 24,000 cells, 72,000 inland options, 72 exact destination options, 75 origin–gateway options, 170 transport records, one ready control and passed validation.
- Main index: 23,079 records and three ready controls. All 22,764 original and 145 v2 records plus both previous controls were preserved with zero bidirectional `EXCEPT ALL` differences against pre-v3 transactions. The v2 digest is unchanged.
- Existing record/control backing dataset RIDs, five object types, SDK `0.1.0`, application and read-only scope were retained. The new producer reads the original seed, normalized locations and new origin seed; the union transform reads its outputs without a cycle.

### Public catalog versus synthetic model

The catalog contains 25 distinct non-LCL-only ocean origins from [Flexport's published US-import origin list](https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport). Its service scope is the Flexport Fulfillment Network, not the entire global forwarding network or every modeled origin–gateway lane. Fourteen separately listed LCL-only entries are excluded. Published codes and trucking qualifications remain in each origin record. GeoNames coordinates identify port or market reference points; source records and CC BY4.0 attribution are retained. Catalog retrieval was frozen at `2026-11-23T03:28:43Z`; the inherited economic configuration cutoff remains `2026-10-31`.

Foundry computes authored regional base freight/transit plus explicit per-origin adjustments, separately from the US inland factors. The base freight bundle includes ocean freight, origin handling and destination-gateway terminal handling. Inland delivery is added once. These are synthetic customer charges and transit scenarios, not live quotes or schedules; coordinates do not determine ocean pricing. Full profile tables and adjustment assumptions are in [the v3 methodology](../tools/foundry-multi-origin/README.md).

The browser adds exported origin base and inland values before applying capital cost, LA delay, deadline and budget rules. The [independent comparison](foundry-multi-origin-comparison.json) checks all 216,366 numeric values: only 32 differ from the local reference, by at most approximately 2e-9. Metadata, all land flags, all origin inputs and all exact-city values match. Reconstructing the source payloads with those numeric differences reproduces the actual digest exactly. Chicago at standard assumptions selects Savannah from Shanghai ($5,439.09) and New York from Mundra ($5,215.79).

Use [tools/export-multi-origin](../tools/export-multi-origin/README.md) for future v3 extraction. The existing v2 exporter and its frozen artifact below remain historical, valid releases. Only an actual validated export may replace the selected map; a local fixture must never do so. Website publication is recorded separately in the workspace delivery receipt.

## Previous v2 dense map release

At the historical v2 acceptance, the dense isocost map loaded `apps/web/public/maps/isocost-grid.json`, a completed OSDK export of base freight, transit and inland-distance inputs **computed in Foundry**. This is a separate release from the original financial case study described below. The original financial snapshot and its exporter remain intact.

| Field | Accepted dense release |
| --- | --- |
| Release / model revision | `fcf-isocost-2026-11-22-r1` / `isocost-2.0.0` |
| Snapshot | `fcf-isocost-2026-11-22-r1-osdk-2026-11-23T03-13-23-459Z` |
| Exported at | `2026-11-23T03:13:23.459Z` |
| Provenance | `foundry-osdk-export` |
| Upstream financial release | `fcf-2026-11-22-r1` |
| Source cutoff | `2026-10-31` |
| SDK | Existing `@fcf-snapshot-exporter/sdk` `0.1.0` |
| Transport | One model, 120 grid-row chunks, 24 destination records: 145 records |
| Dense coverage | 200 × 120 grid; 24,000 cells; 13,438 mainland land cells; three gateway options per cell |
| Point coverage | 24 exact destination calculations × three gateway options |
| Validation | Passed; no errors or warnings |

The immutable [dense manifest](../apps/web/public/snapshots/isocost/fcf-isocost-2026-11-22-r1-osdk-2026-11-23T03-13-23-459Z/manifest.json) and [validation report](../apps/web/public/snapshots/isocost/fcf-isocost-2026-11-22-r1-osdk-2026-11-23T03-13-23-459Z/validation-report.json) are the receipt. The original-payload source SHA-256 is `71205e7343f8493b724e284254a000c9c789d8be45c479d23763f72c81600c2e`. The assembled `model.json` is 3,196,242 bytes with SHA-256 `5645313116d7f7c1ee78659eccbf6c7e5485bf413935cf5fe3695ce9038ff4ca`. This historical model was selected and later superseded by v3; publication evidence is recorded separately in the workspace delivery receipt.

### Dense computation and runtime boundary

The Foundry computation takes an explicit synthetic seed configuration and the existing normalized Foundry locations as inputs. It calculates fixed Mercator cell centers, the independent mainland mask, distance-proxy inland miles, illustrative customer freight charges and base transit days. No dense price arrays are supplied as seed inputs. Reference Python code and the transport contract are in [tools/foundry-isocost](../tools/foundry-isocost/contract.md). Local executions of that reference code are test fixtures, not evidence of Foundry execution.

The computed transport and control outputs are exposed through the existing `FcfReleaseRecord` and `FcfReleaseControl` types alongside the original financial release. The project still uses the same five object types and generated SDK. Each row chunk contains 200 land booleans and three 200-value arrays for each numeric measure, with gateway order LA, Savannah, New York; 120 chunks cover every cell. Offshore cells have finite base options and a separate false land mask. The 24 destination records contain exact-point options rather than nearest-cell estimates.

The exporter validates the complete raw source, then assembles the published `dense` arrays. It does not reconstruct freight or transit prices. Browser scenarios add inventory capital cost, the LA delay, deadline filtering and affordability against the user's budget to the exported base options. Assumptions remain synthetic customer USD per standard 40-foot dry container. They are not live carrier quotes, actual Flexport prices, surveyed road routes, provider margins or underwriting decisions.

This dense architecture extends the first implementation: the original financial release used local generation and batch upload; the dense base-price computation now executes in Foundry. Do not attribute the later computation to the original financial release, or describe an unimplemented Pipeline Builder canvas as part of either receipt.

### Repeat the dense export

After the computed datasets are built, indexed and frozen with a `ready` control:

```sh
node --import tsx tools/export-isocost/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

The existing read-only PKCE application and in-memory token launcher are reused. This command fixes the dense release ID and ignores the financial export configuration's release, collection mappings and publication flag. `--publish-current` explicitly selects the validated dense model; omitting it writes only a new immutable artifact directory.

The gate requires exactly 145 records with no duplicates, extra types or foreign release IDs; all 120 rows and 24 destinations; correct bounds, dimensions, gateway order and references; finite nonnegative numeric inputs; and the same ready control before and after extraction. The control signature includes its cutoff and note. Its source hash is **not** the financial release's canonical-contract-v1 hash: sort dense records by ASCII `entityId`, then SHA-256 the original UTF-8 concatenation of `entityId + '\n' + payloadJson + '\n'`. Never reserialize the payload JSON for that hash.

Only after all source checks pass does the exporter write `model.json`, `manifest.json` and `validation-report.json` into `snapshots/isocost/<snapshotId>/`. File hashes cover the assembled artifacts. The selected map model changes through one verified temporary-file rename, so readers receive a complete old or new model. Separate OSDK object traversals are not a database-wide atomic snapshot; the frozen control and whole-source hash provide release consistency. Build and deploy the complete application after export succeeds.

### Backing-dataset permission troubleshooting

The first dense extraction failed with HTTP 403 after successful OAuth authorization because the existing application's resource dependencies had not yet been refreshed for the two replacement synthetic backing datasets. Refreshing those two backing-dataset dependencies in Developer Console allowed the actual export to complete. The application retained the same five object types and ontology-read scope, with write/media operations disabled; its selected resources then totaled 11. No new OAuth application or broader API scope was introduced.

For a repeat of this failure, use the sanitized exporter error to distinguish a control read from a record read and inspect `name`, `errorName`, `errorCode` and HTTP status. Confirm the selected object types, indexing and their current backing datasets, then inspect the existing application's resource dependencies in Developer Console. A successful browser login or OAuth exchange does not prove access to replacement backing datasets. Refresh only the intended case-study dependencies, reauthorize the existing read-only flow if required, and rerun the complete extraction. Do not print or persist request headers, bearer tokens, error bodies or OAuth codes. The exporter retains no partial traversal or failed snapshot.

## Original financial source contract

The original financial application reads `apps/web/public/snapshots/current/snapshot.json`. Every record and foreign key is scoped to release `fcf-2026-11-22-r1`. The shared contract lives in `packages/contracts/src/index.ts`; the shared financial engine is in `packages/finance/src/index.ts`. The sections below preserve that release's distinct history and operations; they do not describe the dense model's transport hash or artifact layout.

The generator honestly marks local data as `manifest.provenance: seeded-development`. That is an intermediate source, not evidence of a Foundry export. Only `runSnapshotExport` changes the provenance to `foundry-osdk-export`, after reading the selected Ontology objects, checking release controls, and passing structural and financial validation. A browser scenario never modifies the source snapshot.

The full authenticated export completed successfully on 22 November 2026 Eastern time (23 November UTC), and the accepted version is selected under `snapshots/current/`. Its [manifest](../apps/web/public/snapshots/current/manifest.json) and [validation report](../apps/web/public/snapshots/current/validation-report.json) are the release evidence:

| Field | Accepted value |
| --- | --- |
| Snapshot | `fcf-2026-11-22-r1-osdk-2026-11-23T01-30-36-107Z` |
| Release / revision | `fcf-2026-11-22-r1` / `seed-20261122-v1` |
| Provenance | `foundry-osdk-export` |
| Exported at | `2026-11-23T01:30:36.107Z` |
| Source cutoff | `2026-10-31` |
| Schema / model / engine / exporter | `1.0.0` for each |
| Validation | Financial gate passed, no errors or warnings |
| Golden result | 120 migrated containers; +$16,000 contribution; −$48,000 revenue; $0 bridge residual |

All 12 portable collections passed expected counts, reference/schema checks, the independent financial fixture, and canonical whole-source digest comparison with the ready Foundry control. The source digest is `ab4a5f1de7c5771a856eac6ad585ab6bfcd8b6d2755a7e8f26ef0bf7167ddf3f`. The accepted `snapshot.json` is 7,317,271 bytes with SHA-256 `d86b8b1d83f275966a83ff338f43a38ed6623896ae658c346c59b30414e539fd`. This verifies an actual Foundry round trip; the operating economics remain synthetic. The original website was deployed privately at `2026-11-23T01:36:52Z`; this historical deployment does not establish publication of the newer dense release above.

## Original financial Foundry model

The project uses a compact hybrid Ontology with five object types. This preserves typed, inspectable customer/route/geography properties while transporting the detailed financial collections without creating a separate object type for every accounting component.

| Generated object API name | Contents | Export use |
| --- | --- | --- |
| `FcfLocation` | 28 typed origin, gateway, and destination records | Direct allowlisted mapping into `locations` |
| `FcfRoute` | 72 typed route alternatives with location references, mode, service scope, and duration components | Direct allowlisted mapping into `routes` |
| `FcfCustomer` | 75 typed fictional customer profiles, baseline route references, and cash/service assumptions | Direct allowlisted mapping into `customers` |
| `FcfReleaseRecord` | 22,764 transport records with `releaseId`, `entityType`, `entityId`, and `payloadJson` | Nine other collections: rates, offers, servicing, forecast cohorts, capacity, financing terms, shipments, charges, and sources |
| `FcfReleaseControl` | One release-readiness record with expected counts, revision, and canonical whole-source hash | Read before and after extraction; never treated as customer data |

The transport dataset also contains copies of the three normalized collections. The configured exporter deliberately ignores those copies and reads the normalized object types instead. Thus every portable collection is extracted exactly once. References are explicit release-scoped IDs and are checked by the shared contract.

Two native link pairs were created and inspected in Foundry: `FcfCustomer.baselineRoute` → `FcfRoute.baselineCustomers`, and `FcfRoute.destination` → `FcfLocation.inboundRoutes`. The second pair was added after SDK `0.1.0` generation and is not represented in that pinned SDK. The exporter reads the explicit foreign-key properties and validates their references; its success does not claim that both relationships were traversed through SDK link methods.

Source preparation for this release is the reproducible local generator followed by batch dataset upload and Ontology mapping in Foundry. The implemented validation path combines source counts, the canonical content digest, and the shared Node financial validator. The ready release-control dataset was uploaded and indexed before the successful export. No Pipeline Builder transformation or monthly aggregation pipeline was implemented for this release.

Routes expose ocean, dwell, and inland durations directly. The current snapshot does not contain a separate route-leg object collection or exported `route-geometries.geojson` file. The website constructs explicitly schematic route drawings from the exported geographic references. Financing draws and demo scenario defaults are computed by the shared engine; they are not falsely presented as separately exported Ontology objects.

## Public geography

The world outline is a self-hosted, reduced-property version of Natural Earth's 1:110m country polygons. All original geometry is retained. Source: [Natural Earth countries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson). The shipped file is `apps/web/public/maps/world.geojson`.

Representative market coordinates were extracted from [Natural Earth 1:10m populated places](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_populated_places_simple.geojson) by matching both city name and first-level region. This distinguishes Portland, Oregon from Portland, Maine and Columbus, Ohio from Columbus, Georgia. The 25 selected references are in `tools/geography.ts`, including Natural Earth identifiers. Gateway and Shanghai origin coordinates are representative metro points; they are not surveyed terminal positions.

Natural Earth's [terms](https://www.naturalearthdata.com/about/terms-of-use/) designate these geographic datasets public domain. The app credits “Made with Natural Earth.” Exact source URLs, retrieval date, transformation notes, and content hashes are recorded in `apps/web/public/maps/attribution.json`. Route lines remain schematic; these data do not establish ocean schedules, inland services, carrier capacity, or navigable vessel paths.

## Synthetic generation

`tools/generate-data.ts` uses explicitly implemented Mulberry32 with seed `20261122`. Dates and the development timestamp are fixed for reproducibility. None is derived from the browser clock.

- 24 destination markets, 3 gateway points, and 1 Shanghai origin: 28 location records.
- 72 candidate routes: one per gateway and market. One deliberately unavailable Seattle–Savannah alternative has an explanation.
- 288 purchase-cost component records: origin handling, ocean, bundled destination terminal/drayage, and inland. One NY–Miami inland component is deliberately missing with a reason; Miami customers use a complete LA baseline.
- 75 fictional accounts: 20 named Chicago home-goods accounts for the golden case; 15 high-value accounts including the $200,000 Chicago comparison; 15 bulky/flexible; 15 frequent/low-margin; 10 high-touch accounts.
- 225 customer offers and 225 direct-servicing assumptions. The two are separate from purchased carrier services.
- 12 historical months from November 2025 through October 2026; 5,400 one-container shipments and 16,200 charge rows in this seed.
- 225 prospective customer/month cohorts plus one locked lead-in cohort. Forecast display spans December 2026–February 2027, using departures in the previous month. A transit change can still move economic recognition outside those columns.
- 21 gateway/month incremental capacity records. Savannah has enough capacity for the golden case. NY January has zero incremental headroom to exercise allocation constraints.
- One explicitly hypothetical financing structure. Rates, fees, retained shares, loss assumptions and eligibility labels are case-study inputs, not representations of Flexport Capital terms.

Route purchase costs outside Chicago use an authored gateway base plus an inland distance factor. Synthetic mode and transit assumptions depend on representative distance; they are not quoted services. Historical buy costs use a common authored month factor. Account volume depends on segment baseline, the fixed seasonal vector, and bounded ±15% noise. Booked historical prices remain separate from current forecast offers. Customer names include a fictional label.

The Chicago fixture is independently authored: current price $5,000 / purchase $4,100 / service $200 / 30 days; proposed price $4,600 / purchase $3,500 / service $250 / 37 days. The 20 eligible customers each have four containers in each forecast cohort. Adoption of 25%, 50%, and 75% yields 120 migrated containers. After $2,000 implementation cost, the expected quarterly contribution change is +$16,000 and revenue change is −$48,000. This result is checked against independent constants by the validator.

## Generate and inspect

From the project root:

```sh
node --import tsx tools/generate-data.ts
node --import tsx tools/validate-snapshot.ts --report tools/generated/validation-report.json
```

The `npm run data:generate` and `npm run validate:snapshot` scripts invoke the same Node/tsx-import commands and require no Foundry credentials. `npm run validate:snapshot` performs the full financial and artifact-manifest checks. Structural-only mode is explicitly a development diagnostic, not the release gate.

Generation writes a development snapshot and upload files under `tools/generated/foundry-upload/`. If `current/snapshot.json` already contains a validated Foundry export, generation preserves it and writes the local fixture to `snapshots/development/` instead.

Each normalized upload CSV has explicit typed fields plus `releaseId`. `fcf-release-records.csv` is a transport representation containing `id`, `releaseId`, `entityType`, `entityId`, and `payloadJson`. It supports a hybrid Ontology with typed locations/routes/customers and a release-record object for the remaining collections. It is not a substitute for loading the data into Foundry: the final exporter still reads all selected content through the generated SDK. `fcf-smoke-records.csv` is a small connection-test subset and cannot pass the full-release completeness gate.

`fcf-release-control.csv` starts with status `prepared-local`. Mark the actual Foundry release ready only after upload/build/indexing and expected counts have been checked. The full expected row counts are in its `countsJson` field and in `generation-report.json`. Its `sourcePayloadSha256` is the canonical-contract-v1 digest: exclude the manifest, sort records in each collection by ID, sort object keys recursively, and hash that complete canonical JSON. The exporter compares every extracted source record against this digest, so matching counts or the golden cohort alone cannot conceal drift in the other customers or history.

## OSDK configuration and authentication

The configured restricted Developer Console application is **FCF Snapshot Exporter**. Its generated package is `@fcf-snapshot-exporter/sdk` version `0.1.0`, distributed in this project as `packages/foundry-sdk/fcf-snapshot-exporter-sdk-0.1.0.tgz`. `package.json` pins that local archive as a development dependency alongside `@osdk/client` `2.94.0` and `@osdk/oauth` `1.15.0`. The generated archive contains object definitions for the five API names above; it contains no customer records or access token.

For a clean checkout, `npm ci` installs the pinned archive through the lockfile; this installation does not require a Foundry registry credential because the generated artifact is already present locally. Regenerating the SDK after an Ontology schema change is a separate operation: download the actual new generated package through the supported Developer Console path, update the local archive/dependency and lockfile, then verify the exporter mappings against its generated API reference. Do not replace a changed SDK while claiming it is still version `0.1.0`.

The actual account-specific exporter mapping is ignored at `foundry-private/export-config.json`. It identifies the enrollment, Ontology, public OAuth application, resource API names, property mappings, and source manifest. These configuration values are separate from credentials. The `config.*.example.json` files are scaffolds whose placeholder IDs must be resolved for a different account; the current local configuration uses the five-type model above.

The exporter supports normalized collection mappings or a controlled record-bundle mapping, with every collection mapped exactly once. It maps only allowed contract properties, completely traverses the release with current `asyncIter()` paging, requires unique keys, and checks the release marker before and after extraction. Per-traversal SDK snapshots do not assert an atomic cut across every object type; the frozen batch release provides cross-type consistency.

The public application's registered callback is `http://localhost:8788/callback`. Its configured read scope is `api:use-ontologies-read`; write and media operations are disabled. This public-client PKCE flow was used for the accepted export. The local launcher requests no refresh token. It binds the callback to loopback, validates random state, uses PKCE S256, exchanges the code over HTTPS, and keeps the resulting token only in memory.

```sh
npm run export:snapshot -- \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts
```

Open the printed authorization URL in the signed-in Foundry browser. It contains public OAuth parameters, not an access token. The terminal never prints the returned code or token. The callback page clears its code-bearing URL after the exchange. The process closes its callback listener and proceeds with the read-only export. If authorization expires, restart the flow; no refresh credential is persisted.

Before rerunning export, confirm that the actual Foundry control is `ready`, its counts match the indexed source, and its digest matches the intended frozen dataset content. The local generator intentionally emits a `prepared-local` control; rerunning the generator is not an instruction to overwrite a ready Foundry control or an accepted exported snapshot.

After the exporter reports success, run the checks against the selected snapshot and only then build the website:

```sh
npm run validate:snapshot
npm test
npm run build
```

Do not build concurrently with `publishCurrent`; that selection is a local build handoff, not an online data-refresh protocol. Deploy the complete resulting build as one release. For historical validation, pass `--snapshot apps/web/public/snapshots/<snapshotId>` to the validator so the exact immutable version is checked.

Alternatively, an authorized local process can call `runSnapshotExport(config, authProvider)` with an in-memory provider. Environment-based scoped token or confidential-client paths are available for controlled local use. Package-registry credentials and API read credentials have different purposes; never place either in the React bundle, `VITE_*` variables, CLI flags, source artifacts, or logs.

## Export gate and artifact promotion

The real exporter requires a ready control record, exact expected counts, and the matching whole-source digest. Missing collections, partial pagination, duplicate IDs, invalid references, overlapping validity periods, inconsistent dates, invalid units, financial fixture failures, or a changing release marker stop promotion. Full CLI validation also requires the external manifest, a unique snapshot entry, matching identity fields, declared byte sizes, and all required payload hashes. Only an explicit development structural-only check may omit the external manifest; it records that limitation.

Successful export writes an immutable version directory containing the snapshot, validation report, baseline/proposal evidence, and an external manifest with SHA-256 payload hashes. The manifest does not hash itself. `publishCurrent: true` updates the local selected snapshot only after the version directory has passed validation; deployment packages that complete build together. No Foundry token is included. The website's financial interaction must then pass with Foundry endpoints unavailable.

Network independence from Foundry does not automatically mean cold-start offline hosting. The map geography and app dependencies are same-origin assets, and hosted-site availability remains a deployment concern.
