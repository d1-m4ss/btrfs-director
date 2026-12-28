#!/usr/bin/env python3
"""Validate an offline package and its embedded payload without installing it."""
import base64
import io
import json
import pathlib
import re
import sys
import tarfile
import xml.etree.ElementTree as ET
from package_lib import PLUGIN, digest, helper_abi, safe_name

def check(directory):
    directory = pathlib.Path(directory)
    try:
        manifest = json.loads((directory / 'manifest.json').read_text())
    except (OSError, ValueError) as error:
        raise ValueError('PACKAGE_SCHEMA: manifest is absent or unreadable') from error
    if manifest.get('schema') != 1 or manifest.get('plugin_id') != PLUGIN or manifest.get('automation_default') is not False:
        raise ValueError('PACKAGE_SCHEMA: unsupported package manifest')
    for field in ('archive', 'plg', 'source_archive'):
        if not isinstance(manifest.get(field), str) or not safe_name(manifest[field]) or '/' in manifest[field]:
            raise ValueError('PACKAGE_SCHEMA: invalid package filename')
    source_bytes = (directory / manifest['source_archive']).read_bytes()
    if digest(source_bytes) != manifest['source_archive_sha256']:
        raise ValueError('PACKAGE_HASH: corresponding source archive changed')
    source_files = {}
    with tarfile.open(fileobj=io.BytesIO(source_bytes), mode='r:gz') as source:
        for entry in source:
            if entry.isdir() and safe_name(entry.name):
                continue
            if not entry.isfile() or not safe_name(entry.name) or not entry.name.startswith(PLUGIN + '-source/'):
                raise ValueError('PACKAGE_PATH: corresponding source contains an unsafe member')
            name = entry.name[len(PLUGIN + '-source/') :]
            if name in source_files:
                raise ValueError('PACKAGE_PATH: duplicate corresponding source member')
            source_files[name] = digest(source.extractfile(entry).read())
    if source_files != manifest['source_files']:
        raise ValueError('PACKAGE_HASH: corresponding source manifest differs')
    archive_bytes = (directory / manifest['archive']).read_bytes()
    plugin_bytes = (directory / manifest['plg']).read_bytes()
    if digest(archive_bytes) != manifest['archive_sha256'] or digest(plugin_bytes) != manifest['plg_sha256']:
        raise ValueError('PACKAGE_HASH: package bytes changed')
    plugin = ET.fromstring(plugin_bytes)
    if plugin.tag != 'PLUGIN' or plugin.get('name') != PLUGIN or plugin.get('version') != manifest['version'] or plugin.findall('.//URL'):
        raise ValueError('PACKAGE_SCHEMA: PLG identity or offline policy differs')
    scripts = [node.text or '' for node in plugin.findall('./FILE/INLINE')]
    payloads = re.findall(r"BTRD_PAYLOAD'\n([A-Za-z0-9+/=\n]+)\nBTRD_PAYLOAD", '\n'.join(scripts))
    if len(payloads) != 1 or base64.b64decode(payloads[0], validate=False) != archive_bytes:
        raise ValueError('PACKAGE_HASH: offline PLG payload differs from archive')
    files = {}
    with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode='r:gz') as archive:
        for entry in archive:
            if entry.isdir() and (entry.name == PLUGIN or entry.name.startswith(PLUGIN + '/')) and safe_name(entry.name) and entry.uid == 0 and entry.gid == 0 and entry.mode == 0o755:
                continue
            if not entry.isfile() or entry.issym() or entry.islnk() or not safe_name(entry.name) or not entry.name.startswith(PLUGIN + '/'):
                raise ValueError('PACKAGE_PATH: archive member is not a confined regular file')
            name = entry.name[len(PLUGIN) + 1:]
            if name in files or entry.uid != 0 or entry.gid != 0 or entry.mode & 0o022 or entry.mode & 0o7000:
                raise ValueError('PACKAGE_MODE: duplicate or unsafe package member')
            files[name] = archive.extractfile(entry).read()
    for name in ('COPYING', 'NOTICE.md', 'vendor/btrbk/COPYING', 'vendor/licenses/GPL-2.0.txt', 'vendor/licenses/LGPL-2.1.txt'):
        if name not in files:
            raise ValueError('LICENSE_MISSING: ' + name)
    live_bytes = files.pop('liveplugin.json')
    if digest(live_bytes) != manifest['live_manifest_sha256']:
        raise ValueError('PACKAGE_HASH: installed manifest bytes changed')
    live = json.loads(live_bytes)
    if live.get('schema') != 1 or live.get('plugin_id') != PLUGIN or live.get('files') != manifest['files']:
        raise ValueError('PACKAGE_SCHEMA: installed manifest differs')
    if set(files) != set(manifest['files']) or any(digest(data) != manifest['files'][name] for name, data in files.items()):
        raise ValueError('PACKAGE_HASH: extracted source or executable differs')
    if helper_abi(files['native/btrd-fs']) != manifest['architecture'] or digest(files['native/btrd-fs']) != manifest['helper_sha256']:
        raise ValueError('HELPER_ABI: installed executable differs')
    if digest(files['vendor/btrbk/btrbk']) != live['dependencies']['btrbk']['sha256']:
        raise ValueError('DEPENDENCY_CHANGED: bundled btrbk differs')
    return {'schema': 1, 'ok': True, 'plugin_id': PLUGIN, 'version': manifest['version'], 'architecture': manifest['architecture'], 'automation_default': False, 'files': len(files), 'helper_sha256': manifest['helper_sha256'], 'live_manifest_sha256': manifest['live_manifest_sha256']}

if __name__ == '__main__':
    try:
        if len(sys.argv) != 2:
            raise ValueError('PACKAGE_SCHEMA: supply one package directory')
        print(json.dumps(check(sys.argv[1]), sort_keys=True))
    except (OSError, ValueError, KeyError, tarfile.TarError, ET.ParseError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
