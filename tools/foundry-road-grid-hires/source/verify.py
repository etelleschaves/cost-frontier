"""Independent sampled Route comparisons; run only after serial acquisition ends."""
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from acquire import HERE, ROOT, CACHE, ROUTE, SOURCE_SNAPSHOT, SIZE, REQUEST_START_INTERVAL_SECONDS, canonical, centers, compare, fetch, sha, table_url, validate_table, write_progress, now


def route_url(start, end):
    return ROUTE + ';'.join(','.join(str(v) for v in p) for p in [start, end]) + '?overview=false&steps=false&alternatives=false&generate_hints=false'


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    model = json.loads((ROOT / 'apps/web/public/snapshots/isocost' / SOURCE_SNAPSHOT / 'model.json').read_text())
    matrix = json.loads((HERE / 'matrix.json').read_text())
    audit = json.loads((HERE / 'validation.json').read_text())
    grid_receipts = json.loads((HERE / 'request-receipts.json').read_text())
    starts = [datetime.fromisoformat(r['requestedAt'].replace('Z','+00:00')).timestamp() for r in grid_receipts]
    minimum_spacing = min(b-a for a,b in zip(starts,starts[1:]))
    assert minimum_spacing >= REQUEST_START_INTERVAL_SECONDS-.01, 'Observed request pacing differs from plan'
    progress = json.loads((HERE / 'progress.json').read_text())
    progress.update(phase='independent-route-checks', lastUpdatedAt=now()); write_progress(progress)
    # This verification process starts only after acquisition ends; retain the
    # spacing guarantee across the boundary between those two serial processes.
    time.sleep(REQUEST_START_INTERVAL_SECONDS)
    probe, probe_receipt = fetch(table_url([g['roadAccess'] for g in model['gateways']], [[d['longitude'], d['latitude']] for d in model['destinations']]))
    validate_table(probe, 38)
    routes = {(r['gatewayId'], r['destinationId']): r for r in model['roadRoutes']}
    named = []
    for gi, gateway in enumerate(model['gateways']):
        for di, destination in enumerate(model['destinations']):
            old = routes[gateway['id'], destination['id']]
            current = probe['distances'][gi][di]
            assert current is not None
            named.append({'gatewayId': gateway['id'], 'destinationId': destination['id'],
                'tableDistanceMeters': current, 'frozenRouteDistanceMeters': old['distanceMeters'],
                'tableDurationSeconds': probe['durations'][gi][di], 'frozenRouteDurationSeconds': old['durationSeconds'],
                'identicalSnappedEndpoints': probe['sources'][gi]['location'] == old['snappedStart'] and probe['destinations'][di]['location'] == old['snappedEnd'],
                **compare(current, old['distanceMeters'])})
    assert len(named) == 114 and all(x['withinTolerance'] and x['identicalSnappedEndpoints'] for x in named)
    coordinates = centers(matrix['grid']); samples = []
    for suffix in ['los-angeles', 'chicago', 'denver', 'boston']:
        destination = next(d for d in model['destinations'] if d['id'].endswith('market-' + suffix))
        candidates = [i for i in range(SIZE) if all(matrix['status'][g][i] == 'routed' for g in range(3))]
        index = min(candidates, key=lambda i: (coordinates[i][0] - destination['longitude']) ** 2 + (coordinates[i][1] - destination['latitude']) ** 2)
        for gi, gateway in enumerate(model['gateways']):
            body, receipt = fetch(route_url(gateway['roadAccess'], coordinates[index]))
            route = body['routes'][0]
            samples.append({'nearCity': suffix, 'cellIndex': index, 'requestedDestination': coordinates[index],
                'gatewayId': gateway['id'], 'tableDistanceMeters': matrix['distanceMeters'][gi][index],
                'routeDistanceMeters': route['distance'], 'tableDurationSeconds': matrix['durationSeconds'][gi][index],
                'routeDurationSeconds': route['duration'], 'receipt': receipt,
                'identicalSnappedDestination': body['waypoints'][-1]['location'] == matrix['snappedDestinations'][index],
                **compare(route['distance'], matrix['distanceMeters'][gi][index])})
            print(f'Independent sample {len(samples)}/12 {suffix}/{gateway["id"]}: {samples[-1]["absoluteDifferenceMeters"]:.3f} m difference', flush=True)
    report = {'status': 'passed' if all(x['withinTolerance'] and x['identicalSnappedDestination'] for x in samples) else 'failed',
        'acceptanceTolerance': {'absoluteMeters': 250, 'relativeFraction': .0001, 'rule': 'Both bounds must pass; this is a cross-API validation tolerance, not pricing rounding. Source values remain unchanged.'},
        'namedMatrixProbe': probe_receipt, 'namedComparisons': named,
        'gridRouteSamples': samples, 'maxNamedDifferenceMeters': max(x['absoluteDifferenceMeters'] for x in named),
        'maxGridSampleDifferenceMeters': max(x['absoluteDifferenceMeters'] for x in samples),
        'scope': 'All114 preserved named-route pairs compared with one3×38Table response, plus12 fresh Route requests at4 geographically distributed new grid centers. This does not certify the geometry of all161838 table paths or exact equality between Table and Route algorithms.'}
    (HERE / 'comparisons.json').write_text(json.dumps(report, indent=2) + '\n')
    assert report['status'] == 'passed', 'Independent comparison failed; source must not be frozen'
    audit.update({'status': 'passed', 'comparisonReportSha256': sha((HERE / 'comparisons.json').read_bytes()),
        'namedComparisons': 114, 'independentGridRouteSamples': 12, 'independentValidationRequests': 13,
        'maxNamedDistanceDifferenceMeters': report['maxNamedDifferenceMeters'],
        'maxGridSampleDistanceDifferenceMeters': report['maxGridSampleDifferenceMeters'],
        'minimumObservedGridRequestStartSpacingSeconds': minimum_spacing,
        'maximumGridResponseLatencySeconds': max(r['elapsedSeconds'] for r in grid_receipts),
        'meanGridResponseLatencySeconds': sum(r['elapsedSeconds'] for r in grid_receipts)/len(grid_receipts),
        'comparisonNote': report['acceptanceTolerance']['rule']})
    (HERE / 'validation.json').write_text(json.dumps(audit, indent=2) + '\n')
    progress.update(phase='validated', lastUpdatedAt=now()); write_progress(progress)
    print('PASSED', audit['matrixSha256'], flush=True)


if __name__ == '__main__':
    assert sys.argv[1:] == ['--fetch-checks'], 'Explicit --fetch-checks required; this makes13 serial public requests'
    main()
