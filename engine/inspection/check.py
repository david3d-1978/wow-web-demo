"""Check the browser package against a local client without a game worker."""

from engine.casc.archive import read, chunks
from engine.formats.binary import u


def main():
    parts = dict(chunks(read(124298), False))
    if not read(u(parts["SFID"])):
        raise ValueError("无法读取狮鹫模型的 SKIN 数据")


if __name__ == "__main__":
    main()
