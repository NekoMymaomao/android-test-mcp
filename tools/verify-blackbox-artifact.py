#!/usr/bin/env python3
"""Verify a CI artifact before publishing its contained BlackBox APK and sources."""
import argparse
import hashlib
import importlib.util
import io
import json
from pathlib import Path, PurePosixPath
import re
import struct
import zipfile

CERTIFICATE = '7996bdb5b546c7624a09a52aad8b34be89b2338b7bf30140b94b5082a87ba5b8'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def lp(data, offset=0):
    length = struct.unpack_from('<I', data, offset)[0]
    end = offset + 4 + length
    if end > len(data):
        raise ValueError('Invalid APK signature length')
    return data[offset + 4:end], end


def apk_certificate(apk):
    eocd = apk.rfind(b'PK\x05\x06', max(0, len(apk) - 65557))
    if eocd < 0 or eocd + 22 + struct.unpack_from('<H', apk, eocd + 20)[0] != len(apk):
        raise ValueError('Invalid APK directory footer')
    directory = struct.unpack_from('<I', apk, eocd + 16)[0]
    if apk[directory - 16:directory] != b'APK Sig Block 42':
        raise ValueError('APK signing block missing')
    size = struct.unpack_from('<Q', apk, directory - 24)[0]
    start = directory - size - 8
    if start < 0 or struct.unpack_from('<Q', apk, start)[0] != size:
        raise ValueError('Invalid APK signing block')
    offset = start + 8
    while offset < directory - 24:
        length = struct.unpack_from('<Q', apk, offset)[0]
        if length < 4 or offset + 8 + length > directory - 24:
            raise ValueError('Invalid signature entry')
        identifier = struct.unpack_from('<I', apk, offset + 8)[0]
        if identifier == 0x7109871A:  # APK Signature Scheme v2
            signers, end = lp(apk[offset + 12:offset + 8 + length])
            signer, signer_end = lp(signers)
            if signer_end != len(signers):
                raise ValueError('Expected exactly one APK signer')
            signed, _ = lp(signer)
            _, position = lp(signed)  # digests
            certificates, _ = lp(signed, position)
            certificate, _ = lp(certificates)
            return sha(certificate)
        offset += length + 8
    raise ValueError('APK v2 signature missing')


def verify(artifact_path, expected_digest, repository):
    raw = artifact_path.read_bytes()
    if len(raw) > 64 * 1024 * 1024 or sha(raw) != expected_digest.removeprefix('sha256:'):
        raise ValueError('GitHub artifact digest mismatch or excessive size')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        if sum(e.file_size for e in entries) > 256 * 1024 * 1024:
            raise ValueError('Excessive expanded artifact size')
        for entry in entries:
            path = PurePosixPath(entry.filename)
            if path.is_absolute() or '..' in path.parts or len(path.parts) != 1 or (entry.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError('Invalid artifact member: ' + entry.filename)
        if len({e.filename for e in entries}) != len(entries) or archive.testzip():
            raise ValueError('Duplicate or corrupt artifact members')
        sums = archive.read('SHA256SUMS').decode()
        hashes = {}
        for line in sums.splitlines():
            match = re.fullmatch(r'([0-9a-f]{64})  ([^/\\]+)', line)
            if not match or sha(archive.read(match[2])) != match[1]:
                raise ValueError('Contained checksum mismatch')
            hashes[match[2]] = match[1]
        apks = [n for n in archive.namelist() if n.endswith('.apk')]
        if len(apks) != 1 or apks[0] not in hashes:
            raise ValueError('Expected one checksummed APK')
        name = apks[0]
        apk = archive.read(name)
        metadata = json.loads(archive.read('blackbox-source.json'))
        if metadata['version_code'] != 464 or metadata['apk_sha256'] != sha(apk) or metadata['certificate_sha256'] != CERTIFICATE:
            raise ValueError('APK metadata mismatch')
        if metadata.get('core_source_unchanged') is not False or metadata.get('permission_fix') != 'host-identity-api35' or metadata['device_validation'] != 'not_run':
            raise ValueError('Unexpected source or device assertion')
        if apk_certificate(apk) != CERTIFICATE:
            raise ValueError('Actual APK signer certificate mismatch')
        badging = archive.read(name[:-4] + '-badging.txt').decode()
        signature = archive.read(name[:-4] + '-signature.txt').decode()
        for value in ("name='com.onebitmonochrome.blacksbbox'", "versionCode='464'", "versionName='4.7.1-test4-permissions'", "native-code: 'arm64-v8a'"):
            if value not in badging:
                raise ValueError('Unexpected APK identity: ' + value)
        if CERTIFICATE not in signature or 'Verified using v2 scheme (APK Signature Scheme v2): true' not in signature or not re.search(r'^Number of signers: 1$', signature, re.M):
            raise ValueError('CI signature verification must report exactly the persistent signer')
        resources = archive.read(name[:-4] + '-resources.txt').decode()
        if '本机测试接口' not in resources:
            raise ValueError('Compiled Chinese resources missing')
        if metadata.get('default_language') != 'zh-Hans' or metadata.get('version_name') != '4.7.1-test4-permissions':
            raise ValueError('Chinese release metadata mismatch')
        with zipfile.ZipFile(io.BytesIO(apk)) as contents:
            if contents.testzip():
                raise ValueError('Corrupt APK')
            elf = contents.read('lib/arm64-v8a/libblackbox.so')
            if elf[:5] != b'\x7fELF\x02' or struct.unpack_from('<H', elf, 18)[0] != 183:
                raise ValueError('Invalid ARM64 engine')
            dex = b''.join(contents.read(n) for n in contents.namelist() if re.fullmatch(r'classes\d*\.dex', n))
            if b'Ltop/niunaijun/blackbox/fake/service/PermissionBridge;' not in dex or b'checkPermissionForDevice' not in dex:
                raise ValueError('Compiled permission repair missing')
            for cls in ('TestControlActivity', 'TestProvider', 'TestRuntime', 'GuestControl', 'TestServer'):
                if ('Lcom/onebitmonochrome/blacksbbox/testagent/' + cls + ';').encode() not in dex:
                    raise ValueError('Missing test entry class')
        lock = json.loads((repository / 'sandbox/upstream.json').read_text())
        original = archive.read('blackbox-source.zip')
        if sha(original) != lock['archive_sha256']:
            raise ValueError('Upstream source digest mismatch')
        source_name = 'blackbox-adapted-source.zip'
        if source_name not in hashes:
            raise ValueError('Adapted source archive missing checksum')
        with zipfile.ZipFile(io.BytesIO(original)) as upstream, zipfile.ZipFile(io.BytesIO(archive.read(source_name))) as adapted:
            if upstream.testzip() or adapted.testzip():
                raise ValueError('Corrupt source archive')
            spec = importlib.util.spec_from_file_location('blackbox_permissions_patch', repository / 'sandbox/permissions_patch.py')
            permission_patch = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(permission_patch)
            core_changes = permission_patch.expected_changes(lambda relative: upstream.read(lock['archive_root'] + '/' + relative))
            patch_hashes = {relative: sha(content) for relative, content in core_changes.items()}
            if metadata.get('core_patch_sha256') != patch_hashes:
                raise ValueError('Permission patch manifest mismatch')
            for relative, content in core_changes.items():
                if adapted.read('BlackBox/' + relative) != content:
                    raise ValueError('Published permission source mismatch: ' + relative)
            chinese = adapted.read('BlackBox/app/src/main/res/values/strings.xml')
            for locale in ('values-zh', 'values-zh-rCN'):
                if adapted.read('BlackBox/app/src/main/res/' + locale + '/strings.xml') != chinese:
                    raise ValueError('Published Chinese locale mismatch')
            local_chinese = (repository / 'sandbox/localization/strings.xml').read_text().replace(
                '</resources>', '    <string name="test_control_title">本机测试接口</string>\n</resources>')
            if chinese.decode() != local_chinese:
                raise ValueError('Published Chinese source differs from reviewed translation')
            for item in upstream.infolist():
                if item.is_dir():
                    continue
                relative = PurePosixPath(item.filename).relative_to(lock['archive_root'])
                if str(relative) in core_changes:
                    if adapted.read('BlackBox/' + str(relative)) != core_changes[str(relative)]:
                        raise ValueError('Published permission repair differs')
                elif str(relative) == 'blackbox-gallery-stub/src/main/res/values/strings.xml':
                    if adapted.read('BlackBox/' + str(relative)) != (repository / 'sandbox/gallery-strings-zh.xml').read_bytes():
                        raise ValueError('Published guest gallery translation mismatch')
                elif relative.parts[0] in {'Bcore', 'black-reflection', 'compiler', 'blackbox-gallery-stub'} or str(relative) == 'LICENSE':
                    if upstream.read(item) != adapted.read('BlackBox/' + str(relative)):
                        raise ValueError('Original core or license changed')
            for path in (repository / 'sandbox/overlay').glob('*.java'):
                if path.read_bytes() != adapted.read('BlackBox/app/src/main/java/com/onebitmonochrome/blacksbbox/testagent/' + path.name):
                    raise ValueError('Published overlay differs from local source')
        return {'apk': name, 'apk_sha256': sha(apk), 'artifact_sha256': sha(raw), 'certificate_sha256': CERTIFICATE,
                'version_code': 464, 'version_name': '4.7.1-test4-permissions', 'default_language': 'zh-Hans', 'abi': 'arm64-v8a', 'core_source_unchanged': False, 'permission_fix': 'host-identity-api35', 'core_patch_sha256': patch_hashes,
                'device_validation': 'not_run', 'files': hashes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifact', type=Path)
    parser.add_argument('digest')
    parser.add_argument('--repository', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    result = verify(args.artifact, args.digest, args.repository)
    text = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.output:
        with args.output.open('x') as output:
            output.write(text)
    print(text)


if __name__ == '__main__':
    main()
