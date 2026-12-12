#!/usr/bin/env python3
"""Verify native library architecture and real JNI/hook entry points in an APK."""
import hashlib
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


def verify(apk):
    machines = {'arm64-v8a': (2, 183), 'armeabi-v7a': (1, 40), 'x86': (1, 3)}
    with zipfile.ZipFile(apk) as archive, tempfile.TemporaryDirectory(prefix='va-elf-') as temp:
        for abi, (elf_class, machine) in machines.items():
            name = 'lib/' + abi + '/libva++.so'
            data = archive.read(name)
            if data[:4] != b'\x7fELF' or data[4] != elf_class or data[5] != 1:
                raise ValueError('Invalid ELF class or byte order: ' + name)
            if struct.unpack_from('<H', data, 18)[0] != machine:
                raise ValueError('Invalid ELF machine: ' + name)
            library = Path(temp) / (abi + '.so')
            library.write_bytes(data)
            symbols = subprocess.check_output(['readelf', '--dyn-syms', '--wide', str(library)], text=True)
            if not any('JNI_OnLoad' in line and ' UND ' not in line for line in symbols.splitlines()):
                raise ValueError('No defined JNI_OnLoad: ' + name)
            if abi == 'arm64-v8a':
                for symbol in ['A64HookFunction', 'A64HookFunctionV', 'MSHookFunction']:
                    if not any(line.split()[-1] == symbol and ' UND ' not in line for line in symbols.splitlines()):
                        raise ValueError('Missing real ARM64 backend entry: ' + symbol)
                unresolved = [line for line in symbols.splitlines()
                              if ' UND ' in line and any(key in line for key in ['A64Hook', 'MSHook', 'SubstrateHook'])]
                if unresolved:
                    raise ValueError('Unresolved hook backend: ' + repr(unresolved))
            bits = 64 if elf_class == 2 else 32
            print(abi, 'ELF' + str(bits), 'machine=' + str(machine), 'SHA256=' + hashlib.sha256(data).hexdigest())


if __name__ == '__main__':
    verify(sys.argv[1])
