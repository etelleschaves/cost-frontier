# High-resolution road-grid source acquisition (400 x 240)

Scripts used to generate the 400 x 240 matrix of road distances, which form part of release `fcf-isocost-road-grid-2026-11-23-r2`, using `isocost-4.3.0`. The 200 x 120 matrices and 114 individual routes are unchanged.

## Acquisition

There are 53,946 centers over land in the contiguous US on this 400 x 240 grid, none coinciding with any center in the 200 x 120 grid. 557 calls are made to OSRM Table, using 3 different start points, each with as many as 97 end points, at intervals of no less than 3 seconds. A further 3 x 38 comparison and 12 Route calls spot-check individual routes and cells.

The script will terminate on any HTTP error code, or if any response takes more than 15 seconds, or if 3 successive responses each take more than 5 seconds. No attempts are made to re-request any failed call, or to use an alternative fallback speed, or interpolate missing values. All responses, gzipped, are written out under `responses/`, along with details of the URL called, time of call and length of time to receive response, and an SHA-256 hash of the response, to `request-receipts.json`. Any center more than 2,000m from the nearest road, any cell for which no route can be found, and any cell not over land in the US, are left with no value.

## Commands

```sh
python3 acquire.py --prepare
python3 acquire.py --acquire
python3 verify.py --fetch-checks
python3 test_acquire.py
```

## Caveats and attribution

All routes are "as the car would drive", i.e. fastest time, with no indication of type of vehicle or load, and no actual commercial cost or transit schedule. Days to travel are estimated elsewhere as `miles / 480`. This set of calls conforms to [FOSSGIS guidelines](https://routing.openstreetmap.de/about.html) of no more than 1 call per second, and [OpenStreetMap](https://www.openstreetmap.org/copyright) data is used under ODbL (see also [OSRM Table API](https://project-osrm.org/docs/v5.24.0/api/#table-service) and [OSRM demo-server guidance](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server)).
