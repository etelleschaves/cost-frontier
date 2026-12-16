# Public warehouse catalog export

Exported as `fcf-warehouses-2026-11-22-r1`. Reads directly from Foundry types `FcfReleaseRecord` and `FcfReleaseControl`; OAuth, using PKCE, is retained in memory. No changes are made to any files describing the isocost model.

## Export

```sh
node --import tsx tools/export-warehouses/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

It checks the numbers of rows returned (1 header plus 25 warehouses, backed by 37 public sources), all warehouse IDs are distinct, no change over successive pages, valid URLs for each source, appropriate precision qualifiers, and SHA-256 of raw data. If successful, writes `catalog.json`, `manifest.json`, and `validation-report.json` under `apps/web/public/snapshots/warehouses/<snapshotId>/`; with `--publish-current` also updates `apps/web/public/maps/warehouses.json`.

Of the 25 warehouses described by external sources, 15 appear to be current operations, 9 uncertain, and 1 historical. 6 can be geocoded to an address, 18 to a general metropolitan area; 1 has no useful location information and so appears only in list form. This information is all from external sources, and does not purport to represent all warehouses available to Flexport (see [docs/warehouse-research/evidence.md](../../docs/warehouse-research/evidence.md)).

## Verification

Various tests, using fixture data, are run locally by `run_reference.py`, and under `unittest` and `vitest`:

```sh
python3 tools/foundry-warehouses/run_reference.py
python3 -m unittest discover -s tools/foundry-warehouses -p 'test_*.py' -v
npx vitest run --root . tests/warehouse-export.test.ts
```

After exporting, run the comparison audit to read values back and compare against the input seed:

```sh
python3 tools/foundry-warehouses/compare_export.py \
  --report docs/foundry-warehouses-comparison.json
```
