#!/usr/bin/env python3
"""Offline, read-only publication checks of the public tree.

Only generic patterns live here. Words that are private to the publisher go into a text file
that is never committed, given with --deny-file: one plain string per line, or "re:" and a
regular expression; "#" starts a comment line. Matching ignores ASCII case.
"""
import argparse
import base64
import gzip
import hashlib
import io
import json
import pathlib
import re
import subprocess
import sys
import tarfile
import zlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
SKIP = {'.git', 'node_modules', 'artifacts', 'dist', 'evidence', 'test-results', 'playwright-report', '__pycache__'}


PATTERNS = {
    'private_ip': re.compile(rb'(?<![0-9.])(?:10(?:\\?\.[0-9]{1,3}){2}|172\\?\.(?:1[6-9]|2[0-9]|3[01])\\?\.[0-9]{1,3}'
                             rb'|192\\?\.168\\?\.[0-9]{1,3})\\?\.(?![A-Za-z])[0-9]*'),
    'personal_home_path': re.compile(rb'/Us[e]rs/|[A-Za-z]:\\Users\\[A-Za-z0-9_.-]+\\'),
    'private_key': re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{20}'),
    'github_credential': re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b'),
    'cloud_credential': re.compile(rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
    'api_token': re.compile(rb'\b(?:sk-[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{30,}|[0-9]{8,10}:AA[A-Za-z0-9_-]{30,})\b'),
}


def load_deny(path):
    """[(line number, pattern)] of the private deny-list; an empty list is a mistake."""
    result = []
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        line = line.strip()
        if line and not line.startswith('#'):
            source = line[3:] if line.startswith('re:') else re.escape(line)
            result.append((number, re.compile(source.encode(), re.I)))
    if not result:
        raise SystemExit('The deny file has no entries: ' + str(path))
    return result


def findings(data, deny=()):
    result = [key for key, pattern in PATTERNS.items() if pattern.search(data)]
    # The line number is told, not the word, so that a report can be shown.
    return result + ['private_deny_list:line %d' % number for number, pattern in deny if pattern.search(data)]


def png_check(data):
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return ['invalid_png']
    result = []
    offset = 8
    while offset < len(data):
        if offset + 12 > len(data):
            return ['truncated_png']
        size = int.from_bytes(data[offset:offset + 4], 'big')
        kind = data[offset + 4:offset + 8]
        payload = data[offset + 8:offset + 8 + size]
        crc = data[offset + 8 + size:offset + 12 + size]
        if len(crc) != 4 or zlib.crc32(kind + payload) & 0xffffffff != int.from_bytes(crc, 'big'):
            result.append('png_crc')
        if kind in (b'tEXt', b'zTXt', b'iTXt', b'eXIf'):
            result.append('png_metadata')
        offset += 12 + size
    return result


def plg_payload(data):
    """Members of the package embedded in a PLG: they are published too."""
    match = re.search(rb"BTRD_PAYLOAD'\n([A-Za-z0-9+/=\n]+)\nBTRD_PAYLOAD", data)
    if not match:
        return {}
    with tarfile.open(fileobj=io.BytesIO(gzip.decompress(base64.b64decode(match[1]))), mode='r:') as archive:
        return {entry.name: archive.extractfile(entry).read() for entry in archive if entry.isfile()}


def version_problems():
    """Every version literal of a release must equal VERSION."""
    version = (ROOT / 'VERSION').read_text().strip()
    found = {
        'src/plugin.json': json.loads((ROOT / 'src/plugin.json').read_text()).get('version'),
        'tools/package_lib.py': next(iter(re.findall(r"^VERSION = '([^']+)'", (ROOT / 'tools/package_lib.py').read_text(), re.M)), None),
        'package.json': json.loads((ROOT / 'package.json').read_text()).get('version'),
        'CHANGELOG.md': next(iter(re.findall(r'^### (\S+)', (ROOT / 'CHANGELOG.md').read_text(), re.M)), None),
    }
    plg = ROOT / 'plugin/btrfs.director.plg'
    if plg.is_file():
        text = plg.read_text()
        found['plugin/btrfs.director.plg'] = next(iter(re.findall(r'<PLUGIN [^>]*\bversion="([^"]+)"', text)), None)
    else:
        found['plugin/btrfs.director.plg'] = None
    return [{'file': name, 'reason': 'version_mismatch', 'found': value, 'expected': version} for name, value in found.items() if value != version]


def checked_paths():
    try:
        if subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], cwd=ROOT, stderr=subprocess.DEVNULL, text=True).strip() == str(ROOT):
            listed = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=ROOT)
            return sorted(set(p for p in listed.decode().split('\0') if p))
    except subprocess.CalledProcessError:
        pass
    return sorted(str(p.relative_to(ROOT)) for p in ROOT.rglob('*')
                  if p.is_file() and p.name != '.export-public.json' and not any(part in SKIP for part in p.relative_to(ROOT).parts))


def run(deny, history):
    violations = version_problems()
    paths = checked_paths()
    images = 0
    members = 0
    for name in paths:
        p = ROOT / name
        if p.is_symlink():
            violations.append({'file': name, 'reason': 'symlink'})
            continue
        data = p.read_bytes()
        for reason in findings(data, deny) + findings(name.encode(), deny):
            violations.append({'file': name, 'reason': reason})
        if p.suffix == '.plg':
            for member, content in plg_payload(data).items():
                members += 1
                for reason in findings(content, deny):
                    violations.append({'file': name + ':' + member, 'reason': reason})
        if p.suffix == '.png':
            images += 1
            for reason in png_check(data):
                violations.append({'file': name, 'reason': reason})
        if p.suffix.lower() in ('.pem', '.key', '.crdownload') or p.name.startswith(('id_rsa', 'id_ed25519')):
            violations.append({'file': name, 'reason': 'credential_or_download_file'})
    for readme in ('README.md', 'README.ru.md'):
        text = (ROOT / readme).read_text()
        for target in re.findall(r'!\[[^\]]*\]\(([^)]+)\)', text):
            if '://' in target or not (ROOT / target).is_file():
                violations.append({'file': readme, 'reason': 'missing_or_remote_image', 'target': target})
    manifest = ROOT / 'docs/images/manifest.json'
    if manifest.is_file():
        m = json.loads(manifest.read_text())
        if not m.get('synthetic'):
            violations.append({'file': 'docs/images/manifest.json', 'reason': 'missing_synthetic_provenance'})
        for shot in m.get('screenshots', []):
            path = manifest.parent / shot['file']
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != shot['sha256']:
                violations.append({'file': shot['file'], 'reason': 'screenshot_hash'})
        for name, expected in m.get('source_hashes', {}).items():
            path = ROOT / name
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
                violations.append({'file': name, 'reason': 'capture_source_hash'})
    commits = 0
    if history:
        lines = subprocess.check_output(['git', 'rev-list', '--objects', '--branches', '--tags'], cwd=ROOT, text=True).splitlines()
        for line in lines:
            oid, _, name = line.partition(' ')
            kind = subprocess.check_output(['git', 'cat-file', '-t', oid], cwd=ROOT, text=True).strip()
            if kind not in ('commit', 'blob'):
                continue
            data = subprocess.check_output(['git', 'cat-file', kind, oid], cwd=ROOT)
            if kind == 'commit':
                commits += 1
                for entry in data.splitlines():
                    if entry.startswith((b'author ', b'committer ')) and not re.match(rb'(?:author|committer) d1-m4ss <[0-9+]*d1-m4ss@users\.noreply\.github\.com> ', entry, re.I):
                        violations.append({'object': oid, 'reason': 'unapproved_git_identity'})
            for reason in findings(data, deny):
                violations.append({'object': oid, 'file': name, 'reason': reason})
    return {'pass': not violations, 'files': len(paths), 'png_files': images, 'package_members': members, 'history_commits': commits,
            'deny_entries': len(deny),
            'violations': violations,
            'scope': 'Private IP ranges, absolute home paths, credential shapes, image metadata, screenshot hashes, version literals, '
                     'Git author, and the words of --deny-file when given. This is not a general security audit.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--deny-file', type=pathlib.Path)
    parser.add_argument('--history', action='store_true')
    args = parser.parse_args()
    deny = load_deny(args.deny_file) if args.deny_file else []
    result = run(deny, args.history)
    print(json.dumps(result, indent=2))
    sys.exit(0 if result['pass'] else 1)
