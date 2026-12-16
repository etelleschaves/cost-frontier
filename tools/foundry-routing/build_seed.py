"""Freeze approved public geometry inputs; does not compute or publish price options."""
import csv
import hashlib
import json
from pathlib import Path
from producer_routing_r2 import RELEASE_ID, VERSION, canonical_json
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
def read(path):return json.loads(path.read_text())
ports=read(HERE/'maritime/ports.json')
ocean=read(HERE/'maritime/routes.json')
roads=read(HERE/'roads/routes.json')
# Reuse unchanged acquired road facts; only transport identities belong to r2.
for route in roads:
 route['id']=RELEASE_ID+':road:'+route['facilityId']+':'+route['gatewayId'].rsplit('-',1)[1]
 route['destinationId']=RELEASE_ID+':warehouse:'+route['facilityId']
warehouse=read(ROOT/'tools/foundry-warehouses/catalog.json')
selected_path=ROOT/'apps/web/public/maps/warehouses.json'
selected=read(selected_path)
require_fields=['schemaVersion','releaseId','asOfDate','retrievedAt','scopeNote','sources','facilities']
if any(selected[k]!=warehouse[k] for k in require_fields):raise ValueError('Selected actual warehouse snapshot differs from frozen source catalog')
if selected['provenance']!='foundry-osdk-export':raise ValueError('Warehouse upstream must be an actual OSDK export')
seed={
 'releaseId':RELEASE_ID,'version':VERSION,'gateways':ports['gateways'],'origins':ports['origins'],
 'originCatalog':{'sourceUrl':ports['origins'][0]['sourceUrl'],'scope':'Three user-selected illustrative port origins: Shanghai, Hamburg and Santos. Public port references do not imply confirmed Flexport service or carrier capacity. Each origin retains its own source URL.','retrievedAt':ports['retrievedAt'],'excludedLclOnlyCount':0},
 'warehouseCatalog':{'releaseId':warehouse['releaseId'],'snapshotId':selected['snapshotId'],'sourcePayloadSha256':selected['export']['sourcePayloadSha256'],'selectedSha256':hashlib.sha256(selected_path.read_bytes()).hexdigest(),'seedPayloadSha256':hashlib.sha256(canonical_json(warehouse).encode()).hexdigest(),'asOfDate':warehouse['asOfDate'],'retrievedAt':warehouse['retrievedAt'],'scopeNote':warehouse['scopeNote']},
 'oceanRoutes':ocean,'roadRoutes':roads,
}
(HERE/'seed.json').write_text(canonical_json(seed)+'\n')
with (HERE/'seed.csv').open('w',newline='') as out:
 w=csv.DictWriter(out,fieldnames=['id','releaseId','configJson']);w.writeheader();w.writerow({'id':RELEASE_ID+':seed','releaseId':RELEASE_ID,'configJson':canonical_json(seed)})
print(json.dumps({'artifactKind':'approved-public-input-seed-not-Foundry-export','releaseId':RELEASE_ID,'seedSha256':hashlib.sha256((HERE/'seed.csv').read_bytes()).hexdigest(),'oceanRoutes':len(ocean),'roadRoutes':len(roads)},indent=2))
