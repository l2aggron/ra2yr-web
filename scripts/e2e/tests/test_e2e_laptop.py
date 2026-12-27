import hashlib
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest
from unittest import mock

from test_e2e_scripts import load


class MainTree(unittest.TestCase):
    def test_ac1_resources_follow_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            tree = Path(tmp).as_posix()
            with mock.patch.dict(os.environ, E2E_MAIN_TREE=tree):
                runner = load("e2e-run")
            env = runner.child_env({}, 4300, "out", "profiles", "test", "other")
            self.assertEqual(env["E2E_GAMERES_DIR"], tree + "/gameres-export")
            self.assertEqual(env["E2E_BLOBS_DIR"], tree + "/redalert2/e2e/.opfs-blobs")
            public = Path(tmp, "redalert2/public")
            dest = Path(tmp, "other/public")
            public.mkdir(parents=True)
            dest.mkdir(parents=True)
            for name in ("general.csf", "generalmd.csf"):
                (public / name).write_bytes(name.encode())
            runner.provide_csf(dest.parent)
            for name in ("general.csf", "generalmd.csf"):
                self.assertEqual((dest / name).read_bytes(), name.encode())


class Laptop(unittest.TestCase):
    data = b"\x00\xff\r\n" * 60000
    name = "test clip.mp4"

    def setUp(self):
        self.launcher = load("e2e-laptop")
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(mock.patch.dict(os.environ, {"E2E_WT_ROOT": tmp}, clear=True))
        self.out = Path(tmp, "tmp/test/out-laptop")
        self.codes = [0]
        self.copies = []
        self.scripts = []
        self.listings = []
        self.enterContext(mock.patch("subprocess.run", side_effect=self.process))
        self.sleep = self.enterContext(mock.patch("time.sleep"))

    def process(self, args, **kwargs):
        if args == ["git", "rev-parse", "--show-toplevel"]:
            return subprocess.CompletedProcess(args, 0, "D:/test tree\n")
        if args[0] != "ssh":
            self.assertEqual(args[2:6], ["--no-install", "--", "bash", "-c"])
            self.assertEqual(kwargs["cwd"], "D:/test tree")
            self.assertEqual(kwargs["env"]["GIT_LFS_SKIP_PUSH"], "1")
            self.scripts.append(args[-1])
            return subprocess.CompletedProcess(args, self.codes.pop(0))
        self.assertEqual(args[1], "laptop")
        if args[2].startswith("cat "):
            self.assertTrue(shlex.split(args[2])[-1].endswith("/out/" + self.name))
            kwargs["stdout"].write(self.copies.pop(0))
            return subprocess.CompletedProcess(args, 0)
        self.listings.append(args[2])
        listing = f"{hashlib.sha1(self.data).hexdigest()}  ./{self.name}\n" if self.copies else ""
        return subprocess.CompletedProcess(args, 0, listing)

    def launch(self, *options):
        return self.launcher.main(["test", *options, "--", "bun", "run", "e2e", "a 'test'"])

    def test_ac2_busy_retries(self):
        self.codes = [75, 0]
        self.assertEqual(self.launch(), 0)
        self.sleep.assert_called_once_with(10)
        self.assertEqual(len(self.scripts), 2)

    def test_ac2_timeout(self):
        self.codes = [75]
        self.assertEqual(self.launch("--wait-min", "0"), 75)
        self.sleep.assert_not_called()
        self.assertFalse(self.listings)

    def test_ac4_two_bad_copies(self):
        self.codes = [9]
        self.copies = [self.data[:204800], b"bad"]
        self.assertEqual(self.launch(), 4)
        self.assertFalse(self.copies)
        self.assertEqual(list(self.out.iterdir()), [])

    def test_ac5_retry_preserves_scenario_failure(self):
        self.codes = [9]
        self.copies = [b"bad", self.data]
        self.assertEqual(self.launch(), 9)
        self.assertEqual((self.out / self.name).read_bytes(), self.data)
        self.assertIn("-newer", self.listings[0])

    def test_ac5_missing_stamp(self):
        self.codes = [1]
        self.assertEqual(self.launch(), 1)
        self.assertFalse(self.out.exists())

    def test_environment(self):
        os.environ.update(E2E_VIDEO="0", E2E_ZOOM="a 'value'", E2E_DSF="2")
        for key in ("MAIN_TREE WT_ROOT OUT_DIR PROFILES_DIR BLOBS_DIR GAMERES_DIR "
                    "FFMPEG PORT HOST RUN_SLUG RUN_TREE").split():
            os.environ["E2E_" + key] = "local-only"
        self.launch("--out", str(self.out))
        script, = self.scripts
        self.assertNotIn("local-only", script)
        tokens = shlex.split(script)
        for token in ("E2E_VIDEO=0", "E2E_ZOOM=a 'value'", "E2E_DSF=2", "a 'test'"):
            self.assertIn(token, tokens)
        self.assertNotIn("E2E_DSF=1", tokens)

    def test_defaults(self):
        self.launch()
        script, = self.scripts
        self.assertIn("E2E_DSF=1", script)
        self.assertIn("E2E_HEADLESS=1", script)
        self.assertIn("bun install --frozen-lockfile", script)
        self.assertIn("E2E_MAIN_TREE=C:/remote-test/ra2yr-web", script)
