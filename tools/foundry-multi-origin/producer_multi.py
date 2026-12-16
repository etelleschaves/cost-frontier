"""Stdlib v3 producer: public origin facts + authored origin/gateway assumptions.

Foundry must declare original config, normalized locations, and origin seed inputs.
The unchanged producer module computes the v2 reference geography/inland distances.
"""
import copy
import importlib.util
import json
import math
from collections import Counter
from pathlib import Path

try:
    from .producer import produce, canonical_json, payload_digest
except ImportError:
    try:
        from producer import produce, canonical_json, payload_digest
    except ModuleNotFoundError:
        # Local reference only; the Foundry package uses its existing producer module.
        spec = importlib.util.spec_from_file_location("fcf_isocost_reference", Path(__file__).resolve().parent.parent / "foundry-isocost/producer.py")
        reference_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reference_module)
        produce, canonical_json, payload_digest = reference_module.produce, reference_module.canonical_json, reference_module.payload_digest

RELEASE_ID = "fcf-isocost-multi-origin-2026-11-22-r1"
VERSION = "isocost-3.0.0"
SOURCE_URL = "https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport"
PUBLISHED_CODES = ["CNXMN", "CNDLC", "CNNGB", "CNSGH", "CNFZH", "CNTAO", "CNTXG", "CNYTN", "HKHKG", "IDJKT", "INMUN", "INNSA", "TWKEL", "TWKHH", "TWTPE", "TWTXG", "TWTYN", "VNDAD", "VNSGN", "VNVUT", "BDCGP", "KRPUS", "LKCMB", "VNHPH", "INMAA"]
COUNTS = {"isocostModel": 1, "isocostGridChunk": 120, "isocostDestination": 24, "isocostOrigin": 25}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def finite(value, nonnegative=True):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and (not nonnegative or value >= 0)


def evaluate_origin(origins, origin_id, gateways, inland, cargo_value=80000, annual_rate=0.12, max_days=45, la_delay_days=0, budget=7000):
    origin = next((row for row in origins if row["id"] == origin_id), None)
    require(origin is not None, "Unknown origin ID")
    results = []
    for index, gateway in enumerate(gateways):
        freight = origin["baseFreight"][index] + inland["inlandFreight"][index]
        days = origin["baseTransitDays"][index] + inland["inlandDays"][index] + (la_delay_days if index == 0 else 0)
        capital = cargo_value * annual_rate * days / 365
        results.append({"gatewayId": gateway["id"], "freight": freight, "transitDays": days, "capital": capital,
                        "total": freight + capital, "feasible": days <= max_days, "affordable": days <= max_days and freight + capital <= budget})
    return results


def produce_multi(config, locations, origin_config):
    if isinstance(config, str):
        config = json.loads(config)
    if isinstance(origin_config, str):
        origin_config = json.loads(origin_config)
    require(origin_config["releaseId"] == RELEASE_ID and origin_config["modelVersion"] == VERSION, "Unexpected origin release/version")
    require(origin_config["sourceUrl"] == SOURCE_URL and origin_config["excludedLclOnlyCount"] == 14, "Unexpected coverage source/scope")
    seeds = origin_config["origins"]
    require([row["sourceCode"] for row in seeds] == PUBLISHED_CODES, "Origin catalog must preserve all25 published codes in source order")
    require(len(origin_config["excludedLclOnlySourceCodes"]) == 14 and not set(PUBLISHED_CODES).intersection(origin_config["excludedLclOnlySourceCodes"]), "LCL-only origin scope invalid")
    default_id = RELEASE_ID + ":origin:CNSGH"
    require(origin_config["defaultOriginId"] == default_id, "Default must be the published Shanghai origin")
    require(isinstance(origin_config["retrievedAt"], str) and origin_config["retrievedAt"].endswith("Z"), "Source retrieval timestamp must be frozen in the seed")
    base = produce(config, locations)
    model = json.loads(next(row["payloadJson"] for row in base["records"] if row["entityType"] == "isocostModel"))
    gateways = model["gateways"]
    gateway_index = {gateway["id"]: index for index, gateway in enumerate(gateways)}
    origins, origin_options = [], []
    for seed in seeds:
        require(seed["id"] == RELEASE_ID + ":origin:" + seed["sourceCode"], "Origin ID/code mismatch")
        require(finite(seed["latitude"], False) and abs(seed["latitude"]) <= 90 and finite(seed["longitude"], False) and abs(seed["longitude"]) <= 180, "Invalid origin coordinates")
        require(seed["sourceUrl"] == SOURCE_URL and seed["coordinateSourceUrl"].startswith("https://www.geonames.org/") and seed["coverageNote"], "Missing public origin provenance")
        require(isinstance(seed["aliases"], list) and all(isinstance(alias, str) for alias in seed["aliases"]), "Origin aliases must be strings")
        profile = origin_config["profiles"][seed["profileId"]]
        require(all(len(profile[key]) == 3 and all(finite(value) for value in profile[key]) for key in ("baseFreight", "baseTransitDays")), "Invalid regional synthetic profile")
        require(finite(seed["freightAdjustment"], False) and finite(seed["daysAdjustment"]), "Invalid origin handling/departure adjustment")
        origin = {key: copy.deepcopy(seed[key]) for key in ("id", "name", "country", "sourceCode", "aliases", "latitude", "longitude", "sourceUrl", "coverageNote", "coordinateSourceUrl")}
        origin["baseFreight"] = [round(float(value + seed["freightAdjustment"]), 9) for value in profile["baseFreight"]]
        origin["baseTransitDays"] = [round(float(value + seed["daysAdjustment"]), 9) for value in profile["baseTransitDays"]]
        require(all(finite(value) for value in origin["baseFreight"] + origin["baseTransitDays"]), "Negative or nonfinite origin/gateway base input")
        origins.append(origin)
        for g, gateway in enumerate(gateways):
            origin_options.append({"id": seed["id"] + ":gateway:" + str(g), "releaseId": RELEASE_ID,
                                   "originId": seed["id"], "gatewayId": gateway["id"], "baseFreight": origin["baseFreight"][g],
                                   "baseTransitDays": origin["baseTransitDays"][g], "profileId": seed["profileId"],
                                   "freightAdjustment": float(seed["freightAdjustment"]), "daysAdjustment": float(seed["daysAdjustment"])})
    shanghai = next(row for row in origins if row["id"] == default_id)
    require(shanghai["baseFreight"] == [3000, 3200, 3450] and shanghai["baseTransitDays"] == [24, 35, 33], "Shanghai base inputs must remain exact")
    model.update({"version": VERSION, "sourceReleaseId": RELEASE_ID, "sourceSnapshotId": "pending-osdk-export",
                  "origin": {key: shanghai[key] for key in ("id", "name", "longitude", "latitude")},
                  "originIds": [row["id"] for row in origins], "defaultOriginId": default_id,
                  "originCatalog": {key: origin_config[key] for key in ("sourceUrl", "scope", "retrievedAt", "excludedLclOnlyCount")}})
    model["transport"].update({"schemaVersion": "isocost-transport-2", "factorization": "origin-gateway-plus-inland"})
    model["assumptions"]["scope"] = "Synthetic customer charge per40ft container: origin-to-gateway base bundle includes ocean freight, origin handling and destination-gateway terminal handling; inland delivery is a separate distance-proxy charge. Per-origin adjustments are additional authored departure/handling assumptions."
    model["provenance"]["statement"] = "Foundry computes a factorized illustrative model from the existing normalized location dataset, approved geography/inland assumptions, and a public25-origin catalog with explicit synthetic regional and origin adjustments. Origin-market coordinates come from GeoNames; published eligibility is limited to the cited Flexport Fulfillment Network scope. Freight and transit are authored scenarios, not quotes, actual schedules, navigable ocean-distance estimates, or live lane availability. OSDK exports all base inputs; the browser adds capital, delay, deadline filtering and budget masks."
    cells = [{**row, "id": RELEASE_ID + ":cell:" + str(row["cellIndex"]), "releaseId": RELEASE_ID} for row in base["cells"]]

    def inland_values(row):
        gateway = gateways[gateway_index[row["gatewayId"]]]
        miles = row["inlandMiles"]
        return {"inlandFreight": round(miles * gateway["perMile"], 9),
                "inlandDays": round(miles / model["assumptions"]["inlandMilesPerDay"], 9), "inlandMiles": miles}

    inland_options = [{"id": RELEASE_ID + ":inland-option:" + str(row["cellIndex"]) + ":" + str(gateway_index[row["gatewayId"]]),
                       "releaseId": RELEASE_ID, "cellIndex": row["cellIndex"], "gatewayId": row["gatewayId"], **inland_values(row)} for row in base["options"]]
    destination_options = [{"id": RELEASE_ID + ":destination-option:" + row["destinationId"] + ":" + str(gateway_index[row["gatewayId"]]),
                           "releaseId": RELEASE_ID, "destinationId": row["destinationId"], "gatewayId": row["gatewayId"], **inland_values(row)} for row in base["destinations"]]
    records = []

    def record(kind, identifier, payload):
        records.append({"id": identifier, "releaseId": RELEASE_ID, "entityType": kind, "entityId": identifier, "payloadJson": canonical_json(payload)})

    record("isocostModel", RELEASE_ID + ":model", model)
    for y in range(120):
        start = y * 200
        chunk = {"row": y, "startIndex": start, "land": [cell["land"] for cell in cells[start:start + 200]],
                 "inlandFreight": [[], [], []], "inlandDays": [[], [], []], "inlandMiles": [[], [], []]}
        for row in inland_options[start * 3:(start + 200) * 3]:
            g = gateway_index[row["gatewayId"]]
            for key in ("inlandFreight", "inlandDays", "inlandMiles"):
                chunk[key][g].append(row[key])
        record("isocostGridChunk", RELEASE_ID + ":grid:" + str(y).zfill(3), chunk)
    destination_payloads = {}
    for destination in model["destinations"]:
        identifier = destination["id"]
        selected = sorted((row for row in destination_options if row["destinationId"] == identifier), key=lambda row: gateway_index[row["gatewayId"]])
        payload = {"destinationId": identifier, **{key: [row[key] for row in selected] for key in ("inlandFreight", "inlandDays", "inlandMiles")}}
        destination_payloads[identifier] = payload
        record("isocostDestination", RELEASE_ID + ":destination:" + identifier, payload)
    for origin in origins:
        record("isocostOrigin", origin["id"], origin)

    # Independent identity, coverage and arithmetic controls before ready emission.
    require((len(cells), len(inland_options), len(destination_options), len(origin_options)) == (24000, 72000, 72, 75), "Incorrect normalized grains")
    require(len({row["cellIndex"] for row in cells}) == 24000 and {row["cellIndex"] for row in cells} == set(range(24000)), "Incomplete cell coverage")
    require(len({(row["cellIndex"], row["gatewayId"]) for row in inland_options}) == 72000, "Duplicate inland option")
    require(Counter(row["cellIndex"] for row in inland_options) == Counter({i: 3 for i in range(24000)}), "Incomplete inland gateway coverage")
    require(len({(row["destinationId"], row["gatewayId"]) for row in destination_options}) == 72, "Duplicate destination option")
    require(len({(row["originId"], row["gatewayId"]) for row in origin_options}) == 75, "Duplicate origin option")
    require(Counter(row["entityType"] for row in records) == Counter(COUNTS) and len({row["id"] for row in records}) == 170, "Incorrect transport coverage")
    for row in inland_options + destination_options:
        require(all(finite(row[key]) for key in ("inlandFreight", "inlandDays", "inlandMiles")), "Invalid inland value")
    maximum_price_delta, maximum_days_delta = 0, 0
    for legacy, inland in zip(base["options"], inland_options):
        g = gateway_index[inland["gatewayId"]]
        maximum_price_delta = max(maximum_price_delta, abs(legacy["freight"] - shanghai["baseFreight"][g] - inland["inlandFreight"]))
        maximum_days_delta = max(maximum_days_delta, abs(legacy["transitDays"] - shanghai["baseTransitDays"][g] - inland["inlandDays"]))
    require(maximum_price_delta <= 1e-8 and maximum_days_delta <= 1e-8, "Shanghai factorization changed the prior model materially")
    chicago_id = next(row["id"] for row in model["destinations"] if row["name"] == "Chicago")
    chicago = destination_payloads[chicago_id]
    standard = evaluate_origin(origins, default_id, gateways, chicago)
    low = min((row for row in standard if row["feasible"]), key=lambda row: row["total"])
    high = min((row for row in evaluate_origin(origins, default_id, gateways, chicago, cargo_value=300000) if row["feasible"]), key=lambda row: row["total"])
    mundra_id = RELEASE_ID + ":origin:INMUN"
    mundra = min((row for row in evaluate_origin(origins, mundra_id, gateways, chicago) if row["feasible"]), key=lambda row: row["total"])
    require(low["gatewayId"].endswith(":gateway-sav") and abs(low["total"] - 5439.0949637123895) < 1e-7, "Shanghai independent Chicago fixture failed")
    require(high["gatewayId"].endswith(":gateway-la"), "Shanghai high-value cargo fixture failed")
    require(mundra["gatewayId"].endswith(":gateway-ny") and abs(mundra["freight"] - 4459.634583002953) < 1e-7, "Mundra independent Chicago fixture failed")
    require(not any(row["feasible"] for row in evaluate_origin(origins, default_id, gateways, chicago, max_days=30, la_delay_days=10)), "Deadline filter fixture failed")
    require([row["total"] for row in evaluate_origin(origins, default_id, gateways, chicago, budget=0)] == [row["total"] for row in evaluate_origin(origins, default_id, gateways, chicago, budget=100000)], "Budget changed prices")
    digest = payload_digest(records)
    validation = {"status": "passed", "releaseId": RELEASE_ID, "gridCells": 24000, "landCells": sum(row["land"] for row in cells),
                  "inlandOptions": 72000, "destinationOptions": 72, "originOptions": 75, "origins": 25, "transportRecords": 170,
                  "shanghaiMaximumFreightDifferenceFromV2": maximum_price_delta, "shanghaiMaximumTransitDifferenceFromV2": maximum_days_delta,
                  "chicagoShanghai80000": low, "chicagoShanghai300000": high, "chicagoMundra80000": mundra,
                  "sourcePayloadSha256": digest, "checks": ["published-origin-scope", "coordinate-provenance", "unique-identities", "full-coverage", "finite-nonnegative", "factorization", "Shanghai-v2-equivalence", "two-origin-pricing-fixtures", "deadline-filter", "budget-invariance"]}
    control = {"id": RELEASE_ID + ":release-control", "releaseId": RELEASE_ID, "status": "ready", "sourceAsOfDate": model["sourceAsOfDate"],
               "countsJson": canonical_json(COUNTS), "sourceRevision": VERSION, "sourcePayloadSha256": digest,
               "note": "Foundry-computed synthetic factorized25-origin model; source scope is the published Flexport Fulfillment Network origin list. Validation passed; hash original entityId+LF+payloadJson+LF sorted by entityId."}
    return {"cells": cells, "inland_options": inland_options, "destination_options": destination_options,
            "origin_options": origin_options, "records": records, "control": control, "validation": validation}
