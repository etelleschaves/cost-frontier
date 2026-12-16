import gzip,json,hashlib,unittest
from pathlib import Path
from fetch_routes import simplify,mercator,canonical,RELEASE
HERE=Path(__file__).resolve().parent

class SimplificationAcceptance(unittest.TestCase):
    def test_straight_line_removes_redundant_vertices_and_retains_endpoints(self):
        points=[[-100+i*.001,35] for i in range(30)]
        actual,error=simplify(points)
        self.assertEqual(actual,[points[0],points[-1]])
        self.assertLess(error,1e-6)

    def test_significant_bend_is_preserved(self):
        points=[[-100,35],[-100,35.01],[-99.99,35.01]]
        actual,error=simplify(points)
        self.assertEqual(actual,points)
        self.assertEqual(error,0)

    def test_small_bend_is_bounded_and_deterministic(self):
        points=[[-100,35],[-99.99,35.00005],[-99.98,35]]
        actual,error=simplify(points)
        self.assertEqual(actual,[points[0],points[-1]])
        self.assertGreater(error,0)
        self.assertLess(error,20)
        self.assertEqual(simplify(points),(actual,error))

class SourceAcceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.routes=json.loads((HERE/'routes.json').read_text())
        cls.receipts=json.loads((HERE/'validation.json').read_text())['receipts']

    def test_exact_114_route_coverage(self):
        self.assertEqual(len(self.routes),114)
        self.assertEqual(len({(r['destinationId'],r['gatewayId']) for r in self.routes}),114)
        self.assertEqual(sum(r['destinationKind']=='city' for r in self.routes),72)
        self.assertEqual(sum(r['destinationKind']=='warehouse' for r in self.routes),42)
        self.assertEqual(len({r['destinationId'] for r in self.routes}),38)
        for r in self.routes:
            self.assertTrue(r['id'].startswith(RELEASE+':road:'))
            self.assertIn('overview=full',r['sourceUrl'])
            self.assertEqual(r['facilityId'] is None,r['destinationKind']=='city')

    def test_provider_values_full_hashes_and_exact_endpoints(self):
        for route in self.routes:
            receipt=next(r for r in self.receipts if r['id']==route['id'])
            raw=gzip.decompress(Path(receipt['rawResponseCache']).read_bytes())
            self.assertEqual(hashlib.sha256(raw).hexdigest(),route['geometryDetail']['sourceResponseSha256'])
            body=json.loads(raw);original=body['routes'][0]
            self.assertEqual(route['distanceMeters'],original['distance'])
            self.assertEqual(route['durationSeconds'],original['duration'])
            self.assertEqual(route['geometryDetail']['sourceGeometrySha256'],hashlib.sha256(canonical(original['geometry']).encode()).hexdigest())
            self.assertEqual(route['geometryDetail']['sourceVertexCount'],len(original['geometry']['coordinates']))
            self.assertEqual(route['geometry']['coordinates'][0],original['geometry']['coordinates'][0])
            self.assertEqual(route['geometry']['coordinates'][-1],original['geometry']['coordinates'][-1])
            self.assertLessEqual(route['geometryDetail']['maxDeviationMeters'],20+1e-7)

    def test_independent_hausdorff_distance_on_short_and_interstate_examples(self):
        from shapely.geometry import LineString
        for suffix in [':city:market-los-angeles:la',':city:market-chicago:la',':city:market-new-york:la']:
            route=next(r for r in self.routes if r['id'].endswith(suffix))
            receipt=next(r for r in self.receipts if r['id']==route['id'])
            original=json.loads(gzip.decompress(Path(receipt['rawResponseCache']).read_bytes()))['routes'][0]['geometry']['coordinates']
            source=LineString([mercator(p) for p in original]);display=LineString([mercator(p) for p in route['geometry']['coordinates']])
            self.assertLessEqual(source.hausdorff_distance(display),20+1e-6)

    def test_no_unresolved_foreign_crossings(self):
        audit=json.loads((HERE/'country-audit.json').read_text())
        self.assertEqual(audit['auditedResponseCount'],114)
        self.assertEqual(audit['unresolvedForeignCrossingCount'],0)
        self.assertEqual(audit['status'],'passed')

if __name__=='__main__':unittest.main()
