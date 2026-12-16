"""Freeze 42 noncommercial routing references; no runtime website API calls.

OSRM's driving profile is an inland distance/geometry proxy, not truck navigation.
Respect the public demo's one-request-per-second maximum and cache each response.
"""
import hashlib
import json
import math
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
RELEASE = "fcf-isocost-warehouse-routes-2026-11-23-r1"
BASE = "https://router.project-osrm.org/route/v1/driving/"


def main():
    ports = json.loads((HERE.parent / "maritime/ports.json").read_text())
    catalog = json.loads((ROOT / "apps/web/public/maps/warehouses.json").read_text())
    facilities = [f for f in catalog["facilities"] if f["countryCode"] == "US"]
    assert len(facilities) == 14 and all(f["longitude"] is not None for f in facilities)
    cache = HERE / "responses"
    cache.mkdir(parents=True, exist_ok=True)
    routes, receipts = [], []
    for gateway in ports["gateways"]:
        suffix = gateway["id"].rsplit("-", 1)[1]
        start = gateway["roadAccess"]
        for facility in facilities:
            end = [facility["longitude"], facility["latitude"]]
            pair = f"{suffix}-{facility['id']}"
            url = BASE + ";".join(",".join(str(v) for v in p) for p in [start, end]) + "?overview=simplified&geometries=geojson&steps=false&alternatives=false&generate_hints=false"
            cached = cache / f"{pair}.json"
            if cached.exists():
                receipt = json.loads(cached.read_text())
                assert receipt["sourceUrl"] == url, "Cache belongs to different coordinates"
            else:
                time.sleep(1.1)
                # macOS system Python's older TLS stack fails this server's
                # handshake. curl uses the host TLS client with verification on.
                raw = subprocess.check_output(["curl", "--fail", "--silent", "--show-error", "--max-time", "60", "-A", "CostFrontierInterviewDemo/1.0 (noncommercial static research snapshot)", "-H", "Accept: application/json", url])
                receipt = {"sourceUrl": url, "retrievedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "responseSha256": hashlib.sha256(raw).hexdigest(), "response": json.loads(raw)}
                cached.write_text(json.dumps(receipt, indent=2) + "\n")
            body = receipt["response"]
            assert body.get("code") == "Ok" and len(body["routes"]) == 1
            route, waypoints = body["routes"][0], body["waypoints"]
            assert route["distance"] > 0 and math.isfinite(route["distance"])
            assert route["geometry"]["type"] == "LineString"
            assert all(w["distance"] < 2000 for w in waypoints), f"Review large network snap: {pair}"
            output = {
                "id": f"{RELEASE}:road:{facility['id']}:{suffix}", "gatewayId": gateway["id"],
                "destinationId": f"{RELEASE}:warehouse:{facility['id']}", "facilityId": facility["id"],
                "geometry": route["geometry"], "distanceMeters": route["distance"], "durationSeconds": route["duration"],
                "sourceUrl": url, "retrievedAt": receipt["retrievedAt"], "profile": "driving",
                "requestedStart": start, "requestedEnd": end,
                "snappedStart": waypoints[0]["location"], "snappedEnd": waypoints[1]["location"],
                "snapDistancesMeters": [w["distance"] for w in waypoints], "endpointPrecision": facility["locationPrecision"],
                "note": "OSRM/OpenStreetMap driving-network distance and simplified road geometry from a representative port road access to the catalog reference point. Not an HGV-approved route, terminal gate instruction, or surveyed warehouse entrance. Metro references do not locate the actual building. Foundry uses road miles for modeled inland charge and miles/480 for inland days; OSRM driving duration is diagnostic only."
            }
            routes.append(output)
            receipts.append({"id": output["id"], "responseSha256": receipt["responseSha256"], "snapDistancesMeters": output["snapDistancesMeters"]})
            print(f"{len(routes)}/42 {pair}: {route['distance']/1609.344:.1f} road miles", flush=True)
    assert len(routes) == 42 and len({r["id"] for r in routes}) == 42
    (HERE / "routes.json").write_text(json.dumps(routes, indent=2) + "\n")
    (HERE / "validation.json").write_text(json.dumps({"status": "passed", "count": 42, "profile": "driving", "attribution": "© OpenStreetMap contributors, ODbL; routing by OSRM / FOSSGIS", "licenseUrl": "https://www.openstreetmap.org/copyright", "sourceUrl": "https://routing.openstreetmap.de/about.html", "receipts": receipts}, indent=2) + "\n")


if __name__ == "__main__":
    main()
