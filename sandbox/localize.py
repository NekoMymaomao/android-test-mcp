"""Validate and stage the Chinese UI overlay without changing upstream core files."""
from collections import Counter
import json
from pathlib import Path, PurePosixPath
import re
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
STRINGS = 'app/src/main/res/values/strings.xml'
FORMAT = re.compile(r'%(?:\d+\$)?[-#+ 0,(<]*\d*(?:\.\d+)?(?:[tT][a-zA-Z]|[a-zA-Z%])')


def strings(text):
    result = {}
    for item in ET.fromstring(text):
        if item.tag != 'string' or not item.get('name') or item.get('name') in result:
            raise ValueError('Invalid or duplicate localized string')
        result[item.get('name')] = ''.join(item.itertext())
    return result


def prepare_localization(root, updates):
    original = strings((root / STRINGS).read_text())
    translated = (HERE / 'localization/strings.xml').read_text()
    chinese = strings(translated)
    if set(original) != set(chinese):
        raise ValueError('Chinese resource coverage differs: ' + str(set(original) ^ set(chinese)))
    for key, value in original.items():
        if Counter(FORMAT.findall(value)) != Counter(FORMAT.findall(chinese[key])):
            raise ValueError('Changed format placeholders: ' + key)
        if value.startswith('@string/') and value != chinese[key]:
            raise ValueError('Changed resource reference: ' + key)
        if not chinese[key].strip():
            raise ValueError('Empty Chinese resource: ' + key)
    if translated.count('</resources>') != 1:
        raise ValueError('Invalid resource closing tag')
    translated = translated.replace('</resources>', '    <string name="test_control_title">本机测试接口</string>\n</resources>')
    for locale in ('values', 'values-zh', 'values-zh-rCN'):
        updates[root / ('app/src/main/res/' + locale + '/strings.xml')] = translated
    replacements = json.loads((HERE / 'localization/replacements.json').read_text())
    for item in replacements:
        relative = PurePosixPath(item['path'])
        if relative.is_absolute() or '..' in relative.parts or not (
                str(relative).startswith('app/src/main/') or
                str(relative) == 'blackbox-gallery-stub/src/main/res/values/strings.xml'):
            raise ValueError('Localization replacement outside app resources: ' + str(relative))
        path = root / str(relative)
        text = updates.get(path)
        if text is None:
            text = path.read_text()
        old, new = item['old'], item['new']
        if not old or not new or text.count(old) != 1:
            raise ValueError('Unexpected localization anchor: ' + str(relative))
        updates[path] = text.replace(old, new, 1)
    gallery_path = root / 'blackbox-gallery-stub/src/main/res/values/strings.xml'
    gallery = (HERE / 'gallery-strings-zh.xml').read_text()
    gallery_source = strings(gallery_path.read_text())
    gallery_chinese = strings(gallery)
    if set(gallery_source) != set(gallery_chinese):
        raise ValueError('Guest gallery Chinese resource coverage differs')
    for key, value in gallery_source.items():
        if Counter(FORMAT.findall(value)) != Counter(FORMAT.findall(gallery_chinese[key])):
            raise ValueError('Changed guest gallery format placeholders: ' + key)
    updates[gallery_path] = gallery
    return len(chinese), len(replacements)
