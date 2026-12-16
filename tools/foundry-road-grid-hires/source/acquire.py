"""Bounded, cached OSRM Table acquisition. No estimated/fallback distances."""
import gzip
import hashlib
import importlib.util
import json
import math
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CACHE = Path('/private/tmp/fcf-osrm-road-grid-hires-table')
TABLE = 'https://router.project-osrm.org/table/v1/driving/'
ROUTE = 'https://router.project-osrm.org/route/v1/driving/'
MAX_SNAP = 2000
LAST_START = 0
RECENT_LATENCIES = []
REQUEST_START_INTERVAL_SECONDS = 3
WIDTH, HEIGHT = 400, 240
SIZE = WIDTH * HEIGHT
EXPECTED_LAND_CELLS = 53946
EXPECTED_BATCHES = 557
SOURCE_SNAPSHOT = 'fcf-isocost-road-grid-2026-11-23-r1-osdk-2026-11-23T18-53-07-898Z'
SOURCE_RELEASE = 'fcf-isocost-road-grid-2026-11-23-r1'
TARGET_RELEASE = 'fcf-isocost-road-grid-2026-11-23-r2'


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def write_progress(value):
    temporary = HERE / '.progress.tmp'
    temporary.write_text(canonical(value) + '\n')
    temporary.replace(HERE / 'progress.json')


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


def centers(grid):
    west, south, east, north = grid['bounds']
    top = math.log(math.tan(math.pi / 4 + math.radians(north) / 2))
    bottom = math.log(math.tan(math.pi / 4 + math.radians(south) / 2))
    return [[west + (east - west) * (x + .5) / grid['width'],
             math.degrees(2 * math.atan(math.exp(top - (top - bottom) * (y + .5) / grid['height'])) - math.pi / 2)]
            for y in range(grid['height']) for x in range(grid['width'])]


def fetch(url):
    """Serial >=3s starts; no automatic service-error retries or block bypass."""
    global LAST_START
    token = sha(url.encode())
    rawpath, receiptpath = CACHE / (token + '.json.gz'), CACHE / (token + '.receipt.json')
    if rawpath.exists() and receiptpath.exists():
        raw = gzip.decompress(rawpath.read_bytes())
        receipt = json.loads(receiptpath.read_text())
        assert receipt['sourceUrl'] == url and receipt['responseSha256'] == sha(raw)
        return json.loads(raw), archive_response(raw, receipt)
    time.sleep(max(0, LAST_START + REQUEST_START_INTERVAL_SECONDS - time.monotonic()))
    LAST_START = time.monotonic(); requested_at = now()
    process = subprocess.run(['curl', '--silent', '--show-error', '--max-time', '45',
        '-A', 'CostFrontierInterviewDemo/1.0 (noncommercial one-time static matrix; 3-second pacing)',
        '-H', 'Accept: application/json', '-w', '\n%{http_code}', url], capture_output=True)
    elapsed = time.monotonic() - LAST_START
    if process.returncode:
        raise RuntimeError('Transport failure; stopped without retry or inferred no-route: ' + process.stderr.decode())
    raw, status = process.stdout.rsplit(b'\n', 1)
    http = int(status)
    # This includes429,503,other5xx,403 and provider TooBig (usually400).
    # Stop for inspection; never rotate hosts, credentials or IPs to avoid limits.
    if http != 200:
        raise RuntimeError(f'HTTP {http}: {raw[:400]!r}; acquisition stopped, no retry')
    body = json.loads(raw)
    if body.get('code') != 'Ok':
        raise RuntimeError(f'Provider code {body.get("code")}: acquisition stopped, no retry')
    assert not body.get('fallback_speed_cells'), 'Estimated table cells are forbidden'
    receipt = {'sourceUrl': url, 'requestedAt': requested_at, 'retrievedAt': now(),
               'elapsedSeconds': round(elapsed, 6), 'responseSha256': sha(raw),
               'responseBytes': len(raw), 'dataVersion': body.get('data_version'),
               'cachePath': str(rawpath)}
    rawpath.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    receiptpath.write_text(canonical(receipt) + '\n')
    archived = archive_response(raw, receipt)
    RECENT_LATENCIES.append(elapsed)
    if elapsed >= 15 or (len(RECENT_LATENCIES) >= 3 and all(v >= 5 for v in RECENT_LATENCIES[-3:])):
        raise RuntimeError('Slow service response suggests overload; source cached, acquisition stopped for inspection')
    return body, archived


def archive_response(raw, receipt):
    """Keep auditable evidence in the repository, separate from website assets."""
    assert sha(raw) == receipt['responseSha256']
    relative = Path('responses') / (receipt['responseSha256'] + '.json.gz')
    target = HERE / relative
    target.parent.mkdir(exist_ok=True)
    if not target.exists(): target.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    assert sha(gzip.decompress(target.read_bytes())) == receipt['responseSha256']
    return {**{key: value for key, value in receipt.items() if key != 'cachePath'}, 'responsePath': str(relative)}


def table_url(starts, destinations):
    coords = starts + destinations
    return TABLE + ';'.join(','.join(str(v) for v in p) for p in coords) + '?sources=0;1;2&destinations=' + ';'.join(str(i) for i in range(3, len(coords))) + '&annotations=distance,duration&generate_hints=false'


def validate_table(body, count):
    assert len(body['sources']) == 3 and len(body['destinations']) == count
    assert all(finite(w['distance']) and w['distance'] <= MAX_SNAP for w in body['sources'])
    for collection in ('sources', 'destinations'):
        for waypoint in body[collection]:
            assert finite(waypoint['distance']) and len(waypoint['location']) == 2
            assert all(isinstance(v, (int, float)) and math.isfinite(v) for v in waypoint['location'])
            assert abs(waypoint['location'][0]) <= 180 and abs(waypoint['location'][1]) <= 90
    assert len(body['distances']) == len(body['durations']) == 3
    for ds, ts in zip(body['distances'], body['durations']):
        assert len(ds) == len(ts) == count
        for distance, duration in zip(ds, ts):
            assert (distance is None) == (duration is None)
            assert distance is None or (finite(distance) and finite(duration))
    assert not body.get('fallback_speed_cells')


def classify(land, snap, distance):
    if not land:
        return 'offshore'
    if snap > MAX_SNAP:
        return 'snap-too-far'
    return 'no-route' if distance is None else 'routed'


def compare(distance, reference):
    delta = abs(distance - reference)
    relative = delta / reference if reference else (0 if delta == 0 else math.inf)
    return {'absoluteDifferenceMeters': delta, 'relativeDifference': relative,
            'withinTolerance': delta <= 250 and relative <= .0001}


def prepare():
    """Read-only derivation: every fine center is new, never a replicated price."""
    modelpath = ROOT / 'apps/web/public/snapshots/isocost' / SOURCE_SNAPSHOT / 'model.json'
    modelraw = modelpath.read_bytes(); model = json.loads(modelraw)
    assert model['version'] == 'isocost-4.2.0' and model['sourceReleaseId'] == SOURCE_RELEASE
    assert model['sourceSnapshotId'] == SOURCE_SNAPSHOT
    assert model['grid'] == {'width': 200, 'height': 120, 'bounds': [-125,24,-66,50], 'projection': 'mercator'}
    grid = {**model['grid'], 'width': WIDTH, 'height': HEIGHT}
    coords = centers(grid)
    spec = importlib.util.spec_from_file_location('frozen_geo_reference', ROOT / 'tools/foundry-isocost/producer.py')
    geo = importlib.util.module_from_spec(spec); spec.loader.exec_module(geo)
    land = [geo.on_land(lon, lat, model['mainlandGeometry']) for lon, lat in coords]
    assert len(land) == SIZE and sum(land) == EXPECTED_LAND_CELLS
    return model, modelraw, grid, coords, land


def main(acquire=False):
    model, modelraw, grid, coords, land = prepare()
    gateways = model['gateways']; starts = [g['roadAccess'] for g in gateways]
    indices = [i for i, value in enumerate(land) if value]
    assert math.ceil(len(indices) / 97) == EXPECTED_BATCHES
    if not acquire:
        print(canonical({'mode': 'preflight-no-network', 'grid': grid, 'landCells': len(indices),
            'providerPairs': len(indices) * 3, 'plannedGridRequests': EXPECTED_BATCHES,
            'maximumDestinationsPerBatch': 97, 'minimumStartSpacingSeconds': REQUEST_START_INTERVAL_SECONDS,
            'minimumGridPacingSeconds': (EXPECTED_BATCHES - 1) * REQUEST_START_INTERVAL_SECONDS,
            'plannedIndependentChecks': 'One3×38 named Table request and12 Route requests; all serial with same pacing',
            'failurePolicy': 'Stop on any HTTP/provider/transport error; stop after one15s or three consecutive5s responses; no automated retry or bypass',
            'targetReleaseId': TARGET_RELEASE, 'sourceSnapshotId': SOURCE_SNAPSHOT}), flush=True)
        return
    CACHE.mkdir(parents=True, exist_ok=True)
    input_receipt = {'sourceReleaseId': model['sourceReleaseId'], 'sourceSnapshotId': model['sourceSnapshotId'],
        'sourceArtifactSha256': sha(modelraw), 'grid': grid, 'gatewayIds': [g['id'] for g in gateways],
        'gatewayRoadAccess': starts, 'coordinateOrder': 'Row-major y*400+x; independently measured sample at x+0.5,y+0.5 in fixed Mercator grid',
        'geometrySourceSha256': sha(canonical(model['mainlandGeometry']).encode()),
        'allCellCoordinatesSha256': sha(canonical(coords).encode()), 'landMaskSha256': sha(canonical(land).encode()),
        'landCellIndexSha256': sha(canonical(indices).encode())}
    (HERE / 'input-receipt.json').write_text(canonical(input_receipt) + '\n')
    distances = [[None] * SIZE for _ in range(3)]; durations = [[None] * SIZE for _ in range(3)]
    statuses = [['offshore'] * SIZE for _ in range(3)]
    snapped = [None] * SIZE; offsets = [None] * SIZE; receipts = []; covered = []
    started_at = now()
    counts = [{key: 0 for key in ['routed', 'no-route', 'snap-too-far']} | {'offshore': SIZE-len(indices), 'pending': len(indices)} for _ in range(3)]
    progress = {'phase': 'acquiring', 'batchesComplete': 0, 'totalBatches': EXPECTED_BATCHES,
        'resolvedLandCenters': 0, 'totalLandCenters': EXPECTED_LAND_CELLS,
        'statusCounts': {gateway['id']: counts[i] for i, gateway in enumerate(gateways)},
        'startedAt': started_at, 'lastUpdatedAt': started_at,
        'note': 'Operational progress only; not a ready matrix or release.'}
    write_progress(progress)
    for batch, start in enumerate(range(0, len(indices), 97)):
        selected = indices[start:start + 97]
        body, receipt = fetch(table_url(starts, [coords[i] for i in selected]))
        validate_table(body, len(selected))
        receipt = {**receipt, 'batch': batch, 'cellIndices': selected,
            'sourceSnapDistancesMeters': [w['distance'] for w in body['sources']],
            'sourceSnappedCoordinates': [w['location'] for w in body['sources']]}
        receipts.append(receipt); covered.extend(selected)
        for j, index in enumerate(selected):
            w = body['destinations'][j]; snapped[index] = w['location']; offsets[index] = w['distance']
            for g in range(3):
                status = classify(True, w['distance'], body['distances'][g][j]); statuses[g][index] = status
                counts[g]['pending'] -= 1; counts[g][status] += 1
                if status == 'routed':
                    distances[g][index] = body['distances'][g][j]; durations[g][index] = body['durations'][g][j]
        progress.update(batchesComplete=batch+1, resolvedLandCenters=len(covered), lastUpdatedAt=now())
        write_progress(progress)
        print(f'{batch + 1}/{EXPECTED_BATCHES} batches; {len(covered)}/{EXPECTED_LAND_CELLS} land cells resolved; {counts[0]["routed"]} LA routable', flush=True)
    assert covered == indices and len(set(covered)) == len(indices)
    versions = sorted({r['dataVersion'] for r in receipts if r['dataVersion'] is not None})
    if any(r['dataVersion'] is None for r in receipts): versions.append(None)
    source = {'serviceUrl': TABLE, 'profile': 'driving', 'retrievedAt': min(r['retrievedAt'] for r in receipts),
        'completedAt': max(r['retrievedAt'] for r in receipts), 'maxSnapDistanceMeters': MAX_SNAP,
        'dataVersions': versions, 'requestCount': len(receipts),
        'sourceResponseDigestSha256': sha(canonical([{'sourceUrl': r['sourceUrl'], 'responseSha256': r['responseSha256']} for r in receipts]).encode()),
        'note': 'OSRM/OpenStreetMap Table driving-network distance of the fastest route, not shortest-distance optimization or HGV routing. Every400x240 land-cell center was independently requested; none is a replicated or interpolated old-grid distance. Nearest road snap over2000m remains unavailable. No fallback_speed or distance estimates. Cells outside the original contiguous-US land mask are excluded (status offshore includes non-US land). Provider duration retained for audit; modeled freight and days use miles and miles/480. Table has no geometry, so grid paths are not certified domestic-only. Each displayed cell represents its sampled center; exact points within it may differ. Provider data version retained where supplied; null means not supplied.'}
    matrix = {'schemaVersion': 'road-grid-source-1', 'grid': grid, 'gatewayIds': [g['id'] for g in gateways],
        'gatewayRoadAccess': starts, 'land': land, 'distanceMeters': distances, 'durationSeconds': durations,
        'status': statuses, 'snappedDestinations': snapped, 'snapDistancesMeters': offsets, 'source': source}
    # The file is written only after every source request has succeeded and coverage is complete.
    (HERE / 'matrix.json').write_text(canonical(matrix) + '\n')
    (HERE / 'request-receipts.json').write_text(canonical(receipts) + '\n')
    audit = {'status': 'acquired-pending-independent-route-checks', 'landCells': len(indices),
        'excludedOffshoreCells': SIZE - len(indices), 'matrixPairs': 3 * SIZE, 'requestedPairs': 3 * len(indices),
        'statusCounts': {g['id']: dict(Counter(statuses[i])) for i, g in enumerate(gateways)},
        'requestCount': len(receipts), 'sourceResponseBytes': sum(r['responseBytes'] for r in receipts),
        'sourceResponseDigestSha256': source['sourceResponseDigestSha256'], 'matrixSha256': sha((HERE / 'matrix.json').read_bytes()),
        'matrixBytes': (HERE / 'matrix.json').stat().st_size, 'maxAcceptedDestinationSnapMeters': max(offsets[i] for i in indices if any(statuses[g][i] == 'routed' for g in range(3))),
        'maxRequestedDestinationSnapMeters': max(offsets[i] for i in indices),
        'usagePolicy': 'https://routing.openstreetmap.de/about.html', 'apiDocumentation': 'https://project-osrm.org/docs/v5.24.0/api/#table-service',
        'attribution': '© OpenStreetMap contributors, ODbL; routing by OSRM', 'licenseUrl': 'https://www.openstreetmap.org/copyright',
        'policy': 'One finite noncommercial acquisition. Serial batches of at most97 destinations plus3 sources; >=3s request-start spacing, durable cached raw responses. Stop on errors or sustained latency, no automated retries and no parallel bursts.'}
    (HERE / 'validation.json').write_text(json.dumps(audit, indent=2) + '\n')
    progress.update(phase='acquired-pending-independent-checks', lastUpdatedAt=now())
    write_progress(progress)
    print('ACQUIRED', canonical(audit), flush=True)


if __name__ == '__main__':
    assert len(sys.argv) == 1 or sys.argv[1:] in [['--prepare'], ['--acquire']], 'Use --prepare (default) or --acquire'
    try:
        main(acquire=sys.argv[1:] == ['--acquire'])
    except Exception as error:
        if sys.argv[1:] == ['--acquire'] and (HERE / 'progress.json').exists():
            progress = json.loads((HERE / 'progress.json').read_text())
            progress.update(phase='stopped-for-inspection', lastUpdatedAt=now(), error=str(error))
            write_progress(progress)
        raise
