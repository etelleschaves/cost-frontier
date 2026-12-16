"""Independent full-source and display geometry audit against public country data.
Run after acquisition; reads raw responses without making network calls.
"""
import gzip,hashlib,json,math,tempfile,zipfile
from pathlib import Path
import shapefile
import numpy as np
from shapely.geometry import shape,LineString,box,mapping
from shapely.ops import transform,unary_union

HERE=Path(__file__).resolve().parent
CACHE=Path('/private/tmp/fcf-osrm-roads-r3-full')
ARCHIVE=Path('/private/tmp/ne_10m_admin_0_countries.zip')
def project(x,y,z=None):
    return (6378137*np.radians(x),6378137*np.log(np.tan(np.pi/4+np.radians(y)/2)))
def countries():
    found={}
    with tempfile.TemporaryDirectory(prefix='fcf-countries-') as tmp:
        with zipfile.ZipFile(ARCHIVE) as archive:archive.extractall(tmp)
        reader=shapefile.Reader(str(Path(tmp)/'ne_10m_admin_0_countries.shp'))
        for row in reader.iterShapeRecords():
            name=row.record.as_dict()['ADMIN']
            if name in ['Canada','Mexico','United States of America']:
                found[name]=transform(project,shape(row.shape.__geo_interface__).intersection(box(-126,24,-66,51)))
    assert len(found)==3
    return found

def census_us():
    archive=Path('/private/tmp/cb_2025_us_state_500k.zip')
    with tempfile.TemporaryDirectory(prefix='fcf-us-boundary-') as tmp:
        with zipfile.ZipFile(archive) as z:z.extractall(tmp)
        reader=shapefile.Reader(str(Path(tmp)/'cb_2025_us_state_500k.shp'))
        areas=[shape(row.shape.__geo_interface__) for row in reader.iterShapeRecords() if row.record.as_dict()['STUSPS'] not in ['AK','HI','AS','GU','MP','PR','VI']]
        return transform(project,unary_union(areas)),hashlib.sha256(archive.read_bytes()).hexdigest()

def main():
    areas=countries();us,us_hash=census_us();rows=[];issues=[];resolved=[]
    paths=list(CACHE.glob('*.receipt.json'))
    for path in paths:
        receipt=json.loads(path.read_text());raw=gzip.decompress(Path(receipt['rawResponseCache']).read_bytes())
        assert hashlib.sha256(raw).hexdigest()==receipt['sourceResponseSha256']
        body=json.loads(raw);geometry=body['routes'][0]['geometry'];line=transform(project,shape(geometry))
        crossings=[]
        for name in ['Canada','Mexico']:
            hit=line.intersection(areas[name]);core=line.intersection(areas[name].buffer(-200))
            if not hit.is_empty and hit.length>0:
                outside_us=hit.difference(us)
                crossings.append({'country':name,'intersectionProjectedMeters':round(hit.length,3),'beyond200mNaturalEarthBoundaryProjectedMeters':round(core.length,3),'outsideAuthoritativeCensusUSProjectedMeters':round(outside_us.length,6),'coveredByCensusUS':outside_us.is_empty,'classification':'generalized-country-boundary-error' if outside_us.is_empty else 'unresolved-review-required'})
        row={'sourceUrl':receipt['sourceUrl'],'sourceResponseSha256':receipt['sourceResponseSha256'],'fullVertexCount':len(geometry['coordinates']),'crossings':crossings}
        rows.append(row)
        if crossings:
            if any(not x['coveredByCensusUS'] for x in crossings):issues.append(row)
            else:resolved.append(row)
            print(path.name, crossings,flush=True)
    display_issues=[]
    displays=json.loads((HERE/'routes.json').read_text()) if (HERE/'routes.json').exists() else []
    for route in displays:
        line=transform(project,shape(route['geometry']))
        for name in ['Canada','Mexico']:
            hit=line.intersection(areas[name])
            if not hit.is_empty and not hit.difference(us).is_empty:
                display_issues.append({'id':route['id'],'country':name,'outsideCensusUSProjectedMeters':hit.difference(us).length})
    report={'status':'passed' if not issues and not display_issues and len(paths)==114 and len(displays)==114 else 'review-required','source':'Natural Earth admin0countries1:10m5.1.1','sourceUrl':'https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/','license':'public-domain','archiveSha256':hashlib.sha256(ARCHIVE.read_bytes()).hexdigest(),'auditedResponseCount':len(paths),'auditedDisplayCount':len(displays),'unresolvedDisplayForeignCrossingCount':len(display_issues),'displayIssues':display_issues,'unresolvedForeignCrossingCount':len(issues),'generalizedBoundaryFalsePositiveRouteCount':len(resolved),'authoritativeUSBoundarySource':'https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html','authoritativeUSBoundaryFile':'https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_500k.zip','authoritativeUSBoundarySha256':us_hash,'method':'Full provider polylines intersected with Natural Earth Canada/Mexico polygons in EPSG:3857. Every candidate is cross-checked against the union of 2025U.S.Census500kcontiguous-state boundaries. A candidate is resolved only if its entire geometry is covered by the CensusUS polygon, with zero buffer tolerance; otherwise it remains unresolved. No geometry is clipped or modified.','issues':issues,'resolvedGeneralizedBoundaryCases':resolved,'routes':rows}
    (HERE/'country-audit.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k not in ['issues','routes','resolvedGeneralizedBoundaryCases']}),flush=True)
if __name__=='__main__':main()
