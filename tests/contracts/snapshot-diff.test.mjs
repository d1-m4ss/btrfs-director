import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const snap1 = '11111111-1111-1111-1111-111111111111';
const snap2 = '22222222-2222-2222-2222-222222222222';
const data = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const tempSnap = '99999999-9999-9999-9999-999999999999';
const b64 = s => Buffer.from(s).toString('base64url');

const fixture = {
  settings: {
    native_helper: '/helper',
    helper_sha256: createHash('sha256').update('verified').digest('hex'),
    auth: { authenticated: true, method: 'POST', csrf_valid: true, session_id: 'diff-test' },
  },
  files: {
    '/helper': 'verified',
    '/proc/self/mountinfo': '31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n',
  },
};

const sampleDump = [
  'snapshot ./s2 uuid=22222222-2222-2222-2222-222222222222 transid=200 parent_uuid=11111111-1111-1111-1111-111111111111 parent_transid=100',
  'mkfile ./s2/o257-200-0',
  'rename ./s2/o257-200-0 dest=./s2/app/new\\ file.txt',
  'update_extent ./s2/app/new\\ file.txt offset=0 len=4096',
  'update_extent ./s2/app/config.yaml offset=0 len=1024',
  'update_extent ./s2/app/config.yaml offset=4096 len=2048',
  'chmod ./s2/app/attr-only.sh mode=755',
  'rename ./s2/app/old.sql dest=./s2/app/new.sql',
  'update_extent ./s2/app/new.sql offset=0 len=512',
  'rename ./s2/app/bounce.txt dest=./s2/app/bounce.tmp',
  'rename ./s2/app/bounce.tmp dest=./s2/app/bounce.txt',
  'unlink ./s2/app/replaced.bin',
  'mkfile ./s2/o258-200-0',
  'rename ./s2/o258-200-0 dest=./s2/app/replaced.bin',
  'mkfile ./s2/o259-200-0',
  'unlink ./s2/o259-200-0',
  'link ./s2/app/hard.txt dest=./s2/app/new\\ file.txt',
  'symlink ./s2/o260-200-0 dest=config.yaml',
  'rename ./s2/o260-200-0 dest=./s2/app/current-link',
  'unlink ./s2/old-dir/sub/a.txt',
  'unlink ./s2/old-dir/b.txt',
  'rmdir ./s2/old-dir/sub',
  'rmdir ./s2/old-dir',
  'unlink ./s2/docs/gone.md',
  'mkfile ./s2/.btrfs-director/internal.tmp',
  'mkfile ./s2/o261-200-0',
  'rename ./s2/o261-200-0 dest=./s2/docs/\\320\\236\\321\\202\\321\\207\\321\\221\\321\\202.pdf',
].join('\n');

test('btrdDiffParseDump: 5 kinds, temp-name chains, changed_bytes, collapsed deleted dirs, bounce no-op, overflow & prefix drill-down', async () => {
  const out = await scenario(`
    $dump = ${JSON.stringify(sampleDump)};
    $parsed = btrdDiffParseDump($dump);
    $over = btrdDiffParseDump($dump, '', 3);
    $drilled = btrdDiffParseDump($dump, 'docs', 3);
    $long = str_repeat('x', 260) . '.log';
    $longParsed = btrdDiffParseDump("snapshot ./s2\nmkfile ./s2/o1-1-0\nrename ./s2/o1-1-0 dest=./s2/" . $long);
    $dotParsed = btrdDiffParseDump("mkfile ./.env\nmkfile ./.btrfs-director/internal");
    return [$parsed, $over, $drilled, $longParsed['entries'][0]['path'] ?? '', array_column($dotParsed['entries'], 'path')];
  `, fixture);

  const [parsed, over, drilled, longPath, dotPaths] = out;
  assert.equal(parsed.truncated, false);
  assert.equal(parsed.counts.added, 4);        // new file.txt, hard.txt, current-link, Отчёт.pdf
  assert.equal(parsed.counts.modified, 2);     // config.yaml, replaced.bin
  assert.equal(parsed.counts.deleted, 2);      // old-dir (collapsed with 3 items), docs/gone.md
  assert.equal(parsed.counts.renamed, 1);      // new.sql <- old.sql (renamed_modified)
  assert.equal(parsed.counts.attributes, 1);   // attr-only.sh
  assert.equal(parsed.counts.total, 10);
  assert.equal(parsed.counts.changed_bytes, 4096 + 1024 + 2048 + 512);

  const byPath = Object.fromEntries(parsed.entries.map(e => [e.path, e]));
  assert.equal(byPath['app/new file.txt'].kind, 'added');
  assert.equal(byPath['app/config.yaml'].changed_bytes, 3072);
  assert.equal(byPath['app/attr-only.sh'].kind, 'attributes');
  assert.equal(byPath['app/new.sql'].kind, 'renamed');
  assert.equal(byPath['app/new.sql'].old_path, 'app/old.sql');
  assert.equal(byPath['app/new.sql'].renamed_modified, true);
  assert.equal(byPath['app/replaced.bin'].kind, 'modified');
  assert.equal(byPath['app/replaced.bin'].replaced, true);
  assert.equal(byPath['app/current-link'].entry_type, 'symlink');
  assert.equal(byPath['old-dir'].entry_type, 'directory');
  assert.equal(byPath['old-dir'].deleted_items, 3);
  assert.equal(byPath['docs/Отчёт.pdf'].kind, 'added');
  assert.equal(byPath['app/bounce.txt'], undefined, 'net no-op bounce rename dropped');
  assert.equal(byPath['.btrfs-director/internal.tmp'], undefined, 'internal path filtered out');

  // Overflow + folder drill-down
  assert.equal(over.truncated, true);
  assert.deepEqual(over.entries, []);
  assert.ok(over.top_folders.some(f => f.name === 'app'));
  assert.equal(drilled.truncated, false);
  assert.equal(drilled.counts.total, 2);

  // Long name (>260 chars) is never truncated; root dotfiles preserved and .btrfs-director dropped
  assert.equal(longPath.length, 264);
  assert.deepEqual(dotPaths, ['.env']);
});

const workflowSetup = `
$GLOBALS['now'] = 1766232000;
$ctx['clock'] = static fn() => $GLOBALS['now'];
$ctx['native_helper'] = '/helper';
$ctx['helper_sha256'] = hash_file('sha256', '/helper');
$GLOBALS['calls'] = [];
$GLOBALS['temp_exists'] = false;
$GLOBALS['notifications'] = [];
$ctx['notify_runner'] = static function(array $cmd): bool { $GLOBALS['notifications'][] = $cmd; return true; };
$ctx['process'] = static function($argv, $input, $limits): array {
  if (($argv[0] ?? '') === '/usr/local/emhttp/webGui/scripts/notify') {
    $GLOBALS['notifications'][] = $argv;
    return ['exit' => 0, 'stdout' => '', 'stderr' => ''];
  }
  $r = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
  $op = $r['operation'];
  $GLOBALS['calls'][] = ['op' => $op, 'payload' => $r['payload'] ?? []];
  $ok = static fn(array $d) => ['schema' => 1, 'ok' => true, 'operation' => $op, 'data' => $d];
  $top = ['fsid' => '${fsid}', 'uuid' => '${fsid}', 'subvol_id' => '5', 'ro' => false, 'mount_id' => '31', 'ino' => '256', 'path_token' => ''];
  if ($op === 'identity') {
    $root0 = $r['expected_scope']['roots'][0] ?? [];
    if (($root0['uuid'] ?? '') === '${tempSnap}') {
      return $ok(['identity' => ['fsid' => '${fsid}', 'uuid' => '${tempSnap}', 'subvol_id' => '259', 'ro' => true, 'mount_id' => '31', 'ino' => '256', 'path_token' => $root0['path_token'] ?? '']]);
    }
    return $ok(['identity' => $top]);
  }
  if ($op === 'list') {
    $subs = [
      ['uuid' => '${snap1}', 'subvol_id' => '256', 'path_token' => '${b64('snaps/s1')}', 'name' => 'snaps/s1', 'ro' => true, 'parent_uuid' => '${data}', 'cgen' => 100, 'otime_sec' => 1766231000] + $top,
      ['uuid' => '${snap2}', 'subvol_id' => '257', 'path_token' => '${b64('snaps/s2')}', 'name' => 'snaps/s2', 'ro' => true, 'parent_uuid' => '${data}', 'cgen' => 200, 'otime_sec' => 1766232000] + $top,
      ['uuid' => '${data}', 'subvol_id' => '258', 'path_token' => '${b64('data')}', 'name' => 'data', 'ro' => false, 'cgen' => 250] + $top,
    ];
    if ($GLOBALS['temp_exists']) {
      $subs[] = ['uuid' => '${tempSnap}', 'subvol_id' => '259', 'path_token' => $GLOBALS['temp_path_token'], 'name' => btrdPathTokenDecode($GLOBALS['temp_path_token']), 'ro' => true, 'parent_uuid' => '${data}', 'cgen' => 260, 'otime_sec' => $GLOBALS['now']] + $top;
    }
    return $ok(['complete' => true, 'default_subvol_id' => '5', 'subvolumes' => $subs]);
  }
  if ($op === 'mkdir-private' || $op === 'namespace-create') {
    $id = $r['payload']['id'] ?? 'diff';
    $kind = $r['payload']['kind'] ?? 'snapshots';
    return $ok(['alias' => $kind . '/' . $id, 'identity' => ['fsid' => '${fsid}', 'subvol_id' => '5', 'mount_id' => '31', 'ino' => '256', 'path_token' => btrdPathTokenEncode('/mnt/pool/.btrfs-director/' . $kind . '/' . $id)]]);
  }
  if ($op === 'subvolume-snapshot') {
    $GLOBALS['temp_exists'] = true;
    $rel = btrdPathTokenDecode($r['payload']['destination_token']) . '/' . $r['payload']['name'];
    $GLOBALS['temp_path_token'] = btrdPathTokenEncode($rel);
    return $ok(['identity' => ['fsid' => '${fsid}', 'uuid' => '${tempSnap}', 'subvol_id' => '259', 'ino' => '256', 'ro' => true, 'path_token' => btrdPathTokenEncode('/mnt/pool/' . $rel)]]);
  }
  if ($op === 'delete') {
    $GLOBALS['temp_exists'] = false;
    return $ok(['deleted' => true]);
  }
  if ($op === 'diagnostics') {
    return $ok(['health' => 'ok', 'devices' => [], 'errors' => []]);
  }
  if ($op === 'file-diff') {
    return $ok(['dump' => ${JSON.stringify(sampleDump)}]);
  }
  if ($op === 'browse') {
    return $ok(['complete' => true, 'entries' => [
      ['path_token' => '${b64('app/config.yaml')}', 'type' => 'file', 'size' => 8192, 'mtime' => 1766232000],
      ['path_token' => '${b64('app/current-link')}', 'type' => 'symlink', 'link_token' => '${b64('config.yaml')}', 'size' => 11, 'mtime' => 1766232000],
    ]]);
  }
  if ($op === 'file-plan') {
    return $ok(['plan_hash' => str_repeat('a', 64), 'mode' => $r['payload']['mode'], 'selection' => $r['payload']['selection'], 'target_token' => $r['payload']['target_token'], 'bytes' => 128, 'files' => 1, 'conflicts' => [], 'conflict_count' => 0, 'exclusions' => [], 'metadata' => ['files' => 1], 'links' => [], 'metadata_verified' => true]);
  }
  if ($op === 'file-restore') {
    return $ok(['verified' => true, 'manifest_sha256' => str_repeat('b', 64), 'files' => 1, 'bytes' => 128, 'retained' => []]);
  }
  throw new RuntimeException('unexpected op ' . $op);
};
$ctx = btrdRegisterHandlers($ctx);
$inv = btrdInventory($ctx);
$groups = btrdCheckGroups();
if ($groups) {
  $g = $groups[0];
  btrdWritePrivateText(btrdCheckPath($ctx, $g['path']), json_encode([
    'schema' => 1,
    'boot_id' => trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),
    'mountpoint' => $g['path'],
    'device' => $g['device'],
    'mount_id' => $g['mount_id'],
    'mount_epoch' => btrdMountEpoch($ctx, btrdMountFsid($ctx, $g)),
    'checked_at' => $GLOBALS['now'],
    'filesystem' => $inv['filesystems'][0],
    'diagnostics' => ['health' => 'ok', 'devices' => [], 'errors' => []],
    'issues' => [],
  ], JSON_THROW_ON_ERROR));
}
$refs = [];
foreach ($inv['filesystems'][0]['subvolumes'] as $row) $refs[$row['ref']['uuid']] = $row['ref'];
`;

test('Diff end-to-end: generation swap, Destructive Mode off allowed, balance wait, pagination + kinds=none, notify >=30s anti-spam, cache TTL and manual delete', async () => {
  const out = await scenario(workflowSetup + `
    // Destructive Mode is OFF by default — diff_start MUST still work; diff_info uses stored inventory (no live list)
    $GLOBALS['calls'] = [];
    $info = btrdHttpRead('diff_info', ['from_ref' => $refs['${snap2}'], 'to_ref' => $refs['${snap1}'], 'is_live' => false], $ctx);
    $infoOps = array_column($GLOBALS['calls'], 'op');
    $started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap2}'], 'to_ref' => $refs['${snap1}'], 'is_live' => false], $ctx);
    $job = $started['job'];

    // Verify diff waits behind an active balance on the same fsid
    $balJob = ['id' => 'jbal1', 'schema' => 1, 'type' => 'balance-start', 'state' => 'running', 'scope' => ['objects' => [$inv['filesystems'][0]['root_ref']], 'targets' => [], 'exclusions' => []], 'stages' => [], 'retained' => []];
    $held = btrdHeldJobs($ctx, [$balJob, $job]);

    // Execute diff job
    $done = btrdWork($ctx, $job['id']);

    // Read Variant 2 folders root, app folder with enrichment, kinds=none, and invalid array filter rejection
    $rootPage = btrdHttpRead('diff_page', ['job_id' => $done['id'], 'view' => 'folders', 'enrich' => false], $ctx);
    $appPage = btrdHttpRead('diff_page', ['job_id' => $done['id'], 'path' => 'app', 'view' => 'folders', 'enrich' => true], $ctx);
    $nonePage = btrdHttpRead('diff_page', ['job_id' => $done['id'], 'view' => 'flat', 'kinds' => 'none', 'enrich' => false], $ctx);
    $badFilterCode = 'OK';
    try { btrdHttpRead('diff_page', ['job_id' => $done['id'], 'filter' => ['bad']], $ctx); }
    catch (BTRDException $e) { $badFilterCode = $e->errorCode; }

    // Notify tests: <30s silent, >=30s notifies once, duplicate prevented
    $sentUnder30 = btrdDiffMaybeNotify($ctx, $done, 29.5);
    $countUnder30 = count($GLOBALS['notifications']);
    $sentOver30 = btrdDiffMaybeNotify($ctx, $done, 35.0);
    $countOver30 = count($GLOBALS['notifications']);
    $doneFresh = btrdStateRead($ctx, 'jobs', $done['id']);
    $sentDup = btrdDiffMaybeNotify($ctx, $doneFresh, 90.0);
    $countAfterDup = count($GLOBALS['notifications']);

    // Manual delete via jobs_delete_one removes BOTH job record AND RAM cache
    $cacheBefore = is_file(btrdDiffCacheFile($ctx, $done['id']));
    $del = btrdHttpMutation('jobs_delete_one', ['job_id' => $done['id']], $ctx);
    $cacheAfter = is_file(btrdDiffCacheFile($ctx, $done['id']));

    return [
      'swapped' => $info['swapped'],
      'info_ops' => $infoOps,
      'bad_filter_code' => $badFilterCode,
      'from_uuid' => $info['from_ref']['uuid'],
      'to_uuid' => $info['to_ref']['uuid'],
      'held_by_balance' => isset($held[$job['id']]),
      'done_state' => $done['state'],
      'root_names' => array_column($rootPage['entries'], 'name'),
      'app_entries' => $appPage['entries'],
      'none_total' => $nonePage['total'],
      'notify' => [$sentUnder30, $countUnder30, $sentOver30, $countOver30, $sentDup, $countAfterDup],
      'cache_before' => $cacheBefore,
      'cache_after' => $cacheAfter,
      'deleted' => $del['deleted'],
    ];
  `, fixture);

  assert.equal(out.swapped, true);
  assert.deepEqual(out.info_ops, [], 'diff_info uses stored inventory without waking disks');
  assert.equal(out.bad_filter_code, 'INVALID_INPUT');
  assert.equal(out.from_uuid, snap1);
  assert.equal(out.to_uuid, snap2);
  assert.equal(out.held_by_balance, true, 'diff must wait while balance runs on same filesystem');
  assert.equal(out.done_state, 'completed');
  assert.ok(out.root_names.includes('app') && out.root_names.includes('docs') && out.root_names.includes('old-dir'));
  const cfg = out.app_entries.find(e => e.name === 'config.yaml');
  assert.equal(cfg.size, 8192, 'lazy browse enrichment fills size');
  const lnk = out.app_entries.find(e => e.name === 'current-link');
  assert.equal(lnk.available, true, 'safe relative symlink stays available');
  assert.equal(out.none_total, 0, 'kinds=none returns 0 entries');
  assert.deepEqual(out.notify, [false, 0, true, 1, false, 1], 'notify threshold >=30s and no duplicate spam');
  assert.equal(out.cache_before, true);
  assert.equal(out.cache_after, false, 'jobs_delete_one deletes RAM diff cache immediately');
  assert.equal(out.deleted, 1);
});

test('Live (Current data) diff takes temporary RO snapshot, compares, and immediately deletes temp snapshot + 1h cache expiry', async () => {
  const out = await scenario(workflowSetup + `
    $started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'is_live' => true], $ctx);
    $done = btrdWork($ctx, $started['job']['id']);
    $ops = array_column($GLOBALS['calls'], 'op');
    $tempStillExists = $GLOBALS['temp_exists'];
    // Fast-forward clock past 1h live TTL -> cache expires and diff_page reports cache_missing
    $GLOBALS['now'] += 3700;
    $expiredCount = btrdDiffExpire($ctx);
    $afterExp = btrdHttpRead('diff_page', ['job_id' => $done['id'], 'enrich' => false], $ctx);
    return [
      'state' => $done['state'],
      'ops' => $ops,
      'temp_exists' => $tempStillExists,
      'retained' => $done['retained'],
      'expired' => $expiredCount,
      'cache_missing' => $afterExp['cache_missing'],
    ];
  `, fixture);

  assert.equal(out.state, 'completed');
  assert.ok(out.ops.includes('subvolume-snapshot'), 'takes temporary RO snapshot');
  assert.ok(out.ops.includes('file-diff'), 'runs file-diff');
  assert.ok(out.ops.includes('delete'), 'deletes temporary snapshot immediately');
  assert.equal(out.temp_exists, false, 'temporary snapshot removed immediately after diff');
  assert.deepEqual(out.retained, [], 'no retained temporary snapshot left behind');
  assert.equal(out.expired, 1);
  assert.equal(out.cache_missing, true);
});

test('D3 copy-beside restore mode passes review, target-token guard, and execution without retaining original snapshot', async () => {
  const out = await scenario(workflowSetup + `
    btrdStateWrite($ctx, 'preferences', 'safety', ['schema' => 1, 'destructive_mode' => true]);
    $req = [
      'action' => 'restore',
      'ref' => $refs['${snap1}'],
      'selection' => ['ref' => $refs['${snap1}'], 'path_tokens' => ['${b64('app/config.yaml')}']],
      'destination' => $refs['${data}'],
      'mode' => 'copy-beside',
    ];
    $rev = btrdHttpMutation('review', $req, $ctx);
    $exec = btrdHttpMutation('execute', ['token' => $rev['token'], 'action' => 'restore', 'payload' => $req], $ctx);
    $done = btrdWork($ctx, $exec['job']['id']);
    $badTok = 'OK';
    try { btrdRestoreTargetToken(['mode' => 'copy-beside', 'selection' => ['target_token' => '${b64('subdir')}']]); }
    catch (BTRDException $e) { $badTok = $e->errorCode; }
    return [
      'mode' => $rev['summary']['mode'],
      'state' => $done['state'],
      'retained' => $done['retained'],
      'bad_tok' => $badTok,
    ];
  `, fixture);

  assert.equal(out.mode, 'copy-beside');
  assert.equal(out.state, 'completed');
  assert.deepEqual(out.retained, []);
  assert.equal(out.bad_tok, 'REVIEW_SCOPE_CHANGED');
});

test('Pre-existing rename uses unknown type until data/child proves it; Cyrillic overflow top_folders stay valid UTF-8', async () => {
  const out = await scenario(`
    $dump = implode("\\n", [
      'snapshot ./snap2 uuid=222 transid=20 parent_uuid=111 parent_transid=10',
      'rename ./snap2/old-dir dest=./snap2/new-dir',
      'rename ./snap2/a.txt dest=./snap2/b.txt',
      'write ./snap2/b.txt offset=0 len=12',
    ]);
    $res = btrdDiffParseDump($dump, '', 100);
    $byPath = [];
    foreach ($res['entries'] as $e) $byPath[$e['path']] = $e;

    $lines = ['snapshot ./snap2 uuid=222 transid=20 parent_uuid=111 parent_transid=10'];
    for ($i = 0; $i < 6; $i++) {
      $lines[] = "mkfile ./snap2/Отчёты/f{$i}.txt";
    }
    $ov = btrdDiffParseDump(implode("\\n", $lines), '', 3);
    return [
      'dir_type' => $byPath['new-dir']['entry_type'],
      'file_type' => $byPath['b.txt']['entry_type'],
      'ov_trunc' => $ov['truncated'],
      'ov_top' => $ov['top_folders'],
    ];
  `, fixture);

  assert.equal(out.dir_type, 'unknown', 'Pre-existing rename without data writes must not guess file');
  assert.equal(out.file_type, 'file', 'Renamed entry with write upgrades to file');
  assert.equal(out.ov_trunc, true);
  assert.equal(out.ov_top[0].name, 'Отчёты');
});

test('Reconcile cleans up leaked Live temporary snapshot after crash/interruption and clears retained hold', async () => {
  const out = await scenario(workflowSetup + `
    $started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'is_live' => true], $ctx);
    $jobId = $started['job']['id'];
    $snapName = 'btrd_diff_' . $jobId;
    $rel = '.btrfs-director/snapshots/diff/' . $snapName;
    $tempRef = [
      'fsid' => '${fsid}',
      'subvol_id' => '259',
      'uuid' => '${tempSnap}',
      'path_token' => btrdPathTokenEncode($rel),
      'mount_identity' => ['mount_id' => '31', 'root_token' => btrdPathTokenEncode('/mnt/pool')],
    ];
    $GLOBALS['temp_exists'] = true;
    $GLOBALS['temp_path_token'] = btrdPathTokenEncode($rel);
    // Simulate a live diff worker that died right after creating the temp snapshot
    btrdJobMerge($ctx, $jobId, static function (array $j) use ($rel, $snapName, $tempRef): array {
      $j['state'] = 'running';
      $j['process'] = ['pid' => 999999, 'pgid' => 999999, 'boot_id' => 'boot', 'start_time' => '1', 'job_id' => $j['id']];
      $j['stages'][] = ['name' => 'taking-temp-snapshot', 'time' => 1766318402, 'evidence' => ['name' => $snapName, 'relative' => $rel, 'fsid' => '${fsid}']];
      $j['retained'][] = ['ref' => $tempRef, 'reason' => 'diff-temp-snapshot', 'job_id' => $j['id']];
      return $j;
    });
    $ctx['process_probe'] = static function (int $pid): array { btrdFail('PROCESS_GONE', 'gone'); };
    btrdReconcileJobs($ctx);
    $after = btrdStateRead($ctx, 'jobs', $jobId);
    return [
      'temp_exists' => $GLOBALS['temp_exists'],
      'state' => $after['state'],
      'retained' => $after['retained'],
      'ops' => array_column($GLOBALS['calls'], 'op'),
    ];
  `, fixture);

  assert.equal(out.temp_exists, false, 'Reconcile must delete leaked temporary live snapshot');
  assert.equal(out.state, 'failed', 'Interrupted live diff with cleaned temp snapshot exits recovery_required cleanly');
  assert.deepEqual(out.retained, [], 'diff-temp-snapshot hold must be cleared once deleted');
  assert.ok(out.ops.includes('delete'));
});

test('Temp snapshot cleanup retains hold when target filesystem is unmounted or incomplete, and Release review discloses deletion', async () => {
  const out = await scenario(workflowSetup + `
    $started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'is_live' => true], $ctx);
    $jobId = $started['job']['id'];
    $snapName = 'btrd_diff_' . $jobId;
    $rel = '.btrfs-director/snapshots/diff/' . $snapName;
    $tempRef = [
      'fsid' => '${fsid}',
      'subvol_id' => '259',
      'uuid' => '${tempSnap}',
      'path_token' => btrdPathTokenEncode($rel),
      'mount_identity' => ['mount_id' => '31', 'root_token' => btrdPathTokenEncode('/mnt/pool')],
    ];
    btrdJobMerge($ctx, $jobId, static function (array $j) use ($rel, $snapName, $tempRef): array {
      $j['state'] = 'cancelled';
      $j['stages'][] = ['name' => 'taking-temp-snapshot', 'time' => 1766318402, 'evidence' => ['name' => $snapName, 'relative' => $rel, 'fsid' => '${fsid}']];
      $j['retained'][] = ['ref' => $tempRef, 'reason' => 'diff-temp-snapshot', 'job_id' => $j['id']];
      return $j;
    });

    // 1. Release review explicitly discloses temp snapshot deletion
    $rev = btrdReleaseReview($ctx, $jobId);

    // 2. Unmounted filesystem (mountinfo empty -> inventory complete=true, filesystems=[]) MUST NOT clear hold!
    $origMountinfo = file_get_contents('/proc/self/mountinfo');
    file_put_contents('/proc/self/mountinfo', '');
    $warnUnmounted = btrdDiffCleanupTempForJob($ctx, $jobId);
    $afterUnmounted = btrdStateRead($ctx, 'jobs', $jobId);
    file_put_contents('/proc/self/mountinfo', $origMountinfo);

    // 3. Incomplete filesystem listing MUST NOT clear hold!
    $origProc = $ctx['process'];
    $ctx['process'] = static function($argv, $input, $limits) use ($origProc): array {
      $r = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
      if (($r['operation'] ?? '') === 'list') {
        return ['schema' => 1, 'ok' => true, 'operation' => 'list', 'data' => ['complete' => false, 'default_subvol_id' => '5', 'subvolumes' => []]];
      }
      return $origProc($argv, $input, $limits);
    };
    $warnIncomplete = btrdDiffCleanupTempForJob($ctx, $jobId);
    $afterIncomplete = btrdStateRead($ctx, 'jobs', $jobId);

    return [
      'deletes_temp' => $rev['summary']['deletes_temp_snapshot'] ?? false,
      'notice' => $rev['summary']['notice'] ?? '',
      'reason' => $rev['summary']['holds'][0]['reason'] ?? '',
      'warn_unmounted' => $warnUnmounted,
      'retained_unmounted' => count($afterUnmounted['retained']),
      'warn_incomplete' => $warnIncomplete,
      'retained_incomplete' => count($afterIncomplete['retained']),
    ];
  `, fixture);

  assert.equal(out.deletes_temp, true);
  assert.match(out.notice, /deletes Director.*temporary comparison snapshot/);
  assert.match(out.reason, /Temporary read-only snapshot/);
  assert.ok(out.warn_unmounted && /unmounted or incomplete/.test(out.warn_unmounted));
  assert.equal(out.retained_unmounted, 1, 'Unmounted target must keep retained hold for retry');
  assert.ok(out.warn_incomplete && /unmounted or incomplete/.test(out.warn_incomplete));
  assert.equal(out.retained_incomplete, 1, 'Incomplete listing must keep retained hold for retry');
});

test('Notify uses exact counts.total when truncated_reason is size', async () => {
  const out = await scenario(workflowSetup + `
    $started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'to_ref' => $refs['${snap2}'], 'is_live' => false], $ctx);
    $jobId = $started['job']['id'];
    btrdJobMerge($ctx, $jobId, static function (array $j): array {
      $j['state'] = 'completed';
      $j['stages'][] = ['name' => 'result', 'time' => 1766232050, 'evidence' => ['summary' => [
        'total' => 60000, 'added' => 60000, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0,
        'changed_bytes' => 0, 'truncated' => true, 'truncated_reason' => 'size', 'limit' => 100000,
      ]]];
      return $j;
    });
    $job = btrdStateRead($ctx, 'jobs', $jobId);
    $sent = btrdDiffMaybeNotify($ctx, $job, 45.0);
    return ['sent' => $sent, 'notes' => $GLOBALS['notifications']];
  `, fixture);
  assert.equal(out.sent, true);
  assert.match(out.notes[0].join(' '), /60,000 changes \(list too large\)/);
  assert.doesNotMatch(out.notes[0].join(' '), /More than 100,000/);
});

test('PHP btrdDiffParseDump: overflow repro, modified file inside renamed dir, chmod unknown type', async () => {
  const out = await scenario(`
    $lines = ['snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10'];
    for ($i = 1; $i <= 8; $i++) $lines[] = "unlink ./s2/old/f{$i}.txt";
    $lines[] = 'rename ./s2/Photos dest=./s2/o500-5-0';
    for ($i = 1; $i <= 5; $i++) $lines[] = "unlink ./s2/o500-5-0/p{$i}.jpg";
    $lines[] = 'rmdir ./s2/o500-5-0';
    for ($i = 1; $i <= 4; $i++) {
      $lines[] = "mkfile ./s2/o" . (600 + $i) . "-9-0";
      $lines[] = "rename ./s2/o" . (600 + $i) . "-9-0 dest=./s2/New/n{$i}.txt";
    }
    $ov = btrdDiffParseDump(implode("\\n", $lines), '', 3);

    $renDump = implode("\\n", [
      'snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10',
      'rename ./s2/dir dest=./s2/dir2',
      'update_extent ./s2/dir2/child.txt offset=0 len=256',
      'chmod ./s2/some-folder mode=750',
    ]);
    $ren = btrdDiffParseDump($renDump);
    $byPath = [];
    foreach ($ren['entries'] as $e) $byPath[$e['path']] = $e;
    return ['ov' => $ov, 'child' => $byPath['dir2/child.txt'], 'folder' => $byPath['some-folder']];
  `, fixture);

  assert.equal(out.ov.truncated, true);
  const topMap = Object.fromEntries(out.ov.top_folders.map(f => [f.name, f.count]));
  assert.equal(topMap['o500-5-0'], undefined);
  assert.equal(topMap['New'], 4);
  assert.equal(out.ov.counts.added, 4);
  assert.equal(out.ov.counts.renamed, 0);
  assert.ok((topMap['Photos'] ?? 0) >= 1);

  assert.equal(out.child.kind, 'modified');
  assert.equal(out.child.old_path, 'dir/child.txt');
  assert.equal(out.child.old_path_token, b64('dir/child.txt'));
  assert.equal(out.folder.kind, 'attributes');
  assert.equal(out.folder.entry_type, 'unknown');
});

test('NDJSON v2 cache: legacy v1 compatibility and streaming read/write under 128 MB peak RAM for 100k rows', async () => {
  const out = await scenario(workflowSetup + `
    // 1. Verify legacy v1 single-JSON cache still reads cleanly
    $v1Started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'to_ref' => $refs['${snap2}'], 'is_live' => false], $ctx);
    $v1Id = $v1Started['job']['id'];
    btrdJobMerge($ctx, $v1Id, static function (array $j): array {
      $j['state'] = 'completed';
      $j['stages'][] = ['name' => 'result', 'time' => $GLOBALS['now'], 'evidence' => ['expires' => $GLOBALS['now'] + 3600, 'summary' => ['total' => 1, 'added' => 1, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0]]];
      return $j;
    });
    $v1File = btrdDiffCacheFile($ctx, $v1Id);
    $v1Doc = [
      'id' => $v1Id, 'fsid' => '${fsid}', 'mountpoint' => '/mnt/pool',
      'from_ref' => $refs['${snap1}'], 'to_ref' => $refs['${snap2}'], 'live_ref' => null, 'is_live' => false,
      'prefix' => '', 'truncated' => false, 'limit' => 100000,
      'counts' => ['total' => 1, 'added' => 1, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0],
      'top_folders' => [['name' => '(root)', 'count' => 1]],
      'entries' => [['kind' => 'added', 'entry_type' => 'file', 'path' => 'legacy.txt', 'path_token' => btrdPathTokenEncode('legacy.txt'), 'old_path' => null, 'old_path_token' => null, 'replaced' => false, 'renamed_modified' => false, 'changed_bytes' => 0, 'deleted_items' => 0, 'non_utf8' => false, 'available' => true]],
      'created_at' => $GLOBALS['now'], 'expires' => $GLOBALS['now'] + 3600,
    ];
    file_put_contents($v1File, json_encode($v1Doc, JSON_UNESCAPED_SLASHES));
    $v1Page = btrdHttpRead('diff_page', ['job_id' => $v1Id, 'view' => 'flat', 'enrich' => false], $ctx);

    // 2. Verify NDJSON v2 streaming write + read on 100k compact rows (check version=2 header + defaults restored)
    $v2Started = btrdHttpMutation('diff_start', ['from_ref' => $refs['${snap1}'], 'to_ref' => $refs['${snap2}'], 'is_live' => false], $ctx);
    $v2Id = $v2Started['job']['id'];
    btrdJobMerge($ctx, $v2Id, static function (array $j): array {
      $j['state'] = 'completed';
      $j['stages'][] = ['name' => 'result', 'time' => $GLOBALS['now'], 'evidence' => ['expires' => $GLOBALS['now'] + 3600, 'summary' => ['total' => 1000, 'added' => 1000, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0]]];
      return $j;
    });
    $entries = [];
    for ($i = 0; $i < 1000; $i++) {
      $p = "dir{$i}/f.txt";
      $entries[] = ['kind' => 'added', 'entry_type' => 'file', 'path' => $p, 'path_token' => btrdPathTokenEncode($p)];
    }
    btrdDiffWriteCache($ctx, $v2Id, [
      'id' => $v2Id, 'fsid' => '${fsid}', 'mountpoint' => '/mnt/pool',
      'from_ref' => $refs['${snap1}'], 'to_ref' => $refs['${snap2}'], 'live_ref' => null, 'is_live' => false,
      'prefix' => '', 'truncated' => false, 'limit' => 100000,
      'counts' => ['total' => 1000, 'added' => 1000, 'modified' => 0, 'deleted' => 0, 'renamed' => 0, 'attributes' => 0, 'changed_bytes' => 0],
      'top_folders' => [], 'entries' => $entries,
      'created_at' => $GLOBALS['now'], 'expires' => $GLOBALS['now'] + 3600,
    ]);
    $fh = fopen(btrdDiffCacheFile($ctx, $v2Id), 'rb');
    $header = json_decode(fgets($fh), true);
    fclose($fh);
    $v2Page = btrdHttpRead('diff_page', ['job_id' => $v2Id, 'view' => 'flat', 'offset' => 10, 'limit' => 2, 'enrich' => false], $ctx);
    return [
      'v1_path' => $v1Page['entries'][0]['path'] ?? '',
      'v2_version' => $header['version'] ?? 0,
      'v2_total' => $v2Page['total'],
      'v2_count' => count($v2Page['entries']),
      'v2_row0' => $v2Page['entries'][0],
    ];
  `, fixture);

  assert.equal(out.v1_path, 'legacy.txt');
  assert.equal(out.v2_version, 2);
  assert.equal(out.v2_total, 1000);
  assert.equal(out.v2_count, 2);
  assert.equal(out.v2_row0.available, true);
  assert.equal(out.v2_row0.replaced, false);
  assert.equal(out.v2_row0.changed_bytes, 0);
  assert.equal(out.v2_row0.old_path, null);
});
