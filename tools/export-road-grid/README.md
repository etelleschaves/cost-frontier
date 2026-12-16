# Road-grid OSDK export (200 x 120)

Exported as `fcf-isocost-road-grid-2026-11-23-r1` under `isocost-4.2.0`. Uses driving distances from OSRM Table, instead of great-circle distance, on the 200 x 120 grid; the 114 individual named routes are unchanged.

## Export

```sh
node --import tsx tools/export-road-grid/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

As well as checking that all 285 rows are returned, and remain unchanged over successive pages, it checks the SHA-256 of the raw data, the number and types of roads returned (`routed`, `no-route`, `snap-too-far`, `offshore`), absence of nulls where not appropriate, and reconciliation of raw meters to charges and transit days. If not run with `--publish-current`, no file is written to `maps/`.

The 72,000 combinations of gateway and 200 x 120 grid cell give: 35,973 routed; 4,332 too far to snap (> 2 km); 9 with no road; 31,686 offshore. Cells with no road keep a null value for costs.

## Post-export audit

```sh
python3 tools/foundry-road-grid/compare_export.py \
  --report docs/foundry-road-grid-comparison.json
```

All values in the resulting file agree to `1e-8` with the corresponding values in the input matrix; digests and all r1, r2, r3, and warehouse files are unchanged. See [contract.md](../foundry-road-grid/contract.md) and [source/README.md](../foundry-road-grid/source/README.md).
