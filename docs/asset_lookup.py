"""Compatibility entry point for the existing documented lookup commands."""

from pathlib import Path
from runpy import run_module
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    run_module("tools.asset_lookup", run_name="__main__")
