"""Regression checks for the release archive and its MIX name hashes."""
import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "strip-retail-from-mix.py"
spec = importlib.util.spec_from_file_location("strip_retail", SCRIPT)
strip = importlib.util.module_from_spec(spec)
spec.loader.exec_module(strip)
ARCHIVE = SCRIPT.parents[1] / strip.MIX


class StripRetailTest(unittest.TestCase):
    def test_filename_hashes(self):
        for name, expected in {
            "MPTEAMMD.INI": 0x095F0923,
            "MAJOR.PCX": 0xC9993215,
            "MPFREEFORALLMD.INI": 0xC0DC0681,
            "MPMODESCD.INI": 0x3C4AA0F9,
            "UI.INI": 0x66E0DB4B,
            "RULESCD.INI": 0xD22782A9,
        }.items():
            with self.subTest(name=name):
                self.assertEqual(strip.mix_hash(name), expected)

    def test_release_members(self):
        hashes = [h for h, _ in strip.members(ARCHIVE.read_bytes())]
        self.assertEqual(len(hashes), 13)
        for name in strip.RETAIL_MEMBERS:
            self.assertNotIn(strip.mix_hash(name), hashes, name)
        for name in ("MPMODESCD.INI", "UI.INI", "RULESCD.INI", "ARTCD.INI"):
            self.assertIn(strip.mix_hash(name), hashes, name)

    def test_strip_twice(self):
        with tempfile.TemporaryDirectory(prefix="strip-retail-test-") as folder:
            path = Path(folder) / ARCHIVE.name
            original = ARCHIVE.read_bytes()
            path.write_bytes(strip.build_mix([
                *strip.members(original), (0xC9993215, b"test"), (0xC9993215, b"again"),
            ]))
            for _ in range(2):
                self.assertEqual(strip.main(path), 0)
                self.assertEqual(path.read_bytes(), original)
