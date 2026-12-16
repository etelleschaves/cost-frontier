"""Deterministic stdlib reference for the Foundry isocost transform.

Call produce(config, locations) inside a Foundry transform with BOTH the one-row
configuration dataset and existing normalized locations dataset as declared inputs.
Local outputs are reference fixtures, never evidence of a completed Foundry build.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
from collections import Counter

RELEASE_ID = "fcf-isocost-2026-11-22-r1"
MODEL_VERSION = "isocost-2.0.0"
EXPECTED_COUNTS = {"isocostModel": 1, "isocostGridChunk": 120, "isocostDestination": 24}


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def payload_digest(records):
    body = "".join(row["entityId"] + "\n" + row["payloadJson"] + "\n"
                   for row in sorted(records, key=lambda row: row["entityId"]))
    return hashlib.sha256(body.encode("utf-8")).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def finite_nonnegative(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


def inside_ring(longitude, latitude, ring):
    inside = False
    previous = ring[-1]
    for current in ring:
        xi, yi = current
        xj, yj = previous
        if ((yi > latitude) != (yj > latitude)
                and longitude < (xj - xi) * (latitude - yi) / (yj - yi) + xi):
            inside = not inside
        previous = current
    return inside


def on_land(longitude, latitude, geometry):
    return any(inside_ring(longitude, latitude, polygon[0])
               and not any(inside_ring(longitude, latitude, hole) for hole in polygon[1:])
               for polygon in geometry["coordinates"])


def great_circle_miles(a, b):
    radians = math.pi / 180
    d_lat = (b["latitude"] - a["latitude"]) * radians
    d_lon = (b["longitude"] - a["longitude"]) * radians
    h = (math.sin(d_lat / 2) ** 2 + math.cos(a["latitude"] * radians)
         * math.cos(b["latitude"] * radians) * math.sin(d_lon / 2) ** 2)
    h = min(1, max(0, h))
    return 3958.7613 * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def route_values(destination, gateway, assumptions):
    miles = great_circle_miles(destination, gateway) * assumptions["distanceFactor"]
    freight = gateway["baseFreight"] + gateway["perMile"] * miles
    days = gateway["baseDays"] + miles / assumptions["inlandMilesPerDay"]
    return {"freight": round(freight, 9), "transitDays": round(days, 9), "inlandMiles": round(miles, 9)}


def scenario_options(options, cargo_value=80000, annual_rate=0.12, max_days=45, la_delay_days=0,
                     cost_basis="economic", budget=7000):
    """Reference scenario evaluation; budget only affects the affordable flag."""
    result = []
    for option in options:
        days = option["transitDays"] + (la_delay_days if option["gatewayId"].endswith(":gateway-la") else 0)
        capital = cargo_value * annual_rate * days / 365
        total = option["freight"] + (capital if cost_basis == "economic" else 0)
        result.append({**option, "transitDays": days, "capital": capital, "total": total,
                       "feasible": days <= max_days, "affordable": days <= max_days and total <= budget})
    return result


def validate_outputs(model, cells, options, destinations, records):
    require(len(cells) == 24000 and len(options) == 72000 and len(destinations) == 72, "Unexpected normalized row counts")
    require({cell["cellIndex"] for cell in cells} == set(range(24000)), "Incomplete or duplicate cell index coverage")
    gateway_ids = [gateway["id"] for gateway in model["gateways"]]
    require(len(set(gateway_ids)) == 3, "Gateway IDs must be unique")
    require(len({(row["cellIndex"], row["gatewayId"]) for row in options}) == 72000, "Duplicate grid option")
    require(Counter(row["cellIndex"] for row in options) == Counter({index: 3 for index in range(24000)}), "Incomplete grid cell option coverage")
    require(Counter(row["gatewayId"] for row in options) == Counter({key: 24000 for key in gateway_ids}), "Incomplete gateway coverage")
    expected_destinations = {destination["id"] for destination in model["destinations"]}
    require({row["destinationId"] for row in destinations} == expected_destinations, "Incomplete destination coverage")
    require(len({(row["destinationId"], row["gatewayId"]) for row in destinations}) == 72, "Duplicate destination option")
    require(Counter(row["destinationId"] for row in destinations) == Counter({key: 3 for key in expected_destinations}), "Incomplete destination gateway coverage")
    require(Counter(row["gatewayId"] for row in destinations) == Counter({key: 24 for key in gateway_ids}), "Invalid destination gateway identity")
    for row in options + destinations:
        require(all(finite_nonnegative(row[key]) for key in ("freight", "transitDays", "inlandMiles")), "Nonfinite or negative route model value")
    require(all(isinstance(cell["land"], bool) and math.isfinite(cell["longitude"]) and math.isfinite(cell["latitude"]) for cell in cells), "Invalid cell geometry or land mask")
    require(0 < sum(cell["land"] for cell in cells) < 24000, "Land mask must include both mainland and offshore samples")
    require(Counter(row["entityType"] for row in records) == Counter(EXPECTED_COUNTS), "Incorrect transport entity counts")
    require(len({row["entityId"] for row in records}) == 145, "Duplicate transport entity ID")
    for record in records:
        require(record["id"] == record["entityId"] and record["releaseId"] == RELEASE_ID, "Invalid transport identity")
        require(record["payloadJson"] == canonical_json(json.loads(record["payloadJson"])), "Payload is not canonical JSON")
    chicago_id = next(destination["id"] for destination in model["destinations"] if destination["name"] == "Chicago")
    chicago = [row for row in destinations if row["destinationId"] == chicago_id]
    low = min((row for row in scenario_options(chicago) if row["feasible"]), key=lambda row: row["total"])
    high = min((row for row in scenario_options(chicago, cargo_value=300000) if row["feasible"]), key=lambda row: row["total"])
    require(low["gatewayId"].endswith(":gateway-sav"), "Chicago $80k cargo must choose Savannah")
    require(high["gatewayId"].endswith(":gateway-la"), "Chicago $300k cargo must choose Los Angeles")
    require(not any(row["feasible"] for row in scenario_options(chicago, max_days=30, la_delay_days=10)), "Chicago disrupted deadline must have no feasible route")
    require(not any(row["feasible"] for row in scenario_options(chicago, max_days=1)), "One-day deadline must be infeasible")
    cheaper = scenario_options(chicago, budget=1)
    dearer = scenario_options(chicago, budget=1000000)
    require([(row["total"], row["freight"], row["transitDays"]) for row in cheaper]
            == [(row["total"], row["freight"], row["transitDays"]) for row in dearer], "Budget changed modeled price or transit")
    return {"status": "passed", "gridCells": len(cells), "gridOptions": len(options), "destinationOptions": len(destinations),
            "transportRecords": len(records), "landCells": sum(cell["land"] for cell in cells),
            "chicago80000": {"gatewayId": low["gatewayId"], "total": low["total"], "transitDays": low["transitDays"]},
            "chicago300000": {"gatewayId": high["gatewayId"], "total": high["total"], "transitDays": high["transitDays"]},
            "checks": ["counts", "unique-identities", "full-coverage", "finite-nonnegative", "land-mask", "canonical-payloads", "cargo-switch", "deadline-filter", "budget-invariance"]}


def produce(config, locations):
    """Return records/control/cells/options/destinations/validation. No file or network I/O.

    config: parsed configJson from the one-row seed dataset.
    locations: plain dictionaries from the declared Foundry locations input.
    Values are computed independently here; dense options are never seed inputs.
    """
    if isinstance(config, str):
        config = json.loads(config)
    require(config["version"] == "isocost-1.0.0", "Expected the approved v1 synthetic configuration")
    require(config["grid"] == {"width": 200, "height": 120, "bounds": [-125, 24, -66, 50], "projection": "mercator"}, "Unexpected grid specification")
    require(config["mainlandGeometry"]["type"] == "MultiPolygon", "Expected clipped mainland MultiPolygon")
    require(config["assumptions"]["distanceFactor"] == 1.18 and config["assumptions"]["inlandMilesPerDay"] == 480, "Unexpected approved distance/transit assumptions")
    upstream_release = config["sourceReleaseId"]
    source_rows = [dict(row) for row in locations if row.get("releaseId") == upstream_release]
    require(len(source_rows) == len({row["id"] for row in source_rows}), "Duplicate upstream location identity")
    authoritative = {row["id"]: row for row in source_rows}

    def location(seed, kind):
        require(seed["id"] in authoritative, "Missing authoritative location: " + seed["id"])
        row = authoritative[seed["id"]]
        require(row["kind"] == kind, "Incorrect authoritative location kind")
        result = {"id": row["id"], "name": row["name"], "longitude": float(row["longitude"]), "latitude": float(row["latitude"])}
        require(math.isfinite(result["longitude"]) and -180 <= result["longitude"] <= 180
                and math.isfinite(result["latitude"]) and -90 <= result["latitude"] <= 90, "Invalid authoritative coordinates")
        return result

    gateways = []
    approved = [(":gateway-la", 3000, 0.9, 24), (":gateway-sav", 3200, 1.4, 35), (":gateway-ny", 3450, 1.5, 33)]
    require(len(config["gateways"]) == 3, "Exactly three gateways are required")
    for seed, (suffix, freight, rate, days) in zip(config["gateways"], approved):
        require(seed["id"].endswith(suffix) and (seed["baseFreight"], seed["perMile"], seed["baseDays"]) == (freight, rate, days), "Unexpected gateway order or synthetic coefficients")
        gateways.append({**location(seed, "gateway"), "baseFreight": freight, "perMile": rate, "baseDays": days})
    destinations_metadata = [location(seed, "destination") for seed in config["destinations"]]
    require(len(destinations_metadata) == 24 and len({row["id"] for row in destinations_metadata}) == 24, "Expected 24 unique destinations")
    model = copy.deepcopy(config)
    model.update({"version": MODEL_VERSION, "sourceReleaseId": RELEASE_ID, "sourceSnapshotId": "pending-osdk-export",
                  "upstreamReleaseId": upstream_release, "upstreamSnapshotId": config["sourceSnapshotId"],
                  "gateways": gateways, "destinations": destinations_metadata, "origin": location(config["origin"], "origin")})
    model["provenance"] = {"kind": "foundry-osdk-export", "locations": "foundry-osdk-export",
        "geography": config["provenance"]["geography"], "upstreamSnapshotSha256": config["provenance"].get("sourceSnapshotSha256"),
        "statement": "Illustrative freight and base transit options are computed in Foundry from an explicit synthetic configuration and the existing normalized Foundry location dataset, then exported through the OSDK. This is a synthetic customer-charge distance model, not live quotes or a road-network model. Browser scenarios add capital cost, deadline filtering, and LA delay to these exported base options."}
    model["transport"] = {"schemaVersion": "isocost-transport-1", "gatewayOrder": [gateway["id"] for gateway in gateways],
                           "chunkLayout": "gateway-major", "floatDecimals": 9,
                           "baseTransitDaysExcludeScenarioDelay": True, "offshoreSamplesIncluded": True}
    width, height = 200, 120
    west, south, east, north = config["grid"]["bounds"]
    top = math.log(math.tan(math.pi / 4 + north * math.pi / 360))
    bottom = math.log(math.tan(math.pi / 4 + south * math.pi / 360))
    cells, options, destinations, records = [], [], [], []

    def record(entity_type, entity_id, payload):
        records.append({"id": entity_id, "releaseId": RELEASE_ID, "entityType": entity_type,
                        "entityId": entity_id, "payloadJson": canonical_json(payload)})

    record("isocostModel", RELEASE_ID + ":model", model)
    for y in range(height):
        chunk = {"row": y, "startIndex": y * width, "land": [], "freight": [[], [], []], "transitDays": [[], [], []], "inlandMiles": [[], [], []]}
        for x in range(width):
            index = y * width + x
            longitude = west + (east - west) * (x + 0.5) / width
            latitude = (2 * math.atan(math.exp(top - (top - bottom) * (y + 0.5) / height)) - math.pi / 2) * 180 / math.pi
            land = on_land(longitude, latitude, config["mainlandGeometry"])
            cells.append({"id": RELEASE_ID + ":cell:" + str(index), "releaseId": RELEASE_ID,
                          "cellIndex": index, "row": y, "column": x, "longitude": round(longitude, 9), "latitude": round(latitude, 9), "land": land})
            chunk["land"].append(land)
            for g, gateway in enumerate(gateways):
                values = route_values({"longitude": longitude, "latitude": latitude}, gateway, config["assumptions"])
                options.append({"id": RELEASE_ID + ":option:" + str(index) + ":" + str(g), "releaseId": RELEASE_ID,
                                "cellIndex": index, "gatewayId": gateway["id"], **values})
                for key, value in values.items():
                    chunk[key][g].append(value)
        record("isocostGridChunk", RELEASE_ID + ":grid:" + str(y).zfill(3), chunk)
    for destination in destinations_metadata:
        payload = {"destinationId": destination["id"], "freight": [], "transitDays": [], "inlandMiles": []}
        for g, gateway in enumerate(gateways):
            values = route_values(destination, gateway, config["assumptions"])
            destinations.append({"id": RELEASE_ID + ":destination-option:" + destination["id"] + ":" + str(g),
                                 "releaseId": RELEASE_ID, "destinationId": destination["id"], "gatewayId": gateway["id"], **values})
            for key, value in values.items():
                payload[key].append(value)
        record("isocostDestination", RELEASE_ID + ":destination:" + destination["id"], payload)
    validation = validate_outputs(model, cells, options, destinations, records)
    digest = payload_digest(records)
    control = {"id": RELEASE_ID + ":release-control", "releaseId": RELEASE_ID, "status": "ready",
               "sourceAsOfDate": config["sourceAsOfDate"], "countsJson": canonical_json(EXPECTED_COUNTS),
               "sourceRevision": MODEL_VERSION, "sourcePayloadSha256": digest,
               "note": "Foundry-computed synthetic isocost base options. Validation passed. Hash original entityId + LF + payloadJson + LF, ordered by entityId."}
    validation["sourcePayloadSha256"] = digest
    return {"records": records, "control": control, "cells": cells, "options": options, "destinations": destinations, "validation": validation}
