import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = path.join(repoRoot, 'src/scripts/btrd-file-ops.pl');

function runPerlDiff(dumpText, prefix = '', limit = 100000) {
  const code = `
    use strict;
    use warnings;
    use JSON::PP;
    require $ARGV[0];
    my $prefix = $ARGV[1] // '';
    my $limit = int($ARGV[2] // 100000);
    my $res = diff_parse_stream(*STDIN, $prefix, $prefix, $limit);
    print JSON::PP->new->canonical->utf8->encode($res);
  `;
  const r = spawnSync('perl', ['-e', code, scriptPath, prefix, String(limit)], {
    input: dumpText,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(r.status, 0, `perl failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

test('Perl diff_parse_stream: overflow repro excludes temp names and counts new/deleted accurately', () => {
  const lines = ['snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10'];
  for (let i = 1; i <= 8; i++) lines.push(`unlink ./s2/old/f${i}.txt`);
  lines.push('rename ./s2/Photos dest=./s2/o500-5-0');
  for (let i = 1; i <= 5; i++) lines.push(`unlink ./s2/o500-5-0/p${i}.jpg`);
  lines.push('rmdir ./s2/o500-5-0');
  for (let i = 1; i <= 4; i++) {
    lines.push(`mkfile ./s2/o${600 + i}-9-0`);
    lines.push(`rename ./s2/o${600 + i}-9-0 dest=./s2/New/n${i}.txt`);
  }
  const res = runPerlDiff(lines.join('\n'), '', 3);
  assert.equal(res.truncated, true);
  const topMap = Object.fromEntries(res.top_folders.map(f => [f.name, f.count]));
  assert.equal(topMap['o500-5-0'], undefined, 'Temp dir o500-5-0 must never appear in top_folders');
  assert.equal(topMap['New'], 4, 'New folder must count 4 added files');
  assert.equal(res.counts.added, 4, 'mkfile+rename in overflow must count as added, not renamed');
  assert.equal(res.counts.renamed, 0, 'temp renames in overflow must not count as renamed');
  assert.ok((topMap['Photos'] ?? 0) >= 1, 'Deleted Photos folder must be attributed to Photos');
});

test('Perl diff_parse_stream: modified file inside renamed folder carries old_path/old_path_token; chmod uses unknown type', () => {
  const dump = [
    'snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10',
    'rename ./s2/dir dest=./s2/dir2',
    'update_extent ./s2/dir2/child.txt offset=0 len=256',
    'chmod ./s2/some-folder mode=750',
  ].join('\n');
  const res = runPerlDiff(dump);
  const byPath = Object.fromEntries(res.entries.map(e => [e.path, e]));
  assert.equal(byPath['dir2/child.txt'].kind, 'modified');
  assert.equal(byPath['dir2/child.txt'].old_path, 'dir/child.txt');
  assert.equal(
    byPath['dir2/child.txt'].old_path_token,
    Buffer.from('dir/child.txt').toString('base64url'),
  );
  assert.equal(byPath['some-folder'].kind, 'attributes');
  assert.equal(byPath['some-folder'].entry_type, 'unknown');
});

test('Perl diff_parse_stream: nested file modified BEFORE ancestor dir rename is rebased with old_path', () => {
  const dump = [
    'snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10',
    'update_extent ./s2/dir/sub/deep.txt offset=0 len=128',
    'rename ./s2/dir dest=./s2/dir2',
  ].join('\n');
  const res = runPerlDiff(dump);
  const byPath = Object.fromEntries(res.entries.map(e => [e.path, e]));
  assert.equal(byPath['dir/sub/deep.txt'], undefined, 'Pre-rename path must be moved');
  assert.equal(byPath['dir2/sub/deep.txt'].kind, 'modified');
  assert.equal(byPath['dir2/sub/deep.txt'].old_path, 'dir/sub/deep.txt');
  assert.equal(byPath['dir2/sub/deep.txt'].old_path_token, Buffer.from('dir/sub/deep.txt').toString('base64url'));
  assert.equal(byPath['dir2'].entry_type, 'directory');
});

test('Perl diff_parse_stream: 40,000 new files (mkfile+rename) runs linearly in < 5 seconds', () => {
  const N = 40000;
  const code = `
    use strict;
    use warnings;
    use Time::HiRes qw(time);
    use JSON::PP;
    require $ARGV[0];
    my $n = int($ARGV[1]);
    my $buf = "snapshot ./s2 uuid=222 transid=20 parent_uuid=111 parent_transid=10\\n";
    for my $i (1..$n) {
      $buf .= "mkfile ./s2/o$i-9-0\\nrename ./s2/o$i-9-0 dest=./s2/bulk/f$i.txt\\n";
    }
    open my $fh, '<', \\$buf or die $!;
    my $t0 = time();
    my $res = diff_parse_stream($fh, '', '', 100000);
    my $dt = time() - $t0;
    close $fh;
    print JSON::PP->new->canonical->encode({
      elapsed => $dt,
      total => $res->{counts}{total},
      added => $res->{counts}{added},
      truncated => $res->{truncated},
    });
  `;
  const r = spawnSync('perl', ['-e', code, scriptPath, String(N)], { encoding: 'utf8' });
  assert.equal(r.status, 0, `perl bench failed: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.truncated, false);
  assert.equal(out.total, N);
  assert.equal(out.added, N);
  assert.ok(out.elapsed < 5.0, `Expected 40k new files in <5s, got ${out.elapsed.toFixed(2)}s`);
  console.log(`Perl diff_parse_stream 40k new files: ${out.elapsed.toFixed(3)}s`);
});
