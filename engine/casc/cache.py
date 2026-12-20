"""In-memory byte budget shared by the two local services."""

from collections import OrderedDict
from concurrent.futures import Future
from threading import Lock


class ByteLRU:
    """Account payload bytes, coalesce cold loads, never wait with the lock held."""

    def __init__(self, limit):
        self.limit = limit
        self.items = OrderedDict()
        self.pending = {}
        self.lock = Lock()
        self.used = self.peak = self.hits = self.misses = 0
        self.evictions = self.coalesced = self.bypassed = 0

    def get(self, key, create):
        with self.lock:
            if key in self.items:
                self.items.move_to_end(key)
                self.hits += 1
                return self.items[key][0]
            future = self.pending.get(key)
            leader = future is None
            if leader:
                future = self.pending[key] = Future()
                self.misses += 1
            else:
                self.coalesced += 1
        if not leader:
            return future.result()
        try:
            data = create()
            size = sum(map(len, data.values()))
            with self.lock:
                if size <= self.limit:
                    while self.used + size > self.limit:
                        _, (_, cost) = self.items.popitem(last=False)
                        self.used -= cost
                        self.evictions += 1
                    self.items[key] = (data, size)
                    self.used += size
                    self.peak = max(self.peak, self.used)
                else:
                    self.bypassed += 1
            future.set_result(data)
            return data
        except Exception as error:
            future.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]

    def stats(self):
        with self.lock:
            return dict(
                limit=self.limit,
                used=self.used,
                peak=self.peak,
                entries=len(self.items),
                pending=len(self.pending),
                hits=self.hits,
                misses=self.misses,
                evictions=self.evictions,
                coalesced=self.coalesced,
                bypassed=self.bypassed,
            )
