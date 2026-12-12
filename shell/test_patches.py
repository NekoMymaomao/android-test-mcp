#!/usr/bin/env python3
"""Integration checks against the exact upstream checkout used for the build."""
import importlib.util
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
UPSTREAM = Path(sys.argv.pop(1))
spec = importlib.util.spec_from_file_location('patch_startup', HERE / 'patch_startup.py')
patch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(patch)
native_spec = importlib.util.spec_from_file_location('patch_arm64', HERE / 'patch_arm64.py')
native_patch = importlib.util.module_from_spec(native_spec)
native_spec.loader.exec_module(native_patch)


class StartupOverlayTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='va-startup-check-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.app = self.root / 'app/src/main/java/io/virtualapp'
        self.app.mkdir(parents=True)
        shutil.copyfile(UPSTREAM / 'app/src/main/java/io/virtualapp/VApp.java', self.app / 'VApp.java')

    def test_real_upstream_and_reapplication(self):
        patch.apply(self.root)
        first = {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob('*.java')}
        patch.apply(self.root)
        second = {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob('*.java')}
        self.assertEqual(first, second)
        java = (self.app / 'VApp.java').read_text()
        self.assertLess(java.index('super.onCreate();'), java.index('TestAgent.init(this)'))
        self.assertEqual(java.count('recordInitializationFailure('), 2)
        for relative in ['testagent/TestAgent.java', 'testagent/LogRing.java',
                         'testagent/StartupDiagnostics.java', 'splash/SplashActivity.java']:
            self.assertEqual((self.app / relative).read_bytes(),
                             (HERE / 'patches/io/virtualapp' / relative).read_bytes())

    def test_migrate_previous_test_entry(self):
        target = self.app / 'VApp.java'
        target.write_text(target.read_text().replace('        gApp = this;\n',
                          '        gApp = this;\n        io.virtualapp.testagent.TestAgent.init(this);\n'))
        patch.apply(self.root)
        self.assertEqual(target.read_text().count('TestAgent.init(this)'), 1)

    def test_changed_upstream_fails_before_writing(self):
        target = self.app / 'VApp.java'
        target.write_text(target.read_text().replace('        super.onCreate();', '        super.onCreate( );'))
        before = target.read_bytes()
        with self.assertRaises(ValueError):
            patch.apply(self.root)
        self.assertEqual(before, target.read_bytes())
        self.assertFalse((self.app / 'testagent').exists())

    def test_partial_overlay_is_rejected(self):
        target = self.app / 'VApp.java'
        target.write_text(target.read_text() + '\n// test-shell: startup diagnostics\n')
        with self.assertRaises(ValueError):
            patch.apply(self.root)


class NativeOverlayTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='va-native-check-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for relative in ['lib/src/main/jni/Application.mk', 'lib/build.gradle', 'app/build.gradle',
                         'lib/src/main/jni/Android.mk', 'lib/src/main/jni/Foundation/IOUniformer.cpp',
                         'lib/src/main/jni/Foundation/SymbolFinder.cpp',
                         'lib/src/main/jni/Foundation/VMPatch.cpp', 'lib/src/main/jni/fb/jni/Countable.cpp']:
            destination = self.root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(UPSTREAM / relative, destination)

    def test_complete_overlay_is_repeatable(self):
        native_patch.apply(self.root)
        first = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        native_patch.apply(self.root)
        second = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.assertEqual(first, second)

    def test_drift_stops_before_writing_any_file(self):
        target = self.root / 'lib/src/main/jni/Foundation/VMPatch.cpp'
        target.write_text(target.read_text().replace('void measureNativeOffset(bool isArt)',
                                                   'void measureNativeOffset( bool isArt )'))
        before = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        with self.assertRaises(ValueError):
            native_patch.apply(self.root)
        after = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.assertEqual(before, after)

    def test_modified_installed_overlay_is_rejected(self):
        native_patch.apply(self.root)
        target = self.root / 'lib/src/main/jni/Arm64/HookBackend.cpp'
        target.write_text('invalid replacement')
        with self.assertRaises(ValueError):
            native_patch.apply(self.root)


if __name__ == '__main__':
    unittest.main()
