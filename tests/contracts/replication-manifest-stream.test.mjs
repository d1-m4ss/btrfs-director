import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

// S20: the adoption of an interrupted copy compares whole snapshots. No entry limit, constant memory over the tree,
// and the same digest as before (an older receiver computes its own): sha256 of the entries in the byte order of the full paths.
const script=String.raw`
require './src/scripts/btrd-file-ops.pl';no warnings 'redefine';
open(my$root,'<','src/scripts/btrd-file-ops.pl')or die$!;my%dirs=(''=>['a','a-','a.c','a0','big'],'a'=>['b','z'],'a/z'=>['y'],'a-'=>['c'],'big'=>[map{sprintf'f%06d',$_}0..100000]);
my(%type,%ino,@all);my$n=1000;my$walk;$walk=sub{my($path)=@_;push@all,$path;$type{$path}=exists$dirs{$path}?'directory':'file';$ino{$path}=$n++;for(@{$dirs{$path}||[]}){$walk->($path eq''?$_:"$path/$_")}};$walk->('');
$ino{'a0'}=$ino{'a/b'};my%twin=('a0'=>1,'a/b'=>1);
my%handle;my$current;
*manifest_placeholder=sub{0};
*open_beneath=sub{my($r,$path)=@_;open(my$fh,'<','src/scripts/btrd-file-ops.pl')or die$!;$handle{fileno$fh}=$path;return$fh};
*names=sub{my($fh,$max)=@_;die'capped'if!defined$max||$max;return sort@{$dirs{$handle{fileno$fh}}}};
*entry=sub{my($r,$path,$links)=@_;die'kept links'if keys%$links;my%m=(type=>$type{$path});if($type{$path}eq'file'){$m{hardlink}=$links->{$ino{$path}}//=token($path)}return{identity=>{ino=>$ino{$path},type=>$type{$path}},metadata=>\%m}};
*link_count=sub{my($fh,$name)=@_;my$base=$handle{fileno$fh};return$twin{$base eq''?$name:"$base/$name"}?2:1};
my$result=source_manifest($root);
my%groups;my@expected;for my$path(sort@all){my%m=(type=>$type{$path});$m{hardlink}=$groups{$ino{$path}}//=token($path)if$type{$path}eq'file';push@expected,{path_token=>token($path),metadata=>\%m}}
print JSON::PP->new->canonical->encode({entries=>$result->{entries},got=>$result->{manifest_sha256},expected=>Digest::SHA::sha256_hex(JSON::PP->new->canonical->utf8->encode(\@expected)),count=>scalar@all});
`;

test('a manifest of more than 100000 entries is streamed and keeps the digest of the full-path order',()=>{
  const out=JSON.parse(execFileSync('perl',['-e',script],{encoding:'utf8',maxBuffer:1<<24}));
  assert.equal(out.entries,out.count);
  assert.ok(out.entries>100000);
  assert.equal(out.got,out.expected);
});
