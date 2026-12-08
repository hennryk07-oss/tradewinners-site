import tempfile
import unittest
from pathlib import Path

from tradewinners_engine.flash_bot_session import FlashBotSessionLedger


class FlashBotSessionLedgerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ledger = FlashBotSessionLedger(str(Path(self.tmp.name) / "flash.sqlite3"))
        self.session = self.ledger.start("VRTC123456", "demo", 2)

    def tearDown(self):
        self.tmp.cleanup()

    def test_session_limit_is_one_to_five(self):
        for value in (0, 6, -1):
            with self.assertRaises(ValueError):
                self.ledger.start("VRTC123456", "demo", value)

    def test_only_digits_two_through_nine_are_authorized(self):
        for digit in (0, 1):
            with self.assertRaisesRegex(ValueError, "2 through 9"):
                self.ledger.authorize_entry(
                    self.session["session_id"], contract_type="DIGITMATCH",
                    digit=digit, signal_id="signal-0001", tick_epoch=100,
                )
        for digit in range(2, 10):
            result = self.ledger.authorize_entry(
                self.session["session_id"], contract_type="DIGITMATCH",
                digit=digit, signal_id=f"signal-{digit:04d}", tick_epoch=100 + digit,
            )
            self.assertTrue(result["authorized"])

    def test_non_digit_match_contract_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Digit Match"):
            self.ledger.authorize_entry(
                self.session["session_id"], contract_type="DIGITODD",
                digit=3, signal_id="signal-0001", tick_epoch=100,
            )

    def test_one_open_contract_and_fresh_post_settlement_tick(self):
        sid = self.session["session_id"]
        self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=4,
                                    signal_id="signal-0001", tick_epoch=100)
        self.ledger.record_open(sid, "contract-1", signal_id="signal-0001",
                                digit=4, entry_tick_epoch=100)
        with self.assertRaisesRegex(ValueError, "unresolved"):
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=5,
                                        signal_id="signal-0002", tick_epoch=101)
        self.ledger.settle(sid, "contract-1", profit=0.25, result="WIN", settled_at=101)
        with self.assertRaisesRegex(ValueError, "fresh tick"):
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=5,
                                        signal_id="signal-0002", tick_epoch=101)
        with self.assertRaisesRegex(ValueError, "Duplicate signal"):
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=5,
                                        signal_id="signal-0001", tick_epoch=102)
        self.assertTrue(self.ledger.authorize_entry(
            sid, contract_type="DIGITMATCH", digit=5,
            signal_id="signal-0002", tick_epoch=102,
        )["authorized"])

    def test_session_completes_at_configured_settled_trade_limit(self):
        sid = self.session["session_id"]
        for index, digit in enumerate((2, 9), start=1):
            signal = f"signal-{index:04d}"
            tick = 100 + (index * 10)
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=digit,
                                        signal_id=signal, tick_epoch=tick)
            contract = f"contract-{index}"
            self.ledger.record_open(sid, contract, signal_id=signal,
                                    digit=digit, entry_tick_epoch=tick)
            snapshot = self.ledger.settle(sid, contract, profit=0.5, result="WIN",
                                          settled_at=tick + 1)
        self.assertEqual(snapshot["status"], "COMPLETED")
        self.assertEqual(snapshot["completed_trades"], 2)
        self.assertEqual(snapshot["wins"], 2)
        self.assertEqual(snapshot["realized_profit"], 1.0)
        with self.assertRaisesRegex(ValueError, "not running"):
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=3,
                                        signal_id="signal-0003", tick_epoch=130)

    def test_duplicate_settlement_is_idempotent(self):
        sid = self.session["session_id"]
        self.ledger.record_open(sid, "contract-1", signal_id="signal-0001",
                                digit=7, entry_tick_epoch=100)
        first = self.ledger.settle(sid, "contract-1", profit=-0.35,
                                   result="LOSS", settled_at=101)
        second = self.ledger.settle(sid, "contract-1", profit=-0.35,
                                    result="LOSS", settled_at=101)
        self.assertEqual(first["completed_trades"], second["completed_trades"])
        self.assertEqual(second["realized_profit"], -0.35)

    def test_stop_blocks_new_entries_but_preserves_open_contract(self):
        sid = self.session["session_id"]
        self.ledger.record_open(sid, "contract-1", signal_id="signal-0001",
                                digit=8, entry_tick_epoch=100)
        stopped = self.ledger.stop(sid)
        self.assertEqual(stopped["status"], "STOPPED")
        self.assertEqual(stopped["trades"][0]["status"], "OPEN")
        with self.assertRaisesRegex(ValueError, "not running"):
            self.ledger.authorize_entry(sid, contract_type="DIGITMATCH", digit=8,
                                        signal_id="signal-0002", tick_epoch=102)


if __name__ == "__main__":
    unittest.main()
