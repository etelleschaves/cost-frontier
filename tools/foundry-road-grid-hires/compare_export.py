"""Audit an ACTUAL road-grid OSDK artifact; local references never constitute provenance.

Run only after the actual export succeeds. No public artifact is changed.
"""
import argparse,copy,hashlib,json,math,re
from datetime import datetime,timezone
from pathlib import Path
from producer_r5 import RELEASE_ID,VERSION,COUNTS,canonical_json,payload_digest
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
FIELDS=['inlandFreight','inlandDays','inlandMiles']

def require(ok,message):
 if not ok:raise ValueError(message)
def sha(data):return hashlib.sha256(data).hexdigest()
def restore_types(reference,actual):
 if isinstance(reference,dict):return {k:restore_types(v,actual[k]) for k,v in reference.items()}
 if isinstance(reference,list):return [restore_types(v,actual[i]) for i,v in enumerate(reference)]
 if type(reference) is float:return float(actual)
 if type(reference) is int:return int(actual)
 return actual

def audit():
 path=ROOT/'apps/web/public/maps/isocost-grid.json';raw=path.read_bytes();model=json.loads(raw)
 require(model['version']==VERSION and model['sourceReleaseId']==RELEASE_ID and model['provenance']['kind']=='foundry-osdk-export','Selected file is not the actual road-grid release')
 exp=model['export'];sid=model['sourceSnapshotId']
 require(sid==RELEASE_ID+'-osdk-'+re.sub(r'[:.]','-',exp['exportedAt']) and exp['sourceRevision']==VERSION and exp['counts']==COUNTS,'Export identity/count mismatch')
 require(re.fullmatch('[a-f0-9]{64}',exp['sourcePayloadSha256']),'Invalid source digest')
 immutable=ROOT/'apps/web/public/snapshots/isocost'/sid
 require((immutable/'model.json').read_bytes()==raw,'Selected and immutable model bytes differ')
 manifest=json.loads((immutable/'manifest.json').read_text())
 require(manifest['snapshotId']==sid and manifest['sourcePayloadSha256']==exp['sourcePayloadSha256'] and manifest['counts']==COUNTS,'Manifest identity differs')
 require({f['path'] for f in manifest['files']}=={'model.json','validation-report.json'},'Manifest required files differ')
 for f in manifest['files']:
  data=(immutable/f['path']).read_bytes();require(f['required'] is True and len(data)==f['bytes'] and sha(data)==f['sha256'],'Manifest digest/size mismatch '+f['path'])
 validation=json.loads((immutable/'validation-report.json').read_text())
 require(validation['status']=='passed' and validation['snapshotId']==sid and validation['sourcePayloadSha256']==exp['sourcePayloadSha256'] and validation['counts']==COUNTS,'Validation receipt differs')
 records=json.loads((HERE/'fixtures/reference-records.json').read_text())
 actual_by_type={'isocostOrigin':{r['id']:r for r in model['origins']},'isocostOceanRoute':{r['id']:r for r in model['oceanRoutes']},'isocostRoadRoute':{r['id']:r for r in model['roadRoutes']}}
 errors=[];numeric={'compared':0,'different':0,'maximumAbsoluteDifference':0.0}; rebuilt=[]
 def compare(expected,actual,path,numeric_tolerance=False):
  if isinstance(expected,dict):
   if not isinstance(actual,dict) or set(expected)!=set(actual):errors.append(path+': object keys differ');return
   for k in expected:compare(expected[k],actual[k],path+'.'+k,numeric_tolerance)
  elif isinstance(expected,list):
   if not isinstance(actual,list) or len(expected)!=len(actual):errors.append(path+': array shape differs');return
   for i,(a,b) in enumerate(zip(expected,actual)):compare(a,b,path+'['+str(i)+']',numeric_tolerance)
  elif type(expected) in [int,float] and numeric_tolerance:
   if type(actual) not in [int,float] or not math.isfinite(actual):errors.append(path+': numeric type differs');return
   delta=abs(expected-actual);numeric['compared']+=1;numeric['different']+=bool(delta);numeric['maximumAbsoluteDifference']=max(numeric['maximumAbsoluteDifference'],delta)
   if delta>1e-8:errors.append(path+': numeric difference exceeds1e-8')
  elif expected!=actual or isinstance(expected,bool)!=isinstance(actual,bool):errors.append(path+': exact source value differs')
 for record in records:
  expected=json.loads(record['payloadJson']);kind=record['entityType'];actual=None
  if kind=='isocostModel':
   actual={k:v for k,v in model.items() if k not in ['dense','origins','oceanRoutes','roadRoutes','export']};actual['sourceSnapshotId']='pending-osdk-export';compare(expected,actual,kind)
  elif kind=='isocostGridChunk':
   start=expected['startIndex'];actual={'row':expected['row'],'startIndex':start,'land':model['dense']['land'][start:start+400],**{k:[g[start:start+400] for g in model['dense'][k]] for k in FIELDS}}
   for key in ['distanceMeters','durationSeconds','status']:
    actual[key]=[g[start:start+400] for g in model['dense'][key]]
   for key in ['snappedDestinations','snapDistancesMeters']:
    actual[key]=model['dense'][key][start:start+400]
   for key in ['land','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters']:compare(expected[key],actual[key],kind+'.'+key)
   for k in FIELDS:compare(expected[k],actual[k],kind+'.'+k,True)
  elif kind=='isocostDestination':
   actual={'destinationId':expected['destinationId'],**model['dense']['destinations'][expected['destinationId']]};compare(expected,actual,kind,True)
  else:
   actual=actual_by_type[kind].get(expected['id']);compare(expected,actual,kind)
  if actual is not None:
   rebuilt.append({**record,'payloadJson':canonical_json(restore_types(expected,actual))})
 require(not errors,'Source/reference comparison failed: '+json.dumps(errors[:10]))
 reconstructed=payload_digest(rebuilt)
 require(reconstructed==exp['sourcePayloadSha256'],'Actual frozen source hash cannot be reconstructed from unchanged metadata and actual numeric arrays')
 warehouse=(ROOT/'apps/web/public/maps/warehouses.json').read_bytes()
 require(sha(warehouse)==model['warehouseCatalog']['selectedSha256']=='6edf2198feea8ebaec7009a14f809ce0c5a982c88e23b25a40a989751fec47e0','Independent warehouse catalog changed')
 r1=ROOT/'apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z'
 require(sha((r1/'model.json').read_bytes())=='7c0009a7af958af99f59622e46a2950ff892acf880e802df42e4a2f7c7581264','Accepted r1 immutable model changed')
 r1_frozen_hashes={'model.json': '7c0009a7af958af99f59622e46a2950ff892acf880e802df42e4a2f7c7581264', 'manifest.json': '95eadb09d7ff7d41359b2159fa4cf9dcde1871000a70d14c614ec645265ad92b', 'validation-report.json': '23939c9fa95aa6228969e6dc9921e733376568738cbb437f9f5e79cdceadc54e'}
 for filename,digest in r1_frozen_hashes.items():require(sha((r1/filename).read_bytes())==digest,'Accepted r1 snapshot bytes changed: '+filename)
 r1_manifest=json.loads((r1/'manifest.json').read_text())
 for item in r1_manifest['files']:
  data=(r1/item['path']).read_bytes();require(len(data)==item['bytes'] and sha(data)==item['sha256'],'Accepted r1 artifact digest/size changed')
 r2=ROOT/'apps/web/public/snapshots/isocost/fcf-isocost-warehouse-routes-2026-11-23-r2-osdk-2026-11-23T16-05-48-727Z'
 require(sha((r2/'model.json').read_bytes())=='125d9a9683c1b68c874bc71a94eeae2b86b84b4ab9d0805f9c408a02d733b6fd','Accepted r2 model digest changed')
 r2_receipt=json.loads((HERE.parent/'foundry-routing/releases/r2/receipt.json').read_text())
 for filename,digest in r2_receipt['files'].items():require(sha((r2/filename).read_bytes())==digest,'Accepted r2 snapshot bytes changed: '+filename)
 r2_model=json.loads((r2/'model.json').read_text())
 require(model['mainlandGeometry']==r2_model['mainlandGeometry'],'Accepted mainland reference geometry changed')
 r3_receipt=json.loads((HERE.parent/'foundry-road-grid/preserved-r3-receipt.json').read_text());r3=ROOT/'apps/web/public/snapshots/isocost'/r3_receipt['snapshotId']
 for filename,digest in r3_receipt['files'].items():require(sha((r3/filename).read_bytes())==digest,'Accepted r3 snapshot bytes changed: '+filename)
 old=json.loads((r3/'model.json').read_text());prior=old['sourceReleaseId']
 def old_identity(value):
  if isinstance(value,dict):return {k.replace(RELEASE_ID,prior):old_identity(v) for k,v in value.items()}
  if isinstance(value,list):return [old_identity(v) for v in value]
  if isinstance(value,str):return value.replace(RELEASE_ID,prior)
  return value
 for field in ['origins','gateways','destinations','warehouseCatalog']:
  require(old_identity(model[field])==old[field],'Frozen r3 source inputs changed: '+field)
 for field in ['oceanRoutes','roadRoutes']:
  require({r['id']:r for r in old_identity(model[field])}=={r['id']:r for r in old[field]},'Frozen r3 route inputs changed: '+field)
 require(old_identity(model['dense']['destinations'])==old['dense']['destinations'],'Frozen r3 named destination prices changed')
 require(model['mainlandGeometry']==old['mainlandGeometry'],'Frozen r3 mainland reference geometry changed')
 r4_receipt=json.loads((HERE/'preserved-r4-receipt.json').read_text());r4=ROOT/'apps/web/public/snapshots/isocost'/r4_receipt['snapshotId']
 for filename,digest in r4_receipt['files'].items():require(sha((r4/filename).read_bytes())==digest,'Accepted r4 snapshot bytes changed: '+filename)
 prior4=json.loads((r4/'model.json').read_text());old_release4=prior4['sourceReleaseId']
 def normalized4(v):
  if isinstance(v,dict):return {k.replace(RELEASE_ID,old_release4):normalized4(value) for k,value in v.items()}
  if isinstance(v,list):return [normalized4(value) for value in v]
  if isinstance(v,str):return v.replace(RELEASE_ID,old_release4)
  return v
 for field in ['origins','gateways','destinations','warehouseCatalog','mainlandGeometry']:require(normalized4(model[field])==prior4[field],'Frozen r4 source input changed: '+field)
 for field in ['roadRoutes','oceanRoutes']:require({r['id']:r for r in normalized4(model[field])}=={r['id']:r for r in prior4[field]},'Frozen r4 route source changed: '+field)
 require(normalized4(model['dense']['destinations'])==prior4['dense']['destinations'],'Frozen r4 named prices changed')
 require(model['grid']=={'width':400,'height':240,'bounds':[-125,24,-66,50],'projection':'mercator'},'Unapproved high-resolution output grid')
 matrix=json.loads((HERE/'source/matrix.json').read_text())
 for field in ['land','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters']:
  require(model['dense'][field]==matrix[field],'Exported road matrix source field differs: '+field)
 require(sha(canonical_json(matrix).encode())==model['roadGrid']['sourceMatrixSha256'],'Original frozen matrix digest differs')
 return {'r2ImmutableArtifactUnchanged':True,'r3NamedInputsAndMainlandGeometryUnchanged':True,'r4ImmutableArtifactUnchanged':True,'r4NamedInputsUnchanged':True,'gridCells':96000,'r3ImmutableArtifactUnchanged':True,'rawRoadMatrixExact':True,'r1ImmutableArtifactUnchanged':True,'status':'passed','checkedAt':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),'snapshotId':sid,'releaseId':RELEASE_ID,'sourcePayloadSha256':exp['sourcePayloadSha256'],'referenceSourcePayloadSha256':payload_digest(records),'numericOnlyHashReconstruction':reconstructed,'selectedSha256':sha(raw),'selectedBytes':len(raw),'counts':COUNTS,'exactMetadataRouteOriginAndWarehouseDifferences':0,'numeric':numeric,'independentWarehouseCatalogUnchanged':True,'selectedEqualsImmutable':True,'manifestHashesAndSizesVerified':True,'note':'Only computed inland floats may differ within1e-8; all source metadata, origin profiles, marine/road geometry and land flags compare exactly. Actual source text hash was verified during OSDK extraction; this audit reconstructs it from original JSON number types.'}
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path);args=p.parse_args()
 result=audit();body=json.dumps(result,indent=2)+'\n'
 if args.report:
  resolved=args.report.resolve();require((ROOT/'docs').resolve() in resolved.parents,'Receipts may only be written under app docs');resolved.parent.mkdir(parents=True,exist_ok=True);resolved.write_text(body)
 print(body)
