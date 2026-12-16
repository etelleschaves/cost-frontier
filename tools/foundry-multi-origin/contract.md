# Published US-import origin model: v3 contract

Release `fcf-isocost-multi-origin-2026-11-22-r1`, model `isocost-3.0.0`. Existing v2 is preserved unchanged.

The catalog contains the 25 distinct origins in the first two ocean sections of [Flexport's published US-import origin list](https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport). That source is specific to the Flexport Fulfillment Network and describes cities/origins as well as ports. This is not an exhaustive global forwarding-port catalog, a live capacity guarantee, or evidence of every origin-to-US-gateway lane. Fourteen separately listed origins restricted to LCL shipments of eight cubic metres or less are excluded from this standard 40ft-container model. Qingdao and Tianjin occur in both door-to-door and port-to-door sections; their origin-trucking scope remains explicitly ambiguous. Source codes are retained as published; they are not automatically certified canonical UN/LOCODEs.

## Transform inputs and function

Declare three Foundry inputs: existing approved v1 configuration seed, existing normalized location dataset, and new one-row origin seed (`id,releaseId,configJson`). The origin seed contains public catalog coordinates/provenance plus explicit authored regional and origin handling assumptions; no dense route arrays. Call `produce_multi(config, locations, origin_config)`. The producer imports the unchanged v2 `produce` function from the shared `producer` module in the Foundry repository. It reuses the independently generated 24,000-cell geography and inland distances, then factorizes inland freight/days and supplies 75 origin-to-gateway base options.

Return keys: `cells` (24,000), `inland_options` (72,000), `destination_options` (72), `origin_options` (75), `records` (170), `control` (one dict), `validation` (one dict). These are plain dictionaries suitable for explicit Spark schemas. Combined transport/control outputs preserve every pre-existing release; only this new release is replaced on a rerun.

## Exact transport

Envelope strings remain `id,releaseId,entityType,entityId,payloadJson`, with `id === entityId`. JSON uses `json.dumps(sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)`; finite values round to nine decimal places. Hash UTF-8 `entityId + '\n' + payloadJson + '\n'`, sorted by ASCII `entityId`, using original payload text.

- `isocostModel`: one `${releaseId}:model` record. Retain v2 metadata fields; set version/sourceReleaseId to v3/new release and sourceSnapshotId to `pending-osdk-export`. `upstreamReleaseId` and `upstreamSnapshotId` still identify the original authoritative location release/snapshot; sourceAsOfDate remains `2026-10-31`. Add top-level `originIds:string[]`, `defaultOriginId:string`, and `originCatalog:{sourceUrl,scope,retrievedAt,excludedLclOnlyCount:14}`. Metadata `origin` is the default Shanghai catalog location with its new ID. No full catalog or dense arrays in metadata. Transport retains v2 fields, changes schemaVersion to `isocost-transport-2`, and adds `factorization:'origin-gateway-plus-inland'`. There is no duplicate top-level factorization field.
- `isocostGridChunk`: 120 `${releaseId}:grid:${row padded to three digits}` records. Exact payload `{row,startIndex,land,inlandFreight,inlandDays,inlandMiles}`. Land has 200 booleans. Numeric fields are 3×200 gateway-major matrices ordered Los Angeles, Savannah, New York. Offshore finite samples remain included.
- `isocostDestination`: 24 `${releaseId}:destination:${upstreamDestinationId}` records. Exact payload `{destinationId,inlandFreight:[3],inlandDays:[3],inlandMiles:[3]}`. These are exact point options.
- `isocostOrigin`: 25 records whose envelope entityId/id **equals payload.id**, `${releaseId}:origin:${sourceCode}`. Exact payload `{id,name,country,sourceCode,aliases,latitude,longitude,sourceUrl,coverageNote,coordinateSourceUrl,baseFreight:[3],baseTransitDays:[3]}`. All records include `aliases:string[]`, even when empty. Default Shanghai ID is `${releaseId}:origin:CNSGH`. Gateway vectors follow metadata gateway order.

Control is `${releaseId}:release-control`, ready only after validation, sourceRevision `isocost-3.0.0`, sourceAsOfDate `2026-10-31`, countsJson with 1 model, 120 chunks, 24 destinations and 25 origins, and the exact source payload digest. Existing schemas and read-only OSDK application are reused.

## Arithmetic and scope

For selected origin `o`, gateway `g`, cell or exact destination `d`:

`freight = origin.baseFreight[g] + inland.inlandFreight[g,d]`

`transitDays = origin.baseTransitDays[g] + inland.inlandDays[g,d] + selected LA delay`

`capital = cargoValue * annualRate * transitDays / 365`

Economic cost is freight plus capital; freight-only cost excludes capital. Filter deadlines before comparing total cost; budget affects only affordability. Inland freight is the approved gateway per-mile coefficient multiplied by the distance proxy, and inland days are miles/480. Origin base assumptions are authored regional profiles plus explicitly documented departure/handling adjustments, not geodesic ocean-routing estimates or published prices/transit promises. Shanghai exactly preserves base freight `[3000,3200,3450]` and base days `[24,35,33]`. The selected default is explicit; an unknown requested origin is an error.

The frontend/exporter materializes `origins:Origin[]` from origin records and `dense` from grid/destination records. Public geographic facts and coverage statements must remain distinct from synthetic model parameters. Map origin labels refer to documented origin-market points, not inferred terminal berths.
