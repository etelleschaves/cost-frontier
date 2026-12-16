"""Regression checks against the nine frozen polylines, not gateway-name heuristics."""
import copy
import json
import unittest
from pathlib import Path
from build_routes import hamburg_passage, validate, dedupe_adjacent

ROOT = Path(__file__).resolve().parent

class CorridorLabels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.routes = json.loads((ROOT / 'routes.json').read_text())

    def test_three_hamburg_passages_match_geometry(self):
        expected = {'la': 'English Channel', 'sav': 'North of Scotland', 'ny': 'North of Scotland'}
        for gateway, passage in expected.items():
            route = next(r for r in self.routes if r['id'].endswith(':DEHAM:' + gateway))
            self.assertEqual(hamburg_passage(route['geometry']), passage)
            self.assertIn(passage, route['via'])
        validate(self.routes)

    def test_original_east_coast_annotation_regression_is_rejected(self):
        for gateway in ['sav', 'ny']:
            routes = copy.deepcopy(self.routes)
            route = next(r for r in routes if r['id'].endswith(':DEHAM:' + gateway))
            route['via'] = ['English Channel' if x == 'North of Scotland' else x for x in route['via']]
            with self.assertRaisesRegex(AssertionError, 'disagrees with geometry'):
                validate(routes)

    def test_la_cannot_be_mislabeled_as_northern_route(self):
        routes = copy.deepcopy(self.routes)
        route = next(r for r in routes if r['id'].endswith(':DEHAM:la'))
        route['via'] = ['North of Scotland' if x == 'English Channel' else x for x in route['via']]
        with self.assertRaisesRegex(AssertionError, 'disagrees with geometry'):
            validate(routes)

    def test_remove_duplicate_joins_but_preserve_later_reentry(self):
        self.assertEqual(dedupe_adjacent(['Atlantic', 'Atlantic', 'Canal', 'Atlantic']), ['Atlantic', 'Canal', 'Atlantic'])
        routes = copy.deepcopy(self.routes)
        routes[0]['via'].insert(2, routes[0]['via'][1])
        with self.assertRaisesRegex(AssertionError, 'Repeated adjacent'):
            validate(routes)

    def test_all_geometry_distance_and_nonlabel_source_fields_unchanged(self):
        snapshots = ROOT.parents[2] / 'apps/web/public/snapshots/isocost'
        original_path = snapshots / 'fcf-isocost-warehouse-routes-2026-11-23-r1-osdk-2026-11-23T15-18-27-744Z/model.json'
        original = json.loads(original_path.read_text())['oceanRoutes']
        for current in self.routes:
            previous = next(r for r in original if r['id'].split(':ocean:')[1] == current['id'].split(':ocean:')[1])
            for key in current:
                if key not in ['id', 'originId', 'via']:
                    self.assertEqual(current[key], previous[key], key)

if __name__ == '__main__':
    unittest.main()
