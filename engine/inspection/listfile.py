"""Read local FileDataID lists without materialising the full text."""

import gzip


def rows(path):
    opener = gzip.open if path.suffix.lower() == ".gz" else open
    with opener(path, "rt", encoding="utf-8-sig") as stream:
        for line in stream:
            fid, _, name = line.strip().partition(";")
            if fid.isdecimal() and name:
                yield int(fid), name.replace("\\", "/")
