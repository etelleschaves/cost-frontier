"""Local validation fixtures only; never promotes a website artifact."""
import csv
import json
from pathlib import Path
from producer_routing_r3 import produce_routing,canonical_json
csv.field_size_limit(64 * 1024 * 1024)
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
def seed(path):
 with path.open(newline='') as f:rows=list(csv.DictReader(f))
 if len(rows)!=1:raise ValueError('Expected one seed row')
 return rows[0]['configJson']
with (ROOT/'tools/generated/foundry-upload/locations.csv').open(newline='') as f:locations=list(csv.DictReader(f))
output=produce_routing(seed(ROOT/'tools/foundry-isocost/seed.csv'),locations,seed(ROOT/'tools/foundry-warehouses/seed.csv'),seed(HERE/'seed-r3.csv'))
(HERE/'fixtures-r3').mkdir(exist_ok=True)
for key in ['records','control','validation','destination_options','origin_options']:
 (HERE/'fixtures-r3'/('reference-'+key+'.json')).write_text(canonical_json(output[key])+'\n')
print(json.dumps({'artifactKind':'local-reference-not-Foundry-export',**output['validation']},indent=2))
