"""Choose the validation procedure available in this installation."""

from engine import ROOT
from engine.casc.client import main

if __name__ == "__main__":
    if (ROOT / "apps/game/content.py").is_file():
        main("apps.game.content")
    else:
        main("engine.inspection.check")
