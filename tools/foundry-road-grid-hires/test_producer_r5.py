"""Deterministic unit inputs only. This does not create observed source fixtures."""
import copy,csv,json,math,unittest
from pathlib import Path
from producer_r5 import produce_routing,validate_road_grid,reconcile_outputs,RELEASE_ID,VERSION,GRID,CELLS,WIDTH,HEIGHT,on_land
from serialization_r5 import output_rows,SCHEMAS,coerce_row
HERE=Path(__file__).resolve().parent;ROOT=HERE.parents[1]
csv.field_size_limit(64*1024*1024)
def config(path):
 with path.open(newline='') as f:return json.loads(next(csv.DictReader(f))['configJson'])
def rekey(value):
 if isinstance(value,dict):return {k:rekey(v) for k,v in value.items()}
 if isinstance(value,list):return [rekey(v) for v in value]
 if isinstance(value,str):return value.replace('fcf-isocost-road-grid-2026-11-23-r1',RELEASE_ID)
 return value
class ProducerTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  base=config(ROOT/'tools/foundry-isocost/seed.csv');warehouse=config(ROOT/'tools/foundry-warehouses/seed.csv')
  routing=rekey(json.loads((ROOT/'tools/foundry-road-grid/road-grid-routing-seed.json').read_text()));routing.update(releaseId=RELEASE_ID,version=VERSION)
  with (ROOT/'tools/generated/foundry-upload/locations.csv').open(newline='') as f:locations=list(csv.DictReader(f))
  m={'schemaVersion':'road-grid-source-1','grid':copy.deepcopy(GRID),'gatewayIds':[g['id'] for g in routing['gateways']],'gatewayRoadAccess':[g['roadAccess'] for g in routing['gateways']],'land':[],'distanceMeters':[[],[],[]],'durationSeconds':[[],[],[]],'status':[[],[],[]],'snappedDestinations':[],'snapDistancesMeters':[],'source':{'serviceUrl':'https://router.project-osrm.org/table/v1/driving/','profile':'driving','retrievedAt':'2026-11-23T00:00:00Z','completedAt':'2026-11-23T00:00:01Z','maxSnapDistanceMeters':2000,'dataVersions':[None],'requestCount':1,'sourceResponseDigestSha256':'0'*64,'note':'Synthetic unit-test matrix; not network observations or a Foundry export.'}}
  west,south,east,north=GRID['bounds'];top,bottom=[math.log(math.tan(math.pi/4+lat*math.pi/360)) for lat in [north,south]]
  for y in range(HEIGHT):
   for x in range(WIDTH):
    i=y*WIDTH+x;lon=west+(east-west)*(x+.5)/WIDTH;lat=(2*math.atan(math.exp(top-(top-bottom)*(y+.5)/HEIGHT))-math.pi/2)*180/math.pi
    land=on_land(lon,lat,base['mainlandGeometry']);m['land'].append(land);m['snappedDestinations'].append([lon,lat] if land else None);m['snapDistancesMeters'].append(0.0 if land else None)
    for g in range(3):
     m['status'][g].append('routed' if land else 'offshore');m['distanceMeters'][g].append(float(1000000+g*10000+i) if land else None);m['durationSeconds'][g].append(1000.0 if land else None)
  cls.cell=next(i for i,v in enumerate(m['land']) if v);cls.args=[base,locations,warehouse,routing,m];cls.output=produce_routing(*cls.args)
 def test_dimensions_and_grains(self):
  out=self.output;self.assertEqual(len(out['records']),405);self.assertEqual(len(out['cells']),96000);self.assertEqual(len(out['inland_options']),288000)
  self.assertEqual(sum(c['land'] for c in out['cells']),53946);self.assertTrue(out['validation']['allNormalizedAndPayloadValuesReconciled'])
  chunks=[json.loads(r['payloadJson']) for r in out['records'] if r['entityType']=='isocostGridChunk'];self.assertEqual(len(chunks),240)
  self.assertEqual(chunks[-1]['startIndex'],239*400);self.assertEqual(len(chunks[-1]['land']),400)
 def test_original_geography_input_is_unchanged(self):
  self.assertEqual(self.args[0]['grid']['width'],200);self.assertEqual(self.args[0]['grid']['height'],120)
  metadata=json.loads(next(r['payloadJson'] for r in self.output['records'] if r['entityType']=='isocostModel'));self.assertEqual(metadata['grid'],GRID)
 def test_all_nine_typed_outputs_and_raw_payload_preservation(self):
  rows=output_rows(self.output);self.assertEqual(set(rows),set(SCHEMAS));self.assertEqual(len(rows['inland_options']),288000)
  self.assertIs(type(rows['origin_options'][0]['baseFreight']),float);self.assertTrue(any(r['inlandFreight'] is None for r in rows['inland_options']))
  self.assertEqual([r['payloadJson'] for r in rows['records']],[r['payloadJson'] for r in self.output['records']])
 def test_old_grid_not_accepted_as_new_version(self):
  m=copy.deepcopy(self.args[4]);m['grid']={'width':200,'height':120,'bounds':[-125,24,-66,50],'projection':'mercator'}
  with self.assertRaisesRegex(ValueError,'version/grid'):validate_road_grid(m,self.args[0],self.args[3]['gateways'])
 def test_incomplete_matrix_and_unresolved_source_rejected(self):
  m=copy.deepcopy(self.args[4]);m['distanceMeters'][0].pop()
  with self.assertRaisesRegex(ValueError,'Incomplete'):validate_road_grid(m,self.args[0],self.args[3]['gateways'])
  m=copy.deepcopy(self.args[4]);m['status'][0][self.cell]='pending'
  with self.assertRaisesRegex(ValueError,'Unresolved'):validate_road_grid(m,self.args[0],self.args[3]['gateways'])
 def test_no_route_null_and_valid_zero(self):
  m=copy.deepcopy(self.args[4]);i=self.cell;m['status'][0][i]='no-route';m['distanceMeters'][0][i]=m['durationSeconds'][0][i]=None
  validate_road_grid(m,self.args[0],self.args[3]['gateways']);m['distanceMeters'][0][i]=0
  with self.assertRaisesRegex(ValueError,'remain null'):validate_road_grid(m,self.args[0],self.args[3]['gateways'])
  m['status'][0][i]='routed';m['durationSeconds'][0][i]=0;validate_road_grid(m,self.args[0],self.args[3]['gateways'])
 def test_snap_rule_unchanged(self):
  m=copy.deepcopy(self.args[4]);m['snapDistancesMeters'][self.cell]=2001
  with self.assertRaisesRegex(ValueError,'Excessive snap'):validate_road_grid(m,self.args[0],self.args[3]['gateways'])
 def test_named_payloads_are_preserved(self):
  old=json.loads((ROOT/'tools/foundry-road-grid/fixtures/reference-records.json').read_text());actual={r['entityId']:r for r in self.output['records']}
  for r in old:
   if r['entityType'] not in ['isocostModel','isocostGridChunk']:
    self.assertEqual(json.loads(actual[rekey(r['entityId'])]['payloadJson']),rekey(json.loads(r['payloadJson'])))
 def test_reconciliation_detects_changed_grid_inspection_value(self):
  rows=copy.deepcopy(self.output['inland_options']);rows[self.cell*3]['inlandFreight']+=1
  with self.assertRaisesRegex(ValueError,'differs from chunk'):reconcile_outputs(self.output['records'],self.output['cells'],rows,self.output['destination_options'],self.output['origin_options'],self.output['ocean_routes'],self.output['road_routes'])
 def test_reconciliation_detects_changed_cell_coordinate(self):
  cells=copy.deepcopy(self.output['cells']);cells[0]['longitude']+=.1
  with self.assertRaisesRegex(ValueError,'coordinate/identity'):reconcile_outputs(self.output['records'],cells,self.output['inland_options'],self.output['destination_options'],self.output['origin_options'],self.output['ocean_routes'],self.output['road_routes'])
 def test_schema_rejects_null_in_required_field_and_extra_columns(self):
  row=copy.deepcopy(self.output['records'][0]);row['payloadJson']=None
  with self.assertRaisesRegex(ValueError,'non-nullable'):coerce_row(row,SCHEMAS['records'])
  row=copy.deepcopy(self.output['records'][0]);row['extra']='bad'
  with self.assertRaisesRegex(ValueError,'columns'):coerce_row(row,SCHEMAS['records'])
if __name__=='__main__':unittest.main()
