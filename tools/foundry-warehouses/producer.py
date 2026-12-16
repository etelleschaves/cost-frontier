"""Public warehouse catalog validation/serialization, run as a declared Foundry transform.

Call produce_warehouses(configJson) from the one-row public seed dataset. Public
evidence remains source-qualified; validation does not certify current operations.
Local runs produce reference fixtures only, never Foundry execution evidence.
"""
from __future__ import annotations
import copy
import hashlib
import json
import math
import re
from collections import Counter
from datetime import datetime
from urllib.parse import urlparse

RELEASE_ID = "fcf-warehouses-2026-11-22-r1"
SCHEMA_VERSION = "warehouses-1.0.0"
AS_OF_DATE = "2026-11-22"
FACILITY_FIELDS = {"id", "name", "type", "operator", "affiliation", "affiliationNote", "status", "countryCode", "city", "region", "address", "latitude", "longitude", "locationPrecision", "coordinateSourceId", "sourceIds", "note", "facilityCodes", "aliases"}
SOURCE_FIELDS = {"id", "title", "url", "retrievedAt", "publishedAt", "kind"}
SOURCE_KINDS = {"official-company", "official-partner", "public-authority", "public-record", "public-reference"}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)

def text(value):
    return isinstance(value, str) and bool(value.strip())

def identifier(value):
    return text(value) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]*", value) is not None

def source_url(value):
    if not text(value):
        return False
    try:
        url = urlparse(value)
        return url.scheme == "https" and bool(url.hostname) and url.username is None and url.password is None
    except ValueError:
        return False

def date_value(value, instant=False):
    if not isinstance(value, str):
        return False
    expression = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z" if instant else r"\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?"
    if re.fullmatch(expression, value) is None:
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False

def strings(value, minimum=0, identifiers=False):
    predicate = identifier if identifiers else text
    return isinstance(value, list) and len(value) >= minimum and all(predicate(item) for item in value) and len(set(value)) == len(value)

def validate_seed(config):
    require(isinstance(config, dict) and set(config) == {"schemaVersion", "releaseId", "asOfDate", "retrievedAt", "scopeNote", "facilities", "sources"}, "Unexpected seed fields")
    require(config["schemaVersion"] == SCHEMA_VERSION and config["releaseId"] == RELEASE_ID and config["asOfDate"] == AS_OF_DATE, "Catalog release/version/cutoff mismatch")
    require(date_value(config["retrievedAt"], instant=True) and text(config["scopeNote"]), "Missing catalog retrieval date or coverage scope")
    facilities, sources = config["facilities"], config["sources"]
    require(isinstance(facilities, list) and len(facilities) > 0 and isinstance(sources, list) and len(sources) > 0, "Catalog must contain facilities and sources")
    source_ids = set()
    for source in sources:
        require(isinstance(source, dict) and set(source) == SOURCE_FIELDS, "Unexpected source fields")
        require(identifier(source["id"]) and source["id"] not in source_ids, "Invalid or duplicate source ID")
        source_ids.add(source["id"])
        require(text(source["title"]) and source_url(source["url"]) and source["kind"] in SOURCE_KINDS, "Invalid source title/URL/kind")
        require(date_value(source["retrievedAt"], instant=True) and (source["publishedAt"] is None or date_value(source["publishedAt"])), "Invalid source date")
    facility_ids = set()
    for facility in facilities:
        require(isinstance(facility, dict) and set(facility) == FACILITY_FIELDS, "Unexpected facility fields")
        require(identifier(facility["id"]) and facility["id"] not in facility_ids, "Invalid or duplicate facility ID")
        facility_ids.add(facility["id"])
        require(all(text(facility[key]) for key in ("name", "affiliationNote", "city", "note")), "Missing facility labels/notes")
        require(all(facility[key] is None or text(facility[key]) for key in ("operator", "region", "address")), "Invalid nullable public field")
        require(facility["type"] in {"warehouse", "fulfillment-center", "cross-dock", "container-freight-station", "other"}, "Unknown facility type")
        require(facility["affiliation"] in {"flexport-operated", "network-partner", "associated", "former"}, "Unknown affiliation")
        require(facility["status"] in {"current", "historical", "uncertain"}, "Unknown listing status")
        require(not (facility["affiliation"] == "former" and facility["status"] == "current"), "Former facility cannot be current")
        require(isinstance(facility["countryCode"], str) and re.fullmatch(r"[A-Z]{2}", facility["countryCode"]), "Invalid country code")
        require(strings(facility["sourceIds"], minimum=1, identifiers=True) and set(facility["sourceIds"]) <= source_ids, "Missing/duplicate/unknown evidence source")
        require(strings(facility["facilityCodes"]) and strings(facility["aliases"]), "Invalid aliases or facility codes")
        precision = facility["locationPrecision"]
        require(precision in {"address", "metro", "region", "unlocated"}, "Unknown location precision")
        latitude, longitude = facility["latitude"], facility["longitude"]
        if precision == "unlocated":
            require(latitude is None and longitude is None and facility["coordinateSourceId"] is None, "Unlocated facility contains invented coordinate data")
        else:
            require(all(isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) for value in (latitude, longitude)), "Invalid coordinate values")
            require(-90 <= latitude <= 90 and -180 <= longitude <= 180, "Coordinates outside geographic bounds")
            require(facility["coordinateSourceId"] in source_ids, "Missing coordinate source")
            require(precision != "address" or facility["address"] is not None, "Address precision needs a public street address")
    return config

def payload_digest(records):
    return hashlib.sha256("".join(row["entityId"] + "\n" + row["payloadJson"] + "\n" for row in sorted(records, key=lambda row: row["entityId"])).encode("utf-8")).hexdigest()

def produce_warehouses(config):
    """Return facilities, records, control, validation; no filesystem/network I/O."""
    if isinstance(config, str):
        config = json.loads(config)
    config = validate_seed(copy.deepcopy(config))
    metadata = {key: value for key, value in config.items() if key != "facilities"}
    metadata["facilityIds"] = [facility["id"] for facility in config["facilities"]]
    records = []
    def record(entity_type, entity_id, payload):
        records.append({"id": entity_id, "releaseId": RELEASE_ID, "entityType": entity_type, "entityId": entity_id, "payloadJson": canonical_json(payload)})
    record("warehouseCatalog", RELEASE_ID + ":catalog", metadata)
    for facility in config["facilities"]:
        record("warehouseFacility", RELEASE_ID + ":facility:" + facility["id"], facility)
    counts = {"warehouseCatalog": 1, "warehouseFacility": len(config["facilities"])}
    require(Counter(row["entityType"] for row in records) == Counter(counts), "Record counts differ from validated catalog")
    require(len({row["entityId"] for row in records}) == len(records), "Duplicate transport identity")
    digest = payload_digest(records)
    control = {"id": RELEASE_ID + ":release-control", "releaseId": RELEASE_ID, "status": "ready", "sourceAsOfDate": AS_OF_DATE, "countsJson": canonical_json(counts), "sourceRevision": SCHEMA_VERSION, "sourcePayloadSha256": digest, "note": "Public-source warehouse catalog, not a live operational or ownership assurance. Seed/source/coordinate references and frozen transport validation passed."}
    normalized = []
    for facility in config["facilities"]:
        row = {key: value for key, value in facility.items() if key not in {"sourceIds", "facilityCodes", "aliases"}}
        row["releaseId"] = RELEASE_ID
        for key in ("sourceIds", "facilityCodes", "aliases"):
            row[key + "Json"] = canonical_json(facility[key])
        normalized.append(row)
    validation = {"status": "passed", "releaseId": RELEASE_ID, "schemaVersion": SCHEMA_VERSION, "counts": counts, "transportRecords": len(records), "sourceCount": len(config["sources"]), "geolocatedFacilities": sum(f["latitude"] is not None for f in config["facilities"]), "statusCounts": dict(Counter(f["status"] for f in config["facilities"])), "precisionCounts": dict(Counter(f["locationPrecision"] for f in config["facilities"])), "sourcePayloadSha256": digest, "checks": ["exact-schema", "source-references", "unique-identities", "public-urls", "date-validity", "coordinate-precision", "listing-affiliation-status", "complete-transport"], "errors": []}
    return {"facilities": normalized, "records": records, "control": control, "validation": validation}
