#!/usr/bin/env python3
"""Integration checks for the app-only overlay against exact complete upstream."""
import importlib.util
import hashlib
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
UPSTREAM = Path(sys.argv.pop(1))
spec = importlib.util.spec_from_file_location('blackbox_patch', HERE / 'patch.py')
patch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(patch)


def snapshot(root):
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob('*') if p.is_file()}


class AppOverlayTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='blackbox-overlay-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'app'
        shutil.copytree(UPSTREAM, self.root)

    def test_complete_original_app_and_core_preserved(self):
        before = snapshot(self.root)
        patch.apply(self.root)
        after = snapshot(self.root)
        for path, digest in before.items():
            if path.startswith(('Bcore/', 'black-reflection/', 'compiler/', 'blackbox-gallery-stub/')) or path == 'LICENSE':
                self.assertEqual(digest, after[path], path)
        self.assertTrue(set(before).issubset(after))
        manifest = ET.parse(self.root / 'app/src/main/AndroidManifest.xml')
        android = '{http://schemas.android.com/apk/res/android}'
        provider = [e for e in manifest.findall('application/provider') if e.get(android + 'name') == '.testagent.TestProvider']
        self.assertEqual(len(provider), 1)
        self.assertEqual(provider[0].get(android + 'exported'), 'false')
        self.assertNotIn(android + 'process', provider[0].attrib)
        self.assertIn('proxy_content_provider_', provider[0].get(android + 'authorities'))
        core_proxy = (self.root / 'Bcore/src/main/java/top/niunaijun/blackbox/proxy/ProxyManifest.java').read_text()
        self.assertIn('msg.contains("proxy_content_provider_")', core_proxy)
        patch.apply(self.root)
        self.assertEqual(after, snapshot(self.root))

    def test_upstream_drift_fails_before_writing(self):
        target = self.root / 'build.gradle'
        target.write_text(target.read_text().replace('versionCode = 460', 'versionCode = 999'))
        before = snapshot(self.root)
        with self.assertRaises(ValueError):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))

    def test_installed_overlay_drift_is_rejected(self):
        patch.apply(self.root)
        path = self.root / 'app/src/main/java/com/onebitmonochrome/blacksbbox/testagent/TestServer.java'
        path.write_text(path.read_text() + '\n// changed\n')
        before = snapshot(self.root)
        with self.assertRaises(ValueError):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))


if __name__ == '__main__':
    unittest.main()
