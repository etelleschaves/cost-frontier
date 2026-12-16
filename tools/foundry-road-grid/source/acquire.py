"""Bounded, cached OSRM Table acquisition. No estimated/fallback distances."""
import gzip
import hashlib
import json
import math
import subprocess
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CACHE = Path('/private/tmp/fcf-osrm-road-grid-table')
TABLE = 'https://router.project-osrm.org/table/v1/driving/'
ROUTE = 'https://router.project-osrm.org/route/v1/driving/'
MAX_SNAP = 2000
LAST_START = 0


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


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
    """Serial >=2s request starts; cache immutable response bytes plus source time."""
    global LAST_START
    token = sha(url.encode())
    rawpath, receiptpath = CACHE / (token + '.json.gz'), CACHE / (token + '.receipt.json')
    if rawpath.exists() and receiptpath.exists():
        raw = gzip.decompress(rawpath.read_bytes())
        receipt = json.loads(receiptpath.read_text())
        assert receipt['sourceUrl'] == url and receipt['responseSha256'] == sha(raw)
        return json.loads(raw), archive_response(raw, receipt)
    for attempt in range(3):
        time.sleep(max(0, LAST_START + 2 - time.monotonic()))
        LAST_START = time.monotonic()
        process = subprocess.run(['curl', '--silent', '--show-error', '--max-time', '90',
            '-A', 'CostFrontierInterviewDemo/1.0 (noncommercial bounded static matrix; 2-second pacing)',
            '-H', 'Accept: application/json', '-w', '\n%{http_code}', url], capture_output=True)
        if process.returncode:
            raise RuntimeError('Transport failure; no result converted to no-route: ' + process.stderr.decode())
        raw, status = process.stdout.rsplit(b'\n', 1)
        http = int(status)
        if http == 429 or http >= 500:
            # Back off without parallel retry bursts. Persistent overload stops the run.
            if attempt == 2:
                raise RuntimeError(f'Service unavailable HTTP {http}; acquisition not frozen')
            time.sleep(30 * (attempt + 1))
            continue
        if http != 200:
            raise RuntimeError(f'HTTP {http}: {raw[:400]!r}; acquisition not frozen')
        body = json.loads(raw)
        assert body.get('code') == 'Ok', body
        assert not body.get('fallback_speed_cells'), 'Estimated table cells are forbidden'
        receipt = {'sourceUrl': url, 'retrievedAt': now(), 'responseSha256': sha(raw),
                   'responseBytes': len(raw), 'dataVersion': body.get('data_version'),
                   'cachePath': str(rawpath)}
        rawpath.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
        receiptpath.write_text(canonical(receipt) + '\n')
        return body, archive_response(raw, receipt)
    raise AssertionError('Unreachable')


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


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    modelpath = ROOT / 'apps/web/public/maps/isocost-grid.json'
    modelraw = modelpath.read_bytes(); model = json.loads(modelraw)
    assert model['version'] == 'isocost-4.1.0'
    assert model['sourceReleaseId'] == 'fcf-isocost-warehouse-routes-2026-11-23-r3'
    grid, land = model['grid'], model['dense']['land']
    assert len(land) == 24000 and sum(land) == 13438
    coords = centers(grid); gateways = model['gateways']; starts = [g['roadAccess'] for g in gateways]
    indices = [i for i, value in enumerate(land) if value]
    input_receipt = {'sourceReleaseId': model['sourceReleaseId'], 'sourceSnapshotId': model['sourceSnapshotId'],
        'sourceArtifactSha256': sha(modelraw), 'grid': grid, 'gatewayIds': [g['id'] for g in gateways],
        'gatewayRoadAccess': starts, 'coordinateOrder': 'Row-major y*200+x; sample at x+0.5,y+0.5 in fixed Mercator grid',
        'allCellCoordinatesSha256': sha(canonical(coords).encode()), 'landMaskSha256': sha(canonical(land).encode()),
        'landCellIndexSha256': sha(canonical(indices).encode())}
    (HERE / 'input-receipt.json').write_text(canonical(input_receipt) + '\n')
    distances = [[None] * 24000 for _ in range(3)]; durations = [[None] * 24000 for _ in range(3)]
    statuses = [['offshore'] * 24000 for _ in range(3)]
    snapped = [None] * 24000; offsets = [None] * 24000; receipts = []; covered = []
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
                if status == 'routed':
                    distances[g][index] = body['distances'][g][j]; durations[g][index] = body['durations'][g][j]
        print(f'{batch + 1}/139 batches; {len(covered)}/13438 land cells resolved; {sum(v == "routed" for v in statuses[0])} LA routable', flush=True)
    assert covered == indices and len(set(covered)) == len(indices)
    versions = sorted({r['dataVersion'] for r in receipts if r['dataVersion'] is not None})
    if any(r['dataVersion'] is None for r in receipts): versions.append(None)
    source = {'serviceUrl': TABLE, 'profile': 'driving', 'retrievedAt': min(r['retrievedAt'] for r in receipts),
        'completedAt': max(r['retrievedAt'] for r in receipts), 'maxSnapDistanceMeters': MAX_SNAP,
        'dataVersions': versions, 'requestCount': len(receipts),
        'sourceResponseDigestSha256': sha(canonical([{'sourceUrl': r['sourceUrl'], 'responseSha256': r['responseSha256']} for r in receipts]).encode()),
        'note': 'OSRM/OpenStreetMap Table driving-network distance of the fastest route, not shortest-distance optimization or HGV routing. Exactly the existing land-cell centers; nearest road snap over 2000m is unavailable. No fallback_speed or distance estimates. Offshore cells excluded. Provider duration retained for audit; modeled freight and days use miles and miles/480. Table has no geometry, so grid routes are not certified domestic-only. Each displayed cell represents its sampled center; exact points within it may differ. Provider data version was retained where supplied; null means not supplied.'}
    matrix = {'schemaVersion': 'road-grid-source-1', 'grid': grid, 'gatewayIds': [g['id'] for g in gateways],
        'gatewayRoadAccess': starts, 'land': land, 'distanceMeters': distances, 'durationSeconds': durations,
        'status': statuses, 'snappedDestinations': snapped, 'snapDistancesMeters': offsets, 'source': source}
    # The file is written only after every source request has succeeded and coverage is complete.
    (HERE / 'matrix.json').write_text(canonical(matrix) + '\n')
    (HERE / 'request-receipts.json').write_text(canonical(receipts) + '\n')
    audit = {'status': 'acquired-pending-independent-route-checks', 'landCells': len(indices),
        'excludedOffshoreCells': 24000 - len(indices), 'matrixPairs': 3 * 24000, 'requestedPairs': 3 * len(indices),
        'statusCounts': {g['id']: dict(Counter(statuses[i])) for i, g in enumerate(gateways)},
        'requestCount': len(receipts), 'sourceResponseBytes': sum(r['responseBytes'] for r in receipts),
        'sourceResponseDigestSha256': source['sourceResponseDigestSha256'], 'matrixSha256': sha((HERE / 'matrix.json').read_bytes()),
        'matrixBytes': (HERE / 'matrix.json').stat().st_size, 'maxAcceptedDestinationSnapMeters': max(offsets[i] for i in indices if any(statuses[g][i] == 'routed' for g in range(3))),
        'maxRequestedDestinationSnapMeters': max(offsets[i] for i in indices),
        'usagePolicy': 'https://routing.openstreetmap.de/about.html', 'apiDocumentation': 'https://project-osrm.org/docs/v5.24.0/api/#table-service',
        'attribution': '© OpenStreetMap contributors, ODbL; routing by OSRM', 'licenseUrl': 'https://www.openstreetmap.org/copyright',
        'policy': 'Serial batches of at most97 destinations plus3 sources, >=2s request-start spacing, cached raw responses, bounded overload backoff; no parallel bursts.'}
    (HERE / 'validation.json').write_text(json.dumps(audit, indent=2) + '\n')
    print('ACQUIRED', canonical(audit), flush=True)


if __name__ == '__main__':
    main()
