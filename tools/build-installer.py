#!/usr/bin/env python3
"""Build an entirely offline Unraid package; never connect, install or publish."""
import argparse
import base64
import gzip
import io
import json
import pathlib
import re
import sys
import tarfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape
from package_lib import PLUGIN, VERSION, EPOCH, digest, encoded, helper_abi

ROOT = pathlib.Path(__file__).resolve().parents[1]
# Without --plugin-url the PLG is the one for a local install from the flash drive.
LOCAL_URL = 'file:///boot/config/plugins/btrfs.director.plg'
LOCAL_CHANGES = ('Local offline candidate. Automation starts disabled. State is kept on the flash drive; no setup step and no state folder on a pool. '
                 'Disks are read once after the array starts, on Refresh, on a chosen timer and for actions. Settings of an earlier candidate are refused, not migrated. '
                 'Removal preserves settings, state, snapshots, receives and recovery evidence. Native acceptance is recorded separately.')

def release_changes():
    """The CHANGELOG section of this version, for a published PLG."""
    head = '### ' + VERSION + '\n'
    text = (ROOT / 'CHANGELOG.md').read_text()
    if not text.startswith(head):
        raise ValueError('CHANGELOG_VERSION: CHANGELOG.md must start with ' + head.strip())
    return head + text[len(head):].split('\n### ')[0].rstrip()

def make_archive(files, prefix):
    buffer = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=buffer, mtime=EPOCH) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            directories = {prefix}
            for name in files:
                directories.update(str(parent) for parent in (pathlib.PurePosixPath(prefix) / name).parents if str(parent) != '.')
            for name in sorted(directories, key=lambda item: (item.count('/'), item)):
                entry = tarfile.TarInfo(name)
                entry.type, entry.mode, entry.mtime = tarfile.DIRTYPE, 0o755, EPOCH
                entry.uid = entry.gid = 0
                entry.uname = entry.gname = 'root'
                archive.addfile(entry)
            for name, (data, mode) in sorted(files.items()):
                entry = tarfile.TarInfo(prefix + '/' + name)
                entry.size, entry.mode, entry.mtime = len(data), mode, EPOCH
                entry.uid = entry.gid = 0
                entry.uname = entry.gname = 'root'
                archive.addfile(entry, io.BytesIO(data))
    return buffer.getvalue()

def glibc_tar(folder):
    """The Debian source of the C library as a release asset, with neutral owners and a fixed time."""
    entries = sorted(p for p in pathlib.Path(folder).iterdir() if not p.name.startswith('.'))
    if any(p.is_symlink() or not p.is_file() for p in entries):
        raise ValueError('GLIBC_SOURCE: only regular files are packed')
    dsc = [p.stem for p in entries if p.suffix == '.dsc']
    if len(dsc) != 1:
        raise ValueError('GLIBC_SOURCE: exactly one .dsc file is needed')
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        entry = tarfile.TarInfo('glibc-source')
        entry.type, entry.mode, entry.mtime, entry.uname, entry.gname = tarfile.DIRTYPE, 0o755, EPOCH, 'root', 'root'
        archive.addfile(entry)
        for path in entries:
            data = path.read_bytes()
            entry = tarfile.TarInfo('glibc-source/' + path.name)
            entry.size, entry.mode, entry.mtime, entry.uname, entry.gname = len(data), 0o644, EPOCH, 'root', 'root'
            archive.addfile(entry, io.BytesIO(data))
    return 'glibc-source-' + dsc[0].split('_', 1)[1].replace('+', '-') + '.tar', buffer.getvalue()

def build(output, helper, plugin_url=None, glibc_source=None):
    if helper is None:
        raise ValueError('HELPER_REQUIRED: supply --helper with the tested prebuilt Linux x86_64 binary')
    helper = pathlib.Path(helper)
    if helper.is_symlink() or not helper.is_file():
        raise ValueError('HELPER_ABI: helper must be a regular non-symlink file')
    binary = helper.read_bytes()
    architecture = helper_abi(binary)
    dependencies = json.loads((ROOT / 'packaging/dependencies.json').read_text())
    upstream = dependencies['btrbk']
    if digest((ROOT / upstream['path']).read_bytes()) != upstream['sha256'] or not upstream['unchanged']:
        raise ValueError('DEPENDENCY_CHANGED: bundled btrbk differs from its pinned upstream')
    files = {}
    for path in sorted((ROOT / 'src').rglob('*')):
        if path.is_symlink():
            raise ValueError('SOURCE_SYMLINK: package source must contain regular files only')
        if not path.is_file():
            continue
        name = path.relative_to(ROOT / 'src').as_posix()
        if path.suffix.lower() in ('.key', '.pem') or any(part in ('.ssh', 'state', 'credentials') for part in path.relative_to(ROOT / 'src').parts):
            raise ValueError('PRIVATE_MATERIAL: runtime state or key files cannot enter the package')
        if name in ('native/btrd-fs', 'liveplugin.json'):
            continue
        mode = 0o755 if name.startswith(('scripts/', 'event/')) or name == 'vendor/btrbk/btrbk' else 0o644
        files[name] = (path.read_bytes(), mode)
    for required in ('LICENSE', 'COPYING', 'NOTICE.md', 'vendor/btrbk/COPYING', 'vendor/licenses/GPL-2.0.txt', 'vendor/licenses/LGPL-2.1.txt', 'scripts/btrd-plugin-hook', 'scripts/btrd-lifecycle.php', 'scripts/btrd-runtime.php'):
        if required not in files:
            raise ValueError('SOURCE_INCOMPLETE: missing ' + required)
    source_hash = digest(encoded({name: {'sha256': digest(data), 'mode': mode} for name, (data, mode) in sorted(files.items())}))
    source_files = {'src/' + name: entry for name, entry in files.items()}
    for folder in ('tools', 'packaging'):
        for path in sorted((ROOT / folder).rglob('*')):
            if path.is_symlink():
                raise ValueError('SOURCE_SYMLINK: corresponding source cannot contain symlinks')
            if path.is_file() and '__pycache__' not in path.parts and path.suffix not in ('.pyc', '.pyo'):
                source_files[path.relative_to(ROOT).as_posix()] = (path.read_bytes(), 0o755 if path.suffix == '.sh' else 0o644)
    for name in ('docs/INSTALLATION.md',):
        source_files[name] = ((ROOT / name).read_bytes(), 0o644)
    # A published PLG takes its change notes from here, so the sources carry it.
    if (ROOT / 'CHANGELOG.md').is_file():
        source_files['CHANGELOG.md'] = ((ROOT / 'CHANGELOG.md').read_bytes(), 0o644)
    source_bytes = make_archive(source_files, PLUGIN + '-source')
    files['native/btrd-fs'] = (binary, 0o755)
    metadata = json.loads(files['plugin.json'][0])
    metadata.update({'helper_sha256': digest(binary), 'source_tree_sha256': source_hash, 'capabilities': {'requires_preflight': True, 'automation': False}})
    files['plugin.json'] = (encoded(metadata), 0o644)
    live = {'schema': 1, 'plugin_id': PLUGIN, 'version': VERSION, 'architecture': architecture,
            'state_schema': 1, 'automation_default': False, 'helper_sha256': digest(binary),
            'source_tree_sha256': source_hash, 'capabilities': {'requires_preflight': True, 'automation': False},
            'dependencies': {'btrbk': {'version': upstream['version'], 'sha256': upstream['sha256']}},
            'files': {name: digest(data) for name, (data, _) in sorted(files.items())}}
    files['liveplugin.json'] = (encoded(live), 0o644)
    archive_bytes = make_archive(files, PLUGIN)
    payload = base64.b64encode(archive_bytes).decode()
    template = (ROOT / 'packaging/btrfs.director.plg.in').read_text()
    if plugin_url is not None and not re.fullmatch(r'https://[A-Za-z0-9._~/-]+\.plg', plugin_url):
        raise ValueError('PLUGIN_URL: a published PLG needs an https URL that ends in .plg')
    # The payload goes in last: nothing inside it is taken for a placeholder.
    for key, value in {'PLUGIN_URL': plugin_url or LOCAL_URL, 'CHANGES': escape(release_changes()) if plugin_url else LOCAL_CHANGES, 'VERSION': VERSION, 'PAYLOAD_SHA256': digest(archive_bytes), 'PAYLOAD_BASE64': payload}.items():
        template = template.replace('@' + key + '@', value)
    ET.fromstring(template)
    output = pathlib.Path(output)
    if output.exists() and any(output.iterdir()):
        raise ValueError('OUTPUT_NOT_EMPTY: use a new empty output directory')
    output.mkdir(parents=True, exist_ok=True)
    archive_name = PLUGIN + '-' + VERSION + '.tgz'
    (output / archive_name).write_bytes(archive_bytes)
    source_name = PLUGIN + '-source-' + VERSION + '.tgz'
    (output / source_name).write_bytes(source_bytes)
    (output / (PLUGIN + '.plg')).write_text(template)
    report = {'schema': 1, 'plugin_id': PLUGIN, 'version': VERSION, 'architecture': architecture,
              'automation_default': False, 'source_tree_sha256': source_hash, 'helper_sha256': digest(binary),
              'archive': archive_name, 'archive_sha256': digest(archive_bytes), 'plg': PLUGIN + '.plg',
              'plg_sha256': digest(template.encode()), 'source_archive': source_name, 'source_archive_sha256': digest(source_bytes), 'source_files': {name: digest(data) for name, (data, _) in sorted(source_files.items())}, 'live_manifest_sha256': digest(files['liveplugin.json'][0]), 'files': live['files'], 'native_acceptance': 'SEPARATE_EVIDENCE_REQUIRED'}
    (output / 'manifest.json').write_bytes(encoded(report))
    if glibc_source is not None:
        glibc_name, glibc_bytes = glibc_tar(glibc_source)
        (output / glibc_name).write_bytes(glibc_bytes)
    print(json.dumps({key: value for key, value in report.items() if key not in ('files', 'source_files')}, sort_keys=True))
    return report

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True)
    parser.add_argument('--helper')
    parser.add_argument('--plugin-url', help='https URL the published PLG is updated from')
    parser.add_argument('--glibc-source', help='folder with the Debian source package of the linked C library, packed beside the package')
    arguments = parser.parse_args()
    try:
        build(arguments.output, arguments.helper, arguments.plugin_url, arguments.glibc_source)
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0

if __name__ == '__main__':
    sys.exit(main())
