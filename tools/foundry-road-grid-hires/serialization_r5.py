"""Pure exact row/schema adapter used by the Foundry Spark wrapper and local tests."""
from datetime import date
import json,math
try:
 from .producer_r5 import RELEASE_ID,canonical_json,require
except ImportError:
 from producer_r5 import RELEASE_ID,canonical_json,require
# (column, Spark primitive, nullable); explicit types prevent all-null inference.
def fields(names,kind='string',nullable=False):return [(name,kind,nullable) for name in names.split()]
SCHEMAS={
 'cells':fields('id releaseId')+fields('cellIndex row column','long')+fields('longitude latitude','double')+fields('land','boolean'),
 'inland_options':fields('id releaseId gatewayId distanceMethod status')+fields('cellIndex','long')+fields('distanceMeters inlandFreight inlandDays inlandMiles','double',True),
 'destination_options':fields('id releaseId destinationId gatewayId distanceMethod')+fields('inlandFreight inlandDays inlandMiles','double'),
 'origin_options':fields('id releaseId originId gatewayId')+fields('baseFreight baseTransitDays','double'),
 'records':fields('id releaseId entityType entityId payloadJson'),
 'control':fields('id releaseId status countsJson sourceRevision sourcePayloadSha256 note')+fields('sourceAsOfDate','date'),
 'validation':fields('releaseId status validationJson'),
 'ocean_routes':fields('id releaseId originId gatewayId sourceUrl retrievedAt note algorithm algorithmVersion networkSourceUrl license licenseUrl')+fields('distanceKm','double')+fields('viaJson geometryJson requestedStartJson requestedEndJson snappedStartJson snappedEndJson snapDistancesKmJson'),
 'road_routes':fields('id releaseId gatewayId destinationId destinationKind sourceUrl retrievedAt profile endpointPrecision note')+fields('facilityId dataVersion','string',True)+fields('distanceMeters durationSeconds','double')+fields('geometryJson geometryDetailJson requestedStartJson requestedEndJson snappedStartJson snappedEndJson snapDistancesMetersJson'),
}
def coerce_row(row,schema):
 require(set(row)=={name for name,_,_ in schema}, 'Normalized output columns differ from declared schema')
 out={}
 for name,kind,nullable in schema:
  value=row[name]
  if value is None:
   require(nullable,'Null in non-nullable '+name);out[name]=None;continue
  if kind=='double':
   require(type(value) in [int,float] and math.isfinite(value),'Invalid Double '+name);value=float(value)
  elif kind=='long':require(type(value) is int,'Invalid Long '+name)
  elif kind=='boolean':require(type(value) is bool,'Invalid Boolean '+name)
  elif kind=='date':
   if isinstance(value,str):value=date.fromisoformat(value)
   require(type(value) is date,'Invalid Date '+name)
  else:require(isinstance(value,str),'Invalid String '+name)
  out[name]=value
 return out

def output_rows(output):
 require(set(output)==set(SCHEMAS),'Producer output keys differ from nine-output contract')
 results={}
 for name,schema in SCHEMAS.items():
  if name=='control':rows=[output[name]]
  elif name=='validation':rows=[{'releaseId':RELEASE_ID,'status':output[name]['status'],'validationJson':canonical_json(output[name])}]
  elif name in ['ocean_routes','road_routes']:
   rows=[]
   arrays=['geometry','requestedStart','requestedEnd','snappedStart','snappedEnd']+(['via','snapDistancesKm'] if name=='ocean_routes' else ['geometryDetail','snapDistancesMeters'])
   for source in output[name]:
    row={k:v for k,v in source.items() if k not in arrays};row['releaseId']=RELEASE_ID
    for key in arrays:row[key+'Json']=canonical_json(source[key])
    rows.append(row)
  else:rows=output[name]
  results[name]=[coerce_row(row,schema) for row in rows]
 # Ensure normalized serialized route views round-trip every original source field.
 for name in ['ocean_routes','road_routes']:
  for actual,expected in zip(results[name],output[name]):
   restored={k.removesuffix('Json') if k.endswith('Json') else k:json.loads(v) if k.endswith('Json') else v for k,v in actual.items() if k!='releaseId'}
   require(restored==expected,'Serialized route facts do not round-trip exactly')
 # Source payload strings must not be reserialized by the adapter.
 require(all(a['payloadJson']==b['payloadJson'] for a,b in zip(results['records'],output['records'])),'Transport text altered during normalization')
 return results
