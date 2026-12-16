import copy
import csv
import hashlib
import json
from pathlib import Path
import unittest
from producer import canonical_json, payload_digest, produce, scenario_options, validate_outputs

HERE = Path(__file__).resolve().parent


class ProducerAcceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (HERE / "seed.csv").open(newline="") as f:
            cls.config = json.loads(next(csv.DictReader(f))["configJson"])
        with (HERE.parents[1] / "tools/generated/foundry-upload/locations.csv").open(newline="") as f:
            cls.locations = list(csv.DictReader(f))
        cls.output = produce(cls.config, cls.locations)

    def test_complete_grid_and_city_grains(self):
        result = self.output
        self.assertEqual((len(result["cells"]), len(result["options"]), len(result["destinations"])), (24000, 72000, 72))
        self.assertEqual(result["validation"]["landCells"], 13438)
        self.assertEqual(result["control"]["status"], "ready")
        self.assertEqual(result["validation"]["status"], "passed")

    def test_chunk_layout_and_grid_centers(self):
        chunks = [json.loads(row["payloadJson"]) for row in self.output["records"] if row["entityType"] == "isocostGridChunk"]
        self.assertEqual(len(chunks), 120)
        for y, chunk in enumerate(chunks):
            self.assertEqual((chunk["row"], chunk["startIndex"]), (y, y * 200))
            self.assertEqual(len(chunk["land"]), 200)
            for field in ("freight", "transitDays", "inlandMiles"):
                self.assertEqual([len(gateway) for gateway in chunk[field]], [200, 200, 200])
        first, last = self.output["cells"][0], self.output["cells"][-1]
        self.assertAlmostEqual(first["longitude"], -124.8525)
        self.assertAlmostEqual(last["longitude"], -66.1475)
        self.assertGreater(first["latitude"], last["latitude"])
        # A single option can be recovered exactly from a gateway-major chunk.
        option = self.output["options"][3 * (55 * 200 + 73) + 2]
        self.assertEqual(option["freight"], chunks[55]["freight"][2][73])

    def test_exact_gateway_point_and_chicago_switch(self):
        la = next(row for row in self.output["destinations"] if row["destinationId"].endswith(":market-los-angeles") and row["gatewayId"].endswith(":gateway-la"))
        self.assertEqual((la["freight"], la["transitDays"], la["inlandMiles"]), (3000, 24, 0))
        chicago = [row for row in self.output["destinations"] if row["destinationId"].endswith(":market-chicago")]
        low = min(scenario_options(chicago), key=lambda row: row["total"])
        high = min(scenario_options(chicago, cargo_value=300000), key=lambda row: row["total"])
        self.assertTrue(low["gatewayId"].endswith(":gateway-sav"))
        self.assertTrue(high["gatewayId"].endswith(":gateway-la"))
        self.assertAlmostEqual(low["total"], 5439.0949637123895, places=7)
        self.assertFalse(any(row["feasible"] for row in scenario_options(chicago, max_days=30, la_delay_days=10)))
        self.assertEqual([row["total"] for row in scenario_options(chicago, budget=0)], [row["total"] for row in scenario_options(chicago, budget=100000)])

    def test_original_payload_text_digest_and_reordering(self):
        records = self.output["records"]
        independent = hashlib.sha256()
        for row in sorted(records, key=lambda row: row["entityId"]):
            independent.update(row["entityId"].encode("utf-8")); independent.update(b"\n")
            independent.update(row["payloadJson"].encode("utf-8")); independent.update(b"\n")
        self.assertEqual(independent.hexdigest(), self.output["control"]["sourcePayloadSha256"])
        self.assertEqual(payload_digest(records), payload_digest(list(reversed(records))))
        modified = [dict(row) for row in records]
        modified[-1]["payloadJson"] += " "
        self.assertNotEqual(payload_digest(records), payload_digest(modified))

    def test_authoritative_locations_override_embedded_coordinates(self):
        config = copy.deepcopy(self.config)
        config["gateways"][0]["longitude"] = 0
        config["destinations"][0]["longitude"] = 0
        result = produce(config, list(reversed(self.locations)))
        self.assertEqual(result["records"], self.output["records"])
        model = json.loads(result["records"][0]["payloadJson"])
        self.assertEqual(model["gateways"][0]["longitude"], -118.231986)
        self.assertEqual(model["sourceSnapshotId"], "pending-osdk-export")
        self.assertEqual(model["provenance"]["kind"], "foundry-osdk-export")
        self.assertEqual(self.config["provenance"]["kind"], "local-illustrative-model")

    def test_missing_and_duplicate_authoritative_input_rejected(self):
        with self.assertRaisesRegex(ValueError, "Missing authoritative"):
            produce(self.config, [row for row in self.locations if not row["id"].endswith(":gateway-la")])
        with self.assertRaisesRegex(ValueError, "Duplicate upstream"):
            produce(self.config, self.locations + [self.locations[0]])

    def test_nonfinite_and_wrong_cell_coverage_rejected(self):
        result = self.output
        model = json.loads(result["records"][0]["payloadJson"])
        options = [dict(row) for row in result["options"]]
        options[0]["freight"] = float("nan")
        with self.assertRaisesRegex(ValueError, "Nonfinite"):
            validate_outputs(model, result["cells"], options, result["destinations"], result["records"])
        options[0] = {**result["options"][0], "cellIndex": 24000}
        with self.assertRaisesRegex(ValueError, "cell option coverage"):
            validate_outputs(model, result["cells"], options, result["destinations"], result["records"])


if __name__ == "__main__":
    unittest.main()
