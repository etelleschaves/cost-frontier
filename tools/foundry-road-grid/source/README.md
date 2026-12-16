# Road-grid source acquisition (200 x 120)

Calls made to determine road distances from each of the 3 gateways to each of the 13,438 centers over land in the contiguous US, on a 200 x 120 grid, for `isocost-4.2.0`. The 114 individual routes are unchanged.

## Acquisition

139 calls are made by `acquire.py`, 3 start points each with as many as 97 end points, at intervals of no less than 2 seconds. Responses, gzipped under `responses/`, and an index of center numbers and corresponding SHA-256 hashes (`request-receipts.json`), are written out. On any failure to receive a valid response, the program terminates, rather than inserting a `no-route` value. Once all batches succeed, `matrix.json` (`road-grid-source-1`) is written.

For each start point there are 24,000 values, indicating whether a route was found (`routed`), `no-route`, the point was too far from a road (`snap-too-far`, more than 2,000m), or not over land in the US (`offshore`). Where no route was found no attempt is made to calculate an approximate value.

## Verification

A program, `verify.py`, checks the 114 individual routes against OSRM Table, and 12 other pairs of centers against OSRM Route, comparing the returned distances. Any discrepancies greater than 250m, or 0.01%, are reported in `comparisons.json`. Run local tests with:

```sh
python3 tools/foundry-road-grid/source/test_acquire.py
```

## Caveats and attribution

Routes returned are "as the car would drive", with no indication of vehicle type, and no cost. Days to travel are estimated elsewhere as `miles / 480`. For regular generation of this data set it would be appropriate to run an instance of OSRM locally, or purchase calls to a suitable commercial service. References: [OSRM Table API](https://project-osrm.org/docs/v5.24.0/api/#table-service), [FOSSGIS public-server policy](https://routing.openstreetmap.de/about.html), and [OpenStreetMap ODbL](https://www.openstreetmap.org/copyright).
