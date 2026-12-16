import copy
import json
import unittest
from producer_multi import RELEASE_ID, SOURCE_URL, evaluate_origin, payload_digest, produce_multi
from run_reference import inputs


class MultiOriginAcceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config, cls.locations, cls.origins_config = inputs()
        cls.result = produce_multi(cls.config, cls.locations, cls.origins_config)
        cls.payloads = [(row["entityType"], json.loads(row["payloadJson"])) for row in cls.result["records"]]
        cls.model = next(payload for kind, payload in cls.payloads if kind == "isocostModel")
        cls.origins = [payload for kind, payload in cls.payloads if kind == "isocostOrigin"]

    def test_complete_grains_and_explicit_source_scope(self):
        self.assertEqual([len(self.result[key]) for key in ("cells", "inland_options", "destination_options", "origin_options", "records")], [24000, 72000, 72, 75, 170])
        self.assertEqual(self.result["validation"]["landCells"], 13438)
        self.assertEqual(self.model["originCatalog"]["sourceUrl"], SOURCE_URL)
        self.assertEqual(self.model["originCatalog"]["retrievedAt"], "2026-11-23T03:28:43Z")
        self.assertEqual(self.model["originCatalog"]["excludedLclOnlyCount"], 14)
        self.assertTrue(all(origin["coordinateSourceUrl"].startswith("https://www.geonames.org/") for origin in self.origins))
        self.assertTrue(all("not certified as canonical UN/LOCODE" in origin["coverageNote"] for origin in self.origins))
        for code in ("CNTAO", "CNTXG"):
            self.assertIn("ambiguous", next(origin["coverageNote"] for origin in self.origins if origin["sourceCode"] == code))

    def test_default_shanghai_and_gateway_point_independent_prices(self):
        self.assertEqual(self.model["defaultOriginId"], RELEASE_ID + ":origin:CNSGH")
        self.assertEqual(self.model["origin"]["id"], self.model["defaultOriginId"])
        shanghai = next(origin for origin in self.origins if origin["sourceCode"] == "CNSGH")
        self.assertEqual(shanghai["baseFreight"], [3000, 3200, 3450])
        self.assertEqual(shanghai["baseTransitDays"], [24, 35, 33])
        # Exact LA destination has zero LA inland distance; independently known bases.
        destination = next(payload for kind, payload in self.payloads if kind == "isocostDestination" and payload["destinationId"].endswith(":market-los-angeles"))
        for code, freight, days in [("CNSGH", 3000, 24), ("INMUN", 4000, 37)]:
            route = evaluate_origin(self.origins, RELEASE_ID + ":origin:" + code, self.model["gateways"], destination)[0]
            self.assertEqual(route["freight"], freight)
            self.assertEqual(route["transitDays"], days)
            self.assertAlmostEqual(route["total"], freight + 80000 * 0.12 * days / 365, places=9)

    def test_two_origins_change_chicago_gateway_and_capital_economics(self):
        chicago = next(payload for kind, payload in self.payloads if kind == "isocostDestination" and payload["destinationId"].endswith(":market-chicago"))
        winners = {}
        for code in ("CNSGH", "INMUN"):
            choices = evaluate_origin(self.origins, RELEASE_ID + ":origin:" + code, self.model["gateways"], chicago)
            winners[code] = min((row for row in choices if row["feasible"]), key=lambda row: row["total"])
        self.assertTrue(winners["CNSGH"]["gatewayId"].endswith(":gateway-sav"))
        self.assertAlmostEqual(winners["CNSGH"]["total"], 5439.0949637123895, places=7)
        self.assertTrue(winners["INMUN"]["gatewayId"].endswith(":gateway-ny"))
        self.assertAlmostEqual(winners["INMUN"]["freight"], 3200 + 1.5 * 839.7563886686353, places=7)
        self.assertAlmostEqual(winners["INMUN"]["transitDays"], 27 + 839.7563886686353 / 480, places=8)
        self.assertLessEqual(self.result["validation"]["shanghaiMaximumFreightDifferenceFromV2"], 1e-8)

    def test_unknown_origin_rejected_and_budget_never_changes_price(self):
        chicago = next(payload for kind, payload in self.payloads if kind == "isocostDestination" and payload["destinationId"].endswith(":market-chicago"))
        with self.assertRaisesRegex(ValueError, "Unknown origin"):
            evaluate_origin(self.origins, "not-a-published-origin", self.model["gateways"], chicago)
        for code in ("CNSGH", "INMUN"):
            args = self.origins, RELEASE_ID + ":origin:" + code, self.model["gateways"], chicago
            low, high = evaluate_origin(*args, budget=0), evaluate_origin(*args, budget=100000)
            self.assertEqual([row["total"] for row in low], [row["total"] for row in high])
            self.assertFalse(any(row["affordable"] for row in low))
            self.assertTrue(all(row["affordable"] for row in high))
            self.assertFalse(any(row["feasible"] for row in evaluate_origin(*args, max_days=1)))

    def test_chunk_factorization_and_exact_transport_digest(self):
        chunks = [payload for kind, payload in self.payloads if kind == "isocostGridChunk"]
        self.assertEqual(len(chunks), 120)
        for row, chunk in enumerate(chunks):
            self.assertEqual((chunk["row"], chunk["startIndex"]), (row, 200 * row))
            self.assertEqual(set(chunk), {"row", "startIndex", "land", "inlandFreight", "inlandDays", "inlandMiles"})
            self.assertEqual(len(chunk["land"]), 200)
            for key in ("inlandFreight", "inlandDays", "inlandMiles"):
                self.assertEqual([len(values) for values in chunk[key]], [200, 200, 200])
        self.assertEqual(payload_digest(self.result["records"]), self.result["control"]["sourcePayloadSha256"])
        self.assertEqual(payload_digest(list(reversed(self.result["records"]))), self.result["control"]["sourcePayloadSha256"])

    def test_source_order_and_runtime_independence(self):
        repeat = produce_multi(copy.deepcopy(self.config), list(reversed(self.locations)), copy.deepcopy(self.origins_config))
        self.assertEqual(repeat["records"], self.result["records"])
        self.assertEqual(repeat["control"], self.result["control"])
        invalid = copy.deepcopy(self.origins_config)
        invalid["origins"][0]["sourceCode"] = "GBLIV"
        with self.assertRaisesRegex(ValueError, "published codes"):
            produce_multi(self.config, self.locations, invalid)


if __name__ == "__main__":
    unittest.main()
