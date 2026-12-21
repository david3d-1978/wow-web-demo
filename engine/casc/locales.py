"""Language selection for the public CASC root. No client or disk I/O on import."""

from functools import lru_cache
import struct
import re

import numpy as np

# TSFM locale flags. Store just the supported flags in one byte per record.
FLAGS = {"zhCN": 0x40, "enUS": 0x02, "enGB": 0x200}
BITS = {"zhCN": 1, "enUS": 2, "enGB": 4}
PROBES = (921760, 1349477, 1376213)  # Mount, Map, TransmogSet


_TEST_NAME = re.compile(r"\[(?:PH|DND|DNT)\]|\(PH\)|\bModel Test\b", re.I)


def valid_name(text):
    return bool(
        text
        and len(text) <= 160
        and "|" not in text
        and text.isprintable()
        and not _TEST_NAME.search(text)
    )


class LocaleIndex:
    """A single sorted index; resolve() is provided by the archive backend."""

    def load_root(self, root, declared=(), preference=""):
        ids, contents, masks, protected = [], [], [], []
        p = root[4]
        while p < len(root):
            n, locale, flags, layout, _ = struct.unpack_from("<4IB", root, p)
            p += 17
            mask = sum(BITS[k] for k, bit in FLAGS.items() if locale & bit)
            if mask and not flags & 0x80 and n:
                block = np.cumsum(np.frombuffer(root, "<u4", n, p) + 1, dtype="u4") - 1
                ids.append(block)
                contents.append(np.frombuffer(root, "V16", n, p + 4 * n))
                masks.append(np.full(n, mask, dtype="u1"))
                if layout & 0x08000000:
                    protected.append(block)
            p += n * (20 if layout & 0x10000000 else 28)
        if p != len(root) or not ids:
            raise ValueError("Missing zhCN/enUS/enGB CASC root entries")
        self.protected = (
            np.sort(np.concatenate(protected)) if protected else np.empty(0, dtype="u4")
        )
        ids = np.concatenate(ids)
        order = ids.argsort(kind="stable")
        self.ids = ids[order]
        self.contents = np.concatenate(contents)[order]
        self.masks = np.concatenate(masks)[order]

        # An index advertises all regions, including absent download chunks.
        # Do not mistake a shared file (or installed speech) for an installed text pack.
        available = set()
        for fid in PROBES:
            for i in self._entries(fid):
                mask = int(self.masks[i])
                if mask & 1 and mask & 6:
                    continue
                try:
                    self.resolve(bytes(self.contents[i]))
                except KeyError:
                    continue
                available.update(k for k, bit in BITS.items() if bit & mask)
        declared = [k for k in declared if k in BITS]
        available = (
            available or set(declared) or {preference if preference in BITS else "zhCN"}
        )
        if {"enUS", "enGB"} <= available:
            # Retail commonly ships one enUS|enGB text block.
            english = next(
                (k for k in [preference, *declared] if k in ("enUS", "enGB")), "enUS"
            )
            available.discard("enGB" if english == "enUS" else "enUS")
        selected = [preference, *declared, *BITS]
        self.locales = tuple(dict.fromkeys(k for k in selected if k in available))
        self.locale = self.locales[0]

    def _entries(self, fid):
        if not 0 < fid < 2**32:
            return
        i = int(self.ids.searchsorted(np.uint32(fid), side="right")) - 1
        while i >= 0 and self.ids[i] == fid:
            yield i
            i -= 1

    @lru_cache(maxsize=32768)
    def locate(self, fid, locale=None, *, fallback=True):
        """Prefer the requested locale, then the other English region, then the other language."""
        locale = locale or self.locale
        if locale not in BITS:
            raise ValueError("Expected zhCN, enUS or enGB")
        first = BITS[locale]
        priorities = (first,) if first == 1 else (first, 6 ^ first)
        if fallback:
            priorities += (6 if first == 1 else 1,)
        seen = 0
        for bit in priorities:
            for i in self._entries(fid):
                mask = int(self.masks[i])
                if mask & bit and not mask & seen:
                    try:
                        return self.resolve(bytes(self.contents[i]))
                    except KeyError:
                        continue
            seen |= bit
        raise KeyError(f"File {fid} unavailable")
