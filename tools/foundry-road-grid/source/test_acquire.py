import copy
import gzip
import hashlib
import json
import math
import unittest
from acquire import HERE, centers, classify, compare, validate_table


class AcquisitionTests(unittest.TestCase):
    def test_exact_grid_centers_and_order(self):
        points = centers({'bounds': [-125, 24, -66, 50], 'width': 200, 'height': 120})
        self.assertEqual(len(points), 24000)
        self.assertAlmostEqual(points[0][0], -124.8525)
        self.assertAlmostEqual(points[199][0], -66.1475)
        self.assertGreater(points[0][1], points[200][1])
        self.assertGreater(points[-1][1], 24)
        self.assertLess(points[0][1], 50)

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

    @unittest.skipUnless((HERE / 'matrix.json').exists(), 'Live acquisition not complete')
    def test_full_matrix_coverage_null_policy_and_source_consistency(self):
        matrix = json.loads((HERE / 'matrix.json').read_text())
        receipts = json.loads((HERE / 'request-receipts.json').read_text())
        self.assertEqual(sum(matrix['land']), 13438)
        indices = [i for r in receipts for i in r['cellIndices']]
        self.assertEqual(indices, [i for i, land in enumerate(matrix['land']) if land])
        self.assertEqual(len(receipts), 139)
        for receipt in receipts:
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
            self.assertEqual(len(matrix['status'][g]), 24000)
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
