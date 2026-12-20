"""Run with python -B -m unittest test_cache (local client required)."""

import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic, sleep

from asset_worker import ByteLRU


class CacheTests(unittest.TestCase):
    def test_bytes_and_recency(self):
        c = ByteLRU(10)
        c.get("a", lambda: {"json": b"ab", "bin": b"cde"})
        c.get("b", lambda: {"img": bytes(4)})
        c.get("a", lambda: self.fail("should hit"))
        c.get("c", lambda: {"img": bytes(4)})
        self.assertEqual(list(c.items), ["a", "c"])
        c.get("d", lambda: {"img": bytes(9)})
        self.assertEqual(list(c.items), ["d"])
        self.assertEqual(c.used, 9)
        self.assertEqual(c.evictions, 3)
        self.assertEqual(c.get("huge", lambda: {"bin": bytes(20)}), {"bin": bytes(20)})
        self.assertEqual(list(c.items), ["d"])
        self.assertLessEqual(c.peak, c.limit)

    def test_coalesce_and_retry(self):
        c = ByteLRU(8)
        event = Event()

        def loader():
            self.assertTrue(event.wait(5))
            return {"img": b"one"}

        with ThreadPoolExecutor(4) as pool:
            jobs = [pool.submit(c.get, "shared", loader) for _ in range(4)]
            until = monotonic() + 3
            while c.stats()["coalesced"] != 3 and monotonic() < until:
                sleep(0.005)
            event.set()
            self.assertTrue(all(j.result() is jobs[0].result() for j in jobs))
        self.assertEqual(c.coalesced, 3)
        with self.assertRaises(ValueError):
            c.get("broken", lambda: int("x"))
        self.assertFalse(c.pending)
        self.assertEqual(c.get("broken", lambda: {"data": b"ok"})["data"], b"ok")


if __name__ == "__main__":
    unittest.main()
