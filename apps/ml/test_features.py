import unittest
from math import erf, sqrt

import numpy as np
import pandas as pd

from features import implied, option_features, trailing


class MarketTests(unittest.TestCase):
    def test_black_inversion(self):
        premium = 100 * erf(.2 * sqrt(30/365) / (2 * sqrt(2)))
        chain = [(100, "CE", premium), (100, "PE", premium)]
        cost, iv, skew = option_features(chain, 100, 100, 30)
        self.assertAlmostEqual(cost, 2*premium/100)
        self.assertAlmostEqual(iv, .20)
        self.assertTrue(np.isnan(skew))
        self.assertTrue(np.isnan(implied(110, 100, 9, 20, "CE")))

    def test_skew_and_sparse_chains(self):
        chain = [(97, "PE", 2), (103, "CE", 1)]
        premium, atm, skew = option_features(chain, 100, 100, 30)
        self.assertTrue(np.isnan(premium) and np.isnan(atm))
        self.assertGreater(skew, 0)

    def test_rollover_no_future_or_current_volume_in_denominator(self):
        df = pd.DataFrame({"date": range(12), "symbol": "A", "contract": ["a"]*11 + ["b"],
                           "volume": [10]*10 + [30, 100], "spot": [100]*11 + [110],
                           "oi": [100]*10 + [110, 5]})
        features = trailing(df)
        self.assertAlmostEqual(features.relative_volume.iloc[10], 3)
        self.assertAlmostEqual(features.oi_change.iloc[10], .1)
        self.assertTrue(np.isnan(features.oi_change.iloc[-1]))
        self.assertAlmostEqual(features.momentum_10.iloc[-1], np.log(1.1))
        pd.testing.assert_frame_equal(features.iloc[:11], trailing(df.iloc[:11]))
