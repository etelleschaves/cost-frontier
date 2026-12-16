# High-resolution road-grid OSDK exporter (400 x 240)

Export data from release `fcf-isocost-road-grid-2026-11-23-r2` (`isocost-4.3.0`), covering a 400 x 240 grid over the USA. No impact on previous releases. Uses same method of in-memory OAuth PKCE.

## Export

```sh
node --import tsx tools/export-road-grid-hires/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

OSDK 2.94 returns up to 10,000 rows per call to `asyncIter`, which is too many to fit within maximum payload size for many of the denser grid sections. So instead it makes successive calls to `fetchPage` requesting up to 25 records at a time (`$snapshot: true`), and iterates over all pages so returned. Keeps track of next page token at each stage and restarts iteration if an error occurs.

Before creating any output files or updating `maps/isocost-grid.json`, checks all expected 405 records are returned (240 x 400-cell grid sections, plus various headers and routes); all expected roads are present; no unexpected non-null values for cells more than 2km from nearest road; prices sensibly relate to distances; controls unchanged; and SHA-256 over raw payload.

## Post-export audit

```sh
python3 tools/foundry-road-grid-hires/compare_export.py \
  --report docs/foundry-road-grid-hires-comparison.json
```

A further set of checks is then made, inter alia, to verify integrity and correctness of the 400 x 240 array of data; of the various named routes; and of the hashes recorded in `manifest.json`. Checks also that previous releases r1 to r4 are unchanged. Distances are approximate road distances, with notional prices applied. See [contract.md](../foundry-road-grid-hires/contract.md).
