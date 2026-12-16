"""Read-only comparison of an assembled OSDK model against local reference rows.

Usage: python3 tools/foundry-multi-origin/compare_export.py path/to/model.json
This diagnoses differences; it does not approve, write, or promote a release.
"""
import argparse
import copy
import json
import math
from pathlib import Path
from producer_multi import canonical_json, payload_digest, evaluate_origin

FIELDS = ("inlandFreight", "inlandDays", "inlandMiles")
ORIGIN_FIELDS = ("baseFreight", "baseTransitDays")


def assemble_reference(records):
    models = [json.loads(row["payloadJson"]) for row in records if row["entityType"] == "isocostModel"]
    if len(models) != 1:
        raise ValueError("Reference must have exactly one model record")
    model = models[0]
    dense = {"land": [], **{key: [[], [], []] for key in FIELDS}, "destinations": {}}
    chunks = sorted((json.loads(row["payloadJson"]) for row in records if row["entityType"] == "isocostGridChunk"), key=lambda chunk: chunk["row"])
    if len(chunks) != 120:
        raise ValueError("Reference must have 120 grid rows")
    for y, chunk in enumerate(chunks):
        if chunk["row"] != y or chunk["startIndex"] != y * 200 or len(chunk["land"]) != 200:
            raise ValueError("Reference has incomplete row coverage")
        dense["land"].extend(chunk["land"])
        for key in FIELDS:
            if len(chunk[key]) != 3 or any(len(vector) != 200 for vector in chunk[key]):
                raise ValueError("Reference has invalid gateway-major dimensions")
            for gateway in range(3):
                dense[key][gateway].extend(chunk[key][gateway])
    for row in records:
        if row["entityType"] == "isocostDestination":
            destination = json.loads(row["payloadJson"])
            identifier = destination.pop("destinationId")
            if identifier in dense["destinations"]:
                raise ValueError("Reference has a duplicate destination")
            dense["destinations"][identifier] = destination
    origins = [json.loads(row["payloadJson"]) for row in records if row["entityType"] == "isocostOrigin"]
    if len(origins) != 25 or len({origin["id"] for origin in origins}) != 25:
        raise ValueError("Reference must have25 unique origins")
    return {**model, "dense": dense, "origins": origins}


def metadata_differences(expected, actual, path=""):
    if isinstance(expected, dict) and isinstance(actual, dict):
        result = []
        for key in sorted(set(expected) | set(actual)):
            child = (path + "." + key).lstrip(".")
            if key not in expected or key not in actual:
                result.append({"path": child, "reference": expected.get(key), "actual": actual.get(key), "reason": "missing-or-unexpected-key"})
            else:
                result.extend(metadata_differences(expected[key], actual[key], child))
        return result
    if isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            return [{"path": path, "referenceLength": len(expected), "actualLength": len(actual)}]
        return [difference for index, (a, b) in enumerate(zip(expected, actual))
                for difference in metadata_differences(a, b, path + "[" + str(index) + "]")]
    if expected != actual or isinstance(expected, bool) != isinstance(actual, bool):
        return [{"path": path, "reference": expected, "actual": actual}]
    return []


def compare(actual, records, tolerance=1e-8):
    reference = assemble_reference(records)
    errors = []
    groups = {}

    def numeric_vector(expected, observed, group, path):
        stats = groups.setdefault(group, {"comparedValues": 0, "differentValues": 0, "aboveToleranceValues": 0,
                                          "maxAbsoluteDifference": 0.0, "sumAbsoluteDifference": 0.0, "largestExamples": []})
        if not isinstance(observed, list) or len(observed) != len(expected):
            errors.append({"path": path, "reason": "vector-shape", "expectedLength": len(expected),
                           "actualLength": len(observed) if isinstance(observed, list) else None})
            return
        for index, (wanted, found) in enumerate(zip(expected, observed)):
            if not isinstance(found, (float, int)) or isinstance(found, bool) or not math.isfinite(found) or found < 0:
                errors.append({"path": path + "[" + str(index) + "]", "reason": "nonfinite-negative-or-nonnumeric"})
                continue
            difference = abs(found - wanted)
            stats["comparedValues"] += 1
            if difference:
                stats["differentValues"] += 1
                stats["aboveToleranceValues"] += difference > tolerance
                stats["maxAbsoluteDifference"] = max(stats["maxAbsoluteDifference"], difference)
                stats["sumAbsoluteDifference"] += difference
                examples = stats["largestExamples"]
                if len(examples) < 5 or difference > examples[-1]["absoluteDifference"]:
                    examples.append({"path": path + "[" + str(index) + "]", "reference": wanted,
                                     "actual": found, "absoluteDifference": difference})
                    examples.sort(key=lambda sample: sample["absoluteDifference"], reverse=True)
                    del examples[5:]

    expected_metadata = {key: value for key, value in reference.items() if key not in ("dense", "origins")}
    actual_metadata = {key: value for key, value in actual.items() if key not in ("dense", "export", "origins")}
    # The OSDK exporter intentionally replaces the pending source snapshot ID.
    actual_metadata["sourceSnapshotId"] = expected_metadata["sourceSnapshotId"]
    metadata = metadata_differences(expected_metadata, actual_metadata)
    expected_dense = reference["dense"]
    dense = actual.get("dense", {})
    if not isinstance(dense, dict):
        raise ValueError("Actual model has no dense object")
    for key in FIELDS:
        matrix = dense.get(key)
        if not isinstance(matrix, list) or len(matrix) != 3:
            errors.append({"path": "dense." + key, "reason": "expected-three-gateway-arrays"})
            continue
        for gateway in range(3):
            numeric_vector(expected_dense[key][gateway], matrix[gateway], "grid." + key, "dense." + key + "[" + str(gateway) + "]")
    destinations = dense.get("destinations", {})
    if not isinstance(destinations, dict):
        raise ValueError("Actual destination inputs are not an object")
    wanted_ids, found_ids = set(expected_dense["destinations"]), set(destinations)
    if wanted_ids != found_ids:
        errors.append({"path": "dense.destinations", "reason": "destination-identity-coverage",
                       "missing": sorted(wanted_ids - found_ids), "unexpected": sorted(found_ids - wanted_ids)})
    for identifier in sorted(wanted_ids & found_ids):
        for key in FIELDS:
            numeric_vector(expected_dense["destinations"][identifier][key], destinations[identifier].get(key),
                           "destinations." + key, "dense.destinations." + identifier + "." + key)
    origin_rows = actual.get("origins", [])
    if not isinstance(origin_rows, list) or any(not isinstance(origin, dict) or "id" not in origin for origin in origin_rows):
        raise ValueError("Actual origin records must be an array of identified objects")
    expected_origins = {origin["id"]: origin for origin in reference["origins"]}
    observed_origins = {origin["id"]: origin for origin in origin_rows}
    origin_metadata = []
    if len(origin_rows) != 25 or len(observed_origins) != 25 or set(observed_origins) != set(expected_origins):
        errors.append({"path": "origins", "reason": "expected25-unique-source-origins", "missing": sorted(set(expected_origins) - set(observed_origins)), "unexpected": sorted(set(observed_origins) - set(expected_origins))})
    if [origin["id"] for origin in origin_rows] != reference["originIds"]:
        errors.append({"path": "origins", "reason": "origin-order-differs-from-metadata"})
    for identifier in sorted(set(expected_origins) & set(observed_origins)):
        wanted, found = expected_origins[identifier], observed_origins[identifier]
        origin_metadata.extend(metadata_differences({key: value for key, value in wanted.items() if key not in ORIGIN_FIELDS}, {key: value for key, value in found.items() if key not in ORIGIN_FIELDS}, "origins." + identifier))
        for key in ORIGIN_FIELDS:
            numeric_vector(wanted[key], found.get(key), "origins." + key, "origins." + identifier + "." + key)
    land = dense.get("land")
    land_differences = []
    if not isinstance(land, list) or len(land) != 24000:
        errors.append({"path": "dense.land", "reason": "expected-24000-booleans"})
    else:
        land_differences = [index for index, (wanted, found) in enumerate(zip(expected_dense["land"], land))
                            if not isinstance(found, bool) or wanted != found]
    for stats in groups.values():
        stats["meanAbsoluteDifference"] = stats.pop("sumAbsoluteDifference") / max(1, stats["comparedValues"])
    numerical_count = sum(stats["differentValues"] for stats in groups.values())
    over_tolerance = sum(stats["aboveToleranceValues"] for stats in groups.values())
    maximum = max((stats["maxAbsoluteDifference"] for stats in groups.values()), default=0)
    export = actual.get("export", {})
    reconstructed_digest = None
    if not errors:
        # Keep reference metadata, land flags, IDs and JSON conventions unchanged.
        # Replace only numeric arrays. Producer route_values emits Python floats,
        # including .0 values that the assembled JS model serializes as integers.
        reconstructed = copy.deepcopy(records)
        for record in reconstructed:
            payload = json.loads(record["payloadJson"])
            if record["entityType"] == "isocostGridChunk":
                start = payload["startIndex"]
                for key in FIELDS:
                    payload[key] = [[float(value) for value in gateway[start:start + 200]] for gateway in dense[key]]
            elif record["entityType"] == "isocostDestination":
                for key in FIELDS:
                    payload[key] = [float(value) for value in destinations[payload["destinationId"]][key]]
            elif record["entityType"] == "isocostOrigin":
                for key in ORIGIN_FIELDS:
                    payload[key] = [float(value) for value in observed_origins[payload["id"]][key]]
            record["payloadJson"] = canonical_json(payload)
        reconstructed_digest = payload_digest(reconstructed)
    scenarios = {}
    if not errors:
        chicago_id = next((destination["id"] for destination in actual["destinations"] if destination["name"] == "Chicago"), None)
        if chicago_id:
            for code, cargo in [("CNSGH", 80000), ("CNSGH", 300000), ("INMUN", 80000)]:
                origin_id = actual["sourceReleaseId"] + ":origin:" + code
                options = evaluate_origin(origin_rows, origin_id, actual["gateways"], destinations[chicago_id], cargo_value=cargo)
                feasible = [option for option in options if option["feasible"]]
                scenarios[code + "_cargo" + str(cargo)] = min(feasible, key=lambda option: option["total"]) if feasible else None
    return {
        "purpose": "Read-only v3 numerical, origin metadata and pricing comparison; not release approval or provenance certification",
        "actualSnapshotId": actual.get("sourceSnapshotId"),
        "actualSourcePayloadSha256": export.get("sourcePayloadSha256"),
        "referenceSourcePayloadSha256": payload_digest(records),
        "hashScope": "Original payload text integrity is validated by the OSDK exporter. The reconstruction below tests whether substituting only actual numeric arrays into unchanged reference metadata, land flags, IDs and canonical payload format accounts for the actual frozen hash.",
        "numericOnlyHashReconstruction": {"sha256": reconstructed_digest,
                                          "matchesActualFrozenSourceHash": reconstructed_digest is not None and reconstructed_digest == export.get("sourcePayloadSha256")},
        "expectedExporterChanges": ["sourceSnapshotId replaced by actual export snapshot ID", "dense, origins and export fields added"],
        "metadataDifferenceCount": len(metadata), "metadataDifferences": metadata[:50],
        "originMetadataDifferenceCount": len(origin_metadata), "originMetadataDifferences": origin_metadata[:50],
        "originCount": len(origin_rows), "chicagoScenarioDiagnostics": scenarios,
        "structuralErrorCount": len(errors), "structuralErrors": errors[:50],
        "land": {"referenceLandCells": sum(expected_dense["land"]),
                 "actualLandCells": sum(value is True for value in land) if isinstance(land, list) else None,
                 "differentCells": len(land_differences), "firstDifferentIndices": land_differences[:20]},
        "numeric": {"tolerance": tolerance, "differentValues": numerical_count,
                    "aboveToleranceValues": over_tolerance, "maxAbsoluteDifference": maximum, "groups": groups},
        "interpretation": "Small numeric differences may be compatible with platform math/rounding, but this comparison alone does not establish their cause. No files were changed or promoted.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Actual assembled OSDK model.json; read only")
    parser.add_argument("--reference-records", type=Path, default=Path(__file__).resolve().parent / "fixtures/reference-records.json")
    parser.add_argument("--tolerance", type=float, default=1e-8, help="Reporting threshold only, default 1e-8; not release approval")
    args = parser.parse_args()
    if not math.isfinite(args.tolerance) or args.tolerance < 0:
        parser.error("tolerance must be finite and nonnegative")
    report = compare(json.loads(args.model.read_text()), json.loads(args.reference_records.read_text()), args.tolerance)
    print(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
