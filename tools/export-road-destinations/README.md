# Named-destination road OSDK exporter (r3)

Export data from release `fcf-isocost-warehouse-routes-2026-11-23-r3` (`isocost-4.1.0`), which is the same as r2 but with the addition of road routes and distances to each of the 24 destinations, and to each of 14 US warehouses. It does not alter the definition of the grid. No impact on previous releases including r2.

## Export

```sh
node --import tsx tools/export-road-destinations/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

Expects 285 records: 114 describing various road routes, 9 describing marine routes, 3 origins, 38 destinations, 120 describing sections of grid, and 1 describing the model. Prices are calculated based on length of full route returned by OSRM, in metres. The corresponding polyline to display is reduced to no more than 20m tolerance, projected. A number of checks are made that all data is as expected, including checking the SHA-256 over the raw payload, before creating any output files, and before updating `maps/isocost-grid.json` if `--publish-current` is specified. Routes returned in response to clicking on arbitrary points on the map and querying OSRM will not be included.

## Post-export audit

```sh
python3 tools/foundry-routing/compare_export_r3.py \
  --report docs/foundry-road-destinations-comparison.json
```

On completion a further set of checks is made to verify, inter alia, that the hashes recorded in `manifest.json` match those of the corresponding files; that grids are identical to those in r2; that files common to r1, r2, and warehouses are unchanged; and that floating point numbers agree to better than `1e-8`. See [contract-r3.md](../foundry-routing/contract-r3.md) for schema details.
