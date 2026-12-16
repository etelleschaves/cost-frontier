# Foundry isocost release contract

Release `fcf-isocost-2026-11-22-r1`; model `isocost-2.0.0`.

`producer.py` is dependency-free calculation and validation code. The Foundry transform must declare **both** `isocost-seed` and existing normalized `locations` as inputs. Parse the seed's single `configJson`, collect the 28 small location rows as dictionaries, and call `produce(config, locations)`. Gateway, destination and origin names/coordinates come from the authoritative locations input by release-scoped ID; synthetic coefficients and clipped mainland geometry come from the seed. No dense arrays are inputs. The transform genuinely computes 24,000 cell centers, 72,000 route options, and 72 city route options.

The seed has exactly `id,releaseId,configJson`; its config is the approved v1 local illustrative model, preserving its honest local provenance. Only the **computed output** metadata uses `foundry-osdk-export` for both `provenance.kind` and `provenance.locations`: coordinates and computed surface are transported through the SDK. The statement separately identifies the authoritative Foundry locations input. Local execution of this reference source is a fixture, not a Foundry execution claim. Upload only `seed.csv`, never the local computed fixture as the model dataset.

The function returns `records` (145 dictionaries), `control` (one dictionary), `cells` (24,000 dictionaries), `options` (72,000 dictionaries), `destinations` (72 dictionaries), `validation` (one dictionary). Write the normalized tables as inspectable Foundry datasets; write the release transport/control outputs with the existing object-backed column schemas. Preserve the old release when unioning output into existing backing datasets. Do not read and overwrite the same Foundry dataset in one transform or alter old records.

## Exact transport shape

Each record has strings `id,releaseId,entityType,entityId,payloadJson`. `id === entityId`.

- `isocostModel`: one record `${releaseId}:model`. Payload is the v1-shaped model with `.version='isocost-2.0.0'`, `.sourceReleaseId` set to this dense release, `.sourceSnapshotId='pending-osdk-export'`, `.upstreamReleaseId` and `.upstreamSnapshotId` preserving original source identity. Gateways/destinations/origin are refreshed from Foundry locations. `.grid` remains `{width:200,height:120,bounds:[-125,24,-66,50],projection:'mercator'}`. No dense arrays in metadata. `.transport.gatewayOrder` equals metadata gateway IDs in LA/SAV/NY order. `.transport.floatDecimals=9`. `.provenance.kind='foundry-osdk-export'` and statement explicitly identifies synthetic assumptions and Foundry computation. The actual SDK exporter replaces the pending snapshot ID in its assembled snapshot after validating the untouched source payload hash.
- `isocostGridChunk`: 120 records `${releaseId}:grid:${row padded to 3 digits}`. Payload `{row,startIndex,land,freight,transitDays,inlandMiles}`. `startIndex=row*200`; `land` is 200 booleans. Each numeric field is a 3×200 nested array, outer dimension **gateway** in metadata order and inner dimension west→east column. Row 0 is north. Every offshore cell has finite costs/transit; `land` is separate. Global `cellIndex=row*200+column`.
- `isocostDestination`: 24 records `${releaseId}:destination:${originalDestinationId}`. Payload `{destinationId,freight:[3],transitDays:[3],inlandMiles:[3]}`. Same gateway order. These are exact point calculations, not nearest-grid lookups.

All payloads use Python `json.dumps(sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)`. Floats round to 9 decimal places. Do **not** parse and reserialize payloads for hash validation. Sort records by `entityId` in ascending ASCII order, then SHA256 the UTF-8 concatenation of **`entityId + '\n' + payloadJson + '\n'`** for each row.

Control fields are `id=${releaseId}:release-control`, `releaseId`, `status='ready'` only after all producer checks pass, `sourceAsOfDate` from upstream config, `countsJson={"isocostDestination":24,"isocostGridChunk":120,"isocostModel":1}` canonically serialized, `sourceRevision='isocost-2.0.0'`, `sourcePayloadSha256` as above, `note`. Exporter must read ready control before and after pagination and reject drift, duplicate IDs, row gaps, array dimension errors, nonfinite values, and hash mismatch.

## Calculation and grains

Coordinates are fixed Mercator cell centers over the stated bounds, not viewport pixels. Great-circle distance uses Earth radius 3958.7613 miles; inland distance proxy is great-circle miles ×1.18. LA freight =3000+0.9×miles; Savannah=3200+1.4×miles; NY=3450+1.5×miles. Base transit days =24/35/33 respectively +miles/480. Units are synthetic customer USD per 40ft dry container, miles, and days. No carrier margin, capital, budget, deadline, or disruption is baked into exported base values. Browser scenarios add `V*r*days/365`, LA delay, and deadline filtering before minimization. Budget only defines affordability.

`cells` grain: `(releaseId,cellIndex)`; fields `id,releaseId,cellIndex,row,column,longitude,latitude,land`.
`options` grain: `(releaseId,cellIndex,gatewayId)`; fields `id,releaseId,cellIndex,gatewayId,freight,transitDays,inlandMiles`.
`destinations` grain: `(releaseId,destinationId,gatewayId)`; fields `id,releaseId,destinationId,gatewayId,freight,transitDays,inlandMiles`.

Validation requires complete unique identities and coverage, finite nonnegative options, independent land/water mask, all 145 transport records, canonical payloads, Chicago $80k cargo→Savannah and $300k→LA at 12%/45-day deadline, infeasibility under a one-day deadline or disrupted 30-day Chicago deadline, and price/transit invariance to budget. Existing old release and object/API access remain intact.
