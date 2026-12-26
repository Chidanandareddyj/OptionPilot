import unittest

import numpy as np
import pandas as pd

from evaluate import LEVELS, TARGET, historical
from report import interval, metrics


class TestEvaluation(unittest.TestCase):
    def test_baseline_is_symbol_and_horizon_specific(self):
        train = pd.DataFrame({"symbol": ["A"]*40 + ["B"]*20,
                              "dte": [4]*20 + [30]*20 + [4]*20,
                              TARGET: [.02]*20 + [-.8]*20 + [-.01]*20})
        test = pd.DataFrame({"symbol": ["B", "A", "A"], "dte": [4, 1, 30]}, index=[8, 1, 7])
        actual = historical(train, test)
        for column in actual.T:
            np.testing.assert_allclose(column, [-.01, .01, -.8])

    def test_scoring_uses_settlement_as_denominator(self):
        df = pd.DataFrame({TARGET: [np.log(1.25)]})
        for level in LEVELS:
            df[f"cat_{int(level*100)}"] = df[TARGET]
            df[f"hist_{int(level*100)}"] = 0.
        result = metrics(df).iloc[0]
        self.assertAlmostEqual(result.spot_mape, 20.)
        self.assertAlmostEqual(result.cat_mape, 0.)
        self.assertAlmostEqual(result.hist_pinball, np.log(1.25)/2)
        self.assertEqual(result.cat_coverage, 100)
        self.assertEqual(result.hist_coverage, 0)

    def test_bootstrap_preserves_paired_difference(self):
        df = pd.DataFrame({"expiry": [1, 1, 2, 3, 4, 5, 6, 6]})
        self.assertEqual(interval(df, pd.Series([-2.]*8)), [-2., -2.])
