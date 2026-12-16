"""Pure stdlib road-grid Foundry transform. Five declared inputs; no network/file I/O."""
import copy
import hashlib
import importlib.util
import json
import math
from collections import Counter
from datetime import datetime
from pathlib import Path
try:
    from .producer import canonical_json, payload_digest, great_circle_miles, on_land
except ImportError:
    try:
        from producer import canonical_json, payload_digest, great_circle_miles, on_land
    except ModuleNotFoundError:
        spec = importlib.util.spec_from_file_location('fcf_geo_reference', Path(__file__).resolve().parent.parent / 'foundry-isocost/producer.py')
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        canonical_json, payload_digest, great_circle_miles, on_land = mod.canonical_json, mod.payload_digest, mod.great_circle_miles, mod.on_land

RELEASE_ID = 'fcf-isocost-road-grid-2026-11-23-r2'
VERSION = 'isocost-4.3.0'
COUNTS = {'isocostModel': 1, 'isocostGridChunk': 240, 'isocostDestination': 38, 'isocostOrigin': 3, 'isocostOceanRoute': 9, 'isocostRoadRoute': 114}
WIDTH, HEIGHT = 400, 240
CELLS, OPTION_COUNT = WIDTH * HEIGHT, WIDTH * HEIGHT * 3
GRID = {'width':WIDTH,'height':HEIGHT,'bounds':[-125,24,-66,50],'projection':'mercator'}
CODES = ['CNSGH', 'DEHAM', 'BRSSZ']
GATEWAYS = ['fcf-2026-11-22-r1:gateway-' + code for code in ['la', 'sav', 'ny']]
PROFILE = {'CNSGH': ([3000, 3200, 3450], [24, 35, 33]), 'DEHAM': ([4100, 2700, 2550], [29, 16, 13]), 'BRSSZ': ([3900, 2800, 2950], [25, 17, 19])}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def finite(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0

def point(value):
    return isinstance(value, list) and len(value) == 2 and all(isinstance(v, (int,float)) and not isinstance(v,bool) and math.isfinite(v) for v in value) and abs(value[0]) <= 180 and abs(value[1]) <= 90

def near(a, b):
    return all(abs(x-y) < 1e-6 for x,y in zip(a,b))

def validate_route(route, ocean, origins, gateways, destinations):
    shared = {'id','gatewayId','sourceUrl','retrievedAt','note','requestedStart','requestedEnd','snappedStart','snappedEnd','geometry'}
    extra = {'originId','distanceKm','via','algorithm','algorithmVersion','networkSourceUrl','license','licenseUrl','snapDistancesKm'} if ocean else {'destinationId','destinationKind','facilityId','distanceMeters','durationSeconds','profile','snapDistancesMeters','endpointPrecision','dataVersion','geometryDetail'}
    require(set(route) == shared | extra, 'Route fields differ from approved contract')
    for key in ['sourceUrl'] + (['networkSourceUrl','licenseUrl'] if ocean else []):
        require(isinstance(route[key],str) and route[key].startswith('https://') and '@' not in route[key].split('/')[2], 'Missing public route source')
    require(route['note'] and route['retrievedAt'].endswith('Z'), 'Missing route notes/retrieval date')
    for key in ['requestedStart','requestedEnd','snappedStart','snappedEnd']:
        require(point(route[key]), 'Invalid route endpoint')
    geometry = route['geometry']
    require(geometry['type'] in (['LineString','MultiLineString'] if ocean else ['LineString']), 'Invalid route geometry type')
    lines = [geometry['coordinates']] if geometry['type'] == 'LineString' else geometry['coordinates']
    require(lines and all(len(line) >= 2 for line in lines), 'Empty route segment')
    for line in lines:
        require(all(point(p) for p in line), 'Nonfinite route coordinates')
        require(all(abs(b[0]-a[0]) <= 180 for a,b in zip(line,line[1:])), 'Antimeridian route not split')
    require(near(lines[0][0],route['snappedStart']) and near(lines[-1][-1],route['snappedEnd']), 'Geometry/snapped endpoints disagree')
    require(route['gatewayId'] in gateways, 'Unknown gateway')
    gateway = gateways[route['gatewayId']]
    suffix = route['gatewayId'].split('-')[-1]
    snaps = route['snapDistancesKm' if ocean else 'snapDistancesMeters']
    require(len(snaps) == 2 and all(finite(v) for v in snaps), 'Invalid snap distances')
    if ocean:
        require(route['originId'] in origins and finite(route['distanceKm']) and route['distanceKm'] > 0, 'Invalid ocean identity/distance')
        origin = origins[route['originId']]
        require(route['id'] == RELEASE_ID + ':ocean:' + origin['sourceCode'] + ':' + suffix, 'Ocean route ID mismatch')
        require(near(route['requestedStart'],[origin['longitude'],origin['latitude']]) and near(route['requestedEnd'],[gateway['longitude'],gateway['latitude']]), 'Sea route differs from source port references')
        require(isinstance(route['via'],list) and all(isinstance(v,str) and v for v in route['via']), 'Invalid sea corridor metadata')
        require(all(route[key] for key in ['algorithm','algorithmVersion','license']), 'Missing marine method metadata')
    else:
        require(route['destinationId'] in destinations, 'Unknown road destination')
        d = destinations[route['destinationId']]
        require(d['kind'] in ['city','warehouse'] and route['destinationKind'] == d['kind'] and route['facilityId'] == d.get('facilityId') and route['endpointPrecision'] == d['locationPrecision'], 'Road destination provenance mismatch')
        road_key = 'city:' + d['id'].split(':')[-1] if d['kind'] == 'city' else d['facilityId']
        require(route['id'] == RELEASE_ID + ':road:' + road_key + ':' + suffix and near(route['requestedEnd'],[d['longitude'],d['latitude']]), 'Road destination identity/coordinate mismatch')
        require(near(route['requestedStart'],gateway['roadAccess']), 'Road start differs from port road-access reference')
        require(all(value <= 2000 for value in route['snapDistancesMeters']), 'Road snap exceeds2000metre acceptance bound')
        detail=route['geometryDetail']
        require(set(detail)=={'sourceOverview','displaySimplification','toleranceMeters','projection','sourceVertexCount','displayVertexCount','sourceGeometrySha256','sourceResponseSha256','maxDeviationMeters'}, 'Unexpected road geometry detail fields')
        require(detail['sourceOverview']=='full' and detail['displaySimplification']=='RDP' and detail['toleranceMeters']==20 and detail['projection']=='EPSG:3857', 'Road geometry method differs from frozen full-source RDP20m')
        require(type(detail['sourceVertexCount']) is int and type(detail['displayVertexCount']) is int and detail['sourceVertexCount'] >= detail['displayVertexCount'] >= 2 and detail['displayVertexCount']==len(geometry['coordinates']), 'Road vertex counts inconsistent')
        require(finite(detail['maxDeviationMeters']) and detail['maxDeviationMeters'] <= 20.000001, 'Road geometry exceeds declared simplification tolerance')
        require(all(isinstance(detail[k],str) and len(detail[k])==64 and all(c in '0123456789abcdef' for c in detail[k]) for k in ['sourceGeometrySha256','sourceResponseSha256']), 'Missing original road source hashes')
        require(route['dataVersion'] is None or isinstance(route['dataVersion'],str) and route['dataVersion'].strip(), 'Invalid optional OSRM data version')
        require(route['profile'] == 'driving' and finite(route['distanceMeters']) and route['distanceMeters'] > 0 and finite(route['durationSeconds']), 'Invalid road profile/distance')


STATUSES = {'routed','no-route','snap-too-far','offshore'}

def validate_road_grid(matrix, config, gateways):
    keys={'schemaVersion','grid','gatewayIds','gatewayRoadAccess','land','distanceMeters','durationSeconds','status','snappedDestinations','snapDistancesMeters','source'}
    require(isinstance(matrix,dict) and set(matrix)==keys, 'Road matrix fields differ from approved contract')
    require(matrix['schemaVersion']=='road-grid-source-1' and matrix['grid']==GRID, 'Road matrix version/grid mismatch')
    require(matrix['gatewayIds']==GATEWAYS and matrix['gatewayRoadAccess']==[g['roadAccess'] for g in gateways], 'Road matrix gateway references/order mismatch')
    for key in ['land','snappedDestinations','snapDistancesMeters']:
        require(isinstance(matrix[key],list) and len(matrix[key])==CELLS, 'Incomplete road matrix '+key)
    require(all(type(v) is bool for v in matrix['land']) and any(matrix['land']) and not all(matrix['land']), 'Invalid road matrix land mask')
    for key in ['distanceMeters','durationSeconds','status']:
        require(isinstance(matrix[key],list) and len(matrix[key])==3 and all(isinstance(v,list) and len(v)==CELLS for v in matrix[key]), 'Incomplete road matrix '+key)
    source=matrix['source']
    require(isinstance(source,dict) and set(source)=={'serviceUrl','profile','retrievedAt','completedAt','maxSnapDistanceMeters','dataVersions','requestCount','sourceResponseDigestSha256','note'}, 'Road matrix source fields differ')
    require(source['serviceUrl']=='https://router.project-osrm.org/table/v1/driving/' and source['profile']=='driving' and source['maxSnapDistanceMeters']==2000, 'Unapproved road matrix source/method/snap bound')
    require(all(isinstance(source[k],str) and source[k].endswith('Z') for k in ['retrievedAt','completedAt']), 'Missing matrix acquisition interval')
    try:
        started,completed=[datetime.fromisoformat(source[k].replace('Z','+00:00')) for k in ['retrievedAt','completedAt']]
    except ValueError:
        raise ValueError('Invalid matrix acquisition timestamp')
    require(started<=completed, 'Matrix acquisition interval is reversed')
    require(type(source['requestCount']) is int and source['requestCount']>0 and isinstance(source['note'],str) and source['note'].strip(), 'Incomplete matrix request receipt')
    require(isinstance(source['dataVersions'],list) and len(source['dataVersions'])>0 and all(v is None or isinstance(v,str) and v.strip() for v in source['dataVersions']), 'Matrix data versions absent')
    require(isinstance(source['sourceResponseDigestSha256'],str) and len(source['sourceResponseDigestSha256'])==64 and all(c in '0123456789abcdef' for c in source['sourceResponseDigestSha256']), 'Matrix response digest absent')
    counts=Counter()
    for i,land in enumerate(matrix['land']):
        snapped,snap=matrix['snappedDestinations'][i],matrix['snapDistancesMeters'][i]
        if land:
            require(point(snapped) and finite(snap), 'Land cell lacks resolved snap evidence')
        else:
            require(snapped is None and snap is None, 'Offshore cell must not carry invented snap evidence')
        for g in range(3):
            status,metres,seconds=[matrix[key][g][i] for key in ['status','distanceMeters','durationSeconds']]
            require(status in STATUSES, 'Unresolved or invalid road acquisition status')
            counts[status]+=1
            if not land:require(status=='offshore', 'Offshore status mismatch')
            elif snap>2000:require(status=='snap-too-far', 'Excessive snap must remain unavailable')
            else:require(status in ['routed','no-route'], 'Accepted land snap has wrong status')
            if status=='routed':require(finite(metres) and finite(seconds), 'Routed matrix values must be finite and nonnegative')
            else:require(metres is None and seconds is None, 'Unavailable road values must remain null')
    require(counts['routed']>0 and all('routed' in row for row in matrix['status']), 'Road matrix contains no routes for a gateway')
    return {**copy.deepcopy(source),'schemaVersion':'road-grid-source-1','sourceMatrixSha256':hashlib.sha256(canonical_json(matrix).encode()).hexdigest(),'gridCellLocation':'mercator-center','statusCounts':{key:counts[key] for key in sorted(STATUSES)}}


def normalized_number(value):
    if value is None:return None
    require(finite(value), 'Invalid numeric inspection value')
    return float(round(float(value),9))

def reconcile_outputs(records,cells,inland_options,destination_options,origin_options,ocean_routes,road_routes):
    numeric_columns={'cells':['longitude','latitude'],'inland_options':['distanceMeters','inlandFreight','inlandDays','inlandMiles'],'destination_options':['inlandFreight','inlandDays','inlandMiles'],'origin_options':['baseFreight','baseTransitDays']}
    collections={'cells':cells,'inland_options':inland_options,'destination_options':destination_options,'origin_options':origin_options}
    for name,columns in numeric_columns.items():
        for row in collections[name]:
            for key in columns:
                value=row[key]
                # Geographic columns may be negative; these remain finite Double values.
                if name=='cells':
                    require(type(value) in [int,float] and math.isfinite(value), 'Invalid normalized cell coordinate')
                    row[key]=float(round(float(value),9))
                else:row[key]=normalized_number(value)
    payloads={row['entityId']:json.loads(row['payloadJson']) for row in records}
    require(len(cells)==CELLS and len(inland_options)==OPTION_COUNT, 'Inspection grid grains differ')
    west,south,east,north=GRID['bounds'];top,bottom=[math.log(math.tan(math.pi/4+lat*math.pi/360)) for lat in [north,south]]
    for i,cell in enumerate(cells):
        y,x=divmod(i,WIDTH);chunk=payloads[RELEASE_ID+':grid:'+str(y).zfill(3)]
        lon=west+(east-west)*(x+.5)/WIDTH;lat=(2*math.atan(math.exp(top-(top-bottom)*(y+.5)/HEIGHT))-math.pi/2)*180/math.pi
        require(cell['id']==RELEASE_ID+':cell:'+str(i) and cell['releaseId']==RELEASE_ID and cell['longitude']==float(round(lon,9)) and cell['latitude']==float(round(lat,9)), 'Normalized cell coordinate/identity differs from grid')
        require(cell['cellIndex']==i and cell['row']==y and cell['column']==x and cell['land']==chunk['land'][x], 'Normalized cell reference differs from chunk')
        for g,gateway_id in enumerate(GATEWAYS):
            row=inland_options[i*3+g]
            require(row['id']==RELEASE_ID+':inland:'+str(i)+':'+str(g) and row['releaseId']==RELEASE_ID and row['cellIndex']==i and row['gatewayId']==gateway_id and row['status']==chunk['status'][g][x] and row['distanceMethod']=='osrm-table-driving', 'Normalized grid option identity/status differs')
            for key in ['distanceMeters','inlandFreight','inlandDays','inlandMiles']:
                require(row[key]==normalized_number(chunk[key][g][x]), 'Normalized grid option differs from chunk: '+key)
    for row in destination_options:
        payload=payloads[RELEASE_ID+':destination:'+row['destinationId']];g=GATEWAYS.index(row['gatewayId'])
        for key in ['inlandFreight','inlandDays','inlandMiles']:require(row[key]==normalized_number(payload[key][g]), 'Normalized destination differs from payload')
    for row in origin_options:
        payload=payloads[row['originId']];g=GATEWAYS.index(row['gatewayId'])
        require(row['baseFreight']==normalized_number(payload['baseFreight'][g]) and row['baseTransitDays']==normalized_number(payload['baseTransitDays'][g]), 'Normalized origin differs from payload')
    for row in ocean_routes+road_routes:require(row==payloads[row['id']], 'Normalized route facts differ from payload')
    return True

def produce_routing(config, locations, warehouse_config, routing_config, road_grid_config):
    config, warehouse_config, routing_config, road_grid_config = [json.loads(v) if isinstance(v,str) else copy.deepcopy(v) for v in [config,warehouse_config,routing_config,road_grid_config]]
    require(routing_config['releaseId'] == RELEASE_ID and routing_config['version'] == VERSION, 'Routing seed identity mismatch')
    require(config['version'] == 'isocost-1.0.0' and config['grid'] == {'width':200,'height':120,'bounds':[-125,24,-66,50],'projection':'mercator'}, 'Unapproved base geography')
    require(config['assumptions']['distanceFactor'] == 1.18 and config['assumptions']['inlandMilesPerDay'] == 480, 'Unapproved inland assumptions')
    catalog_ref = routing_config['warehouseCatalog']
    require(warehouse_config['releaseId'] == catalog_ref['releaseId'] == 'fcf-warehouses-2026-11-22-r1', 'Warehouse release mismatch')
    require(hashlib.sha256(canonical_json(warehouse_config).encode()).hexdigest() == catalog_ref['seedPayloadSha256'], 'Frozen warehouse seed digest mismatch')
    source_locations = {row['id']:row for row in locations if row.get('releaseId') == config['sourceReleaseId']}
    destinations = []
    for seed in config['destinations']:
        require(seed['id'] in source_locations and source_locations[seed['id']]['kind'] == 'destination', 'Missing source market')
        row = source_locations[seed['id']]
        d = {key:row[key] for key in ['id','name']}
        d.update(kind='city',locationPrecision='metro')
        d.update({key:float(row[key]) for key in ['latitude','longitude']})
        require(point([d['longitude'],d['latitude']]), 'Invalid source market coordinates')
        destinations.append(d)
    require(len(destinations) == len({d['id'] for d in destinations}) == 24, 'Expected24 source markets')
    facilities = [f for f in warehouse_config['facilities'] if f['countryCode'] == 'US']
    require(len(facilities) == 14 and len({f['id'] for f in facilities}) == 14, 'Expected14 unique US catalog facilities')
    for f in facilities:
        require(f['locationPrecision'] in ['address','metro'] and f['status'] in ['current','uncertain'] and point([f['longitude'],f['latitude']]), 'Unsupported warehouse point precision/status')
        destinations.append({'id':RELEASE_ID + ':warehouse:' + f['id'],'name':f['name'],'longitude':f['longitude'],'latitude':f['latitude'],'kind':'warehouse','facilityId':f['id'],'locationPrecision':f['locationPrecision'],'status':f['status'],'warehouseCatalogReleaseId':warehouse_config['releaseId']})
    gateways = copy.deepcopy(routing_config['gateways'])
    require([g['id'] for g in gateways] == GATEWAYS, 'Gateway order mismatch')
    for g, rate, freight, days in zip(gateways,[0.9,1.4,1.5],[3000,3200,3450],[24,35,33]):
        require(point([g['longitude'],g['latitude']]), 'Invalid port gateway coordinate')
        require(all(isinstance(g.get(key),str) and g[key] for key in ['portSourceUrl','coordinateSourceUrl','coordinateNote']), 'Missing port reference provenance')
        g.update(baseFreight=freight, perMile=rate, baseDays=days)
    origins = copy.deepcopy(routing_config['origins'])
    require([o['sourceCode'] for o in origins] == CODES, 'Exactly Shanghai Hamburg Santos required')
    for origin in origins:
        require(origin['id'] == RELEASE_ID + ':origin:' + origin['sourceCode'] and point([origin['longitude'],origin['latitude']]), 'Origin identity/port coordinates invalid')
        origin['baseFreight'],origin['baseTransitDays'] = copy.deepcopy(PROFILE[origin['sourceCode']])
    road_grid_metadata = validate_road_grid(road_grid_config, config, gateways)
    ocean_routes, road_routes = routing_config['oceanRoutes'],routing_config['roadRoutes']
    require(len(ocean_routes) == 9 and len(road_routes) == 114, 'Incomplete road/ocean geometry')
    origin_map, gateway_map, dest_map = [{row['id']:row for row in rows} for rows in [origins,gateways,destinations]]
    for route in ocean_routes: validate_route(route,True,origin_map,gateway_map,dest_map)
    for route in road_routes: validate_route(route,False,origin_map,gateway_map,dest_map)
    require(len({(r['originId'],r['gatewayId']) for r in ocean_routes}) == 9 and len({(r['destinationId'],r['gatewayId']) for r in road_routes}) == 114, 'Duplicate/incomplete route pairs')
    roads = {(r['destinationId'],r['gatewayId']):r for r in road_routes}
    model = {key:copy.deepcopy(config[key]) for key in ['mainlandGeometry','assumptions']}
    model['grid'] = copy.deepcopy(GRID)
    model.update(version=VERSION, sourceReleaseId=RELEASE_ID, sourceSnapshotId='pending-osdk-export', sourceAsOfDate='2026-11-23', upstreamReleaseId=config['sourceReleaseId'], upstreamSnapshotId=config['sourceSnapshotId'], gateways=gateways, destinations=destinations, origins=None)
    del model['origins']
    model.update(origin={key:origins[0][key] for key in ['id','name','latitude','longitude']}, originIds=[o['id'] for o in origins],defaultOriginId=origins[0]['id'],originCatalog=routing_config['originCatalog'],warehouseCatalog=catalog_ref)
    model['transport'] = {'schemaVersion':'isocost-transport-4','gatewayOrder':GATEWAYS,'chunkLayout':'gateway-major','floatDecimals':9,'baseTransitDaysExcludeScenarioDelay':True,'offshoreSamplesIncluded':False,'factorization':'origin-gateway-plus-inland'}
    model['roadGrid'] = road_grid_metadata
    model['assumptions']['exclusions'] = [v.replace('Network routing, capacity, schedules, and reliability','HGV access approval, capacity, observed schedules, live traffic and reliability') for v in model['assumptions']['exclusions']]
    model['assumptions']['distanceFactorScope'] = 'Legacy compatibility only; the1.18 multiplier is not used for this road-grid release or its named destinations.'
    model['assumptions']['scope'] = 'Illustrative customer USD charge per40ft dry container: ocean+origin/gateway handling base bundle plus separate inland transport. All38 named city/warehouse destinations retain frozen OSRM Route driving distances; The approved400x240grid has96,000 Mercator cell centers; included land centers use completed OSRM Table driving distances, while excluded offshore centers have null road inputs. Offshore, unsnappable and confirmed no-route pairs remain null, without proxy fallback. Inland days=miles/480, not OSRM driving duration. Ocean geometry is illustrative and does not set prices or promised transit.'
    model['assumptions']['pricingProfiles'] = {code:{'baseFreight':p[0],'baseTransitDays':p[1]} for code,p in PROFILE.items()}
    model['assumptions']['pricingProfileNote'] = 'Authored comparison assumptions, not Flexport rates. Shanghai retains prior bases; Hamburg and Santos favor Atlantic gateways through lower assumed ocean+handling charges and shorter assumed schedules. No live quotations, capacity or HGV feasibility claims.'
    model['provenance'] = {'kind':'foundry-osdk-export','locations':'foundry-osdk-export','geography':config['provenance']['geography'],'statement':'Foundry computes all grid and exact destination inland charges/transit from declared location, warehouse and routing reference datasets, then combines synthetic origin/gateway bases. OSDK exports computed inputs and sourced illustrative sea/full-source OSRM driving geometries simplified at20projected metres. All38 named destinations retain actual Route network metres; grid values use Table network metres at400x240cell centers, with explicit unavailable cells and no extrapolated or proxy costs. Table and Route are distinct frozen source methods and may differ; grid routes may cross national borders. Warehouse coordinate precision and current/uncertain source status remain explicit. Road routing is a passenger-car network proxy, not a truck-approved itinerary; sea-network geometry is not a live carrier voyage.'}
    records, cells, inland_options, destination_options, origin_options = [],[],[],[],[]
    def record(kind, identifier, payload):
        records.append({'id':identifier,'releaseId':RELEASE_ID,'entityType':kind,'entityId':identifier,'payloadJson':canonical_json(payload)})
    def inland(miles,gateway):
        return {'inlandFreight':round(miles*gateway['perMile'],9),'inlandDays':round(miles/480,9),'inlandMiles':round(miles,9)}
    record('isocostModel',RELEASE_ID+':model',model)
    west,south,east,north = GRID['bounds']
    top,bottom = [math.log(math.tan(math.pi/4+lat*math.pi/360)) for lat in [north,south]]
    for y in range(HEIGHT):
        chunk = {'row':y,'startIndex':y*WIDTH,'land':[],'inlandFreight':[[],[],[]],'inlandDays':[[],[],[]],'inlandMiles':[[],[],[]],'distanceMeters':[[],[],[]],'durationSeconds':[[],[],[]],'status':[[],[],[]],'snappedDestinations':[],'snapDistancesMeters':[]}
        for x in range(WIDTH):
            i=y*WIDTH+x;lon=west+(east-west)*(x+.5)/WIDTH;lat=(2*math.atan(math.exp(top-(top-bottom)*(y+.5)/HEIGHT))-math.pi/2)*180/math.pi
            land=on_land(lon,lat,config['mainlandGeometry']);chunk['land'].append(land)
            require(land == road_grid_config['land'][i], 'Road grid land mask differs from declared geography')
            chunk['snappedDestinations'].append(road_grid_config['snappedDestinations'][i])
            chunk['snapDistancesMeters'].append(road_grid_config['snapDistancesMeters'][i])
            cells.append({'id':RELEASE_ID+':cell:'+str(i),'releaseId':RELEASE_ID,'cellIndex':i,'row':y,'column':x,'longitude':round(lon,9),'latitude':round(lat,9),'land':land})
            for g,gateway in enumerate(gateways):
                status=road_grid_config['status'][g][i];metres=road_grid_config['distanceMeters'][g][i]
                values=inland(metres/1609.344,gateway) if status == 'routed' else {key:None for key in ['inlandFreight','inlandDays','inlandMiles']}
                inland_options.append({'id':RELEASE_ID+':inland:'+str(i)+':'+str(g),'releaseId':RELEASE_ID,'cellIndex':i,'gatewayId':gateway['id'],'distanceMethod':'osrm-table-driving','status':status,'distanceMeters':metres,**values})
                for key,value in values.items():chunk[key][g].append(value)
                for key in ['distanceMeters','durationSeconds','status']:chunk[key][g].append(road_grid_config[key][g][i])
        record('isocostGridChunk',RELEASE_ID+':grid:'+str(y).zfill(3),chunk)
    for d in destinations:
        payload={'destinationId':d['id'],'inlandFreight':[],'inlandDays':[],'inlandMiles':[]}
        for g,gateway in enumerate(gateways):
            road=roads.get((d['id'],gateway['id']))
            require(road is not None,'Named destination grid/proxy fallback prohibited')
            miles=road['distanceMeters']/1609.344
            values=inland(miles,gateway)
            destination_options.append({'id':RELEASE_ID+':destination-option:'+d['id']+':'+str(g),'releaseId':RELEASE_ID,'destinationId':d['id'],'gatewayId':gateway['id'],'distanceMethod':'osrm-driving',**values})
            for key,value in values.items():payload[key].append(value)
        record('isocostDestination',RELEASE_ID+':destination:'+d['id'],payload)
    for origin in origins:
        record('isocostOrigin',origin['id'],origin)
        for g,gateway in enumerate(gateways):origin_options.append({'id':origin['id']+':gateway:'+str(g),'releaseId':RELEASE_ID,'originId':origin['id'],'gatewayId':gateway['id'],'baseFreight':origin['baseFreight'][g],'baseTransitDays':origin['baseTransitDays'][g]})
    for kind,routes in [('isocostOceanRoute',ocean_routes),('isocostRoadRoute',road_routes)]:
        for route in routes:record(kind,route['id'],route)
    require(Counter(r['entityType'] for r in records)==Counter(COUNTS) and len({r['id'] for r in records})==405,'Incorrect transport coverage')
    require(len(inland_options)==OPTION_COUNT and len(destination_options)==114 and len(origin_options)==9,'Incorrect computed grains')
    require(any(c['land'] for c in cells) and any(not c['land'] for c in cells),'Invalid land mask')
    require(all(finite(r[k]) for r in destination_options for k in ['inlandFreight','inlandDays','inlandMiles']),'Invalid named computed value')
    require(all(all(finite(r[k]) if r['status']=='routed' else r[k] is None for k in ['inlandFreight','inlandDays','inlandMiles']) for r in inland_options),'Grid status/computed value mismatch')
    reconciled=reconcile_outputs(records,cells,inland_options,destination_options,origin_options,ocean_routes,road_routes)
    digest=payload_digest(records)
    validation={'status':'passed','allNormalizedAndPayloadValuesReconciled':reconciled,'releaseId':RELEASE_ID,'gridCells':CELLS,'inlandOptions':OPTION_COUNT,'destinations':38,'warehouseDestinations':14,'destinationOptions':114,'originOptions':9,'oceanRoutes':9,'roadRoutes':114,'transportRecords':405,'roadGridStatusCounts':road_grid_metadata['statusCounts'],'sourceMatrixSha256':road_grid_metadata['sourceMatrixSha256'],'sourcePayloadSha256':digest,'checks':['frozen-warehouse-seed-digest','exact-three-origins','port-reference-coordinates','all-US-warehouse-precision','complete-nine-sea-114-road-pairs','dateline-safe-geometry','road-distance-price-reconciliation','no-named-destination-proxy-fallback','road-grid-complete-source-statuses','road-grid-source-distance-reconciliation','no-null-or-offshore-fallback','complete-fixed-grid','normalized-float9-payload-reconciliation','finite-nonnegative','unique-identities']}
    control={'id':RELEASE_ID+':release-control','releaseId':RELEASE_ID,'status':'ready','sourceAsOfDate':'2026-11-23','countsJson':canonical_json(COUNTS),'sourceRevision':VERSION,'sourcePayloadSha256':digest,'note':'Foundry computed high-resolution synthetic customer charges from three origin profiles, port-reference geography and frozen public OSRM road inputs for24US cities and14US warehouses. Full-source named road geometry is simplified at20projected metres. Grid charges use frozen Table road metres at sampled centers; no-route, excessive snaps and offshore remain null without fallback. All controls passed; original payload text digest applies.'}
    return {'cells':cells,'inland_options':inland_options,'destination_options':destination_options,'origin_options':origin_options,'ocean_routes':ocean_routes,'road_routes':road_routes,'records':records,'control':control,'validation':validation}
