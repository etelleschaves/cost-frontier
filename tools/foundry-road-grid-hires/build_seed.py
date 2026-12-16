"""Prepare two explicit input containers; never calculate or publish a map artifact."""
import csv,hashlib,json
from pathlib import Path
from producer_r5 import RELEASE_ID,VERSION,canonical_json
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
PRIOR='fcf-isocost-road-grid-2026-11-23-r1'
def rekey(value):
 if isinstance(value,dict):return {k:rekey(v) for k,v in value.items()}
 if isinstance(value,list):return [rekey(v) for v in value]
 if isinstance(value,str):return value.replace(PRIOR,RELEASE_ID)
 return value
def write_seed(name,config,suffix):
 text=canonical_json(config)
 row={'id':RELEASE_ID+':'+suffix,'releaseId':RELEASE_ID,'configJson':text}
 (HERE/(name+'.json')).write_text(text+'\n')
 with (HERE/(name+'.csv')).open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=list(row));w.writeheader();w.writerow(row)
 # A typed container avoids large-CSV inference losing columns in Foundry.
 import pyarrow as pa
 import pyarrow.parquet as pq
 schema=pa.schema([(k,pa.string()) for k in row])
 pq.write_table(pa.Table.from_pylist([row],schema=schema),HERE/(name+'.parquet'))
 assert pq.read_table(HERE/(name+'.parquet')).to_pylist()==[row]
 return {'configJsonBytes':len(text.encode()),'configJsonSha256':hashlib.sha256(text.encode()).hexdigest(),'files':{ext:{'bytes':(HERE/(name+'.'+ext)).stat().st_size,'sha256':hashlib.sha256((HERE/(name+'.'+ext)).read_bytes()).hexdigest()} for ext in ['json','csv','parquet']}}
if __name__=='__main__':
 routing=rekey(json.loads((ROOT/'tools/foundry-road-grid/road-grid-routing-seed.json').read_text()))
 routing.update(releaseId=RELEASE_ID,version=VERSION)
 matrix=json.loads((HERE/'source/matrix.json').read_text())
 receipt={'artifactKind':'public-reference-inputs-not-Foundry-export','releaseId':RELEASE_ID,'routing':write_seed('road-grid-hires-routing-seed',routing,'routing-seed'),'matrix':write_seed('road-grid-hires-matrix-seed',matrix,'road-grid-source')}
 (HERE/'seed-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
 print(json.dumps(receipt,indent=2))
