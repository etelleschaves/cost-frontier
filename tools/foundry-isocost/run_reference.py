"""Run local acceptance checks; resulting files are NOT Foundry export evidence."""
import csv
import json
from pathlib import Path
from producer import canonical_json, produce

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
with (HERE / "seed.csv").open(newline="") as source:
    seeds = list(csv.DictReader(source))
if len(seeds) != 1:
    raise ValueError("The seed must contain exactly one row")
with (ROOT / "tools/generated/foundry-upload/locations.csv").open(newline="") as source:
    locations = list(csv.DictReader(source))
output = produce(json.loads(seeds[0]["configJson"]), locations)
fixtures = HERE / "fixtures"
fixtures.mkdir(exist_ok=True)
for key in ("records", "control", "validation"):
    (fixtures / ("reference-" + key + ".json")).write_text(canonical_json(output[key]) + "\n", encoding="utf-8")
(fixtures / "reference-samples.json").write_text(canonical_json({
    "artifactKind": "local-reference-fixture-not-foundry-export",
    "cells": output["cells"][:3] + output["cells"][-3:],
    "options": output["options"][:9] + output["options"][-9:],
    "destinations": output["destinations"],
}) + "\n", encoding="utf-8")
print(json.dumps({"artifactKind": "local-reference-fixture-not-foundry-export", **output["validation"]}, indent=2))
