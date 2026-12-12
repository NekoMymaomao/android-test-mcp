#!/usr/bin/env python3
"""Integration checks for the app-only overlay against exact complete upstream."""
import importlib.util
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock
import xml.etree.ElementTree as ET
import localize
from permissions_patch import expected_changes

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
        permission_changes = expected_changes(lambda relative: (self.root / relative).read_bytes())
        patch.apply(self.root)
        after = snapshot(self.root)
        for path, digest in before.items():
            if path in permission_changes:
                self.assertEqual((self.root / path).read_bytes(), permission_changes[path], path)
            elif path == 'blackbox-gallery-stub/src/main/res/values/strings.xml':
                self.assertEqual((self.root / path).read_bytes(), (HERE / 'gallery-strings-zh.xml').read_bytes())
            elif path.startswith(('Bcore/', 'black-reflection/', 'compiler/', 'blackbox-gallery-stub/')) or path == 'LICENSE':
                self.assertEqual(digest, after[path], path)
        for path, content in permission_changes.items():
            self.assertEqual((self.root / path).read_bytes(), content, path)
        self.assertTrue(set(before).issubset(after))
        am = (self.root / 'Bcore/src/main/java/top/niunaijun/blackbox/fake/service/IActivityManagerProxy.java').read_text()
        self.assertIn('@ProxyMethods({"checkPermission", "checkPermissionForDevice"})', am)
        self.assertIn('PermissionBridge.forwardProcess(who, method, args)', am)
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

    def test_chinese_default_and_locale_fallbacks_preserve_placeholders(self):
        source = localize.strings((self.root / localize.STRINGS).read_text())
        patch.apply(self.root)
        default = (self.root / localize.STRINGS).read_text()
        chinese = localize.strings(default)
        self.assertEqual(set(chinese), set(source) | {'test_control_title'})
        for key, value in source.items():
            self.assertCountEqual(localize.FORMAT.findall(value), localize.FORMAT.findall(chinese[key]), key)
        self.assertEqual(chinese['test_control_title'], '本机测试接口')
        for locale in ('values-zh', 'values-zh-rCN'):
            self.assertEqual(default, (self.root / ('app/src/main/res/' + locale + '/strings.xml')).read_text())
        self.assertIn('versionCode = 464', (self.root / 'build.gradle').read_text())
        self.assertIn('versionName = "4.7.1-test4-permissions"', (self.root / 'build.gradle').read_text())
        for item in json.loads((HERE / 'localization/replacements.json').read_text()):
            self.assertIn(item['new'], (self.root / item['path']).read_text(), item['path'])

    def _localization_copy(self):
        assets = Path(self.temp.name) / 'assets'
        shutil.copytree(HERE / 'localization', assets / 'localization')
        shutil.copyfile(HERE / 'gallery-strings-zh.xml', assets / 'gallery-strings-zh.xml')
        return assets

    def test_translation_placeholder_drift_fails_before_writing(self):
        assets = self._localization_copy()
        target = assets / 'localization/strings.xml'
        text = target.read_text()
        self.assertIn('%1$d', text)
        target.write_text(text.replace('%1$d', '%1$s', 1))
        before = snapshot(self.root)
        with mock.patch.object(localize, 'HERE', assets), self.assertRaisesRegex(ValueError, 'format placeholders'):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))

    def test_localization_anchor_drift_fails_before_writing(self):
        import json
        assets = self._localization_copy()
        target = assets / 'localization/replacements.json'
        items = json.loads(target.read_text())
        items.append({'path': 'app/src/main/res/values/strings.xml', 'old': '__missing_upstream_anchor__', 'new': '缺失'})
        target.write_text(json.dumps(items))
        before = snapshot(self.root)
        with mock.patch.object(localize, 'HERE', assets), self.assertRaisesRegex(ValueError, 'localization anchor'):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))

    def test_upstream_drift_fails_before_writing(self):
        target = self.root / 'build.gradle'
        target.write_text(target.read_text().replace('versionCode = 460', 'versionCode = 999'))
        before = snapshot(self.root)
        with self.assertRaises(ValueError):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))

    def test_permission_source_drift_fails_before_writing(self):
        target = self.root / 'Bcore/src/main/java/top/niunaijun/blackbox/fake/service/IActivityManagerProxy.java'
        target.write_text(target.read_text().replace('@ProxyMethod("checkPermission")', '@ProxyMethod("unexpectedPermission")'))
        before = snapshot(self.root)
        with self.assertRaisesRegex(ValueError, 'Permission patch section changed'):
            patch.apply(self.root)
        self.assertEqual(before, snapshot(self.root))

    def test_installed_permission_bridge_drift_is_rejected(self):
        patch.apply(self.root)
        target = self.root / 'Bcore/src/main/java/top/niunaijun/blackbox/fake/service/PermissionBridge.java'
        target.write_text(target.read_text() + '\n// external drift\n')
        before = snapshot(self.root)
        with self.assertRaisesRegex(ValueError, 'Changed test overlay'):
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
