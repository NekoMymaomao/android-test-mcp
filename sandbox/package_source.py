#!/usr/bin/env python3
"""Package complete adapted source and verify produced APK identity and entry points."""
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile
from localize import strings
from permissions_patch import expected_changes

root, output = map(Path, sys.argv[1:3])
lock = json.loads(Path('sandbox/upstream.json').read_text())
archive = output / 'blackbox-source.zip'
with zipfile.ZipFile(archive) as original:
    core_changes = expected_changes(lambda relative: original.read(lock['archive_root'] + '/' + relative))
    for relative, content in core_changes.items():
        if (root / relative).read_bytes() != content:
            raise ValueError('Permission repair source differs: ' + relative)
    for entry in original.infolist():
        if entry.is_dir():
            continue
        relative = Path(entry.filename).relative_to(lock['archive_root'])
        if str(relative) in core_changes:
            if (root / relative).read_bytes() != core_changes[str(relative)]:
                raise ValueError('Permission patch differs: ' + str(relative))
        elif str(relative) == 'blackbox-gallery-stub/src/main/res/values/strings.xml':
            if (root / relative).read_bytes() != Path('sandbox/gallery-strings-zh.xml').read_bytes():
                raise ValueError('Guest gallery translation mismatch')
        elif relative.parts[0] in {'Bcore', 'black-reflection', 'compiler', 'blackbox-gallery-stub'} or str(relative) == 'LICENSE':
            if (root / relative).read_bytes() != original.read(entry):
                raise ValueError('Original core or license changed: ' + str(relative))

default_resources = (root / 'app/src/main/res/values/strings.xml').read_text()
if strings(default_resources).get('test_control_title') != '本机测试接口':
    raise ValueError('Chinese UI resources missing')
for locale in ('values-zh', 'values-zh-rCN'):
    if (root / ('app/src/main/res/' + locale + '/strings.xml')).read_text() != default_resources:
        raise ValueError('Chinese locale differs from default UI')

expected = '7996bdb5b546c7624a09a52aad8b34be89b2338b7bf30140b94b5082a87ba5b8'
apks = list(output.glob('*.apk'))
if len(apks) != 1:
    raise ValueError('Expected one adapted ARM64 APK')
for apk in apks:
    prefix = output / apk.stem
    badging = prefix.with_name(prefix.name + '-badging.txt').read_text()
    certificate = prefix.with_name(prefix.name + '-signature.txt').read_text()
    found = re.search(r'Signer #1 certificate SHA-256 digest: ([0-9a-fA-F]+)', certificate)
    if found is None or found.group(1).lower() != expected or not re.search(r'^Number of signers: 1$', certificate, re.M):
        raise ValueError('Expected exactly the persistent signing certificate')
    if "name='com.onebitmonochrome.blacksbbox'" not in badging or "versionCode='464'" not in badging or "versionName='4.7.1-test4-permissions'" not in badging:
        raise ValueError('Adapted application id or version mismatch')
    if '本机测试接口' not in prefix.with_name(prefix.name + '-resources.txt').read_text():
        raise ValueError('Compiled Chinese resources missing')
    with zipfile.ZipFile(apk) as contents:
        dex = b''.join(contents.read(n) for n in contents.namelist() if re.fullmatch(r'classes\d*\.dex', n))
        if b'Ltop/niunaijun/blackbox/fake/service/PermissionBridge;' not in dex or b'checkPermissionForDevice' not in dex:
            raise ValueError('Compiled permission repair missing')
        for name in ('TestControlActivity', 'TestProvider', 'TestRuntime', 'GuestControl', 'TestServer'):
            if ('Lcom/onebitmonochrome/blacksbbox/testagent/' + name + ';').encode() not in dex:
                raise ValueError('Missing adapted test entry: ' + name)

with zipfile.ZipFile(output / 'blackbox-adapted-source.zip', 'x', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob('*')):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if any(part in {'build', '.gradle', '.cxx', '.idea'} for part in relative.parts) or path.name == 'local.properties':
            continue
        archive.write(path, 'BlackBox/' + str(relative))
    for path in sorted(Path('sandbox').rglob('*')):
        if path.is_file() and not any(part in {'vendor', '__pycache__'} for part in path.relative_to('sandbox').parts):
            archive.write(path, 'adaptation/' + str(path.relative_to('sandbox')))
metadata = {**lock, 'overlay': 'test-entry-zh-permissions', 'version_code': 464,
            'version_name': '4.7.1-test4-permissions', 'default_language': 'zh-Hans',
            'certificate_sha256': expected, 'core_source_unchanged': False,
            'permission_fix': 'host-identity-api35',
            'core_patch_sha256': {relative: hashlib.sha256(content).hexdigest() for relative, content in core_changes.items()},
            'device_validation': 'not_run',
            'apk_sha256': hashlib.sha256(apks[0].read_bytes()).hexdigest()}
(output / 'blackbox-source.json').write_text(json.dumps(metadata, indent=2) + '\n')
print('Complete original core/license, APK version, persistent certificate and test DEX entry points PASS')
