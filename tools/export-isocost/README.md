# Dense isocost OSDK export (v2)

Export all data from release `fcf-isocost-2026-11-22-r1`, using `FcfReleaseRecord` and `FcfReleaseControl`. Uses OAuth PKCE to authenticate, holding tokens in memory only. Does not use or affect the older financial exporter or financial snapshot.

## Usage

Should be run from the top level of the repository:

```sh
node --import tsx tools/export-isocost/index.ts \
  --config foundry-private/export-config.json \
  --auth-module tools/export-snapshot/oauth-pkce.ts \
  --publish-current
```

On first invocation you will be prompted to visit a URL to complete login with your Foundry account. Be sure to do this in a browser session already logged in to Foundry. No credentials or tokens are saved to disk at any time. If you do not wish to publish the results as the current live set of data, omit the `--publish-current` flag.

## Checks and outputs

In total there should be 145 records returned: 1 describing the model as a whole, 120 describing sections of the grid, and 24 describing individual destinations. As well as checking that these match expectations, it checks various properties of the `FcfReleaseControl` record, both before and after iterating over all records. A SHA-256 is calculated over the concatenation of `entityId` and `payloadJson`, both converted to UTF-8, for all records, sorted by `entityId`.

Various checks are made on the entities returned, and against the control record before and after iteration, and if any fail, no output files are created. Otherwise `model.json`, `manifest.json`, and `validation-report.json` are created in `apps/web/public/snapshots/isocost/`, and if `--publish-current` is specified, an updated `isocost-grid.json` is staged and then atomically renamed to live under `apps/web/public/maps/`. You may receive 403 responses when making requests immediately after completing the OAuth flow. If so, try refreshing the dependencies of the relevant datasets in the backing Foundry application.

## Tests

```sh
npx vitest run --root . tests/isocost-export.test.ts
```

For full lineage and release history, see [docs/data-provenance.md](../../docs/data-provenance.md).
