# Multi-origin Foundry export (v3)

Exports data from `fcf-isocost-multi-origin-2026-11-22-r1` (`isocost-3.0.0`) using `FcfReleaseRecord`, `FcfReleaseControl`, and in-memory OAuth PKCE. No impact on previous releases including v2.

## Usage

```sh
node --import tsx tools/export-multi-origin/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

Omit `--publish-current` to create only the immutable set of files. On receipt of a 403 response following successful OAuth, refresh dependencies of the relevant datasets.

## Data shape and checks

Expects 170 records: 1 model metadata row, 120 grid chunks, 24 destinations, plus 25 describing origins. Note that only 25 origins are applicable to 40' containers, so for example there are 14 LCL-only origins not included here. Inland rates, transit times, and distances are all separate fields, so can readily be added to appropriate origin-to-gateway rates by the client.

Various checks are made against expectations, on all records and on the control record before and after iteration. In particular it checks that all expected origins and destinations appear, with sensible URLs pointing to their source; that gateways appear in expected order; all rates and other numbers are finite and non-negative; and computes a SHA-256 over the concatenated UTF-8 `entityId` and `payloadJson` values. Only if all are satisfactory will it create `model.json`, `manifest.json`, and `validation-report.json`, and if `--publish-current` is specified, stage and atomically rename an updated `isocost-grid.json`.

## Tests

```sh
npx vitest run --root . tests/multi-origin-export.test.ts
```
