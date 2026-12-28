"""Btrfs Director's deterministic, offline package format (no installation)."""
import hashlib
import json
import pathlib
import struct

PLUGIN = 'btrfs.director'
VERSION = '2026.12.28.5'
EPOCH = 1792627200

def digest(data):
    return hashlib.sha256(data).hexdigest()

def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2, ensure_ascii=True) + '\n').encode()

def helper_abi(data):
    if len(data) < 64 or data[:7] != b'\x7fELF\x02\x01\x01' or data[7] not in (0, 3):
        raise ValueError('HELPER_ABI: Linux ELF64 little-endian executable required')
    kind, machine, version = struct.unpack_from('<HHI', data, 16)
    entry, offset = struct.unpack_from('<QQ', data, 24)
    header_size, segment_size, count = struct.unpack_from('<HHH', data, 52)
    if (kind != 2 or machine != 62 or version != 1 or not entry or header_size != 64
            or segment_size != 56 or not count or offset < 64 or offset + count * segment_size > len(data)):
        raise ValueError('HELPER_ABI: executable must target Linux x86_64')
    executable = False
    for index in range(count):
        position = offset + index * segment_size
        segment, flags, start, address, _, length, memory, _ = struct.unpack_from('<IIQQQQQQ', data, position)
        if segment == 3:
            raise ValueError('HELPER_ABI: offline package requires a statically linked helper')
        if segment == 1 and start + length <= len(data) and memory >= length and flags & 1 and address <= entry < address + memory:
            executable = True
    if not executable:
        raise ValueError('HELPER_ABI: entry point has no valid executable load segment')
    return 'x86_64'

def safe_name(name):
    path = pathlib.PurePosixPath(name)
    return bool(name) and not path.is_absolute() and all(part not in ('', '.', '..') for part in name.split('/'))
