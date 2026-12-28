// A successful file operation may answer with far more than the request parser holds: many qgroups, ACL exclusions, links.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build,cut} from '../c-harness.mjs';
import {scenario} from '../php-runtime.mjs';

const source='src/native/btrd-fs.c';
const run=build(String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdbool.h>
#include <unistd.h>
#include <fcntl.h>
#include <limits.h>
#include <ctype.h>
`+cut(source,'#define BTRD_MAX_INPUT','static const char *operation;')+String.raw`
static FILE*response;
static const char*answer;
static int status;
static void fail(const char*code,const char*message){(void)message;printf("FAIL %s",code);exit(1);}
static void syserr(const char*code){fail(code,"");}
`+cut(source,'static void skipws(','static void strval(')+String.raw`
static int run_capture(char*const argv[],char**out,size_t*length){
 (void)argv;FILE*file=fopen(answer,"rb");*out=calloc(1,4<<20);*length=fread(*out,1,(4<<20)-1,file);fclose(file);return status;
}
#define open(...) 3
#define write(fd,bytes,n) ((ssize_t)(n))
#define fsync(fd) 0
#define close(fd) ((void)(fd))
`+cut(source,'static void fileops_run(void){','static int cat_tool(')+String.raw`
int main(int argc,char**argv){(void)argc;answer=argv[1];status=atoi(argv[2]);response=stdout;fileops_run();return 0;}
`);

function reply(text,code=0){
  const dir=mkdtempSync(join(tmpdir(),'btrd-reply-'));
  try{writeFileSync(join(dir,'answer'),text);return run([join(dir,'answer'),code]);}finally{rmSync(dir,{recursive:true,force:true});}
}

test('a successful answer passes through whatever its size and complexity',()=>{
  const groups=Array.from({length:4000},(_,i)=>({id:`0/${i}`,referenced:'16384',exclusive:'16384',max_referenced:null,max_exclusive:null}));
  const text=JSON.stringify({enabled:true,groups})+'\n';
  assert.ok(text.length>262144);
  const out=reply(text);
  assert.equal(out.status,0,out.stdout.slice(0,80));assert.equal(out.stdout,text);
});

test('a successful exit still needs one object and nothing around it',()=>{
  for(const text of ['','\n','Use of uninitialized value at x line 1.\n{}\n','{}\nwarning at x line 1.\n','[1]\n'])
    assert.equal(reply(text).stdout,'FAIL NATIVE_PROTOCOL',JSON.stringify(text));
});

test('a failed run is read as before: its error is passed on, without one nothing is trusted',()=>{
  const failed=reply('{"error":{"code":"NAME_OCCUPIED","message":"x"},"ok":false}\n',1);
  assert.equal(failed.status,1);assert.equal(failed.stdout,'{"schema":1,"ok":false,"error":{"code":"NAME_OCCUPIED","message":"x"}}\n');
  assert.equal(reply('{"verified":true}\n',1).stdout,'FAIL NATIVE_FAILED');
});

const perl=script=>JSON.parse(execFileSync('perl',['-e',`require './src/scripts/btrd-file-ops.pl';require JSON::PP;require MIME::Base64;require Digest::SHA;no warnings 'redefine';${script}`],{encoding:'utf8',maxBuffer:1<<24}));

test('the restore review lists at most 1000 links that lead outside and counts all of them',()=>{
  const out=perl(`my$row=sub{my($path,$target)=@_;+{path_token=>token($path),source=>{metadata=>{type=>'symlink',uid=>0,gid=>0,xattrs=>{},link=>MIME::Base64::encode_base64($target,'')}}}};
    my@rows=((map{$row->("tree/out$_",'/mnt/x')}1..1200),$row->('tree/in','file'));
    print JSON::PP->new->encode(metadata_summary(undef,\\@rows))`);
  assert.equal(out.links.length,1000);assert.equal(out.counts.symlinks,1201);assert.equal(out.counts.external_links,1200);
});

test('an ACL answer lists at most 1000 exclusions with the full count, and the plan hash covers all of them',()=>{
  const out=perl(`my@all=map{+{path_token=>token("link$_"),code=>'UNSUPPORTED_ACL_TYPE'}}1..1500;
    *acl_targets=sub{return([],[@all])};*acl_rules=sub{[]};
    my$plan=acl_plan(undef,{entries=>[],recursive=>1});
    my$full=Digest::SHA::sha256_hex(JSON::PP->new->canonical->utf8->encode({entries=>[],recursive=>JSON::PP::true(),targets=>[],exclusions=>\\@all}));
    print JSON::PP->new->encode({listed=>{listed_exclusions($plan->{exclusions})},whole=>$plan->{plan_hash}eq$full?1:0,short=>{listed_exclusions([@all[0,1]])}})`);
  assert.equal(out.listed.exclusions.length,1000);assert.equal(out.listed.exclusion_count,1500);assert.equal(out.whole,1);
  assert.equal(out.short.exclusions.length,2);assert.equal(out.short.exclusion_count,2);
  const script=readFileSync('src/scripts/btrd-file-ops.pl','utf8');
  assert.equal(script.match(/[,{]listed_exclusions\(\$plan->\{exclusions\}\)/g).length,2,'both ACL answers');
});

test('the restore review says how many links are not shown and how many of them lead outside',()=>{
  const page=readFileSync('src/frontend/BTRDWorkspace.js','utf8');
  assert.match(page,/plan\.metadata\?\.external_links \|\| 0\) - links\.length/);
});

test('turning quotas off asks for the quota status alone, not for the list of qgroups',async()=>{
  const fsid='11111111-1111-4111-8111-111111111111';
  const mount_identity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'};
  const identity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',path_token:'',ro:false};
  const state={enabled:true,consistent:true,rescan_running:false};
  const replies=[{schema:1,ok:true,operation:'identity',data:{identity}},{schema:1,ok:true,operation:'list',data:{identity,subvolumes:[],complete:true}},{schema:1,ok:true,operation:'quota-state',data:state}];
  for(const [action,expected] of [['disable',true],['rescan',null]]){
    const sent=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
      btrdQuotaPlan($ctx,'${action}',['ref'=>json_decode('${JSON.stringify({kind:'filesystem',fsid,subvol_id:'5',mount_identity})}',true)]);
      return json_decode(end($GLOBALS['btrd_test_calls'])[1],true)['payload'];`,
      {files:{'/helper':'fixture','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:replies});
    assert.equal(sent.status_only??null,expected,action);
  }
  assert.match(readFileSync('src/scripts/btrd-file-ops.pl','utf8'),/\$p->\{status_only\}\?quota_status\(\$root\):quota_groups\(\$root,\$alias\)/);
});
