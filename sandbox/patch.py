#!/usr/bin/env python3
"""Apply the app-only test entry to the pinned complete BlackBox application."""
from pathlib import Path
import hashlib
import json
import sys
from localize import prepare_localization
from permissions_patch import prepare_permission_patch

HERE = Path(__file__).resolve().parent
APP = 'app/src/main/'
JAVA = APP + 'java/com/onebitmonochrome/blacksbbox/'


def apply(root):
    root = Path(root)
    manifest = root / '.blackbox-test-overlay.json'
    if manifest.exists():
        for relative, digest in json.loads(manifest.read_text()).items():
            path = root / relative
            if not path.resolve().is_relative_to(root.resolve()) or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError('Changed test overlay: ' + relative)
        return
    updates = {}

    def replace(relative, old, new):
        path = root / relative
        text = updates.get(path, path.read_text())
        if text.count(old) != 1:
            raise ValueError('Unexpected upstream anchor: ' + relative)
        updates[path] = text.replace(old, new, 1)

    replace('app/build.gradle', "    implementation project(':Bcore')",
            "    implementation project(':Bcore')\n    implementation 'org.nanohttpd:nanohttpd:2.3.1'")
    replace('build.gradle', 'versionCode = 460', 'versionCode = 464')
    replace('build.gradle', 'versionName = "4.7.1"', 'versionName = "4.7.1-test4-permissions"')
    replace(JAVA + 'app/App.kt', '            AppManager.doOnCreate(mContext)',
            '            AppManager.doOnCreate(mContext)\n'
            '            com.onebitmonochrome.blacksbbox.testagent.TestRuntime.init(this)')
    replace(JAVA + 'view/main/BlackBoxLoader.kt', '                                        RockerManager.init(application, userId)',
            '                                        com.onebitmonochrome.blacksbbox.testagent.TestRuntime.attachGuest(application, packageName, userId)\n'
            '                                        RockerManager.init(application, userId)')
    replace(JAVA + 'view/main/MainActivity.kt', '                R.id.main_setting -> {',
            '                R.id.test_control -> {\n'
            '                    startActivity(Intent(this, com.onebitmonochrome.blacksbbox.testagent.TestControlActivity::class.java))\n'
            '                }\n                R.id.main_setting -> {')
    replace(APP + 'res/menu/menu_main.xml', '</menu>',
            '    <item android:id="@+id/test_control" android:title="@string/test_control_title" app:showAsAction="never" />\n</menu>')
    replace(APP + 'res/values/strings.xml', '</resources>',
            '    <string name="test_control_title">本机测试接口</string>\n</resources>')
    replace(APP + 'AndroidManifest.xml', '    </application>',
            '        <activity android:name=".testagent.TestControlActivity" android:exported="false" />\n'
            '        <provider android:name=".testagent.TestProvider" android:authorities="${applicationId}.proxy_content_provider_testcontrol" android:exported="false" />\n    </application>')
    overlays = {}
    for source in (HERE / 'overlay').rglob('*.java'):
        relative = JAVA + 'testagent/' + source.name
        path = root / relative
        if path.exists():
            raise ValueError('Unexpected existing test entry: ' + relative)
        overlays[path] = source.read_bytes()
    if not overlays:
        raise ValueError('No test entry sources')
    resources, replacements = prepare_localization(root, updates)
    permission_changes = prepare_permission_patch(root, updates)
    for path, text in updates.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    for path, data in overlays.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    installed = [*updates, *overlays]
    manifest.write_text(json.dumps({str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
                                    for p in installed}, indent=2) + '\n')
    print(f'Applied test entry, Chinese UI ({resources} strings, {replacements} replacements) and {len(permission_changes)} permission source files')


if __name__ == '__main__':
    apply(sys.argv[1])
