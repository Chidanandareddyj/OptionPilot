import unittest

import numpy as np
import pandas as pd

from build import FEATURES, TARGET, make_tables, walk_forward


def example():
    dates = pd.bdate_range("2025-01-01", periods=30)
    return pd.DataFrame({
        "symbol": "NIFTY", "date": dates, "spot": 100 + np.arange(30),
        "expiry": [dates[25]] * 25 + [dates[-1]] * 4 + [dates[-1] + pd.Timedelta(days=30)],
        "settlement": [None] * 25 + [127] + [None] * 3 + [128],
        "lot": 50, "strike": 120, "CE": 3, "PE": 2, "listed": True,
    })


class TestTables(unittest.TestCase):
    def test_expiry_and_replay(self):
        tables = make_tables(example())
        t = tables["training"]
        self.assertEqual(len(t), 9)
        self.assertAlmostEqual(t.iloc[0][TARGET], np.log(127 / 120))
        self.assertEqual(t.iloc[5].dte, 6)
        self.assertEqual(tables["atm_replay"].iloc[0].both_gross, 100)
        self.assertTrue(set(FEATURES).isdisjoint({TARGET, "settlement", "CE", "PE", "expiry"}))

    def test_no_future_features(self):
        d = example()
        before = make_tables(d)["training"]
        d.loc[25, ["spot", "settlement"]] = [130, 130]
        after = make_tables(d)["training"]
        pd.testing.assert_frame_equal(before.iloc[:5][FEATURES], after.iloc[:5][FEATURES])
        self.assertNotEqual(before.iloc[0][TARGET], after.iloc[0][TARGET])

    def test_missing_final_and_duplicate_fail(self):
        d = example()
        with self.assertRaises(ValueError):
            make_tables(d.drop(25))
        with self.assertRaises(ValueError):
            make_tables(pd.concat([d, d]))

    def test_purging(self):
        d = example()
        train, valid = walk_forward(make_tables(d)["training"], d.date[27], d.date[29])
        self.assertEqual(len(train), 5)
        self.assertEqual(len(valid), 2)
        self.assertLess(train.expiry.max(), valid.date.min())

class TestLegacy(unittest.TestCase):
    def test_issue_drops_affected_windows(self):
        d = example().assign(symbol="TCS").astype({"spot":"float64"})
        d.loc[23:, "spot"] /= 2
        d.loc[23:, "settlement"] /= 2
        # Keep a second unaffected symbol in the test panel.
        data = pd.concat([d, example()])
        train = make_tables(data, [("TCS", d.date[23])])["training"]
        self.assertEqual(set(train.symbol), {"NIFTY"})

    def test_unverified_lot_affects_replay_only(self):
        d = example().astype({"lot": "float64"})
        d.loc[20, "lot"] = np.nan
        tables = make_tables(d)
        self.assertEqual(len(tables["training"]), 9)
        self.assertEqual(len(tables["atm_replay"]), 8)

    def test_settlement_and_lot(self):
        from legacy import derivatives
        blob = (b"FUTIDX,NIFTY,25-Jan-2024,0,XX,100,101,99,100,100.5,20,1,500,0,25-JAN-2024,\n"
                b"FUTIDX,NIFTY,29-Feb-2024,0,XX,100,101,99,100,100,20,1,500,0,25-JAN-2024,\n"
                b"OPTIDX,NIFTY,29-Feb-2024,100,CE,2,3,1,2,2,10,1,150,0,25-JAN-2024,\n")
        row = derivatives(blob, "2024-01-25", False)["NIFTY"]
        self.assertEqual(row["settlement"], 100.5)
        self.assertEqual(row["expiry"], "2024-02-29")
        self.assertEqual(row["lot"], 50)
        with self.assertRaises(ValueError):
            derivatives(blob, "2024-01-24", False)
    def test_rescheduled_expiry_keeps_original_dte(self):
        d = example()
        d["date"] = pd.bdate_range(end="2023-06-28", periods=30)
        d["expiry"] = ["2023-06-29"] * 29 + ["2023-07-27"]
        train = make_tables(d)["training"]
        self.assertEqual(train.iloc[-1].dte, 2)
        self.assertEqual(train.iloc[-1].expiry, pd.Timestamp("2023-06-28"))
        self.assertAlmostEqual(train.iloc[-1][TARGET], np.log(128 / 128))
