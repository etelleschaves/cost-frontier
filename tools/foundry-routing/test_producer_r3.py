import copy,csv,json,unittest
from pathlib import Path
from producer_routing_r3 import produce_routing,RELEASE_ID,COUNTS
csv.field_size_limit(64 * 1024 * 1024)
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
def seed(path):
 with path.open(newline='') as f:return json.loads(next(csv.DictReader(f))['configJson'])
class ProducerAcceptance(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.base=seed(ROOT/'tools/foundry-isocost/seed.csv');cls.warehouse=seed(ROOT/'tools/foundry-warehouses/seed.csv');cls.routing=seed(HERE/'seed-r3.csv')
  with (ROOT/'tools/generated/foundry-upload/locations.csv').open(newline='') as f:cls.locations=list(csv.DictReader(f))
 def produce(self,r=None,w=None):return produce_routing(self.base,self.locations,w or self.warehouse,r or self.routing)
 def test_complete_reconciled_output(self):
  o=self.produce();self.assertEqual(len(o['records']),285);self.assertEqual(json.loads(o['control']['countsJson']),COUNTS);self.assertEqual(len(o['destination_options']),114)
  for row in o['destination_options']:
   if row['distanceMethod']=='osrm-driving':
    road=next(r for r in self.routing['roadRoutes'] if r['destinationId']==row['destinationId'] and r['gatewayId']==row['gatewayId'])
    self.assertAlmostEqual(row['inlandMiles'],road['distanceMeters']/1609.344,8)
    self.assertAlmostEqual(row['inlandDays'],row['inlandMiles']/480,8)
 def test_all_named_routes_required(self):
  r=copy.deepcopy(self.routing);r['roadRoutes'].pop()
  with self.assertRaisesRegex(ValueError,'Incomplete'):self.produce(r)
 def test_simplification_metadata(self):
  r=copy.deepcopy(self.routing);r['roadRoutes'][0]['geometryDetail']['maxDeviationMeters']=30
  with self.assertRaisesRegex(ValueError,'tolerance'):self.produce(r)
 def test_excessive_road_snap(self):
  r=copy.deepcopy(self.routing);r['roadRoutes'][0]['snapDistancesMeters'][1]=2001
  with self.assertRaisesRegex(ValueError,'snap exceeds'):self.produce(r)
 def test_frozen_catalog_integrity(self):
  w=copy.deepcopy(self.warehouse);w['facilities'][0]['longitude']+=.01
  with self.assertRaisesRegex(ValueError,'digest'):self.produce(w=w)
 def test_missing_road_never_falls_back(self):
  r=copy.deepcopy(self.routing);r['roadRoutes'].pop()
  with self.assertRaisesRegex(ValueError,'Incomplete'):self.produce(r)
 def test_route_endpoint_must_equal_catalog(self):
  r=copy.deepcopy(self.routing);r['roadRoutes'][0]['requestedEnd'][0]+=.01
  with self.assertRaisesRegex(ValueError,'coordinate'):self.produce(r)
 def test_dateline_must_be_split(self):
  r=copy.deepcopy(self.routing);r['oceanRoutes'][0]['geometry']={'type':'LineString','coordinates':[[179,0],[-179,0]]}
  with self.assertRaisesRegex(ValueError,'Antimeridian'):self.produce(r)
 def test_exact_three_origin_scope(self):
  r=copy.deepcopy(self.routing);r['origins'][0]['sourceCode']='UNKNOWN'
  with self.assertRaisesRegex(ValueError,'Exactly'):self.produce(r)
if __name__=='__main__':unittest.main()
