"""Local CASC checks. No audio files are extracted."""

import unittest

from engine.inspection.mount_audio import catalog, profile
from engine.inspection.rides import travel_mounts, packet
from engine.inspection.wmo_audio import playlist
import struct
import json


class MountAudioTests(unittest.TestCase):
    def test_coverage(self):
        profiles = catalog()
        self.assertEqual(
            len(profiles), sum(not row["locked"] for row in travel_mounts().values())
        )
        self.assertGreater(len(profiles), 0)
        self.assertGreater(
            sum(bool(row["cast"]) for row in profiles.values()), 0.8 * len(profiles)
        )
        for row in profiles.values():
            for group in row["cues"].values():
                self.assertTrue(0 < len(group) <= 6)
            for delay, name in row["cast"]:
                self.assertIn(name, row["cues"])
                self.assertLessEqual(delay, 1500)
        print(
            "Ride profiles",
            len(profiles),
            "cast",
            sum(bool(row["cast"]) for row in profiles.values()),
        )

    def test_profiles(self):
        self.assertEqual(profile(2404, 129), {})
        horse = profile(2404, 6)
        gryphon = profile(17697, 129)
        bird = profile(38046, 417)
        self.assertNotEqual(gryphon["cues"]["wing"], bird["cues"]["wing"])
        self.assertNotEqual(horse["cues"]["wood"], horse["cues"]["dirt"])
        self.assertNotEqual(horse["cues"]["summon0"], bird["cues"]["summon0"])
        self.assertIn("step", [event[1] for event in horse["events"][5]])
        self.assertIn("wing", [event[1] for event in gryphon["events"][229]])
        self.assertTrue(profile(112642, 1744)["override"])

    def test_special_alias(self):
        key = "ride-2922-140847"
        row = travel_mounts().get(key)
        if not row or row["locked"]:
            self.skipTest("Stone sentinel not installed")
        info = profile(row["display"], row["mount"])
        self.assertIn(500, [t for t, _ in info["cast"]])
        self.assertIn("fd1", [k for _, k in info["events"][94]])
        payload = packet(row)
        size = struct.unpack_from("<I", payload)[0]
        actor = json.loads(payload[4 : 4 + size])["actor"]
        self.assertEqual(actor["mountInfo"]["actions"]["special"], 94)
        self.assertTrue(actor["clips"]["94"][1])

    def test_locations(self):
        self.assertEqual(playlist(87)["family"], 12)
        self.assertNotEqual(playlist(87)["day"], playlist(87)["night"])
        self.assertEqual(playlist(1519, 5754, 27366, True)["zone"], 156)
        self.assertEqual(playlist(1519)["zone"], 13)
        self.assertNotEqual(playlist(40)["day"], playlist(87)["day"])


if __name__ == "__main__":
    unittest.main()
