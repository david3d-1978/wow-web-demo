"""Read local, unencrypted CASC assets. All lookup structures live in RAM."""

import hashlib
import struct
import zlib
from bisect import bisect_right
from functools import lru_cache

import numpy as np
from engine.casc.client import configured_home, locate

game, build, _version = locate(configured_home())
data = game / "Data" / "data"
config = dict(
    line.split(" = ", 1)
    for line in (game / "Data" / "config" / build[:2] / build[2:4] / build)
    .read_text()
    .splitlines()
    if " = " in line
)


class EncryptedResource(ValueError):
    """The requested resource contains non-public BLTE data."""

    def __init__(self):
        super().__init__("资源或其依赖包含加密数据，当前无法预览。")


def _header(f, loc, size):
    f.seek(loc & 0x3FFFFFFF)
    head = f.read(8)
    if not head.startswith(b"BLTE"):
        f.seek(22, 1)
        head = f.read(8)
        size -= 30
    if not head.startswith(b"BLTE"):
        raise ValueError("Missing BLTE header")
    offset = int.from_bytes(head[4:8], "big")
    if offset and (not 12 <= offset <= size or (offset - 12) % 24):
        raise ValueError("Invalid BLTE block table")
    return size, offset


def read_pos(pos, *, public_prefix=False):
    """Read BLTE in blocks so the large encoding table needs no second full copy."""
    loc = int.from_bytes(pos[:5], "big")
    size = int.from_bytes(pos[5:], "little")

    def decode(b):
        if not b:
            raise ValueError("Missing BLTE block")
        if b[0] == 69:
            raise EncryptedResource()
        if b[0] == 78:
            return b[1:]
        if b[0] == 90:
            return zlib.decompress(b[1:])
        raise ValueError(f"Unsupported BLTE {b[:5]}")

    with open(data / f"data.{loc >> 30:03}", "rb") as f:
        size, offset = _header(f, loc, size)
        if not offset:
            return decode(f.read(size - 8))
        table = f.read(offset - 8)
        result = bytearray()
        for (n,) in struct.iter_unpack(">I20x", table[4:]):
            block = f.read(n)
            # Some multi-section DB2 files end with non-public sections.
            # Only the DB2 reader may opt into a prefix and must check section bounds.
            if public_prefix and block[:1] == b"E":
                break
            result.extend(decode(block))
        return result


class Index:
    """Resolve FileDataID -> content key -> encoding page -> local CASC archive."""

    def __init__(self):
        # Sort the native 9-byte archive keys by the first eight bytes. Keep
        # the ninth byte for exact comparisons and prefer newer index entries.
        rows = []
        for path in sorted(data.glob("*.idx")):
            raw = path.read_bytes()
            rows.append(
                np.frombuffer(
                    raw, "V18", struct.unpack_from("<I", raw, 32)[0] // 18, 40
                )
            )
        records = np.concatenate(rows)
        del rows
        prefix = np.ndarray(len(records), ">u8", buffer=records, strides=(18,)).astype(
            "uint64"
        )
        order = prefix.argsort(kind="stable")
        prefix = prefix[order]
        records = records[order]
        del order
        # Duplicate keys are common in patched clients.
        keys = np.ndarray(len(records), "V9", buffer=records, strides=(18,))
        keep = np.r_[keys[:-1] != keys[1:], True]
        self.prefix = prefix[keep]
        self.positions = records[keep]
        del records, prefix, keys, keep

        encoding = read_pos(
            self.archive(bytes.fromhex(config["encoding"].split()[1])[:9])
        )
        if encoding[:2] != b"EN":
            raise ValueError("Unsupported CASC encoding table")
        self.page_size = int.from_bytes(encoding[5:7], "big") * 1024
        count = int.from_bytes(encoding[9:13], "big")
        start = 22 + int.from_bytes(encoding[18:22], "big")
        self.first = [
            bytes(encoding[p : p + 16]) for p in range(start, start + count * 32, 32)
        ]
        start += count * 32
        # Only content-key pages are needed, not the secondary encoding metadata.
        if not isinstance(encoding, bytearray):
            encoding = bytearray(encoding)
        del encoding[start + count * self.page_size :]
        del encoding[:start]
        self.pages = encoding
        root_key = bytes.fromhex(config["root"])
        root = read_pos(self.resolve(root_key))
        if (
            hashlib.md5(root).digest() != root_key
            or root[:4] != b"TSFM"
            or root[8] != 2
        ):
            raise ValueError("Unsupported or incomplete CASC root")
        # Retain just the zhCN FileDataIDs and content keys in sorted arrays.
        ids, contents, protected = [], [], []
        p = root[4]
        while p < len(root):
            n, locale, flags, layout, _ = struct.unpack_from("<4IB", root, p)
            p += 17
            if locale & 0x40 and not flags & 0x80 and n:
                ids.append(
                    np.cumsum(np.frombuffer(root, "<u4", n, p) + 1, dtype="u4") - 1
                )
                contents.append(np.frombuffer(root, "V16", n, p + 4 * n))
                if layout & 0x08000000:
                    protected.append(ids[-1])
            p += n * (20 if layout & 0x10000000 else 28)
        if p != len(root) or not ids:
            raise ValueError("Missing zhCN CASC root entries")
        self.protected = (
            np.sort(np.concatenate(protected)) if protected else np.empty(0, dtype="u4")
        )
        ids = np.concatenate(ids)
        contents = np.concatenate(contents)
        del root
        order = ids.argsort(kind="stable")
        self.ids = ids[order]
        self.contents = contents[order]

    def archive(self, key):
        prefix = np.uint64(int.from_bytes(key[:8], "big"))
        i = int(self.prefix.searchsorted(prefix, side="right")) - 1
        while i >= 0 and self.prefix[i] == prefix:
            row = bytes(self.positions[i])
            if row[:9] == key:
                return row[9:]
            i -= 1
        raise KeyError("CASC entry unavailable locally")

    def resolve(self, key):
        page = bisect_right(self.first, key) - 1
        if page >= 0:
            base = page * self.page_size
            p = self.pages.find(key, base, base + self.page_size)
            if p >= base + 6:
                for j in range(self.pages[p - 6]):
                    offset = p + 16 + j * 16
                    try:
                        return self.archive(self.pages[offset : offset + 9])
                    except KeyError:
                        continue
        raise KeyError("No local encoding")

    @lru_cache(maxsize=32768)
    def locate(self, fid):
        i = int(self.ids.searchsorted(np.uint32(fid), side="right")) - 1
        while i >= 0 and self.ids[i] == fid:
            try:
                return self.resolve(bytes(self.contents[i]))
            except KeyError:
                i -= 1
        raise KeyError(f"File {fid} unavailable")

    @lru_cache(maxsize=4096)
    def encrypted(self, fid):
        """Only probe flagged files. A DB2 with a public prefix is not wholly locked."""
        i = self.protected.searchsorted(np.uint32(fid))
        if i >= len(self.protected) or self.protected[i] != fid:
            return False
        try:
            pos = self.locate(fid)
            loc = int.from_bytes(pos[:5], "big")
            with open(data / f"data.{loc >> 30:03}", "rb") as f:
                _, offset = _header(f, loc, int.from_bytes(pos[5:], "little"))
                if offset:
                    f.seek(offset - 8, 1)
                return f.read(1) == b"E"
        except (KeyError, OSError, ValueError):
            return False

    @property
    def size(self):
        return (
            sum(
                arr.nbytes
                for arr in (self.ids, self.contents, self.positions, self.prefix)
            )
            + self.protected.nbytes
            + len(self.pages)
            + len(self.first) * 16
        )


index = Index()


def read(fid):
    return read_pos(index.locate(int(fid)))


def chunks(buf, rev=True):
    i = 0
    while i + 8 <= len(buf):
        tag, n = struct.unpack_from("<4sI", buf, i)
        yield (tag[::-1] if rev else tag).decode(), buf[i + 8 : i + 8 + n]
        i += 8 + n
