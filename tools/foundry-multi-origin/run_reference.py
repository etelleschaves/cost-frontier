"""Write local test fixtures only; these are not Foundry execution evidence."""
import csv
import json
from pathlib import Path
from producer_multi import canonical_json, produce_multi

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def seed(path):
    with path.open(newline="") as source:
        rows = list(csv.DictReader(source))
    if len(rows) != 1:
        raise ValueError("Expected one seed row")
    return json.loads(rows[0]["configJson"])


def inputs():
    with (ROOT / "tools/generated/foundry-upload/locations.csv").open(newline="") as source:
        locations = list(csv.DictReader(source))
    return seed(HERE.parent / "foundry-isocost/seed.csv"), locations, seed(HERE / "seed.csv")


if __name__ == "__main__":
    result = produce_multi(*inputs())
    directory = HERE / "fixtures"
    directory.mkdir(exist_ok=True)
    for key in ("records", "control", "validation"):
        (directory / ("reference-" + key + ".json")).write_text(canonical_json(result[key]) + "\n", encoding="utf-8")
    print(json.dumps({"artifactKind": "local-reference-fixture-not-foundry-export", **result["validation"]}, indent=2))
