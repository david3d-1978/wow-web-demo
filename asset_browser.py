"""Standalone browser launcher. Also accepts --port, --listfile and --cache-mb."""

from runpy import run_module

if __name__ == "__main__":
    run_module("apps.asset-browser", run_name="__main__")
