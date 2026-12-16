"""Write public-source test fixtures only, not evidence of a Foundry export."""
import csv
import json
from pathlib import Path
from producer import canonical_json, produce_warehouses

HERE = Path(__file__).resolve().parent

def read_seed():
    with (HERE / "seed.csv").open(newline="", encoding="utf-8") as source:
        rows = list(csv.DictReader(source))
    if len(rows) != 1 or set(rows[0]) != {"id", "releaseId", "configJson"}:
        raise ValueError("Expected one public seed row with id/releaseId/configJson")
    return json.loads(rows[0]["configJson"])

if __name__ == "__main__":
    result = produce_warehouses(read_seed())
    directory = HERE / "fixtures"
    directory.mkdir(exist_ok=True)
    for key in ("facilities", "records", "control", "validation"):
        (directory / ("reference-" + key + ".json")).write_text(canonical_json(result[key]) + "\n", encoding="utf-8")
    print(json.dumps({"artifactKind": "local-reference-fixture-not-foundry-export", **result["validation"]}, indent=2))
