<?php
declare(strict_types=1);

/**
 * Snapshot Diff engine for BTRFS Director.
 *
 * - Compares two read-only snapshots of one subvolume via confined `file-diff`
 *   (`btrfs send -q --no-data -p A B | btrfs receive --dump`).
 * - Live (`Current data`) takes a private temporary read-only snapshot, runs the
 *   exact same diff, and removes the temporary snapshot immediately in `finally`.
 * - Streaming parser bounds memory at BTRD_DIFF_ENTRY_LIMIT (100,000 entries),
 *   tracks 5 kinds (added, modified, deleted, renamed, attributes) plus
 *   changed_bytes from update_extent/write/clone and collapsed deleted folders.
 * - Results live in RAM (`diff-cache/`) with TTL (24h snap-snap max 20 / 1h live)
 *   and are removed immediately when the job record is deleted in Jobs.
 */

const BTRD_DIFF_ENTRY_LIMIT = 100000;
const BTRD_DIFF_TTL_SNAP = 86400;
const BTRD_DIFF_TTL_LIVE = 3600;
const BTRD_DIFF_MAX_CACHED = 20;
const BTRD_DIFF_NOTIFY_SECONDS = 30;
const BTRD_DIFF_TIMEOUT = 600;

/**
 * Unescape a path emitted by `btrfs receive --dump`.
 * Supports octal escapes (`\ooo`), single-char escapes (`\n`, `\t`, `\r`, `\ `, `\\`, `\'`, `\"`, `\a`, `\b`, `\e`, `\f`, `\v`),
 * and hex escapes (`\xHH`). Never truncates long paths.
 */
function btrdDiffUnescapePath(string $raw): string {
    return (string)preg_replace_callback(
        '/\\\\(?:([0-7]{3})|x([0-9a-fA-F]{2})|(.))/',
        static function (array $m): string {
            if ($m[1] !== '') return chr((int)octdec($m[1]));
            if ($m[2] !== '') return chr((int)hexdec($m[2]));
            return match ($m[3]) {
                'a' => "\x07",
                'b' => "\x08",
                'e' => "\x1b",
                'f' => "\x0c",
                'n' => "\n",
                'r' => "\r",
                't' => "\t",
                'v' => "\x0b",
                ' ' => ' ',
                '\\' => '\\',
                "'" => "'",
                '"' => '"',
                default => $m[3],
            };
        },
        $raw
    );
}

/**
 * Strip the leading snapshot root directory prefix emitted by `btrfs receive --dump`
 * (e.g. `./snapname/app/file` or `snapname/app/file` -> `app/file`) and drop internal paths.
 */
function btrdDiffNormalizePath(string $rawPath, string $rootPrefix = ''): ?string {
    $path = btrdDiffUnescapePath($rawPath);
    $path = ltrim((string)preg_replace('#^(?:\./)+#', '', $path), '/');
    if ($rootPrefix !== '' && ($path === $rootPrefix || str_starts_with($path, $rootPrefix.'/'))) {
        $path = $path === $rootPrefix ? '' : substr($path, strlen($rootPrefix) + 1);
    }
    $path = trim($path, '/');
    if ($path === '' || $path === '.') return null;
    if (str_contains($path, "\0")) return null;
    $parts = explode('/', $path);
    foreach ($parts as $seg) {
        if ($seg === '' || $seg === '.' || $seg === '..') return null;
    }
    $first = $parts[0];
    if ($first === '.btrfs-director' || str_starts_with($first, '.btrd-')) return null;
    return $path;
}

/**
 * Parse key=value arguments from a `btrfs receive --dump` command tail while respecting
 * backslash-escaped spaces inside paths.
 */
function btrdDiffParseTokens(string $line): array {
    $tokens = [];
    $cur = '';
    $len = strlen($line);
    $inToken = false;
    for ($i = 0; $i < $len; $i++) {
        $ch = $line[$i];
        if ($ch === '\\' && $i + 1 < $len) {
            $cur .= $ch.$line[$i + 1];
            $i++;
            $inToken = true;
            continue;
        }
        if ($ch === ' ' || $ch === "\t") {
            if ($inToken) {
                $tokens[] = $cur;
                $cur = '';
                $inToken = false;
            }
            continue;
        }
        $cur .= $ch;
        $inToken = true;
    }
    if ($inToken) $tokens[] = $cur;
    return $tokens;
}

function btrdDiffParserInit(string $prefix = '', int $limit = BTRD_DIFF_ENTRY_LIMIT): array {
    return [
        'prefix' => trim($prefix, '/'),
        'limit' => max(1, $limit),
        'root_prefix' => '',
        'objects' => [],     // current_path => object state
        'kids' => [],        // parent_dir => [child_path => true]
        'deleted' => [],     // path => ['entry_type' => ...]
        'orig_map' => [],    // renamed/temp dir path => original path in from-snapshot
        'temp_new' => [],    // newly created temp paths in overflow mode
        'overflow' => false,
        'overflow_counts' => ['total' => 0, 'added' => 0, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0],
        'overflow_folders' => [],
    ];
}

function btrdDiffIsTempPath(string $path): bool {
    return preg_match('~(?:^|/)o[0-9]+-[0-9]+-[0-9]+$~D', $path) === 1;
}

function btrdDiffParentOf(string $path): string {
    $sl = strrpos($path, '/');
    return ($sl === false || $sl === 0) ? '' : substr($path, 0, $sl);
}

function btrdDiffPutObj(array &$state, string $path, array $obj): void {
    $state['objects'][$path] = $obj;
    $cur = $path;
    while (true) {
        $par = btrdDiffParentOf($cur);
        if (isset($state['kids'][$par][$cur])) break;
        $state['kids'][$par][$cur] = true;
        if ($par === '') break;
        $cur = $par;
    }
}

function btrdDiffDelObj(array &$state, string $path): ?array {
    if (!isset($state['objects'][$path])) return null;
    $obj = $state['objects'][$path];
    unset($state['objects'][$path]);
    $cur = $path;
    while (!isset($state['objects'][$cur]) && !isset($state['kids'][$cur])) {
        $par = btrdDiffParentOf($cur);
        if (isset($state['kids'][$par])) {
            unset($state['kids'][$par][$cur]);
            if (!$state['kids'][$par]) unset($state['kids'][$par]);
        }
        if ($par === '') break;
        $cur = $par;
    }
    return $obj;
}

function btrdDiffResolveOrig(array &$state, string $p): string {
    if (isset($state['orig_map'][$p])) return $state['orig_map'][$p];
    $cur = $p;
    while (($sl = strrpos($cur, '/')) !== false && $sl > 0) {
        $par = substr($cur, 0, $sl);
        if (isset($state['orig_map'][$par])) return $state['orig_map'][$par].substr($p, $sl);
        $cur = $par;
    }
    return $p;
}

function btrdDiffPathMatchesPrefix(string $path, string $prefix): bool {
    if ($prefix === '') return true;
    return $path === $prefix || str_starts_with($path, $prefix.'/');
}

function btrdDiffTopFolderOf(string $path, string $prefix): string {
    $rest = $prefix === '' ? $path : ltrim(substr($path, strlen($prefix)), '/');
    $slash = strpos($rest, '/');
    return $slash === false ? '(root)' : substr($rest, 0, $slash);
}

/**
 * Feed one line of `btrfs receive --dump` output into the streaming state machine.
 */
function btrdDiffParserFeed(array &$state, string $line): void {
    $line = rtrim($line, "\r\n");
    if ($line === '' || str_starts_with($line, 'At subvol')) return;
    $tokens = btrdDiffParseTokens($line);
    if (count($tokens) < 2) return;
    $op = $tokens[0];
    $rawPath = $tokens[1];
    $kv = [];
    for ($i = 2; $i < count($tokens); $i++) {
        $eq = strpos($tokens[$i], '=');
        if ($eq !== false) {
            $kv[substr($tokens[$i], 0, $eq)] = substr($tokens[$i], $eq + 1);
        }
    }

    if ($op === 'subvol' || $op === 'snapshot') {
        $root = ltrim((string)preg_replace('#^(?:\./)+#', '', btrdDiffUnescapePath($rawPath)), '/');
        $root = trim($root, '/');
        if ($root !== '' && !str_contains($root, '/')) $state['root_prefix'] = $root;
        return;
    }

    $path = btrdDiffNormalizePath($rawPath, $state['root_prefix']);
    if ($path === null) return;

    // Fast bounded accounting once entry limit is exceeded
    if ($state['overflow']) {
        if (in_array($op, ['mkfile', 'mkdir', 'mknod', 'mkfifo', 'mksock', 'symlink'], true)
            && btrdDiffIsTempPath($path)) {
            $state['temp_new'][$path] = true;
            return;
        }
        if ($op === 'rename') {
            $destRaw = $kv['dest'] ?? '';
            $dest = $destRaw !== '' ? btrdDiffNormalizePath($destRaw, $state['root_prefix']) : null;
            if ($dest === null) return;
            if (isset($state['temp_new'][$path])) {
                unset($state['temp_new'][$path]);
                if (btrdDiffIsTempPath($dest)) {
                    $state['temp_new'][$dest] = true;
                } elseif (btrdDiffPathMatchesPrefix($dest, $state['prefix'])) {
                    $state['overflow_counts']['added']++;
                    $state['overflow_counts']['total']++;
                    $f = btrdDiffTopFolderOf($dest, $state['prefix']);
                    $state['overflow_folders'][$f] = ($state['overflow_folders'][$f] ?? 0) + 1;
                }
            } elseif (btrdDiffIsTempPath($dest)) {
                $state['orig_map'][$dest] = btrdDiffResolveOrig($state, $path);
            } else {
                if (count($state['orig_map']) < 200000) {
                    $state['orig_map'][$dest] = btrdDiffResolveOrig($state, $path);
                }
                if (btrdDiffPathMatchesPrefix($dest, $state['prefix'])) {
                    $state['overflow_counts']['renamed']++;
                    $state['overflow_counts']['total']++;
                    $f = btrdDiffTopFolderOf($dest, $state['prefix']);
                    $state['overflow_folders'][$f] = ($state['overflow_folders'][$f] ?? 0) + 1;
                }
            }
            return;
        }
        if ($op === 'unlink' || $op === 'rmdir') {
            if (isset($state['temp_new'][$path])) {
                unset($state['temp_new'][$path]);
                return;
            }
            $orig = btrdDiffResolveOrig($state, $path);
            if ($op === 'rmdir') unset($state['orig_map'][$path]);
            if (btrdDiffIsTempPath($orig)) return;
            if (btrdDiffPathMatchesPrefix($orig, $state['prefix'])) {
                $state['overflow_counts']['deleted']++;
                $state['overflow_counts']['total']++;
                $f = btrdDiffTopFolderOf($orig, $state['prefix']);
                $state['overflow_folders'][$f] = ($state['overflow_folders'][$f] ?? 0) + 1;
            }
            return;
        }
        if (btrdDiffIsTempPath($path)) return;
        if (!btrdDiffPathMatchesPrefix($path, $state['prefix'])) return;
        $folder = btrdDiffTopFolderOf($path, $state['prefix']);
        if (in_array($op, ['mkfile', 'mkdir', 'mknod', 'mkfifo', 'mksock', 'symlink', 'link'], true)) {
            $state['overflow_counts']['added']++;
            $state['overflow_counts']['total']++;
            $state['overflow_folders'][$folder] = ($state['overflow_folders'][$folder] ?? 0) + 1;
        } elseif (in_array($op, ['write', 'update_extent', 'clone', 'truncate'], true)) {
            $bytes = isset($kv['len']) && ctype_digit($kv['len']) ? (int)$kv['len'] : 0;
            $state['overflow_counts']['changed_bytes'] += $bytes;
            $state['overflow_counts']['modified']++;
            $state['overflow_counts']['total']++;
            $state['overflow_folders'][$folder] = ($state['overflow_folders'][$folder] ?? 0) + 1;
        } elseif (in_array($op, ['chmod', 'chown', 'set_xattr', 'remove_xattr', 'chattr'], true)) {
            $state['overflow_counts']['attributes']++;
            $state['overflow_counts']['total']++;
            $state['overflow_folders'][$folder] = ($state['overflow_folders'][$folder] ?? 0) + 1;
        }
        return;
    }

    // Track object lifecycle
    if (in_array($op, ['mkfile', 'mkdir', 'mknod', 'mkfifo', 'mksock', 'symlink', 'link'], true)) {
        $type = match ($op) {
            'mkdir' => 'directory',
            'symlink' => 'symlink',
            'mknod', 'mkfifo', 'mksock' => 'special',
            default => 'file',
        };
        $replaced = isset($state['deleted'][$path]);
        if ($replaced) unset($state['deleted'][$path]);
        btrdDiffPutObj($state, $path, [
            'state' => $replaced ? 'modified' : 'created',
            'entry_type' => $type,
            'orig_path' => $replaced ? $path : null,
            'data_changed' => $replaced,
            'attr_changed' => false,
            'replaced' => $replaced,
            'changed_bytes' => 0,
        ]);
    } elseif ($op === 'rename') {
        $destRaw = $kv['dest'] ?? '';
        $dest = $destRaw !== '' ? btrdDiffNormalizePath($destRaw, $state['root_prefix']) : null;
        if ($dest === null || $dest === $path) return;

        $origSrc = btrdDiffResolveOrig($state, $path);
        $obj = btrdDiffDelObj($state, $path);
        if ($obj !== null) {
            if ($obj['state'] !== 'created') {
                $state['orig_map'][$dest] = $obj['orig_path'] ?? $origSrc;
            }
            // Check if destination was previously deleted (delete + rename over same path => replaced)
            if (isset($state['deleted'][$dest])) {
                unset($state['deleted'][$dest]);
                if ($obj['state'] === 'created') {
                    $obj['state'] = 'modified';
                    $obj['orig_path'] = $dest;
                    $obj['replaced'] = true;
                    $obj['data_changed'] = true;
                }
            }
            if ($obj['state'] === 'renamed' && $obj['orig_path'] === $dest) {
                // Renamed back to its original path
                if ($obj['data_changed']) {
                    $obj['state'] = 'modified';
                    $obj['orig_path'] = $dest;
                } elseif ($obj['attr_changed']) {
                    $obj['state'] = 'attributes';
                    $obj['orig_path'] = $dest;
                } else {
                    // Net no-op rename back to original path
                    $obj = null;
                }
            }
            if ($obj !== null) {
                btrdDiffPutObj($state, $dest, $obj);
            }
        } else {
            // Pre-existing object renamed (type is not known from `rename` alone until data ops or browse enrichment)
            if (isset($state['deleted'][$dest])) {
                unset($state['deleted'][$dest]);
            }
            $state['orig_map'][$dest] = $origSrc;
            btrdDiffPutObj($state, $dest, [
                'state' => 'renamed',
                'entry_type' => 'unknown',
                'orig_path' => $origSrc,
                'data_changed' => false,
                'attr_changed' => false,
                'replaced' => false,
                'changed_bytes' => 0,
            ]);
        }

        // Rebase any already-tracked child entries under a renamed directory using parent->children index
        if (isset($state['kids'][$path])) {
            $oldPrefix = $path.'/';
            $newPrefix = $dest.'/';
            $queue = array_keys($state['kids'][$path]);
            $mv = [];
            while ($queue) {
                $k = array_pop($queue);
                if (isset($state['kids'][$k])) {
                    foreach ($state['kids'][$k] as $childKey => $_) $queue[] = $childKey;
                }
                if (isset($state['objects'][$k])) $mv[] = $k;
            }
            if ($mv && isset($state['objects'][$dest]) && $state['objects'][$dest]['entry_type'] === 'unknown') {
                $state['objects'][$dest]['entry_type'] = 'directory';
            }
            $pairs = [];
            foreach ($mv as $k) {
                $child = btrdDiffDelObj($state, $k);
                if ($child !== null) $pairs[] = [$newPrefix.substr($k, strlen($oldPrefix)), $child];
            }
            foreach ($pairs as [$newKey, $child]) {
                btrdDiffPutObj($state, $newKey, $child);
            }
        }
    } elseif ($op === 'unlink' || $op === 'rmdir') {
        $type = $op === 'rmdir' ? 'directory' : 'file';
        if (isset($state['objects'][$path])) {
            $existing = btrdDiffDelObj($state, $path);
            if ($existing['state'] === 'created') {
                // Created and removed within the same diff => net no-op
                return;
            }
            $orig = $existing['orig_path'] ?? btrdDiffResolveOrig($state, $path);
            $state['deleted'][$orig] = ['entry_type' => $type === 'directory' ? 'directory' : $existing['entry_type']];
        } else {
            $state['deleted'][btrdDiffResolveOrig($state, $path)] = ['entry_type' => $type];
        }
    } elseif (in_array($op, ['write', 'update_extent', 'clone', 'truncate'], true)) {
        $bytes = isset($kv['len']) && ctype_digit($kv['len']) ? (int)$kv['len'] : 0;
        if (!isset($state['objects'][$path])) {
            btrdDiffPutObj($state, $path, [
                'state' => 'modified',
                'entry_type' => 'file',
                'orig_path' => btrdDiffResolveOrig($state, $path),
                'data_changed' => true,
                'attr_changed' => false,
                'replaced' => false,
                'changed_bytes' => $bytes,
            ]);
        } else {
            $state['objects'][$path]['data_changed'] = true;
            $state['objects'][$path]['changed_bytes'] += $bytes;
            if (($state['objects'][$path]['entry_type'] ?? '') === 'unknown') {
                $state['objects'][$path]['entry_type'] = 'file';
            }
            if ($state['objects'][$path]['state'] === 'attributes') {
                $state['objects'][$path]['state'] = 'modified';
            }
        }
    } elseif (in_array($op, ['chmod', 'chown', 'set_xattr', 'remove_xattr', 'chattr'], true)) {
        if (!isset($state['objects'][$path])) {
            btrdDiffPutObj($state, $path, [
                'state' => 'attributes',
                'entry_type' => 'unknown',
                'orig_path' => btrdDiffResolveOrig($state, $path),
                'data_changed' => false,
                'attr_changed' => true,
                'replaced' => false,
                'changed_bytes' => 0,
            ]);
        } else {
            $state['objects'][$path]['attr_changed'] = true;
        }
    } elseif ($op === 'utimes') {
        // Ignore directory utimes noise when parent folder mtime changes because of child ops;
        // only note utimes on already-tracked objects.
        if (isset($state['objects'][$path])) {
            $state['objects'][$path]['attr_changed'] = true;
        }
    }

    // Check memory bound (count entries matching prefix so folder drill-down never overflows on sibling folders)
    $rawCount = count($state['objects']) + count($state['deleted']);
    $cap = $state['prefix'] === '' ? $state['limit'] * 2 : max($state['limit'] * 2, 200000);
    if ($rawCount > $cap) {
        $partial = btrdDiffMaterialize($state, false);
        if ($partial['counts']['total'] > $state['limit']) {
            $state['overflow'] = true;
            $state['overflow_counts'] = $partial['counts'];
            $state['overflow_folders'] = [];
            foreach ($partial['top_folders'] as $f) {
                $state['overflow_folders'][$f['name']] = $f['count'];
            }
            foreach ($state['objects'] as $k => $obj) {
                if (btrdDiffIsTempPath($k) && ($obj['state'] ?? '') === 'created') {
                    $state['temp_new'][$k] = true;
                }
            }
            $state['objects'] = [];
            $state['deleted'] = [];
            $state['kids'] = [];
        }
    }
}

function btrdDiffSafeUtf8(string $bytes): array {
    if (preg_match('//u', $bytes) === 1) {
        return ['display' => $bytes, 'non_utf8' => false];
    }
    $converted = @mb_convert_encoding($bytes, 'UTF-8', 'UTF-8');
    return ['display' => is_string($converted) && $converted !== '' ? $converted : bin2hex($bytes), 'non_utf8' => true];
}

function btrdDiffMaterialize(array $state, bool $enforceCap = true): array {
    $prefix = $state['prefix'];
    $limit = $state['limit'];
    $counts = ['total' => 0, 'added' => 0, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0];
    $folders = [];
    $entries = [];

    // Collapse deleted directories into one row with deleted_items count
    $deletedDirs = [];
    foreach ($state['deleted'] as $path => $info) {
        if (($info['entry_type'] ?? '') === 'directory') $deletedDirs[$path] = 0;
    }
    // Keep only top-most deleted directories so nested deleted dirs collapse into their parent
    $topDeletedDirs = [];
    $dirPaths = array_keys($deletedDirs);
    usort($dirPaths, static fn(string $a, string $b) => strlen($a) <=> strlen($b));
    foreach ($dirPaths as $d) {
        $nested = false;
        foreach ($topDeletedDirs as $parent => $_) {
            if (str_starts_with($d, $parent.'/')) {
                $topDeletedDirs[$parent]++;
                $nested = true;
                break;
            }
        }
        if (!$nested) $topDeletedDirs[$d] = 0;
    }

    foreach ($state['deleted'] as $path => $info) {
        if (($info['entry_type'] ?? '') === 'directory') continue;
        $covered = false;
        foreach ($topDeletedDirs as $parent => $_) {
            if (str_starts_with($path, $parent.'/')) {
                $topDeletedDirs[$parent]++;
                $covered = true;
                break;
            }
        }
        if ($covered) continue;
        if (!btrdDiffPathMatchesPrefix($path, $prefix)) continue;
        $u = btrdDiffSafeUtf8($path);
        $counts['deleted']++;
        $counts['total']++;
        $f = btrdDiffTopFolderOf($path, $prefix);
        $folders[$f] = ($folders[$f] ?? 0) + 1;
        $entries[] = [
            'kind' => 'deleted',
            'entry_type' => $info['entry_type'] ?? 'file',
            'path' => $u['display'],
            'path_token' => btrdPathTokenEncode($path),
            'old_path' => null,
            'old_path_token' => null,
            'replaced' => false,
            'renamed_modified' => false,
            'changed_bytes' => 0,
            'deleted_items' => 0,
            'non_utf8' => $u['non_utf8'],
            'available' => !$u['non_utf8'] && ($info['entry_type'] ?? 'file') !== 'special',
        ];
    }

    foreach ($topDeletedDirs as $dirPath => $childCount) {
        if (!btrdDiffPathMatchesPrefix($dirPath, $prefix)) continue;
        $u = btrdDiffSafeUtf8($dirPath);
        $counts['deleted']++;
        $counts['total']++;
        $f = btrdDiffTopFolderOf($dirPath, $prefix);
        $folders[$f] = ($folders[$f] ?? 0) + 1;
        $entries[] = [
            'kind' => 'deleted',
            'entry_type' => 'directory',
            'path' => $u['display'],
            'path_token' => btrdPathTokenEncode($dirPath),
            'old_path' => null,
            'old_path_token' => null,
            'replaced' => false,
            'renamed_modified' => false,
            'changed_bytes' => 0,
            'deleted_items' => $childCount,
            'non_utf8' => $u['non_utf8'],
            'available' => !$u['non_utf8'],
        ];
    }

    foreach ($state['objects'] as $path => $obj) {
        if (!btrdDiffPathMatchesPrefix($path, $prefix)) continue;
        $kind = match ($obj['state']) {
            'created' => 'added',
            'renamed' => 'renamed',
            'attributes' => 'attributes',
            default => 'modified',
        };
        // Skip noisy attribute-only on empty/temporary objects that never got named
        if (btrdDiffIsTempPath($path)) continue;
        $u = btrdDiffSafeUtf8($path);
        $oldDisplay = null;
        $oldToken = null;
        $oldNonUtf8 = false;
        if (is_string($obj['orig_path']) && $obj['orig_path'] !== '' && $obj['orig_path'] !== $path) {
            $ou = btrdDiffSafeUtf8($obj['orig_path']);
            $oldDisplay = $ou['display'];
            $oldToken = btrdPathTokenEncode($obj['orig_path']);
            $oldNonUtf8 = $ou['non_utf8'];
        }
        $nonUtf8 = $u['non_utf8'] || $oldNonUtf8;
        $counts[$kind]++;
        $counts['total']++;
        $counts['changed_bytes'] += (int)($obj['changed_bytes'] ?? 0);
        $f = btrdDiffTopFolderOf($path, $prefix);
        $folders[$f] = ($folders[$f] ?? 0) + 1;
        $entries[] = [
            'kind' => $kind,
            'entry_type' => $obj['entry_type'] ?? 'file',
            'path' => $u['display'],
            'path_token' => btrdPathTokenEncode($path),
            'old_path' => $oldDisplay,
            'old_path_token' => $oldToken,
            'replaced' => !empty($obj['replaced']),
            'renamed_modified' => $kind === 'renamed' && !empty($obj['data_changed']),
            'changed_bytes' => (int)($obj['changed_bytes'] ?? 0),
            'deleted_items' => 0,
            'non_utf8' => $nonUtf8,
            'available' => !$nonUtf8 && ($obj['entry_type'] ?? 'file') !== 'special',
        ];
    }

    arsort($folders, SORT_NUMERIC);
    $topFolders = [];
    foreach (array_slice($folders, 0, 200, true) as $name => $cnt) {
        $u = btrdDiffSafeUtf8((string)$name);
        $topFolders[] = ['name' => $u['display'], 'count' => (int)$cnt, 'non_utf8' => $u['non_utf8']];
    }

    $truncated = $enforceCap && $counts['total'] > $limit;
    if ($truncated) {
        $entries = [];
    } else {
        usort($entries, static fn(array $a, array $b) => strcmp($a['path'], $b['path']));
    }

    return [
        'prefix' => $prefix,
        'truncated' => $truncated,
        'truncated_reason' => $truncated ? 'count' : null,
        'limit' => $limit,
        'counts' => $counts,
        'top_folders' => $topFolders,
        'entries' => $entries,
    ];
}

function btrdDiffParserFinish(array $state): array {
    if ($state['overflow']) {
        $folders = $state['overflow_folders'];
        arsort($folders, SORT_NUMERIC);
        $topFolders = [];
        foreach (array_slice($folders, 0, 200, true) as $name => $cnt) {
            $topFolders[] = ['name' => (string)$name, 'count' => (int)$cnt];
        }
        return [
            'prefix' => $state['prefix'],
            'truncated' => true,
            'limit' => $state['limit'],
            'counts' => $state['overflow_counts'],
            'top_folders' => $topFolders,
            'entries' => [],
        ];
    }
    return btrdDiffMaterialize($state, true);
}

function btrdDiffParseDump(string $dump, string $prefix = '', int $limit = BTRD_DIFF_ENTRY_LIMIT): array {
    $state = btrdDiffParserInit($prefix, $limit);
    foreach (preg_split('/\r?\n/', $dump) as $line) {
        btrdDiffParserFeed($state, $line);
    }
    return btrdDiffParserFinish($state);
}

/* ---------- RAM cache storage (atomic, 0600, JSON_INVALID_UTF8_SUBSTITUTE) ---------- */

function btrdDiffCacheDirectory(array $ctx): string {
    return btrdRunDirectory($ctx, 'diff-cache');
}

function btrdDiffCacheFile(array $ctx, string $jobId): string {
    if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D', $jobId)) btrdFail('INVALID_INPUT', 'Invalid diff job ID');
    return btrdDiffCacheDirectory($ctx).'/'.$jobId.'.json';
}

function btrdDiffCompactEntry(array $entry): array {
    $out = [
        'kind' => $entry['kind'],
        'entry_type' => $entry['entry_type'] ?? 'file',
        'path' => $entry['path'],
        'path_token' => $entry['path_token'],
    ];
    if (isset($entry['old_path']) && is_string($entry['old_path']) && $entry['old_path'] !== '') {
        $out['old_path'] = $entry['old_path'];
        if (isset($entry['old_path_token']) && is_string($entry['old_path_token']) && $entry['old_path_token'] !== '') {
            $out['old_path_token'] = $entry['old_path_token'];
        }
    }
    if (!empty($entry['replaced'])) $out['replaced'] = true;
    if (!empty($entry['renamed_modified'])) $out['renamed_modified'] = true;
    if (!empty($entry['changed_bytes'])) $out['changed_bytes'] = (int)$entry['changed_bytes'];
    if (!empty($entry['deleted_items'])) $out['deleted_items'] = (int)$entry['deleted_items'];
    if (!empty($entry['non_utf8'])) $out['non_utf8'] = true;
    if (array_key_exists('available', $entry) && !$entry['available']) $out['available'] = false;
    return $out;
}

function btrdDiffExpandEntry(array $entry): array {
    return [
        'kind' => $entry['kind'] ?? 'modified',
        'entry_type' => $entry['entry_type'] ?? 'file',
        'path' => (string)($entry['path'] ?? ''),
        'path_token' => (string)($entry['path_token'] ?? ''),
        'old_path' => isset($entry['old_path']) && is_string($entry['old_path']) && $entry['old_path'] !== '' ? $entry['old_path'] : null,
        'old_path_token' => isset($entry['old_path_token']) && is_string($entry['old_path_token']) && $entry['old_path_token'] !== '' ? $entry['old_path_token'] : null,
        'replaced' => !empty($entry['replaced']),
        'renamed_modified' => !empty($entry['renamed_modified']),
        'changed_bytes' => (int)($entry['changed_bytes'] ?? 0),
        'deleted_items' => (int)($entry['deleted_items'] ?? 0),
        'non_utf8' => !empty($entry['non_utf8']),
        'available' => array_key_exists('available', $entry) ? (bool)$entry['available'] : true,
    ];
}

function btrdDiffWriteCache(array $ctx, string $jobId, array $doc): void {
    $file = btrdDiffCacheFile($ctx, $jobId);
    $dir = dirname($file);
    $tmp = $dir.'/.'.$jobId.'.'.bin2hex(random_bytes(6)).'.tmp';
    $entries = $doc['entries'] ?? [];
    $header = $doc;
    unset($header['entries']);
    $header['version'] = 2;
    $flags = JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR;
    $fh = @fopen($tmp, 'xb');
    if ($fh === false) btrdFail('STATE_UNAVAILABLE', 'Unable to create diff cache file');
    try {
        if (@chmod($tmp, 0600) === false) {
            btrdFail('STATE_UNAVAILABLE', 'Unable to secure diff cache file');
        }
        $line = json_encode($header, $flags)."\n";
        if (fwrite($fh, $line) !== strlen($line)) {
            btrdFail('STATE_UNAVAILABLE', 'Unable to write diff cache header');
        }
        foreach ($entries as $entry) {
            $eLine = json_encode(btrdDiffCompactEntry($entry), $flags)."\n";
            if (fwrite($fh, $eLine) !== strlen($eLine)) {
                btrdFail('STATE_UNAVAILABLE', 'Unable to write diff cache entry');
            }
        }
        if (!fflush($fh)) {
            btrdFail('STATE_UNAVAILABLE', 'Unable to flush diff cache');
        }
        fclose($fh);
        $fh = null;
        if (!@rename($tmp, $file)) btrdFail('STATE_UNAVAILABLE', 'Unable to publish diff cache');
    } catch (Throwable $e) {
        if (is_resource($fh)) @fclose($fh);
        @unlink($tmp);
        if ($e instanceof BTRDException) throw $e;
        btrdFail('NATIVE_FAILED', 'Unable to encode diff cache: '.$e->getMessage());
    }
}

function btrdDiffCacheDelete(array $ctx, string $jobId): void {
    try {
        $file = btrdDiffCacheFile($ctx, $jobId);
    } catch (Throwable) {
        return;
    }
    clearstatcache(true, $file);
    if (!is_link($file) && is_file($file)) @unlink($file);
}

/**
 * Expire RAM diff caches past TTL (24h snap-snap / 1h live) and enforce max 20 snap-snap cached results.
 */
function btrdDiffExpire(array $ctx): int {
    $dir = btrdRunPath($ctx).'/diff-cache';
    if (!is_dir($dir)) return 0;
    $now = ($ctx['clock'])();
    $removed = 0;
    $snapCached = [];
    $validCompleted = [];
    $activeDiffs = [];
    foreach (btrdStateList($ctx, 'jobs') as $job) {
        if (($job['type'] ?? null) !== 'diff') continue;
        $id = (string)$job['id'];
        if (in_array($job['state'] ?? null, ['queued', 'running'], true)) {
            $activeDiffs[$id] = true;
            continue;
        }
        if (($job['state'] ?? null) !== 'completed') continue;
        $validCompleted[$id] = true;
        $file = $dir.'/'.$id.'.json';
        if (is_link($file) || !is_file($file)) continue;
        $meta = btrdDiffJobMeta($ctx, $job);
        $expires = (int)($meta['expires'] ?? 0);
        if ($expires > 0 && $expires <= $now) {
            @unlink($file);
            $removed++;
        } elseif (empty($job['payload']['is_live'])) {
            $snapCached[] = ['id' => $id, 'updated' => (int)($job['updated'] ?? $job['created'] ?? 0)];
        }
    }
    if (count($snapCached) > BTRD_DIFF_MAX_CACHED) {
        usort($snapCached, static fn(array $a, array $b) => ($b['updated'] <=> $a['updated']) ?: strcmp($b['id'], $a['id']));
        foreach (array_slice($snapCached, BTRD_DIFF_MAX_CACHED) as $old) {
            $file = $dir.'/'.$old['id'].'.json';
            if (!is_link($file) && is_file($file)) {
                @unlink($file);
                $removed++;
            }
        }
    }
    // Sweep orphaned cache files or stale .tmp files from crashed workers
    $entries = @scandir($dir);
    if (is_array($entries)) {
        foreach ($entries as $name) {
            if ($name === '.' || $name === '..') continue;
            $full = $dir.'/'.$name;
            if (is_link($full) || !is_file($full)) continue;
            if (str_ends_with($name, '.tmp')) {
                $mt = @filemtime($full);
                if ($mt === false || $now - $mt > 3600) { @unlink($full); $removed++; }
            } elseif (str_ends_with($name, '.json')) {
                $jid = substr($name, 0, -5);
                if (!isset($validCompleted[$jid]) && !isset($activeDiffs[$jid])) { @unlink($full); $removed++; }
            }
        }
    }
    return $removed;
}

/**
 * Cache status metadata attached to diff jobs in `btrdHistory()`.
 */
function btrdDiffJobMeta(array $ctx, array $job): ?array {
    if (($job['type'] ?? null) !== 'diff') return null;
    $summary = null;
    $expires = 0;
    foreach ($job['stages'] ?? [] as $stage) {
        if (($stage['name'] ?? null) === 'result' && is_array($stage['evidence'] ?? null)) {
            $summary = $stage['evidence']['summary'] ?? $summary;
            $expires = (int)($stage['evidence']['expires'] ?? $expires);
        }
    }
    $now = ($ctx['clock'])();
    $file = btrdRunPath($ctx).'/diff-cache/'.$job['id'].'.json';
    $exists = !is_link($file) && is_file($file);
    $status = ($job['state'] ?? '') !== 'completed'
        ? ($job['state'] ?? 'queued')
        : ($exists && ($expires === 0 || $expires > $now) ? 'ready' : 'expired');
    return [
        'cache_status' => $status,
        'expires' => $expires,
        'summary' => $summary,
        'is_live' => !empty($job['payload']['is_live']),
        'from' => $job['payload']['from_meta'] ?? null,
        'to' => $job['payload']['to_meta'] ?? null,
        'prefix' => (string)($job['payload']['prefix'] ?? ''),
    ];
}

/* ---------- Side resolution, ordering by generation, and reusable job lookup ---------- */

function btrdDiffObjectGen(array $object): int {
    foreach (['cgen', 'gen', 'ogen'] as $k) {
        if (isset($object[$k]) && is_numeric($object[$k]) && (int)$object[$k] > 0) return (int)$object[$k];
    }
    if (isset($object['otime_sec']) && is_numeric($object['otime_sec'])) return (int)$object['otime_sec'];
    return 0;
}

function btrdDiffObjectOtime(array $object): ?int {
    if (isset($object['otime_sec']) && is_numeric($object['otime_sec'])) return (int)$object['otime_sec'];
    if (isset($object['otime']) && is_string($object['otime']) && $object['otime'] !== '') {
        $t = strtotime($object['otime']);
        return $t === false ? null : $t;
    }
    return null;
}

function btrdDiffNestedSubvolumes(array $filesystem, array $subvolRef): array {
    $base = btrdPathTokenDecode($subvolRef['path_token']);
    $prefix = $base === '' ? '' : $base.'/';
    $nested = [];
    foreach ($filesystem['subvolumes'] ?? [] as $row) {
        $p = btrdPathTokenDecode($row['ref']['path_token'] ?? '');
        if ($p === '' || $p === $base) continue;
        if ($prefix !== '' && !str_starts_with($p, $prefix)) continue;
        if (($row['ro'] ?? false) === true) continue;
        if (str_starts_with(substr($p, strlen($prefix)), '.btrfs-director')) continue;
        $nested[] = $p;
    }
    sort($nested, SORT_NATURAL | SORT_FLAG_CASE);
    return $nested;
}

function btrdDiffFindReusableJob(array $ctx, string $fsid, string $fromUuid, ?string $toUuid, bool $isLive, string $prefix = '', ?string $liveUuid = null): ?array {
    $now = ($ctx['clock'])();
    $dir = btrdRunPath($ctx).'/diff-cache';
    $best = null;
    foreach (btrdStateList($ctx, 'jobs') as $job) {
        if (($job['type'] ?? null) !== 'diff') continue;
        $p = $job['payload'] ?? [];
        if (($p['fsid'] ?? null) !== $fsid) continue;
        if (($p['from_ref']['uuid'] ?? null) !== $fromUuid) continue;
        if ((bool)($p['is_live'] ?? false) !== $isLive) continue;
        if ($isLive && $liveUuid !== null && ($p['live_ref']['uuid'] ?? null) !== $liveUuid) continue;
        if (!$isLive && ($p['to_ref']['uuid'] ?? null) !== $toUuid) continue;
        if ((string)($p['prefix'] ?? '') !== $prefix) continue;
        if (in_array($job['state'] ?? '', ['queued', 'running'], true)) return $job;
        if (($job['state'] ?? '') === 'completed') {
            $meta = btrdDiffJobMeta($ctx, $job);
            if ($meta && $meta['cache_status'] === 'ready' && ($meta['expires'] === 0 || $meta['expires'] > $now)) {
                $file = $dir.'/'.$job['id'].'.json';
                if (!is_link($file) && is_file($file)) {
                    if ($best === null || ($job['updated'] ?? 0) > ($best['updated'] ?? 0)) $best = $job;
                }
            }
        }
    }
    return $best;
}

/**
 * Validate and order a comparison pair using stored or live inventory.
 * Older snapshot (by generation) is always on the left (`from`).
 */
function btrdDiffResolvePair(array $ctx, array $fromRef, ?array $toRef, bool $isLive, string $prefix = '', bool $storedOnly = false): array {
    btrdReadAuth($ctx);
    $fromRef = btrdObjectRef($fromRef);
    $prefix = trim($prefix, '/');
    if ($prefix !== '') btrdPathTokenDecode(btrdPathTokenEncode($prefix));

    $refs = [$fromRef];
    if ($toRef !== null) {
        $toRef = btrdObjectRef($toRef);
        $refs[] = $toRef;
    }
    $inv = null;
    if ($storedOnly) {
        $stored = btrdStoredInventory($ctx);
        $checkedFs = array_values(array_filter(
            $stored['filesystems'] ?? [],
            static fn($f) => is_array($f) && isset($f['root_ref'])
        ));
        if ($checkedFs) {
            $stored['filesystems'] = $checkedFs;
            try {
                $probe = btrdRefResolver($ctx, $stored);
                $probe($fromRef);
                if ($toRef !== null) $probe($toRef);
                $inv = $stored;
            } catch (Throwable) {
                $inv = null;
            }
        }
    }
    if ($inv === null) $inv = btrdInventoryOf($ctx, $refs);
    $resolve = btrdRefResolver($ctx, $inv);
    $left = $resolve($fromRef);
    if (($left['object']['ro'] ?? false) !== true) {
        btrdFail('SNAPSHOT_READONLY_REQUIRED', 'Choose a read-only snapshot to compare');
    }
    $fs = $left['filesystem'];

    $swapped = false;
    $liveRef = null;
    if ($isLive) {
        // Locate writable source subvolume: either explicit $toRef (writable) or parent_uuid of snapshot
        if ($toRef !== null) {
            $right = $resolve($toRef);
            if ($right['filesystem']['fsid'] !== $fs['fsid']) {
                btrdFail('CROSS_FILESYSTEM', 'Both sides must belong to the same filesystem');
            }
            if (($right['object']['ro'] ?? false) === true) {
                btrdFail('INVALID_INPUT', 'Current data must be a writable subvolume');
            }
            $liveRef = $right['ref'];
            $liveObj = $right['object'];
        } else {
            $parentUuid = $left['object']['parent_uuid'] ?? null;
            $liveObj = null;
            foreach ($fs['subvolumes'] ?? [] as $row) {
                if (($row['ro'] ?? false) === false && is_string($parentUuid) && ($row['ref']['uuid'] ?? null) === $parentUuid) {
                    $liveObj = $row;
                    break;
                }
            }
            if ($liveObj === null) {
                btrdFail('IDENTITY_CHANGED', 'The source subvolume for Current data could not be found');
            }
            $liveRef = $resolve($liveObj['ref'])['ref'];
        }
        $from = $left;
        $to = null;
    } else {
        if ($toRef === null) btrdFail('INVALID_INPUT', 'Choose a second snapshot or Current data');
        $right = $resolve($toRef);
        if ($right['filesystem']['fsid'] !== $fs['fsid']) {
            btrdFail('CROSS_FILESYSTEM', 'Snapshots must belong to the same filesystem');
        }
        if (($right['object']['ro'] ?? false) !== true) {
            btrdFail('SNAPSHOT_READONLY_REQUIRED', 'Both snapshots must be read-only');
        }
        if ($right['ref']['uuid'] === $left['ref']['uuid']) {
            btrdFail('INVALID_INPUT', 'Choose two different snapshots or Current data');
        }
        $leftGen = btrdDiffObjectGen($left['object']);
        $rightGen = btrdDiffObjectGen($right['object']);
        $leftTime = btrdDiffObjectOtime($left['object']) ?? 0;
        $rightTime = btrdDiffObjectOtime($right['object']) ?? 0;
        if ($leftGen > $rightGen || ($leftGen === $rightGen && $leftTime > $rightTime)) {
            $from = $right;
            $to = $left;
            $swapped = true;
        } else {
            $from = $left;
            $to = $right;
        }
    }

    $fromMeta = [
        'name' => btrdPathTokenDecode($from['ref']['path_token']),
        'uuid' => $from['ref']['uuid'],
        'gen' => btrdDiffObjectGen($from['object']),
        'otime' => btrdDiffObjectOtime($from['object']),
        'ref' => $from['ref'],
    ];
    $toMeta = $isLive
        ? [
            'name' => 'Current data',
            'subvolume' => btrdPathTokenDecode($liveRef['path_token']),
            'uuid' => $liveRef['uuid'],
            'gen' => btrdDiffObjectGen($liveObj),
            'otime' => null,
            'ref' => $liveRef,
        ]
        : [
            'name' => btrdPathTokenDecode($to['ref']['path_token']),
            'uuid' => $to['ref']['uuid'],
            'gen' => btrdDiffObjectGen($to['object']),
            'otime' => btrdDiffObjectOtime($to['object']),
            'ref' => $to['ref'],
        ];

    $reusable = btrdDiffFindReusableJob($ctx, $fs['fsid'], $from['ref']['uuid'], $isLive ? null : $to['ref']['uuid'], $isLive, $prefix, $isLive ? $liveRef['uuid'] : null);
    $nested = $isLive ? btrdDiffNestedSubvolumes($fs, $liveRef) : [];

    return [
        'fsid' => $fs['fsid'],
        'mountpoint' => $fs['mountpoint'],
        'is_live' => $isLive,
        'swapped' => $swapped,
        'prefix' => $prefix,
        'from_ref' => $from['ref'],
        'to_ref' => $isLive ? null : $to['ref'],
        'live_ref' => $liveRef,
        'from_meta' => $fromMeta,
        'to_meta' => $toMeta,
        'nested_subvolumes' => $nested,
        'reusable_job' => $reusable ? [
            'id' => $reusable['id'],
            'state' => $reusable['state'],
            'diff' => btrdDiffJobMeta($ctx, $reusable),
        ] : null,
    ];
}

/**
 * Unraid normal notification when a diff completes and took >= 30 seconds.
 * Anti-spam: checks `notified.finish` on the job and `notifications_enabled`.
 */
function btrdDiffMaybeNotify(array $ctx, array $job, float $elapsed): bool {
    if (($job['type'] ?? null) !== 'diff' || ($job['state'] ?? null) !== 'completed') return false;
    if (isset($job['notified']['finish'])) return false;
    if ($elapsed < BTRD_DIFF_NOTIFY_SECONDS) return false;
    $prefs = btrdAlertPreferences($ctx);
    if (($prefs['notifications_enabled'] ?? true) !== true) return false;

    $summary = [];
    foreach ($job['stages'] ?? [] as $stage) {
        if (($stage['name'] ?? null) === 'result' && is_array($stage['evidence']['summary'] ?? null)) {
            $summary = $stage['evidence']['summary'];
        }
    }
    $total = (int)($summary['total'] ?? 0);
    $added = (int)($summary['added'] ?? 0);
    $modified = (int)($summary['modified'] ?? 0);
    $deleted = (int)($summary['deleted'] ?? 0);
    $renamed = (int)($summary['renamed'] ?? 0);
    $attrs = (int)($summary['attributes'] ?? 0);
    $truncated = !empty($summary['truncated']);
    $truncReason = (string)($summary['truncated_reason'] ?? 'count');
    $countText = $truncated
        ? ($truncReason === 'size'
            ? number_format($total).' changes (list too large)'
            : 'More than '.number_format((int)($summary['limit'] ?? BTRD_DIFF_ENTRY_LIMIT)).' changes')
        : number_format($total).' changes ('.$added.' added, '.$modified.' modified, '.$deleted.' deleted, '.$renamed.' renamed, '.$attrs.' attributes only)';
    $fromName = (string)($job['payload']['from_meta']['name'] ?? 'snapshot');
    $toName = !empty($job['payload']['is_live']) ? 'Current data' : (string)($job['payload']['to_meta']['name'] ?? 'snapshot');
    $subject = 'Snapshot Diff finished: '.$fromName;
    $msg = $fromName.' -> '.$toName."\n".$countText.' · '.(int)round($elapsed).' s';

    // Mark before sending so a crash never sends twice; clear if send fails
    btrdJobMerge($ctx, $job['id'], static function (array $cur): array {
        $cur['notified']['finish'] = false;
        return $cur;
    });
    $ok = btrdNotify($ctx, $subject, $countText, $msg, 'normal');
    btrdJobMerge($ctx, $job['id'], static function (array $cur) use ($ok): array {
        if ($ok) $cur['notified']['finish'] = 'normal';
        else unset($cur['notified']['finish']);
        return $cur;
    });
    return $ok;
}

/**
 * Worker handler for `type === 'diff'`.
 */
function btrdDiffExecute(array $ctx, array $job): array {
    $job = btrdRunningOperation($ctx, $job, ['diff']);
    $p = $job['payload'] ?? [];
    $isLive = !empty($p['is_live']);
    $prefix = (string)($p['prefix'] ?? '');
    $fromRef = btrdObjectRef($p['from_ref']);
    $startedAt = (float)($ctx['clock'])();

    $tempRef = null;
    $tempCreated = false;

    try {
        $refs = [$fromRef];
        if ($isLive) {
            $liveRef = btrdObjectRef($p['live_ref']);
            $refs[] = $liveRef;
        } else {
            $toRef = btrdObjectRef($p['to_ref']);
            $refs[] = $toRef;
        }
        $inv = btrdInventoryOf($ctx, $refs);
        $resolve = btrdRefResolver($ctx, $inv);
        $fromCur = $resolve($fromRef);
        if (($fromCur['object']['ro'] ?? false) !== true) {
            btrdFail('SNAPSHOT_READONLY_REQUIRED', 'Older snapshot is no longer read-only');
        }
        $fs = $fromCur['filesystem'];

        if ($isLive) {
            $liveCur = $resolve($liveRef);
            if (($liveCur['object']['ro'] ?? false) === true) {
                btrdFail('INVALID_INPUT', 'Live subvolume is read-only');
            }
            $private = btrdPrivateNamespace($ctx, $fs, 'snapshots', 'diff');
            $staging = btrdPrivateNamespace($ctx, $fs, 'snapshots', 'staging');
            $snapName = 'btrd_diff_'.$job['id'];
            $relative = $private['relative'].'/'.$snapName;
            $fsRoot = $fs['root'];
            $fsRoot['alias'] = 'targets/create-fs';
            $stateRoot = btrdJobNativeStateRoot($ctx);
            $stageId = 'j'.substr(hash('sha256', $job['id'].':diff-temp:'.$snapName), 0, 40);
            // Persist deterministic temp-snapshot intent BEFORE calling the native helper so cancel/crash/reconcile
            // can always locate and remove both the published temp snapshot and any staged object.
            btrdJobCheckpoint($ctx, $job['id'], 'taking-temp-snapshot', [
                'name' => $snapName,
                'relative' => $relative,
                'staging_relative' => $staging['relative'],
                'stage_id' => $stageId,
                'fsid' => $fs['fsid'],
            ]);
            $tempCreated = true;

            $snapReply = btrdExecConfined($ctx, 'subvolume-snapshot', [
                'expected_scope' => ['roots' => [btrdObjectRoot($liveCur), $private['root'], $staging['root'], $fsRoot, $stateRoot]],
                'payload' => [
                    'alias' => 'source/0',
                    'destination_alias' => $private['root']['alias'],
                    'staging_alias' => $staging['root']['alias'],
                    'filesystem_alias' => $fsRoot['alias'],
                    'job_state_alias' => $stateRoot['alias'],
                    'destination_token' => btrdPathTokenEncode($private['relative']),
                    'staging_token' => btrdPathTokenEncode($staging['relative']),
                    'name' => $snapName,
                    'writable' => false,
                    'cleanup_stage' => true,
                    'job_id' => $job['id'],
                    'stage_id' => $stageId,
                ],
            ]);
            $identity = $snapReply['data']['identity'] ?? [];
            $tempRef = btrdCreatedRef($ctx, $fs, $private['root'], $relative, $identity);
            // Record temporary snapshot in retained immediately so crash/cancel recovery cleans it up if killed.
            btrdJobCheckpoint($ctx, $job['id'], 'temp-snapshot-created', ['ref' => $tempRef], [
                ['ref' => $tempRef, 'reason' => 'diff-temp-snapshot', 'job_id' => $job['id']],
            ]);
            $toCur = btrdCurrentRef($ctx, $tempRef);
        } else {
            $toCur = $resolve($toRef);
            if (($toCur['object']['ro'] ?? false) !== true) {
                btrdFail('SNAPSHOT_READONLY_REQUIRED', 'Newer snapshot is no longer read-only');
            }
        }

        // Release filesystem/object locks while streaming `file-diff` (transfer lock stays held).
        btrdJobCheckpoint($ctx, $job['id'], 'comparing', ['prefix' => $prefix]);
        btrdTransferStart($ctx, $job['id']);

        $diffCtx = $ctx;
        $diffCtx['execution_limits']['file-diff'] = min((int)($ctx['execution_limits']['file-diff'] ?? BTRD_DIFF_TIMEOUT), BTRD_DIFF_TIMEOUT);
        $diffFsRoot = $fs['root'];
        $diffFsRoot['alias'] = 'source/0';
        $diffReply = btrdExecConfined($diffCtx, 'file-diff', [
            'expected_scope' => ['roots' => [$diffFsRoot]],
            'payload' => [
                'filesystem_alias' => 'source/0',
                'from_path_token' => $fromCur['ref']['path_token'],
                'from_uuid' => $fromCur['ref']['uuid'],
                'to_path_token' => $toCur['ref']['path_token'],
                'to_uuid' => $toCur['ref']['uuid'],
                'prefix' => $prefix,
                'limit' => BTRD_DIFF_ENTRY_LIMIT,
            ],
        ]);
        $data = $diffReply['data'] ?? [];
        if (isset($data['dump']) && is_string($data['dump'])) {
            $parsed = btrdDiffParseDump($data['dump'], $prefix, BTRD_DIFF_ENTRY_LIMIT);
        } elseif (isset($data['counts']) && is_array($data['counts']) && is_array($data['entries'] ?? null)) {
            $parsed = [
                'prefix' => (string)($data['prefix'] ?? $prefix),
                'truncated' => !empty($data['truncated']),
                'truncated_reason' => is_string($data['truncated_reason'] ?? null) ? $data['truncated_reason'] : (!empty($data['truncated']) ? 'count' : null),
                'limit' => (int)($data['limit'] ?? BTRD_DIFF_ENTRY_LIMIT),
                'counts' => $data['counts'],
                'top_folders' => is_array($data['top_folders'] ?? null) ? $data['top_folders'] : [],
                'entries' => $data['entries'],
            ];
        } else {
            btrdFail('NATIVE_PROTOCOL', 'Incomplete snapshot diff response');
        }

        $now = ($ctx['clock'])();
        $ttl = $isLive ? BTRD_DIFF_TTL_LIVE : BTRD_DIFF_TTL_SNAP;
        $expires = $now + $ttl;
        $cacheDoc = [
            'id' => $job['id'],
            'fsid' => $fs['fsid'],
            'mountpoint' => $fs['mountpoint'],
            'from_ref' => $fromCur['ref'],
            'to_ref' => $isLive ? null : $toCur['ref'],
            'live_ref' => $isLive ? $liveRef : null,
            'is_live' => $isLive,
            'prefix' => $parsed['prefix'],
            'truncated' => $parsed['truncated'],
            'truncated_reason' => $parsed['truncated_reason'] ?? null,
            'limit' => $parsed['limit'],
            'counts' => $parsed['counts'],
            'top_folders' => $parsed['top_folders'],
            'entries' => $parsed['entries'],
            'created_at' => $now,
            'expires' => $expires,
        ];
        unset($diffReply, $data);
        btrdDiffWriteCache($ctx, $job['id'], $cacheDoc);
        $summary = $parsed['counts'] + ['truncated' => $parsed['truncated'], 'truncated_reason' => $parsed['truncated_reason'] ?? null, 'limit' => $parsed['limit']];
        unset($cacheDoc, $parsed);

        // Delete temporary live snapshot immediately BEFORE returning completed so space frees right away!
        $cleanupWarning = null;
        if ($tempCreated) {
            $cleanupWarning = btrdDiffCleanupTempForJob($ctx, $job['id'], $tempRef);
            $tempCreated = false;
        }

        $elapsed = max(0.0, (float)($ctx['clock'])() - $startedAt);
        try { btrdDiffExpire($ctx); } catch (Throwable) {}

        $evidence = [
            'verified' => true,
            'summary' => $summary,
            'expires' => $expires,
            'elapsed_seconds' => (int)round($elapsed),
            'objects' => [],
        ];
        if ($cleanupWarning !== null) $evidence['cleanup_warning'] = $cleanupWarning;

        // Mark completed result first via return; notify is sent right after job completes via btrdDiffAfterJob
        return btrdOutcome(true, 'DIFF_COMPLETED', $evidence);
    } finally {
        if ($tempCreated) {
            $warn = btrdDiffCleanupTempForJob($ctx, $job['id'], $tempRef);
            if ($warn !== null) {
                try {
                    btrdJobMerge($ctx, $job['id'], static function (array $j) use ($warn): array {
                        $j['cleanup_warning'] = $warn;
                        return $j;
                    });
                } catch (Throwable) {}
            }
        }
    }
}

/**
 * Return true if a live diff job may still have an unremoved temporary snapshot or staging object.
 */
function btrdDiffNeedsTempCleanup(array $job): bool {
    if (($job['type'] ?? null) !== 'diff' || empty($job['payload']['is_live'])) return false;
    foreach ($job['retained'] ?? [] as $r) {
        if (($r['reason'] ?? null) === 'diff-temp-snapshot') return true;
    }
    $took = false;
    $removed = false;
    foreach ($job['stages'] ?? [] as $stage) {
        $name = $stage['name'] ?? '';
        if ($name === 'taking-temp-snapshot' || $name === 'temp-snapshot-created') $took = true;
        if ($name === 'temp-snapshot-removed') $removed = true;
    }
    return $took && !$removed;
}

/**
 * Remove our private temporary Live snapshot (and any leftover staged snapshot) by known ref or
 * deterministic path, then clear its retained hold. Safe to call from worker finally, btrdCancel,
 * btrdReconcileJobs, and btrdReleaseConfirm.
 */
function btrdDiffCleanupTempForJob(array $ctx, string $jobId, ?array $knownTempRef = null): ?string {
    $cleanupCtx = $ctx;
    unset($cleanupCtx['process_abort'], $cleanupCtx['execution_deadline']);
    $cleanupCtx['execution_limits']['list'] = 60;
    $cleanupCtx['execution_limits']['delete'] = 60;
    $cleanupCtx['execution_limits']['directory-cleanup'] = 60;
    try {
        $job = btrdJobValidate(btrdStateRead($cleanupCtx, 'jobs', $jobId));
        if (($job['type'] ?? null) !== 'diff' || empty($job['payload']['is_live'])) return null;

        $snapName = 'btrd_diff_'.$jobId;
        $stageId = 'j'.substr(hash('sha256', $jobId.':diff-temp:'.$snapName), 0, 40);
        $stageIds = [$stageId => true];
        $expectedPaths = [
            '.btrfs-director/snapshots/diff/'.$snapName => true,
            '.btrfs-director/snapshots/staging/.btrd-create-'.$stageId.'/object' => true,
        ];
        $knownRefs = [];
        $knownUuids = [];
        $targetFsids = [];
        $addRef = static function (?array $ref) use (&$knownRefs, &$knownUuids, &$targetFsids): void {
            if (!is_array($ref)) return;
            $knownRefs[] = $ref;
            if (is_string($ref['uuid'] ?? null) && $ref['uuid'] !== '') $knownUuids[$ref['uuid']] = true;
            if (is_string($ref['fsid'] ?? null) && $ref['fsid'] !== '') $targetFsids[$ref['fsid']] = true;
        };
        $addRef($knownTempRef);
        foreach ($job['retained'] ?? [] as $r) {
            if (($r['reason'] ?? null) === 'diff-temp-snapshot') $addRef($r['ref'] ?? null);
        }
        foreach ($job['stages'] ?? [] as $stage) {
            $ev = is_array($stage['evidence'] ?? null) ? $stage['evidence'] : [];
            if (($stage['name'] ?? '') === 'temp-snapshot-created') $addRef($ev['ref'] ?? null);
            if (($stage['name'] ?? '') === 'taking-temp-snapshot') {
                if (is_string($ev['relative'] ?? null) && $ev['relative'] !== '') $expectedPaths[$ev['relative']] = true;
                if (is_string($ev['stage_id'] ?? null) && preg_match('/^j[a-f0-9]{40}$/D', $ev['stage_id']) === 1) {
                    $stageIds[$ev['stage_id']] = true;
                    $stBase = is_string($ev['staging_relative'] ?? null) && $ev['staging_relative'] !== '' ? $ev['staging_relative'] : '.btrfs-director/snapshots/staging';
                    $expectedPaths[$stBase.'/.btrd-create-'.$ev['stage_id'].'/object'] = true;
                }
                if (is_string($ev['fsid'] ?? null) && $ev['fsid'] !== '') $targetFsids[$ev['fsid']] = true;
            }
        }
        foreach (array_merge($job['scope']['objects'] ?? [], $job['scope']['targets'] ?? []) as $obj) {
            if (is_array($obj) && is_string($obj['fsid'] ?? null) && $obj['fsid'] !== '') {
                $targetFsids[$obj['fsid']] = true;
            }
        }

        if (!$targetFsids) {
            btrdFail('INVENTORY_INCOMPLETE', 'Target filesystem identity is unavailable to verify temporary snapshot cleanup');
        }

        $scopeRefs = array_merge($knownRefs, $job['scope']['objects'] ?? [], $job['scope']['targets'] ?? []);
        $inventory = btrdInventoryOf($cleanupCtx, $scopeRefs);
        $verifiedFsids = [];
        $toDelete = [];
        $stagingRoots = [];
        foreach ($inventory['filesystems'] ?? [] as $fs) {
            $fid = $fs['fsid'] ?? '';
            if (!isset($targetFsids[$fid])) continue;
            if (($fs['complete'] ?? false) !== true) continue;
            $verifiedFsids[$fid] = true;
            foreach ($fs['subvolumes'] ?? [] as $row) {
                $ref = $row['ref'] ?? null;
                if (!is_array($ref) || !is_string($ref['path_token'] ?? null)) continue;
                $rel = btrdPathTokenDecode($ref['path_token']);
                if ($rel === '.btrfs-director/snapshots/staging') {
                    $stagingRoots[$fid] = ['ref' => $ref, 'filesystem' => $fs];
                }
                $isExpectedPath = isset($expectedPaths[$rel])
                    && preg_match('~^\.btrfs-director/snapshots/(?:diff/btrd_diff_[A-Za-z0-9_-]{1,96}|staging/\.btrd-create-j[a-f0-9]{40}/object)$~D', $rel) === 1;
                $isKnownUuid = isset($knownUuids[$ref['uuid'] ?? ''])
                    && preg_match('~^\.btrfs-director/snapshots/(?:diff/|staging/\.btrd-create-)~D', $rel) === 1;
                if ($isExpectedPath || $isKnownUuid) {
                    $toDelete[btrdCanonical($ref)] = ['ref' => $ref, 'filesystem' => $fs];
                }
            }
        }
        // Every target filesystem MUST be mounted and completely listed before declaring cleanup done.
        foreach (array_keys($targetFsids) as $fid) {
            if (!isset($verifiedFsids[$fid])) {
                btrdFail('INVENTORY_INCOMPLETE', 'Target filesystem '.$fid.' is unmounted or incomplete; temporary snapshot hold retained for retry');
            }
        }

        if ($toDelete) {
            btrdJobMerge($cleanupCtx, $jobId, static function (array $j) use ($cleanupCtx, $toDelete): array {
                $j['stages'][] = ['name' => 'removing-temp-snapshot', 'time' => ($cleanupCtx['clock'])(), 'evidence' => ['count' => count($toDelete)]];
                return $j;
            });
            foreach ($toDelete as $cur) {
                btrdExecConfined($cleanupCtx, 'delete', [
                    'expected_scope' => ['roots' => [btrdObjectRoot($cur)]],
                    'payload' => ['alias' => 'source/0'],
                ]);
            }
        }
        // Remove any leftover private staging container (.btrd-create-<stageId> and journal.jsonl).
        foreach ($stagingRoots as $stCur) {
            foreach (array_keys($stageIds) as $sid) {
                btrdExecConfined($cleanupCtx, 'directory-cleanup', [
                    'expected_scope' => ['roots' => [btrdObjectRoot($stCur, 'snapshots/staging')]],
                    'payload' => [
                        'alias' => 'snapshots/staging',
                        'job_id' => $jobId,
                        'diff_stage_id' => $sid,
                    ],
                ]);
            }
        }

        btrdJobMerge($cleanupCtx, $jobId, static function (array $j) use ($cleanupCtx, $toDelete): array {
            $j['retained'] = array_values(array_filter(
                $j['retained'] ?? [],
                static fn($r) => ($r['reason'] ?? null) !== 'diff-temp-snapshot'
            ));
            unset($j['cleanup_warning']);
            $hasRemoved = false;
            foreach ($j['stages'] ?? [] as $s) {
                if (($s['name'] ?? '') === 'temp-snapshot-removed') { $hasRemoved = true; break; }
            }
            if (!$hasRemoved) {
                $j['stages'][] = ['name' => 'temp-snapshot-removed', 'time' => ($cleanupCtx['clock'])(), 'removed' => count($toDelete)];
            }
            return $j;
        });
        return null;
    } catch (Throwable $e) {
        $warn = 'Temporary Live snapshot could not be removed automatically ('.$e->getMessage().'); Director will retry automatically.';
        try {
            btrdJobMerge($cleanupCtx, $jobId, static function (array $j) use ($warn): array {
                $j['cleanup_warning'] = $warn;
                return $j;
            });
        } catch (Throwable) {}
        return $warn;
    }
}

function btrdDiffRemoveTempSnapshot(array $ctx, string $jobId, array $tempRef): ?string {
    return btrdDiffCleanupTempForJob($ctx, $jobId, $tempRef);
}

/**
 * Lazy visible-page enrichment via the existing confined `browse` helper.
 * Queries ONLY the unique parent directories of the visible page rows.
 */
function btrdDiffEnrichPage(array $ctx, array $rows, array $doc): array {
    $isLive = !empty($doc['is_live']);
    $fromRef = $doc['from_ref'] ?? null;
    $toRef = $isLive ? null : ($doc['to_ref'] ?? null);
    if (!is_array($fromRef)) return $rows;

    $fromCur = null;
    $toCur = null;
    try { $fromCur = btrdSnapshotCurrent($ctx, $fromRef); } catch (Throwable) {}
    if (!$isLive && is_array($toRef)) {
        try { $toCur = btrdSnapshotCurrent($ctx, $toRef); } catch (Throwable) {}
    }

    $cache = []; // "from|to:parentToken" => [path_token => entry]
    $listDir = static function (string $side, ?array $cur, string $parentToken) use ($ctx, &$cache): array {
        $key = $side.':'.$parentToken;
        if (isset($cache[$key])) return $cache[$key];
        if ($cur === null) return $cache[$key] = [];
        try {
            $reply = btrdExecConfined($ctx, 'browse', [
                'expected_scope' => ['roots' => [btrdObjectRoot($cur)]],
                'payload' => ['alias' => 'source/0', 'path_token' => $parentToken],
            ]);
            $map = [];
            foreach ($reply['data']['entries'] ?? [] as $entry) {
                if (is_string($entry['path_token'] ?? null)) $map[$entry['path_token']] = $entry;
            }
            return $cache[$key] = $map;
        } catch (Throwable) {
            return $cache[$key] = [];
        }
    };

    foreach ($rows as &$row) {
        if (!empty($row['is_nav_folder'])) continue;
        $kind = (string)($row['kind'] ?? '');
        $useFrom = $kind === 'deleted' || ($isLive && $kind !== 'added');
        $tok = $useFrom && is_string($row['old_path_token'] ?? null) && $row['old_path_token'] !== ''
            ? $row['old_path_token']
            : (string)($row['path_token'] ?? '');
        if ($tok === '') continue;
        try { $raw = btrdPathTokenDecode($tok); } catch (Throwable) { continue; }
        $parent = dirname($raw);
        if ($parent === '.') $parent = '';
        $parentToken = btrdPathTokenEncode($parent);

        $dirMap = $useFrom ? $listDir('from', $fromCur, $parentToken) : $listDir('to', $toCur, $parentToken);
        $entry = $dirMap[$tok] ?? null;
        if (is_array($entry)) {
            if (isset($entry['type']) && in_array($entry['type'], ['file', 'directory', 'symlink', 'special', 'other'], true)) {
                $row['entry_type'] = $entry['type'];
            }
            $row['size'] = ($row['entry_type'] === 'directory' || $row['entry_type'] === 'symlink') ? null : (isset($entry['size']) ? (int)$entry['size'] : null);
            $row['mtime'] = isset($entry['mtime']) ? (int)$entry['mtime'] : null;
            if (!empty($row['non_utf8'])) {
                $row['available'] = false;
            } elseif ($row['entry_type'] === 'symlink') {
                $target = is_string($entry['link_token'] ?? null) ? base64_decode(strtr($entry['link_token'], '-_', '+/'), true) : false;
                $row['available'] = is_string($target) && btrdArchiveLinkSafe($raw, $target);
            } else {
                $row['available'] = $row['entry_type'] !== 'special';
            }
        }
    }
    unset($row);
    return $rows;
}

/**
 * Paginated, filtered read of a completed Diff job from its RAM cache.
 */
function btrdDiffReadPage(array $ctx, array $query): array {
    btrdReadAuth($ctx);
    btrdFields($query, ['job_id', 'path', 'view', 'kinds', 'filter', 'offset', 'limit', 'enrich'], ['job_id']);
    if (!is_string($query['job_id']) || !preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D', $query['job_id'])) btrdFail('INVALID_INPUT', 'Invalid diff job ID');
    $id = $query['job_id'];
    $job = btrdJobValidate(btrdStateRead($ctx, 'jobs', $id));
    if (($job['type'] ?? null) !== 'diff') btrdFail('INVALID_INPUT', 'This job is not a snapshot diff');

    $view = $query['view'] ?? 'folders';
    if (!is_string($view) || !in_array($view, ['folders', 'flat'], true)) btrdFail('INVALID_INPUT', 'Invalid diff view');
    $rawPath = $query['path'] ?? '';
    if (!is_string($rawPath)) btrdFail('INVALID_INPUT', 'Invalid diff path');
    $path = trim($rawPath, '/');
    if ($path !== '') btrdPathTokenDecode(btrdPathTokenEncode($path));
    $filter = $query['filter'] ?? '';
    if (!is_string($filter) || strlen($filter) > 255) btrdFail('INVALID_INPUT', 'Invalid diff filter');
    $offset = $query['offset'] ?? 0;
    if (!is_int($offset) || $offset < 0) btrdFail('INVALID_INPUT', 'Invalid diff offset');
    $limit = $query['limit'] ?? 200;
    if (!is_int($limit) || $limit < 1 || $limit > 200) btrdFail('INVALID_INPUT', 'Invalid diff limit');
    $enrich = $query['enrich'] ?? true;
    if (!is_bool($enrich)) btrdFail('INVALID_INPUT', 'Invalid enrich flag');
    $kindsCsv = $query['kinds'] ?? '';
    if (!is_string($kindsCsv)) btrdFail('INVALID_INPUT', 'Invalid diff kinds filter');

    if (($job['state'] ?? '') !== 'completed') {
        return ['job' => $job, 'diff' => btrdDiffJobMeta($ctx, $job), 'ready' => false, 'cache_missing' => false];
    }

    btrdDiffExpire($ctx);
    $file = btrdDiffCacheFile($ctx, $id);
    if (is_link($file) || !is_file($file)) {
        return ['job' => $job, 'diff' => btrdDiffJobMeta($ctx, $job), 'ready' => false, 'cache_missing' => true];
    }
    $fh = @fopen($file, 'rb');
    if ($fh === false) btrdFail('STATE_CORRUPT', 'Diff cache is unreadable');
    try {
        $firstLine = fgets($fh);
        if ($firstLine === false || trim($firstLine) === '') {
            btrdFail('STATE_CORRUPT', 'Diff cache is unreadable');
        }
        $doc = json_decode($firstLine, true, 64, JSON_THROW_ON_ERROR);
        if (!is_array($doc)) btrdFail('STATE_CORRUPT', 'Diff cache is unreadable');

        $isV2 = (int)($doc['version'] ?? 1) >= 2;
        if (!$isV2) {
            // Legacy v1 single-JSON cache: read remainder if any
            $rest = stream_get_contents($fh);
            fclose($fh);
            $fh = null;
            if ($rest !== false && $rest !== '') {
                $doc = json_decode($firstLine.$rest, true, 64, JSON_THROW_ON_ERROR);
                if (!is_array($doc)) btrdFail('STATE_CORRUPT', 'Diff cache is unreadable');
            }
        }

        if (!empty($doc['truncated'])) {
            return [
                'job' => $job,
                'diff' => btrdDiffJobMeta($ctx, $job),
                'ready' => true,
                'cache_missing' => false,
                'truncated' => true,
                'truncated_reason' => is_string($doc['truncated_reason'] ?? null) ? $doc['truncated_reason'] : 'count',
                'limit' => (int)($doc['limit'] ?? BTRD_DIFF_ENTRY_LIMIT),
                'counts' => $doc['counts'] ?? [],
                'top_folders' => $doc['top_folders'] ?? [],
                'entries' => [],
                'total' => 0,
                'path' => $path,
                'view' => $view,
            ];
        }

        $allowedKinds = ['added' => true, 'modified' => true, 'deleted' => true, 'renamed' => true, 'attributes' => true];
        if ($kindsCsv === 'none') {
            $allowedKinds = [];
        } elseif ($kindsCsv !== '') {
            $selected = array_filter(array_map('trim', explode(',', $kindsCsv)), static fn(string $k) => isset($allowedKinds[$k]));
            $allowedKinds = array_fill_keys($selected, true);
        }

        $q = mb_strtolower($filter, 'UTF-8');
        $prefix = $path === '' ? '' : $path.'/';
        $subfolders = [];
        $direct = [];
        $flatWindow = [];
        $flatFirstPage = [];
        $total = 0;

        $consume = static function (array $entry) use (&$allowedKinds, $q, $view, $prefix, $offset, $limit, &$subfolders, &$direct, &$flatWindow, &$flatFirstPage, &$total): void {
            if (!isset($allowedKinds[$entry['kind'] ?? ''])) return;
            if ($q !== '') {
                $hay = mb_strtolower((string)($entry['path'] ?? '').' '.(string)($entry['old_path'] ?? ''), 'UTF-8');
                if (!str_contains($hay, $q)) return;
            }
            if ($view === 'flat') {
                if ($total < $limit) {
                    $flatFirstPage[] = btrdDiffExpandEntry($entry);
                }
                if ($offset > 0 && $total >= $offset && count($flatWindow) < $limit) {
                    $flatWindow[] = btrdDiffExpandEntry($entry);
                }
                $total++;
            } else {
                $rel = (string)($entry['path'] ?? '');
                if ($prefix !== '' && !str_starts_with($rel, $prefix)) return;
                $rest = $prefix === '' ? $rel : substr($rel, strlen($prefix));
                $slash = strpos($rest, '/');
                if ($slash === false) {
                    $direct[] = $entry + ['name' => $rest];
                } else {
                    $folderName = substr($rest, 0, $slash);
                    $subfolders[$folderName] = ($subfolders[$folderName] ?? 0) + 1;
                }
            }
        };

        if ($isV2) {
            while (($line = fgets($fh)) !== false) {
                $line = trim($line);
                if ($line === '') continue;
                $entry = json_decode($line, true, 16, JSON_THROW_ON_ERROR);
                if (is_array($entry)) $consume($entry);
            }
        } else {
            foreach ($doc['entries'] ?? [] as $entry) {
                if (is_array($entry)) $consume($entry);
            }
            unset($doc['entries']);
        }
    } finally {
        if (is_resource($fh)) @fclose($fh);
    }

    if ($view === 'flat') {
        if ($offset === 0 || $offset >= $total) {
            $offset = 0;
            $pageRows = $flatFirstPage;
        } else {
            $pageRows = $flatWindow;
        }
    } else {
        $rows = [];
        ksort($subfolders, SORT_NATURAL | SORT_FLAG_CASE);
        foreach ($subfolders as $folderName => $cnt) {
            $rows[] = [
                'name' => (string)$folderName,
                'path' => $prefix.$folderName,
                'entry_type' => 'directory',
                'is_nav_folder' => true,
                'change_count' => $cnt,
            ];
        }
        usort($direct, static fn(array $a, array $b) => strnatcasecmp((string)$a['name'], (string)$b['name']));
        foreach ($direct as $d) $rows[] = $d;
        $total = count($rows);
        if ($offset > 0 && $offset >= $total) $offset = 0;
        $pageRows = array_slice($rows, $offset, $limit);
        foreach ($pageRows as &$r) {
            if (empty($r['is_nav_folder'])) {
                $r = btrdDiffExpandEntry($r) + ['name' => (string)$r['name']];
            }
        }
        unset($r);
    }

    if ($enrich && $pageRows) {
        $pageRows = btrdDiffEnrichPage($ctx, $pageRows, $doc);
    }

    return [
        'job' => $job,
        'diff' => btrdDiffJobMeta($ctx, $job),
        'ready' => true,
        'cache_missing' => false,
        'truncated' => false,
        'counts' => $doc['counts'] ?? [],
        'path' => $path,
        'view' => $view,
        'offset' => $offset,
        'limit' => $limit,
        'total' => $total,
        'entries' => $pageRows,
    ];
}
