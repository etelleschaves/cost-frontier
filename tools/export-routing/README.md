# Warehouse routing OSDK exporter (v4 r2)

Exported as `fcf-isocost-warehouse-routes-2026-11-23-r2` under `isocost-4.0.0`. Corrects the passage labels for Hamburg routes from r1. There are no changes to any other geometry, distances, or calculations. No change to any r1 files or to the warehouses file.

## Export

```sh
node --import tsx tools/export-routing/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

OAuth, using PKCE, is retained in memory only. It reads and checks the full set of 213 rows, comprising 3 origins (Shanghai, Hamburg, Santos), 38 destinations (including 14 US warehouses), 9 marine and 42 road routes, 120 grid chunks, and 1 header row. It checks that controls remain unchanged, as well as the SHA-256 of the raw data, valid dateline splits, correct calculation of road distances to charges, and successful operation of the browser-side validation functions. Writes to `apps/web/public/snapshots/isocost/`; if run with `--publish-current`, updates `apps/web/public/maps/isocost-grid.json`.

## Post-export audit

```sh
python3 tools/foundry-routing/compare_export.py \
  --report docs/foundry-routing-comparison.json
```

All values agree to `1e-8`, and all other files are unchanged. None of the marine or road routes should be relied on as suitable for HGVs, nor as representing actual carriers' services.
