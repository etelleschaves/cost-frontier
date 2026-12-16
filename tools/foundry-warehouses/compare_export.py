"""Audit the selected ACTUAL warehouse export against the frozen public seed.

Run only after a successful authenticated export and --publish-current selection:
  python3 tools/foundry-warehouses/compare_export.py --report docs/foundry-warehouses-comparison.json

This performs no Foundry/network calls and never writes public source artifacts.
It checks local selected/immutable export evidence, not the public site's deployment.
"""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
import math
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from producer import AS_OF_DATE, RELEASE_ID, SCHEMA_VERSION, produce_warehouses

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SELECTED = ROOT / "apps/web/public/maps/warehouses.json"
PRICING = ROOT / "apps/web/public/maps/isocost-grid.json"
EXPECTED_SOURCE_HASH = "fe282054ff9650fc8fbaf9e385d3de1d68f4305975f8166604c3cdd34da36af3"
EXPECTED_SEED_CSV_HASH = "a3d8d6079199637193ef168317f500454a82927ca8b1c0d359834bbbb457f3ba"
EXPECTED_PRICING_HASH = "373606ea3990c6e70fdc4303f4cc9fb68e8013db95473b9d23a3a7706d22f4b9"
EXPECTED_PRICING_SNAPSHOT = "fcf-isocost-multi-origin-2026-11-22-r1-osdk-2026-11-23T04-11-40-839Z"

def digest(value):
    return hashlib.sha256(value).hexdigest()

def differences(expected, actual, path="root"):
    """Exact source values; allow JSON integer/float equivalence but never bool/number."""
    if isinstance(expected, dict) and isinstance(actual, dict):
        result = []
        for key in sorted(set(expected) | set(actual)):
            child = path + "." + key
            if key not in expected or key not in actual:
                result.append({"path": child, "reason": "missing-or-unexpected-field"})
            else:
                result.extend(differences(expected[key], actual[key], child))
        return result
    if isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            return [{"path": path, "reason": "array-length", "expectedLength": len(expected), "actualLength": len(actual)}]
        return [difference for index, (left, right) in enumerate(zip(expected, actual))
                for difference in differences(left, right, path + "[" + str(index) + "]")]
    numeric = lambda value: isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    if numeric(expected) and numeric(actual):
        return [] if expected == actual else [{"path": path, "reason": "numeric-value-changed"}]
    if type(expected) is not type(actual) or expected != actual:
        return [{"path": path, "reason": "source-value-or-type-changed"}]
    return []

def audit_selected_export():
    if not SELECTED.is_file():
        raise ValueError("The selected actual maps/warehouses.json does not exist. Complete authenticated export before running this audit.")
    actual_bytes = SELECTED.read_bytes()
    actual = json.loads(actual_bytes)
    if not isinstance(actual, dict):
        raise ValueError("Selected warehouse catalog is not a JSON object.")
    exported = actual.get("export", {})
    if not isinstance(exported, dict):
        raise ValueError("Selected warehouse catalog has no actual export receipt.")
    exported_at = exported.get("exportedAt", "")
    if not isinstance(exported_at, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", exported_at):
        raise ValueError("Selected export timestamp is not the actual exporter's canonical ISO format.")
    datetime.fromisoformat(exported_at.replace("Z", "+00:00"))
    snapshot_id = RELEASE_ID + "-osdk-" + exported_at.replace(":", "-").replace(".", "-")
    if actual.get("snapshotId") != snapshot_id:
        raise ValueError("Selected snapshot identity does not match its release/export timestamp.")
    immutable = ROOT / "apps/web/public/snapshots/warehouses" / snapshot_id
    immutable_bytes = (immutable / "catalog.json").read_bytes()
    manifest = json.loads((immutable / "manifest.json").read_bytes())
    validation = json.loads((immutable / "validation-report.json").read_bytes())
    catalog_bytes = (HERE / "catalog.json").read_bytes()
    seed = json.loads(catalog_bytes)
    seed_csv = (HERE / "seed.csv").read_bytes()
    with (HERE / "seed.csv").open(newline="", encoding="utf-8") as source:
        seed_rows = list(csv.DictReader(source))
    if len(seed_rows) != 1 or set(seed_rows[0]) != {"id", "releaseId", "configJson"}:
        raise ValueError("Frozen seed CSV no longer has its original one-row schema.")
    csv_catalog = json.loads(seed_rows[0]["configJson"])
    source_result = produce_warehouses(seed)
    checks = []
    def check(name, condition):
        checks.append({"name": name, "passed": bool(condition)})

    check("frozen_seed_csv_sha256", digest(seed_csv) == EXPECTED_SEED_CSV_HASH)
    seed_csv_differences = differences(seed, csv_catalog)
    check("catalog_json_equals_uploaded_seed_fields", not seed_csv_differences and seed_rows[0]["releaseId"] == RELEASE_ID)
    check("recomputed_frozen_source_digest", source_result["control"]["sourcePayloadSha256"] == EXPECTED_SOURCE_HASH)
    exported_source = {key: value for key, value in actual.items() if key not in {"snapshotId", "provenance", "export"}}
    field_differences = differences(seed, exported_source)
    check("every_seed_metadata_facility_source_field_unchanged", not field_differences)
    check("selected_equals_immutable_catalog_bytes", actual_bytes == immutable_bytes)
    expected_counts = {"warehouseCatalog": 1, "warehouseFacility": 25}
    receipt_fields = {"releaseId": RELEASE_ID, "sourceRevision": SCHEMA_VERSION, "sourcePayloadSha256": EXPECTED_SOURCE_HASH, "sdkPackage": "@fcf-snapshot-exporter/sdk", "sdkVersion": "0.1.0", "counts": expected_counts, "exportedAt": exported_at}
    check("export_receipt_identity_counts_and_source_digest", exported == receipt_fields)
    check("catalog_provenance", actual.get("provenance") == "foundry-osdk-export")
    check("manifest_identity_matches_catalog", manifest.get("snapshotId") == snapshot_id and manifest.get("schemaVersion") == SCHEMA_VERSION and manifest.get("asOfDate") == AS_OF_DATE and manifest.get("provenance") == "foundry-osdk-export" and all(manifest.get(key) == value for key, value in receipt_fields.items()))
    files = manifest.get("files")
    valid_file_set = isinstance(files, list) and len(files) == 2 and all(isinstance(entry, dict) for entry in files) and sorted(entry.get("path", "") for entry in files) == ["catalog.json", "validation-report.json"]
    check("manifest_required_payload_set", valid_file_set)
    file_receipts = []
    if valid_file_set:
        for entry in files:
            content = (immutable / entry["path"]).read_bytes()
            file_hash = digest(content)
            matched = entry.get("required") is True and type(entry.get("bytes")) is int and entry["bytes"] == len(content) and entry.get("sha256") == file_hash
            check("manifest_bytes_sha256:" + entry["path"], matched)
            file_receipts.append({"path": entry["path"], "bytes": len(content), "sha256": file_hash, "matchesManifest": matched})
    check("financially_independent_catalog_validation_passed", validation.get("status") == "passed" and validation.get("errors") == [] and validation.get("warnings") == [] and validation.get("snapshotId") == snapshot_id and validation.get("releaseId") == RELEASE_ID and validation.get("schemaVersion") == SCHEMA_VERSION and validation.get("exportedAt") == exported_at and validation.get("provenance") == "foundry-osdk-export" and validation.get("sourcePayloadSha256") == EXPECTED_SOURCE_HASH and validation.get("counts") == expected_counts)
    expected_status = dict(Counter(f["status"] for f in seed["facilities"]))
    expected_precision = dict(Counter(f["locationPrecision"] for f in seed["facilities"]))
    check("validation_source_location_status_totals", validation.get("sourceCount") == 37 and validation.get("geolocatedFacilities") == 24 and validation.get("statusCounts") == expected_status and validation.get("precisionCounts") == expected_precision)
    pricing_bytes = PRICING.read_bytes()
    pricing_hash = digest(pricing_bytes)
    pricing_snapshot = json.loads(pricing_bytes).get("sourceSnapshotId")
    check("existing_v3_pricing_bytes_unchanged", pricing_hash == EXPECTED_PRICING_HASH and pricing_snapshot == EXPECTED_PRICING_SNAPSHOT)
    passed = all(item["passed"] for item in checks)
    return {
        "status": "passed" if passed else "failed", "checkedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "purpose": "Audit of the selected actual warehouse OSDK artifact against frozen public research and immutable release files; no network calls, source changes or deployment claim.",
        "actualSnapshotId": snapshot_id, "actualExportedAt": exported_at, "sourcePayloadSha256": exported.get("sourcePayloadSha256"), "expectedSourcePayloadSha256": EXPECTED_SOURCE_HASH,
        "selectedPath": str(SELECTED.relative_to(ROOT)), "immutablePath": str(immutable.relative_to(ROOT)), "selectedCatalogBytes": len(actual_bytes), "selectedCatalogSha256": digest(actual_bytes),
        "frozenSeedCsvSha256": digest(seed_csv), "frozenCatalogJsonSha256": digest(catalog_bytes),
        "facilityCount": len(actual.get("facilities", [])), "sourceCount": len(actual.get("sources", [])),
        "sourceFieldDifferenceCount": len(field_differences), "sourceFieldDifferences": field_differences[:50],
        "seedCsvDifferenceCount": len(seed_csv_differences), "seedCsvDifferences": seed_csv_differences[:50],
        "files": file_receipts, "pricing": {"snapshotId": pricing_snapshot, "sha256": pricing_hash, "expectedSha256": EXPECTED_PRICING_HASH, "unchanged": pricing_hash == EXPECTED_PRICING_HASH},
        "checks": checks, "failedChecks": [item["name"] for item in checks if not item["passed"]],
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="Optional audit receipt under this repository's docs/ directory.")
    args = parser.parse_args()
    report = audit_selected_export()
    body = json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    if args.report:
        path = args.report.resolve()
        if not path.is_relative_to((ROOT / "docs").resolve()):
            raise ValueError("Comparison receipts must be written under this repository's docs/ directory, never into public artifacts.")
        path.parent.mkdir(parents=True, exist_ok=True)
        stage = path.with_name(path.name + ".pending-" + uuid4().hex)
        try:
            stage.write_text(body, encoding="utf-8")
            stage.replace(path)
        finally:
            stage.unlink(missing_ok=True)
    print(body, end="")
    return 0 if report["status"] == "passed" else 1

if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, TypeError) as error:
        print("Warehouse actual-export comparison failed: " + str(error), file=sys.stderr)
        sys.exit(1)
