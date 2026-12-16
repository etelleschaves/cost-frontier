import copy
import gzip
import hashlib
import json
import math
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import acquire
from acquire import HERE, centers, classify, compare, validate_table, fetch


class AcquisitionTests(unittest.TestCase):
    def test_exact_grid_centers_and_order(self):
        points = centers({'bounds': [-125, 24, -66, 50], 'width': 400, 'height': 240})
        self.assertEqual(len(points), 96000)
        self.assertAlmostEqual(points[0][0], -124.92625)
        self.assertAlmostEqual(points[399][0], -66.07375)
        self.assertGreater(points[0][1], points[400][1])
        self.assertGreater(points[-1][1], 24)
        self.assertLess(points[0][1], 50)
        coarse = centers({'bounds': [-125,24,-66,50], 'width':200, 'height':120})
        self.assertFalse(set(round(p[0],9) for p in points) & set(round(p[0],9) for p in coarse))

    def test_snap_and_unreachable_are_not_estimates(self):
        self.assertEqual(classify(False, None, None), 'offshore')
        self.assertEqual(classify(True, 2000.01, 5000), 'snap-too-far')
        self.assertEqual(classify(True, 100, None), 'no-route')
        self.assertEqual(classify(True, 2000, 0), 'routed')

    def test_error_shapes_and_fallback_rejected(self):
        w = {'distance': 5, 'location': [-80, 30]}
        good = {'sources': [w] * 3, 'destinations': [w], 'distances': [[3], [None], [9]], 'durations': [[1], [None], [3]]}
        validate_table(good, 1)
        for mutate in [lambda x: x['distances'][0].append(4),
                       lambda x: x['durations'][1].__setitem__(0, 1),
                       lambda x: x['distances'][0].__setitem__(0, math.nan),
                       lambda x: x.update({'fallback_speed_cells': [[0, 0]]})]:
            bad = copy.deepcopy(good); mutate(bad)
            with self.assertRaises(AssertionError): validate_table(bad, 1)

    def test_comparison_both_limits_required(self):
        self.assertTrue(compare(2657811, 2658007.4)['withinTolerance'])
        self.assertFalse(compare(1500, 1600)['withinTolerance'])
        self.assertFalse(compare(10000300, 10000000)['withinTolerance'])

    def test_service_errors_stop_without_retries(self):
        for stdout in [b'{"code":"TooBig"}\n400', b'{}\n429', b'{}\n503', b'{"code":"TooBig"}\n200']:
            with tempfile.TemporaryDirectory() as temporary, patch.object(acquire, 'CACHE', Path(temporary)), \
                    patch.object(acquire.time, 'sleep'), patch.object(acquire.subprocess, 'run', return_value=subprocess.CompletedProcess([],0,stdout,b'')) as request:
                with self.assertRaises(RuntimeError): fetch('https://example.invalid/no-network')
                self.assertEqual(request.call_count, 1)
                self.assertEqual(list(Path(temporary).iterdir()), [])

    def test_very_slow_success_is_cached_then_stops(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(acquire, 'CACHE', Path(temporary)), \
                patch.object(acquire.time, 'sleep'), patch.object(acquire.time, 'monotonic', side_effect=[100,100,116]), \
                patch.object(acquire.subprocess, 'run', return_value=subprocess.CompletedProcess([],0,b'{"code":"Ok"}\n200',b'')) as request, \
                patch.object(acquire, 'archive_response', side_effect=lambda raw, receipt: receipt):
            with self.assertRaisesRegex(RuntimeError, 'overload'): fetch('https://example.invalid/no-network-slow')
            self.assertEqual(request.call_count, 1)
            self.assertEqual(len(list(Path(temporary).glob('*.json.gz'))), 1)

    @unittest.skipUnless((HERE / 'matrix.json').exists(), 'Live acquisition not complete')
    def test_full_matrix_coverage_null_policy_and_source_consistency(self):
        matrix = json.loads((HERE / 'matrix.json').read_text())
        receipts = json.loads((HERE / 'request-receipts.json').read_text())
        self.assertEqual(sum(matrix['land']), 53946)
        indices = [i for r in receipts for i in r['cellIndices']]
        self.assertEqual(indices, [i for i, land in enumerate(matrix['land']) if land])
        self.assertEqual(len(receipts), 557)
        requested_centers = centers(matrix['grid'])
        for receipt in receipts:
            requested = [[float(v) for v in point.split(',')] for point in receipt['sourceUrl'].split('/driving/',1)[1].split('?',1)[0].split(';')]
            self.assertEqual(requested[:3], matrix['gatewayRoadAccess'])
            self.assertEqual(requested[3:], [requested_centers[i] for i in receipt['cellIndices']])
            raw = gzip.decompress((HERE / receipt['responsePath']).read_bytes())
            self.assertEqual(hashlib.sha256(raw).hexdigest(), receipt['responseSha256'])
            body = json.loads(raw)
            for j, index in enumerate(receipt['cellIndices']):
                self.assertEqual(body['destinations'][j]['distance'], matrix['snapDistancesMeters'][index])
                for g in range(3):
                    if matrix['status'][g][index] == 'routed':
                        self.assertEqual(body['distances'][g][j], matrix['distanceMeters'][g][index])
                        self.assertEqual(body['durations'][g][j], matrix['durationSeconds'][g][index])
        for g in range(3):
            self.assertEqual(len(matrix['status'][g]), 96000)
            for i, status in enumerate(matrix['status'][g]):
                distance = matrix['distanceMeters'][g][i]; duration = matrix['durationSeconds'][g][i]
                self.assertEqual(status == 'offshore', not matrix['land'][i])
                if status == 'routed':
                    self.assertTrue(math.isfinite(distance) and distance >= 0)
                    self.assertTrue(math.isfinite(duration) and duration >= 0)
                    self.assertLessEqual(matrix['snapDistancesMeters'][i], 2000)
                else:
                    self.assertIsNone(distance); self.assertIsNone(duration)


if __name__ == '__main__': unittest.main()
