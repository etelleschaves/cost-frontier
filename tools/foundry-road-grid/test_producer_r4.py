import copy,json,unittest
from pathlib import Path
from producer_r4 import produce_routing,validate_road_grid,canonical_json,RELEASE_ID,VERSION
from run_reference import inputs
HERE=Path(__file__).resolve().parent
class ProducerTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  raw=inputs();cls.args=[json.loads(v) if isinstance(v,str) else v for v in raw]
  cls.output=produce_routing(*cls.args)
  cls.matrix=cls.args[4];cls.cell=next(i for i,s in enumerate(cls.matrix['status'][0]) if s=='routed')
 def validate(self,m):return validate_road_grid(m,self.args[0],self.args[3]['gateways'])
 def test_complete_grains_and_formula(self):
  self.assertEqual(len(self.output['records']),285);self.assertEqual(len(self.output['inland_options']),72000)
  self.assertEqual(self.output['control']['sourceRevision'],VERSION)
  for r in self.output['inland_options']:
   if r['status']=='routed':
    g=self.args[3]['gateways'].index(next(g for g in self.args[3]['gateways'] if g['id']==r['gatewayId']))
    miles=r['distanceMeters']/1609.344
    self.assertEqual(r['inlandMiles'],round(miles,9));self.assertEqual(r['inlandDays'],round(miles/480,9));self.assertEqual(r['inlandFreight'],round(miles*[.9,1.4,1.5][g],9))
   else:self.assertTrue(all(r[k] is None for k in ['distanceMeters','inlandMiles','inlandDays','inlandFreight']))
 def test_no_route_is_explicit_null(self):
  m=copy.deepcopy(self.__class__.matrix);i=self.cell;m['status'][0][i]='no-route';m['distanceMeters'][0][i]=m['durationSeconds'][0][i]=None
  self.assertGreaterEqual(self.validate(m)['statusCounts']['no-route'],1)
 def test_unresolved_acquisition_rejected(self):
  m=copy.deepcopy(self.__class__.matrix);m['status'][0][self.cell]='network-error'
  with self.assertRaisesRegex(ValueError,'Unresolved'):self.validate(m)
 def test_null_cannot_be_coerced_to_zero(self):
  m=copy.deepcopy(self.__class__.matrix);i=next(i for i,x in enumerate(m['land']) if not x);m['distanceMeters'][0][i]=0
  with self.assertRaisesRegex(ValueError,'remain null'):self.validate(m)
 def test_zero_distance_is_valid_when_routed(self):
  m=copy.deepcopy(self.__class__.matrix);m['distanceMeters'][0][self.cell]=m['durationSeconds'][0][self.cell]=0
  self.validate(m)
 def test_excessive_snap_is_not_routed(self):
  m=copy.deepcopy(self.__class__.matrix);m['snapDistancesMeters'][self.cell]=2001
  with self.assertRaisesRegex(ValueError,'Excessive snap'):self.validate(m)
 def test_incomplete_or_reordered_matrix_rejected(self):
  m=copy.deepcopy(self.__class__.matrix);m['distanceMeters'][0].pop()
  with self.assertRaisesRegex(ValueError,'Incomplete'):self.validate(m)
  m=copy.deepcopy(self.__class__.matrix);m['gatewayIds'].reverse()
  with self.assertRaisesRegex(ValueError,'gateway'):self.validate(m)
 def test_preserved_named_routes_origins_and_values(self):
  old=json.loads((HERE.parent/'foundry-routing/fixtures-r3/reference-records.json').read_text());prior='fcf-isocost-warehouse-routes-2026-11-23-r3'
  new={r['entityId']:r for r in self.output['records']}
  for record in old:
   if record['entityType'] in ['isocostOrigin','isocostDestination','isocostOceanRoute','isocostRoadRoute']:
    expected=json.loads(record['payloadJson'].replace(prior,RELEASE_ID));actual=json.loads(new[record['entityId'].replace(prior,RELEASE_ID)]['payloadJson']);self.assertEqual(actual,expected)
 def test_changed_land_mask_fails(self):
  args=copy.deepcopy(self.args);i=self.cell;args[4]['land'][i]=False
  with self.assertRaises(ValueError):produce_routing(*args)
if __name__=='__main__':unittest.main()
