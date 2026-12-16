"""Acquire 114 static, cached public OSRM driving references, at <=1 request/sec.
Full source responses remain in a private temporary cache, never a website asset.
Display geometry uses deterministic RDP at20 projected meters (EPSG:3857).
The provider distance and duration remain unchanged by display simplification.
"""
import gzip
import hashlib
import json
import math
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
CACHE=Path('/private/tmp/fcf-osrm-roads-r3-full')
RELEASE='fcf-isocost-warehouse-routes-2026-11-23-r3'
EXPECTED_UPSTREAM='fcf-isocost-warehouse-routes-2026-11-23-r2'
BASE='https://router.project-osrm.org/route/v1/driving/'
TOLERANCE=20.0
# If the independent country audit finds a foreign crossing, add reviewed US
# intermediate coordinates here and re-request the affected route. Never edit
# provider geometry or its distance to manufacture a US-only result.
US_VIA={}

def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)
def digest(value):return hashlib.sha256(canonical(value).encode()).hexdigest()
def mercator(p):
    return (6378137*math.radians(p[0]),6378137*math.log(math.tan(math.pi/4+math.radians(p[1])/2)))
def point_segment_squared(p,a,b):
    dx=b[0]-a[0];dy=b[1]-a[1];denom=dx*dx+dy*dy
    t=0 if denom==0 else max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/denom))
    return (p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2

def simplify(points):
    xy=[mercator(p) for p in points];keep={0,len(points)-1};stack=[(0,len(points)-1)]
    while stack:
        left,right=stack.pop();maximum=-1;winner=None
        for index in range(left+1,right):
            d=point_segment_squared(xy[index],xy[left],xy[right])
            if d>maximum:maximum=d;winner=index
        if maximum>TOLERANCE*TOLERANCE:
            keep.add(winner);stack.extend([(left,winner),(winner,right)])
    indices=sorted(keep);max_deviation=0
    for left,right in zip(indices,indices[1:]):
        for index in range(left,right+1):max_deviation=max(max_deviation,math.sqrt(point_segment_squared(xy[index],xy[left],xy[right])))
    assert max_deviation<=TOLERANCE+1e-7
    return [points[i] for i in indices],max_deviation

def load_response(pair,url):
    token=hashlib.sha256(url.encode()).hexdigest()[:16]
    rawpath=CACHE/(pair+'-'+token+'.response.json.gz');metapath=CACHE/(pair+'-'+token+'.receipt.json')
    if rawpath.exists() and metapath.exists():
        raw=gzip.decompress(rawpath.read_bytes());receipt=json.loads(metapath.read_text())
        assert receipt['sourceUrl']==url and hashlib.sha256(raw).hexdigest()==receipt['sourceResponseSha256']
    else:
        time.sleep(1.1)
        raw=subprocess.check_output(['curl','--fail','--silent','--show-error','--max-time','90','-A','CostFrontierInterviewDemo/1.0 (noncommercial static research snapshot)','-H','Accept: application/json',url])
        body=json.loads(raw);assert body.get('code')=='Ok',body
        receipt={'sourceUrl':url,'retrievedAt':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),'sourceResponseSha256':hashlib.sha256(raw).hexdigest(),'sourceResponseBytes':len(raw),'rawResponseCache':str(rawpath)}
        rawpath.write_bytes(gzip.compress(raw,compresslevel=9,mtime=0));metapath.write_text(canonical(receipt)+'\n')
    return json.loads(raw),receipt

def main():
    CACHE.mkdir(parents=True,exist_ok=True)
    sourcepath=ROOT/'apps/web/public/maps/isocost-grid.json';sourcebytes=sourcepath.read_bytes();model=json.loads(sourcebytes)
    assert model['sourceReleaseId']==EXPECTED_UPSTREAM and model['version']=='isocost-4.0.0'
    destinations=model['destinations'];gateways=model['gateways'];assert len(destinations)==38 and len(gateways)==3
    (HERE/'input-receipt.json').write_text(canonical({'sourceSnapshotId':model['sourceSnapshotId'],'sourceReleaseId':model['sourceReleaseId'],'selectedSourceArtifactSha256':hashlib.sha256(sourcebytes).hexdigest(),'destinationIds':[d['id'] for d in destinations],'gatewayRoadAccess':{g['id']:g['roadAccess'] for g in gateways}})+'\n')
    routes=[];receipts=[]
    for gateway in gateways:
        suffix=gateway['id'].rsplit('-',1)[1];start=gateway['roadAccess']
        for d in destinations:
            warehouse=d.get('kind')=='warehouse';kind='warehouse' if warehouse else 'city';facility=d.get('facilityId') if warehouse else None
            label=facility if warehouse else d['id'].split(':')[-1];pair=suffix+'-'+kind+'-'+label
            destination_id=RELEASE+':warehouse:'+facility if warehouse else d['id']
            identifier=RELEASE+':road:'+('' if warehouse else 'city:')+label+':'+suffix
            end=[d['longitude'],d['latitude']];requested=[start]+US_VIA.get(pair,[])+[end]
            url=BASE+';'.join(','.join(str(v) for v in p) for p in requested)+'?overview=full&geometries=geojson&steps=false&alternatives=false&generate_hints=false'
            body,receipt=load_response(pair,url);assert len(body['routes'])==1
            source=body['routes'][0];waypoints=body['waypoints'];full=source['geometry'];assert full['type']=='LineString' and len(full['coordinates'])>=2
            assert all(len(p)==2 and all(math.isfinite(v) for v in p) and -180<=p[0]<=180 and -90<=p[1]<=90 for p in full['coordinates'])
            assert all(abs(a[0]-b[0])<=180 for a,b in zip(full['coordinates'],full['coordinates'][1:]))
            assert all(math.isfinite(source[k]) and source[k]>0 for k in ['distance','duration'])
            assert all(w['distance']<2000 for w in waypoints),pair
            assert full['coordinates'][0]==waypoints[0]['location'] and full['coordinates'][-1]==waypoints[-1]['location']
            coords,deviation=simplify(full['coordinates'])
            detail={'sourceOverview':'full','displaySimplification':'RDP','toleranceMeters':20,'projection':'EPSG:3857','sourceVertexCount':len(full['coordinates']),'displayVertexCount':len(coords),'sourceGeometrySha256':digest(full),'sourceResponseSha256':receipt['sourceResponseSha256'],'maxDeviationMeters':round(deviation,9)}
            output={'id':identifier,'gatewayId':gateway['id'],'destinationId':destination_id,'destinationKind':kind,'facilityId':facility,'geometry':{'type':'LineString','coordinates':coords},'distanceMeters':source['distance'],'durationSeconds':source['duration'],'sourceUrl':url,'retrievedAt':receipt['retrievedAt'],'profile':'driving','requestedStart':start,'requestedEnd':end,'snappedStart':waypoints[0]['location'],'snappedEnd':waypoints[-1]['location'],'snapDistancesMeters':[waypoints[0]['distance'],waypoints[-1]['distance']],'endpointPrecision':d.get('locationPrecision','metro'),'geometryDetail':detail,'dataVersion':body.get('data_version'),'note':'OSRM/OpenStreetMap general driving-network route to the published city or warehouse reference point. Source overview=full; display line uses RDP20m in EPSG:3857, a conservative ground-error bound. Provider distance is unchanged by display simplification. Not HGV-approved routing, terminal gate instructions, a surveyed building entrance or a current commercial quote. Metro references locate an area, not a building. Inland price uses provider road miles; modeled days use miles/480, not OSRM driving duration.'}
            routes.append(output);receipts.append({'id':identifier,'sourceUrl':url,'retrievedAt':receipt['retrievedAt'],'sourceResponseSha256':receipt['sourceResponseSha256'],'sourceResponseBytes':receipt['sourceResponseBytes'],'rawResponseCache':receipt['rawResponseCache'],'sourceGeometrySha256':detail['sourceGeometrySha256'],'sourceVertexCount':detail['sourceVertexCount'],'displayVertexCount':detail['displayVertexCount'],'maxDeviationMeters':detail['maxDeviationMeters'],'snapDistancesMeters':output['snapDistancesMeters'],'bounds':[min(p[0] for p in coords),min(p[1] for p in coords),max(p[0] for p in coords),max(p[1] for p in coords)],'intermediateRequestedCoordinates':requested[1:-1]})
            print(f'{len(routes)}/114 {pair}: {source["distance"]/1609.344:.1f}mi; {len(full["coordinates"])}→{len(coords)} vertices; {deviation:.2f}m max projected deviation',flush=True)
    assert len(routes)==len({r['id'] for r in routes})==114
    assert len({(r['destinationId'],r['gatewayId']) for r in routes})==114
    assert sum(r['destinationKind']=='city' for r in routes)==72
    (HERE/'routes.json').write_text(canonical(routes)+'\n')
    audit={'status':'geometry-passed-country-audit-pending','releaseId':RELEASE,'count':114,'cityRoutes':72,'warehouseRoutes':42,'sourceOverview':'full','displaySimplification':'RDP EPSG:3857 20m','fullSourceVertexCount':sum(r['geometryDetail']['sourceVertexCount'] for r in routes),'displayVertexCount':sum(r['geometryDetail']['displayVertexCount'] for r in routes),'sourceResponseBytes':sum(r['sourceResponseBytes'] for r in receipts),'maxDeviationMeters':max(r['geometryDetail']['maxDeviationMeters'] for r in routes),'maxEndpointSnapMeters':max(max(r['snapDistancesMeters']) for r in routes),'attribution':'© OpenStreetMap contributors, ODbL; routing by OSRM','licenseUrl':'https://www.openstreetmap.org/copyright','apiDocumentation':'https://project-osrm.org/docs/v5.24.0/api/#route-service','usagePolicy':'https://routing.openstreetmap.de/about.html','sourceRouteSha256':hashlib.sha256((HERE/'routes.json').read_bytes()).hexdigest(),'receipts':receipts}
    (HERE/'validation.json').write_text(json.dumps(audit,indent=2)+'\n');print('WROTE',HERE/'routes.json',flush=True)

if __name__=='__main__':main()
