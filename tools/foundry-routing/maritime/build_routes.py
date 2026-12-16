"""Rebuild illustrative sea corridors. Requires searoute==1.6.0; no network calls.
Optional validation uses shapely/pyshp and an independently obtained Natural Earth
10m land archive at --land-zip. This is a visualization, never navigation guidance.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import searoute as sr

ROOT = Path(__file__).resolve().parent
RELEASE = 'fcf-isocost-warehouse-routes-2026-11-23-r2'
RETRIEVED = '2026-11-23T14:20:24Z'
RESTRICTIONS = ['northwest', 'suez', 'babalmandab', 'south_africa', 'chili']
REPO = 'https://github.com/genthalili/searoute-py'

def km(a, b):
    x1,y1,x2,y2=map(math.radians,[a[0],a[1],b[0],b[1]])
    h=math.sin((y2-y1)/2)**2+math.cos(y1)*math.cos(y2)*math.sin((x2-x1)/2)**2
    return 6371.0088*2*math.asin(min(1,math.sqrt(h)))

def norm(x):
    return (x+180)%360-180

def split_dateline(coords):
    parts=[[[norm(coords[0][0]),coords[0][1]]]]
    for original in coords[1:]:
        b=[norm(original[0]),original[1]];a=parts[-1][-1]
        dx=b[0]-a[0]
        if abs(dx)>180:
            ub=b[0]+(-360 if dx>180 else 360)
            edge=-180 if dx>180 else 180
            t=(edge-a[0])/(ub-a[0]);y=a[1]+t*(b[1]-a[1])
            parts[-1].append([edge,y]);parts.append([[-edge,y],b])
        else:parts[-1].append(b)
    if len(parts)==1:return dict(type='LineString',coordinates=parts[0])
    return dict(type='MultiLineString',coordinates=parts)

def segment_visits_box(a, b, bounds):
    """Closed line/rectangle intersection; used for corridor annotation only."""
    low, high = 0.0, 1.0
    for axis in (0, 1):
        delta = b[axis] - a[axis]
        if delta == 0:
            if not bounds[axis] <= a[axis] <= bounds[axis + 2]:
                return False
            continue
        enter = (bounds[axis] - a[axis]) / delta
        leave = (bounds[axis + 2] - a[axis]) / delta
        low = max(low, min(enter, leave))
        high = min(high, max(enter, leave))
        if low > high:
            return False
    return True

def hamburg_passage(geometry):
    """Derive the UK passage from the actual polyline, never its origin name."""
    parts = geometry['coordinates'] if geometry['type'] == 'MultiLineString' else [geometry['coordinates']]
    def visits(bounds):
        return any(segment_visits_box(a, b, bounds) for part in parts for a, b in zip(part, part[1:]))
    channel = visits([-6.0, 49.4, 2.1, 51.3])
    northern = visits([-6.5, 58.3, -1.8, 59.2])
    assert channel != northern, 'Hamburg corridor must unambiguously match one reviewed UK passage'
    return 'English Channel' if channel else 'North of Scotland'

def dedupe_adjacent(labels):
    # Retain a genuine later re-entry into an ocean; remove only duplicate joins.
    return [label for index, label in enumerate(labels) if index == 0 or label != labels[index - 1]]

def make_routes():
    ports=json.loads((ROOT/'ports.json').read_text());M=sr.setup_M()
    # Two stock generalized graph edges intersect offshore islands in Natural
    # Earth 10m land. Replace them with short explicitly authored water detours;
    # validation checks the complete resulting segment geometry, not endpoints.
    corrections = [
        ((126.643151,33.735423),(127.444583,34.104419),(127.35,33.95)),
        ((-120,30),(-117.491362,28.696433),(-118.5,28.8)),
    ]
    for a,b,via in corrections:
        assert M.has_edge(a,b), (a,b)
        M.remove_edge(a,b);M.add_edge(a,via);M.add_edge(via,b)
    # The stock Santos point is on/near the urban shoreline. Replace its access
    # with a published pilot-boarding point and a short offshore connection.
    M.add_edge((-46.336666667,-24.009166667),(-46.3,-24.3))
    # Published Newark Bay channel point connects inside the bay to the stock
    # southern bay/Kill Van Kull marine graph; no Manhattan centroid connector.
    M.add_edge((-74.13326,40.686410833),(-74.155483,40.6404))
    routes=[]
    for origin in ports['origins']:
        for gateway in ports['gateways']:
            a=[origin['longitude'],origin['latitude']];b=[gateway['longitude'],gateway['latitude']]
            f=sr.searoute(a,b,M=M,restrictions=RESTRICTIONS,return_passages=True,append_orig_dest=False,algorithm='dijkstra')
            coords=f['geometry']['coordinates'];assert coords and len(coords)>1
            geom=split_dateline(coords)
            got=[p.lower() for p in f['properties']['traversed_passages']]
            expected=(origin['sourceCode']=='CNSGH' and gateway['id'].endswith(('sav','ny'))) or (origin['sourceCode'] in ['DEHAM','BRSSZ'] and gateway['id'].endswith('la'))
            assert ('panama' in got)==expected,(origin['name'],gateway['name'],got)
            via=[]
            if origin['sourceCode']=='CNSGH':via+=['Yangtze estuary approach','Pacific Ocean']
            elif origin['sourceCode']=='DEHAM':via+=['Elbe','North Sea',hamburg_passage(geom),'North Atlantic']
            else:via+=['Santos estuary approach','South Atlantic']
            if expected:via+=['Panama Canal']
            if gateway['id'].endswith('la'):via+=['Pacific Ocean','Los Angeles / Long Beach outer harbor']
            else:via+=['North Atlantic','Savannah River sea approach' if gateway['id'].endswith('sav') else 'New York Harbor','Newark Bay'] if gateway['id'].endswith('ny') else ['North Atlantic','Savannah River sea approach']
            via=dedupe_adjacent(via)
            start=[norm(coords[0][0]),coords[0][1]];end=[norm(coords[-1][0]),coords[-1][1]]
            routes.append(dict(id=f"{RELEASE}:ocean:{origin['sourceCode']}:{gateway['id'].split('-')[-1]}",originId=origin['id'],gatewayId=gateway['id'],geometry=geom,distanceKm=round(sum(km(a,b) for a,b in zip(coords,coords[1:])),6),via=via,sourceUrl=REPO,retrievedAt=RETRIEVED,algorithm='Dijkstra on searoute marine graph; documented local port-access connectors and two coastline-checked island detours; Suez, Northwest Passage, Cape and Chile shortcuts excluded',algorithmVersion='searoute 1.6.0; fcf-maritime 1.0.0',networkSourceUrl='https://github.com/eurostat/searoute',license='Apache-2.0 (searoute-py); upstream Eurostat network attribution retained',licenseUrl=REPO+'/blob/main/LICENCE.txt',requestedStart=a,requestedEnd=b,snappedStart=start,snappedEnd=end,snapDistancesKm=[round(km(a,start),6),round(km(b,end),6)],note='Illustrative geographic corridor, not AIS, a carrier schedule, a navigational plan, or confirmation of current Flexport lane availability. Sea distance is descriptive and does not set assumed freight or transit time. Port positions are approximate water-side references; terminal road origins are separate. Savannah upstream river passage is intentionally omitted. Panama use assumes an eligible vessel and available transit; no capacity, draft or booking guarantee.'))
    return routes

def validate(routes, land_zip=None):
    assert len(routes)==9 and len({r['id'] for r in routes})==9
    report=dict(routeCount=9,antimeridianSafe=True,finiteCoordinates=True,hamburgPassageLabelsChecked=3,adjacentDuplicateLabelsAbsent=True,seaEndpointSnapMaxKm=max(max(r['snapDistancesKm']) for r in routes),routes=[])
    land=None
    if land_zip:
        import shapefile
        from shapely.geometry import shape
        from shapely.ops import unary_union
        import zipfile,tempfile
        with tempfile.TemporaryDirectory(prefix='fcf-land-') as d:
            with zipfile.ZipFile(land_zip) as z:z.extractall(d)
            land=unary_union([shape(s.__geo_interface__) for s in shapefile.Reader(str(Path(d)/'ne_10m_land.shp')).shapes()])
        report['landValidationSource']='Natural Earth 1:10m land 5.1.1; public domain; generalized coastline'
        report['landArchiveSha256']=hashlib.sha256(Path(land_zip).read_bytes()).hexdigest()
        from shapely.geometry import box
        exemptions=unary_union([box(9.2,53.5,10.0,53.9),box(-80.0,8.8,-79.4,9.4)])
        report['landExemptions']=[{'name':'Lower Elbe port/river corridor','bounds':[9.2,53.5,10.0,53.9],'reason':'Generalized marine-network river centerline and land polygons do not resolve all river banks/islands. This is illustrative access, not navigational detail.'},{'name':'Panama Canal corridor','bounds':[-80.0,8.8,-79.4,9.4],'reason':'Natural Earth land includes the canal and inland waters; a canal traversal is intentional.'}]
        report['outsideExemptionsLandIntersectionCount']=0
    for r in routes:
        parts=r['geometry']['coordinates'] if r['geometry']['type']=='MultiLineString' else [r['geometry']['coordinates']]
        for part in parts:
            assert all(math.isfinite(x) and -180<=x<=180 and math.isfinite(y) and -90<=y<=90 for x,y in part)
            assert all(abs(a[0]-b[0])<=180 for a,b in zip(part,part[1:]))
        item=dict(id=r['id'],distanceKm=r['distanceKm'],coordinateCount=sum(map(len,parts)),partCount=len(parts),snapDistancesKm=r['snapDistancesKm'])
        assert r['via'] == dedupe_adjacent(r['via']), 'Repeated adjacent corridor label'
        if ':ocean:DEHAM:' in r['id']:
            passage = hamburg_passage(r['geometry'])
            assert passage in r['via'], 'Hamburg passage label disagrees with geometry'
            other = 'North of Scotland' if passage == 'English Channel' else 'English Channel'
            assert other not in r['via'], 'Hamburg route falsely names the other UK passage'
            item['verifiedUkPassage'] = passage
        if land is not None:
            from shapely.geometry import LineString,mapping
            intersections=[]
            for part in parts:
                hit=LineString(part).intersection(land)
                if not hit.is_empty:intersections.append(mapping(hit))
            item['landIntersections']=intersections
            outside=[shape(x).difference(exemptions) for x in intersections]
            outside=[x for x in outside if not x.is_empty]
            item['outsideExemptionsLandIntersectionCount']=len(outside)
            report['outsideExemptionsLandIntersectionCount']+=len(outside)
            assert not outside, (r['id'], outside)
        flat=[p for part in parts for p in part]
        item['bounds']=[min(p[0] for p in flat),min(p[1] for p in flat),max(p[0] for p in flat),max(p[1] for p in flat)]
        report['routes'].append(item)
    return report

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--land-zip');args=parser.parse_args()
    routes=make_routes();report=validate(routes,args.land_zip)
    (ROOT/'routes.json').write_text(json.dumps(routes,indent=2,ensure_ascii=False,allow_nan=False)+'\n')
    (ROOT/'validation.json').write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k!='routes'}))
    for item in report['routes']:print(item['id'],item['distanceKm'],'km',len(item.get('landIntersections',[])),'land intersections')
