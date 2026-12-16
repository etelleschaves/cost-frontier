import copy
import hashlib
import json
import unittest
from producer import produce_warehouses, canonical_json, RELEASE_ID
from run_reference import read_seed

class PublicWarehouseProducerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.seed = read_seed()

    def test_frozen_research_catalog_complete_and_repeatable(self):
        result = produce_warehouses(self.seed)
        self.assertEqual(result, produce_warehouses(canonical_json(self.seed)))
        self.assertEqual(result["validation"]["counts"], {"warehouseCatalog": 1, "warehouseFacility": 25})
        self.assertEqual(result["validation"]["sourceCount"], 37)
        self.assertEqual(result["validation"]["geolocatedFacilities"], 24)
        self.assertEqual(result["validation"]["statusCounts"], {"current": 15, "uncertain": 9, "historical": 1})
        self.assertEqual(result["validation"]["precisionCounts"], {"address": 6, "metro": 18, "unlocated": 1})
        self.assertEqual(result["control"]["sourcePayloadSha256"], "fe282054ff9650fc8fbaf9e385d3de1d68f4305975f8166604c3cdd34da36af3")
        self.assertEqual(len(result["records"]), 26)

    def test_original_text_digest_and_normalized_lineage(self):
        result = produce_warehouses(self.seed)
        ordered = sorted(result["records"], key=lambda row: row["entityId"])
        expected = hashlib.sha256("".join(r["entityId"] + "\n" + r["payloadJson"] + "\n" for r in ordered).encode("utf-8")).hexdigest()
        self.assertEqual(result["control"]["sourcePayloadSha256"], expected)
        for raw, normalized in zip(self.seed["facilities"], result["facilities"]):
            self.assertEqual(normalized["releaseId"], RELEASE_ID)
            self.assertEqual(json.loads(normalized["sourceIdsJson"]), raw["sourceIds"])
            self.assertNotIn("sourceIds", normalized)
            self.assertEqual(json.loads(normalized["facilityCodesJson"]), raw["facilityCodes"])

    def test_unknown_and_duplicate_sources_prevent_ready_control(self):
        for change in [lambda s: s["facilities"][0]["sourceIds"].append("missing-source"), lambda s: s["sources"].append(copy.deepcopy(s["sources"][0]))]:
            seed = copy.deepcopy(self.seed); change(seed)
            with self.assertRaises(ValueError): produce_warehouses(seed)

    def test_bad_coordinates_and_precision_are_rejected(self):
        mutations = [
            lambda f: f.update(latitude=float("nan")), lambda f: f.update(longitude=181),
            lambda f: f.update(locationPrecision="unlocated"), lambda f: f.update(latitude=None),
            lambda f: f.update(coordinateSourceId="missing-source"), lambda f: f.update(locationPrecision="address", address=None),
        ]
        for change in mutations:
            seed = copy.deepcopy(self.seed); change(seed["facilities"][0])
            with self.assertRaises(ValueError): produce_warehouses(seed)

    def test_duplicate_id_unsupported_status_and_invalid_source_url_are_rejected(self):
        mutations = [
            lambda s: s["facilities"].append(copy.deepcopy(s["facilities"][0])),
            lambda s: s["facilities"][0].update(affiliation="former", status="current"),
            lambda s: s["sources"][0].update(url="http://example.org/source"),
            lambda s: s["sources"][0].update(url="https://user:password@example.org/source"),
            lambda s: s["sources"][0].update(retrievedAt="2026-02-31T00:00:00Z"),
        ]
        for change in mutations:
            seed = copy.deepcopy(self.seed); change(seed)
            with self.assertRaises(ValueError): produce_warehouses(seed)

    def test_null_location_stays_unlocated_and_does_not_invent_a_pin(self):
        result = produce_warehouses(self.seed)
        unlocated = [f for f in result["facilities"] if f["locationPrecision"] == "unlocated"]
        self.assertEqual(len(unlocated), 1)
        self.assertIsNone(unlocated[0]["latitude"])
        self.assertIsNone(unlocated[0]["longitude"])
        self.assertIsNone(unlocated[0]["coordinateSourceId"])

if __name__ == "__main__": unittest.main()
