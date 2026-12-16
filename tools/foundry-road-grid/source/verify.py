"""Independent sampled Route comparisons; run only after serial acquisition ends."""
import json
from pathlib import Path
from acquire import HERE, ROOT, CACHE, ROUTE, canonical, centers, compare, fetch, sha


def route_url(start, end):
    return ROUTE + ';'.join(','.join(str(v) for v in p) for p in [start, end]) + '?overview=false&steps=false&alternatives=false&generate_hints=false'


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    model = json.loads((ROOT / 'apps/web/public/maps/isocost-grid.json').read_text())
    matrix = json.loads((HERE / 'matrix.json').read_text())
    audit = json.loads((HERE / 'validation.json').read_text())
    probe_raw = Path('/private/tmp/fcf-road-table-probe.json').read_bytes()
    probe = json.loads(probe_raw)
    probe_receipt = json.loads(Path('/private/tmp/fcf-road-table-probe-source.json').read_text())
    assert probe_receipt['responseSha256'] == sha(probe_raw)
    assert probe_receipt['sourceSnapshotId'] == model['sourceSnapshotId']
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
    # Two previously observed discrepancies receive fresh independent Route requests.
    denver = next(d for d in model['destinations'] if d['id'].endswith('market-denver'))
    fresh_denver = []
    for gateway in model['gateways'][1:]:
        body, receipt = fetch(route_url(gateway['roadAccess'], [denver['longitude'], denver['latitude']]))
        assert len(body['routes']) == 1
        reference = next(x for x in named if x['gatewayId'] == gateway['id'] and x['destinationId'] == denver['id'])
        fresh_denver.append({'gatewayId': gateway['id'], 'destinationId': denver['id'], 'receipt': receipt,
            'freshDistanceMeters': body['routes'][0]['distance'], 'freshDurationSeconds': body['routes'][0]['duration'],
            'frozenDistanceMeters': reference['frozenRouteDistanceMeters'], 'tableDistanceMeters': reference['tableDistanceMeters'],
            **compare(body['routes'][0]['distance'], reference['tableDistanceMeters'])})
    coordinates = centers(matrix['grid']); samples = []
    for suffix in ['los-angeles', 'chicago', 'denver', 'boston']:
        destination = next(d for d in model['destinations'] if d['id'].endswith('market-' + suffix))
        candidates = [i for i in range(24000) if all(matrix['status'][g][i] == 'routed' for g in range(3))]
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
    report = {'status': 'passed' if all(x['withinTolerance'] and x['identicalSnappedDestination'] for x in samples) and all(x['withinTolerance'] for x in fresh_denver) else 'failed',
        'acceptanceTolerance': {'absoluteMeters': 250, 'relativeFraction': .0001, 'rule': 'Both bounds must pass; this is a cross-API validation tolerance, not pricing rounding. Source values remain unchanged.'},
        'namedMatrixProbe': probe_receipt, 'namedComparisons': named, 'freshDenverComparisons': fresh_denver,
        'gridRouteSamples': samples, 'maxNamedDifferenceMeters': max(x['absoluteDifferenceMeters'] for x in named),
        'maxGridSampleDifferenceMeters': max(x['absoluteDifferenceMeters'] for x in samples),
        'scope': 'All114 frozen named-route pairs compared with one3×38Table response, plus12 fresh Route requests at4 geographically distributed grid centers and2 fresh Denver requests. This does not certify the geometry of all40314 table paths or exact equality between Table and Route algorithms.'}
    (HERE / 'comparisons.json').write_text(json.dumps(report, indent=2) + '\n')
    (HERE / 'named-matrix-probe.json').write_bytes(probe_raw)
    assert report['status'] == 'passed', 'Independent comparison failed; source must not be frozen'
    audit.update({'status': 'passed', 'comparisonReportSha256': sha((HERE / 'comparisons.json').read_bytes()),
        'namedComparisons': 114, 'independentGridRouteSamples': 12, 'freshDenverRequests': 2,
        'maxNamedDistanceDifferenceMeters': report['maxNamedDifferenceMeters'],
        'maxGridSampleDistanceDifferenceMeters': report['maxGridSampleDifferenceMeters'],
        'comparisonNote': report['acceptanceTolerance']['rule']})
    (HERE / 'validation.json').write_text(json.dumps(audit, indent=2) + '\n')
    print('PASSED', audit['matrixSha256'], flush=True)


if __name__ == '__main__':
    main()
