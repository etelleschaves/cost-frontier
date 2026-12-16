"""Prepare the compact origin seed from official public GeoNames downloads.

This writes only catalog facts and explicit synthetic assumptions, never dense data.
"""
import csv
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
RELEASE = "fcf-isocost-multi-origin-2026-11-22-r1"
SOURCE = "https://support.portal.flexport.com/hc/en-us/articles/17384703380119-List-of-Origin-Countries-Currently-Supported-for-Importing-to-US-by-Flexport"
SCOPE = "25 published US-import origins to the Flexport Fulfillment Network, excluding 14 origins restricted to LCL shipments of 8 CBM or less. Includes origin markets as well as seaports; no assertion of exhaustive global forwarding coverage or live lane availability."

# Gateway order: Los Angeles, Savannah, New York. All prices/days are authored.
PROFILES = {
    "east-china": {"baseFreight": [3000, 3200, 3450], "baseTransitDays": [24, 35, 33]},
    "north-china": {"baseFreight": [2900, 3350, 3550], "baseTransitDays": [26, 37, 35]},
    "south-china": {"baseFreight": [3100, 3300, 3500], "baseTransitDays": [22, 33, 32]},
    "hong-kong": {"baseFreight": [3100, 3300, 3500], "baseTransitDays": [23, 34, 33]},
    "taiwan": {"baseFreight": [2950, 3250, 3450], "baseTransitDays": [21, 34, 32]},
    "vietnam": {"baseFreight": [3250, 3450, 3650], "baseTransitDays": [25, 36, 34]},
    "indonesia": {"baseFreight": [3500, 3550, 3800], "baseTransitDays": [28, 38, 36]},
    "india-west": {"baseFreight": [4100, 3350, 3300], "baseTransitDays": [37, 29, 27]},
    "india-east": {"baseFreight": [4250, 3650, 3600], "baseTransitDays": [39, 32, 30]},
    "bangladesh": {"baseFreight": [4400, 3800, 3750], "baseTransitDays": [41, 34, 32]},
    "sri-lanka": {"baseFreight": [4200, 3500, 3450], "baseTransitDays": [38, 30, 28]},
    "south-korea": {"baseFreight": [2850, 3350, 3550], "baseTransitDays": [20, 35, 33]},
}
# name, country, exact published code, GeoNames ID, profile, handling USD, departure days.
ORIGINS = [
    ("Xiamen", "China", "CNXMN", 1790645, "south-china", 50, 1),
    ("Dalian", "China", "CNDLC", 1814087, "north-china", 100, 1),
    ("Ningbo", "China", "CNNGB", 1799397, "east-china", -75, 0.5),
    ("Shanghai", "China", "CNSGH", 1796236, "east-china", 0, 0),
    ("Fuzhou", "China", "CNFZH", 1810821, "south-china", 125, 2),
    ("Qingdao", "China", "CNTAO", 1797929, "north-china", 25, 0.5),
    ("Tianjin", "China", "CNTXG", 1792947, "north-china", 150, 2),
    ("Yantian", "China", "CNYTN", 11494324, "south-china", 0, 0),
    ("Hong Kong", "Hong Kong", "HKHKG", 1819729, "hong-kong", 0, 0),
    ("Jakarta", "Indonesia", "IDJKT", 1642911, "indonesia", 0, 0),
    ("Mundra", "India", "INMUN", 1262497, "india-west", -100, 0),
    ("Nhava Sheva", "India", "INNSA", 11524262, "india-west", 0, 1),
    ("Keelung", "Taiwan", "TWKEL", 1678228, "taiwan", 75, 1),
    ("Kaohsiung", "Taiwan", "TWKHH", 1673820, "taiwan", 0, 0),
    ("Taipei", "Taiwan", "TWTPE", 1668341, "taiwan", 100, 1),
    ("Taichung", "Taiwan", "TWTXG", 1668399, "taiwan", 125, 1.5),
    ("Taoyuan", "Taiwan", "TWTYN", 6696918, "taiwan", 150, 2),
    ("Da Nang", "Vietnam", "VNDAD", 1583992, "vietnam", 150, 2),
    ("Ho Chi Minh", "Vietnam", "VNSGN", 1566083, "vietnam", 75, 1),
    ("Vung Tau", "Vietnam", "VNVUT", 1562414, "vietnam", 0, 0),
    ("Chittagong", "Bangladesh", "BDCGP", 1205733, "bangladesh", 0, 0),
    ("Busan", "South Korea", "KRPUS", 1838524, "south-korea", 0, 0),
    ("Colombo", "Sri Lanka", "LKCMB", 1248991, "sri-lanka", 0, 0),
    ("Haiphong", "Vietnam", "VNHPH", 1581298, "vietnam", 125, 2),
    ("Chennai", "India", "INMAA", 1264527, "india-east", 0, 0),
]
EXCLUDED_LCL_CODES = ["PAONX", "ECGYE", "GBLIV", "GBSOU", "GTGUA", "CNZGZ", "CNCGS", "CNCSH", "CNNCH", "CNJAX", "CNJIA", "CNCSX", "CRLIO", "PAMIT"]


def main():
    wanted = {entry[3] for entry in ORIGINS}
    coordinates, downloads = {}, []
    for filename in ("cities15000", "CN", "IN"):
        url = "https://download.geonames.org/export/dump/" + filename + ".zip"
        data = urllib.request.urlopen(url, timeout=60).read()
        downloads.append({"url": url, "sha256": hashlib.sha256(data).hexdigest()})
        archive = zipfile.ZipFile(io.BytesIO(data))
        for line in archive.read(filename + ".txt").decode("utf-8").splitlines():
            row = line.split("\t")
            if int(row[0]) in wanted:
                coordinates[int(row[0])] = row
    if set(coordinates) != wanted:
        raise ValueError("Missing verified GeoNames coordinate IDs: " + str(wanted - set(coordinates)))
    retrieved = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    origins, evidence = [], []
    country_codes = {"China": "CN", "Hong Kong": "HK", "Indonesia": "ID", "India": "IN", "Taiwan": "TW", "Vietnam": "VN", "Bangladesh": "BD", "South Korea": "KR", "Sri Lanka": "LK"}
    for index, (name, country, code, geo_id, profile, fee, days) in enumerate(ORIGINS):
        row = coordinates[geo_id]
        if row[8] != country_codes[country]:
            raise ValueError("Coordinate country mismatch for " + code)
        point_kind = "port reference point" if row[7] == "PRT" else "origin-market reference point"
        service = "Published in the door-to-door ocean section" if index < 20 else "Published as port-to-door ocean service without origin trucking"
        if code in ("CNTAO", "CNTXG"):
            service = "Published in both door-to-door and port-to-door sections; origin-trucking eligibility is ambiguous"
        note = service + " for imports to the Flexport Fulfillment Network. GeoNames " + point_kind + "; not a terminal berth or a live origin-to-gateway capacity confirmation. Source code retained as published, not certified as canonical UN/LOCODE."
        if code == "TWTYN":
            note += " Taoyuan is treated as the published origin market, not asserted to be a standalone container seaport."
        coordinate_url = "https://www.geonames.org/" + str(geo_id)
        origins.append({"id": RELEASE + ":origin:" + code, "name": name, "country": country, "sourceCode": code,
                        "aliases": ["CNSHG", "CNSHA", "CNYAN", "CNYSA"] if code == "CNSGH" else [],
                        "latitude": float(row[4]), "longitude": float(row[5]), "sourceUrl": SOURCE,
                        "coverageNote": note, "coordinateSourceUrl": coordinate_url,
                        "profileId": profile, "freightAdjustment": fee, "daysAdjustment": days})
        evidence.append({"sourceCode": code, "geonamesId": geo_id, "geonamesName": row[1], "featureClass": row[6],
                         "featureCode": row[7], "countryCode": row[8], "latitude": float(row[4]), "longitude": float(row[5]),
                         "sourceModifiedDate": row[18], "sourceUrl": coordinate_url})
    config = {"releaseId": RELEASE, "modelVersion": "isocost-3.0.0", "sourceUrl": SOURCE, "scope": SCOPE,
              "retrievedAt": retrieved, "excludedLclOnlyCount": 14, "excludedLclOnlySourceCodes": EXCLUDED_LCL_CODES,
              "defaultOriginId": RELEASE + ":origin:CNSGH", "origins": origins, "profiles": PROFILES,
              "assumptionsNote": "Profile freight is an authored customer USD per40ft origin-to-gateway bundle including ocean freight, origin handling and destination-gateway terminal handling. Base transit days and incremental per-origin handling/departure adjustments are synthetic; negative freight adjustments are illustrative discounts. Inland delivery is priced separately. No actual carrier quote, navigable ocean distance, live sailing schedule, actual terminal tariff or guaranteed lane is claimed.",
              "provenance": {"kind": "public-origin-catalog-with-synthetic-assumptions", "coordinateSource": "GeoNames official downloadable extracts; CC BY4.0", "coordinateLicenseUrl": "https://www.geonames.org/export/", "shanghaiAliasSourceUrl": "https://atlas.flexport.com/oceanport/locode:CNSHG/cbp:57035/name:shanghai-china"}}
    canonical = json.dumps(config, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    with (HERE / "seed.csv").open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=["id", "releaseId", "configJson"])
        writer.writeheader(); writer.writerow({"id": RELEASE + ":seed", "releaseId": RELEASE, "configJson": canonical})
    (HERE / "coordinate-evidence.json").write_text(json.dumps({"retrievedAt": retrieved, "downloads": downloads, "locations": evidence}, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({"seed": str(HERE / "seed.csv"), "origins": len(origins), "sourceCodeCount": len({origin["sourceCode"] for origin in origins}), "retrievedAt": retrieved}))


if __name__ == "__main__":
    main()
