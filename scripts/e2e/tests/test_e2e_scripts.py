"""Tests for scripts/e2e. Run: python -m unittest discover -s scripts/e2e/tests"""
import importlib.util
import os
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(HERE)
sys.path.insert(0, SCRIPTS)


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(SCRIPTS, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class RunEnv(unittest.TestCase):
    def setUp(self):
        self.mod = load("e2e-run")

    def build(self, base):
        return self.mod.child_env(base, port=4300, out_dir="o", profiles_dir="p", slug="s", tree="t")

    def test_ac4_video_defaults_to_one(self):
        env = self.build({"PATH": "x"})
        self.assertEqual(env["E2E_VIDEO"], "1")

    def test_ac5_given_value_passes_unchanged(self):
        self.assertEqual(self.build({"E2E_VIDEO": "0"})["E2E_VIDEO"], "0")
        self.assertEqual(self.build({"E2E_VIDEO": "raw"})["E2E_VIDEO"], "raw")

    def test_lanes_share_the_main_tree_blob_store(self):
        # profileStore.mjs hard-links OPFS files to one blob store per volume;
        # every lane points at the main tree's, whatever tree it serves.
        env = self.build({})
        self.assertEqual(env["E2E_BLOBS_DIR"], self.mod.MAIN_TREE + "/redalert2/e2e/.opfs-blobs")
        self.assertEqual(self.build({"E2E_BLOBS_DIR": "x/.opfs-blobs"})["E2E_BLOBS_DIR"], "x/.opfs-blobs")


class LockLog(unittest.TestCase):
    def run_lock(self, root, *args):
        env = dict(os.environ, E2E_WT_ROOT=root, E2E_LOCK_SKIP_CPU="1")
        return subprocess.run([sys.executable, os.path.join(SCRIPTS, "e2e-lock.py"), *args],
                              capture_output=True, text=True, env=env, timeout=60)

    def test_ac8_release_appends_log_line(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertIn("acquired", self.run_lock(root, "acquire", "laneA").stdout)
            owner_file = os.path.join(root, ".e2e.lock", "owner")
            old = time.time() - 120
            os.utime(owner_file, (old, old))
            self.assertIn("released", self.run_lock(root, "release", "laneA").stdout)
            lines = open(os.path.join(root, ".e2e-lock.log"), encoding="utf-8").read().splitlines()
            self.assertEqual(len(lines), 1)
            when, owner, held = lines[0].split("\t")
            self.assertEqual(owner, "laneA")
            self.assertTrue(120 <= int(held) <= 130, held)
            self.assertRegex(when, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d")

    def test_non_owner_release_logs_nothing(self):
        with tempfile.TemporaryDirectory() as root:
            self.run_lock(root, "acquire", "laneA")
            self.assertIn("not the owner", self.run_lock(root, "release", "laneB").stdout)
            self.assertFalse(os.path.exists(os.path.join(root, ".e2e-lock.log")))


class StateRoot(unittest.TestCase):
    def test_env_override(self):
        import e2e_state
        with mock.patch.dict(os.environ, {"E2E_WT_ROOT": os.path.join(tempfile.gettempdir(), "zz")}):
            self.assertEqual(e2e_state.wt_root(), os.path.join(tempfile.gettempdir(), "zz"))


if __name__ == "__main__":
    unittest.main()
