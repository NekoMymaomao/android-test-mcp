#!/usr/bin/env python3
"""Apply the test shell's startup overlay to a checked-out VirtualApp project."""
import shutil
import sys
from pathlib import Path


def apply(root):
    app = Path(root) / 'app/src/main/java/io/virtualapp'
    target = app / 'VApp.java'
    text = target.read_text(encoding='utf-8')
    marker = '// test-shell: startup diagnostics'

    def replace_once(old, new):
        nonlocal text
        if text.count(old) != 1:
            raise ValueError('Unexpected upstream VApp anchor: ' + old.strip())
        text = text.replace(old, new, 1)

    if marker not in text:
        # Migrate a previously injected test entry before placing it after super.
        call = '        io.virtualapp.testagent.TestAgent.init(this);\n'
        if text.count(call) > 1:
            raise ValueError('Duplicate TestAgent initialization')
        text = text.replace(call, '')
        replace_once('        super.onCreate();\n',
                     '        super.onCreate();\n        ' + marker + '\n' + call)
        replace_once('            e.printStackTrace();\n',
                     '            io.virtualapp.testagent.StartupDiagnostics.recordInitializationFailure("VirtualCore.startup", e);\n'
                     '            e.printStackTrace();\n')
        replace_once('        virtualCore.initialize(new VirtualCore.VirtualInitializer() {',
                     '        try {\n            virtualCore.initialize(new VirtualCore.VirtualInitializer() {')
        replace_once('        });\n    }\n',
                     '            });\n'
                     '        } catch (Throwable error) {\n'
                     '            io.virtualapp.testagent.StartupDiagnostics.recordInitializationFailure("VirtualCore.initialize", error);\n'
                     '        }\n    }\n')
    if text.count('TestAgent.init(this)') != 1 or text.count('recordInitializationFailure(') != 2:
        raise ValueError('Incomplete startup diagnostics overlay')
    # Validate all anchors before changing the supplied checkout.
    patches = Path(__file__).resolve().parent / 'patches/io/virtualapp'
    for relative in ['testagent/TestAgent.java', 'testagent/LogRing.java',
                     'testagent/StartupDiagnostics.java', 'splash/SplashActivity.java']:
        destination = app / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(patches / relative, destination)
    target.write_text(text, encoding='utf-8')
    print('[patch] startup diagnostics and bounded splash installed')


if __name__ == '__main__':
    apply(sys.argv[1])
