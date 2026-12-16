# Flexport Cost Frontier

This consists of two related sets of functionality, both implemented in React and TypeScript.

## Overview

Isocosts over the contiguous US for various total `$` per container and maximum number of days to destination. You may compare LA, SAV, and NYK as US gateways (from Shanghai, Hamburg, or Santos), and vary the value of goods to see the effect on optimal gateway port. Inland costs and time of transit are computed on a 400 x 240 road grid, and inventory carrying cost is added to give total economic cost. Destinations not meeting the specified number of days are excluded. As the maximum `$` is varied, only the set of destinations meeting this requirement changes. No other charges such as duties, taxes, or FF margin are included. This uses MapLibre and deck.gl.

Functionality to assist in determining best course of action following reduction or removal of vessels from trade lanes. Given appropriate data about the affected vessels and trades, determine affected customers and quotes, evaluate various options to mitigate the impact, and elect one. All data is read from and actions taken against Foundry via the OSDK (`apps/web/src/operations/`, `foundry/milestone-1/`).

> **Data note:** None of the rates, transit times, customers, or associated margins used to generate these examples bear any relation to real-world values. Various base maps and other geographical data have been obtained from a number of sources, including OSM, OSRM, Natural Earth, GeoNames, and US Census. None of the information displayed should be taken as indicative of rates, availability, or other information applicable to Flexport customers.

## Getting started

You will need at least Node 24 and npm. After running `npm ci`, copy `.env.example` to `.env.local` under `apps/web`, and run `npm run dev`:

```sh
npm ci
cp apps/web/.env.example apps/web/.env.local
npm run dev
```

You should then be able to access the application at `http://localhost:5173`. Road network and warehouse locations are read from files under `apps/web/public`. The various isocost surfaces are computed by a Web Worker. If you wish to access live Foundry data, you will need to populate `VITE_FOUNDRY_URL` and `VITE_FOUNDRY_CLIENT_ID` in `apps/web/.env.local`, and authenticate. The application does not store any authentication tokens.

## Commands

```sh
npm test
npm run validate:snapshot
npm run build
```

Python producer tests live under `tools/foundry-*`, e.g.:

```sh
python3 -m unittest discover -s tools/foundry-isocost -p 'test_*.py' -v
```

## Repo layout

- `apps/web/src/operations/` — Recovery cockpit, Foundry OSDK client, quote-floor and impacted-order views, sales advisor.
- `apps/web/src/isocost/` — MapLibre/deck.gl map, 400 x 240 surface worker, warehouse panel, live OSRM lookup.
- `apps/web/public/maps/` — Active static map assets (`isocost-grid.json`, `warehouses.json`, GeoJSON layers).
- `apps/web/public/snapshots/` — Exported immutable OSDK snapshots (`current/`, `isocost/`, `warehouses/`).
- `foundry/milestone-1/` — Foundry Python solver and TypeScript ontology functions.
- `packages/contracts/`, `packages/finance/` — Zod schemas and commercial finance engine.
- `packages/foundry-sdk/` — Local OSDK tarball referenced in `package.json`.
- `tools/` — Acquisition scripts, Foundry reference producers, OSDK exporters, and audit scripts.
- `docs/` — Data provenance, warehouse research evidence, and historical export receipts.
- `tests/` — Vitest test suites.

## Cost model

All amounts shown on the map relate to `$` per 40' DC for the notional customer. Total freight is the sum of the applicable base rate to each gateway port and inland truck. Total transit is the sum of ocean transit, inland transit (`miles / 480`), and any additional time at port. Inventory carrying cost is `value of goods * applicable annual % rate * number of days / 365`. Any destinations not meeting the required maximum number of days are excluded. Varying the maximum `$` will vary only the set of destinations meeting this requirement.

## Foundry exports

Various command-line programs under `tools/export-*` will read relevant data from Foundry, again using PKCE to authenticate, with configuration stored locally in `foundry-private/`, which is `.gitignored`. Appropriate checks are made of numbers of records and SHAs, and the results written out to a directory under `apps/web/public/snapshots`, and, if the `--publish-current` flag is given, copied to overwrite the current file. See [docs/data-provenance.md](docs/data-provenance.md) and each `tools/` README for per-release details.
