"""Shared local asset pipeline. All paths resolve from the installed tree."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
