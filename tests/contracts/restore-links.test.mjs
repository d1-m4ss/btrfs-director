// The restore review lists a bounded number of links; those that lead outside the restored folder are never cut off.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

test('links that point outside the restored folder come first and are all listed',()=>{
  const out=execFileSync('perl',['-e',`require './src/scripts/btrd-file-ops.pl';require MIME::Base64;require JSON::PP;
    my$row=sub{my($path,$target)=@_;+{path_token=>token($path),source=>{metadata=>{type=>'symlink',uid=>0,gid=>0,xattrs=>{},link=>MIME::Base64::encode_base64($target,'')}}}};
    my@rows=map{$row->("tree/in$_",'file')}1..150;
    push@rows,$row->('tree/absolute','/etc/passwd'),$row->('tree/escape','../../x'),$row->('tree/unclear','a/../b'),$row->('tree/sub/up','../file');
    push@rows,map{$row->("tree/out$_",'/mnt/x')}1..120;
    print JSON::PP->new->encode(metadata_summary(undef,\\@rows))`],{encoding:'utf8'});
  const summary=JSON.parse(out),paths=summary.links.map(link=>Buffer.from(link.path_token,'base64url').toString());
  assert.equal(summary.counts.symlinks,274);
  assert.deepEqual(paths.slice(0,3),['tree/absolute','tree/escape','tree/unclear']);
  assert.equal(paths.filter(path=>/tree\/out/.test(path)).length,120);
  assert.equal(paths.length,123,'every link that leads outside, and none of the others once the list is full');
});

test('a short list keeps the links that stay inside',()=>{
  const out=execFileSync('perl',['-e',`require './src/scripts/btrd-file-ops.pl';require MIME::Base64;require JSON::PP;
    my$row=sub{my($path,$target)=@_;+{path_token=>token($path),source=>{metadata=>{type=>'symlink',uid=>0,gid=>0,xattrs=>{},link=>MIME::Base64::encode_base64($target,'')}}}};
    print JSON::PP->new->encode(metadata_summary(undef,[$row->('tree/sub/up','../file'),$row->('tree/gone','/nowhere')]))`],{encoding:'utf8'});
  const paths=JSON.parse(out).links.map(link=>Buffer.from(link.path_token,'base64url').toString());
  assert.deepEqual(paths,['tree/gone','tree/sub/up']);
});
