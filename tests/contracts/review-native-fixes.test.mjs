import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {scenario} from '../php-runtime.mjs';

const root={alias:'source/0',path_token:'L3RtcA',fsid:'11111111-1111-4111-8111-111111111111',uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'256',ino:'256'};
test('create snapshot and rename native envelopes preserve Unicode UTF-8 names',async()=>{
 const result=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$root=json_decode('${JSON.stringify(root)}',true);foreach(['create','snapshot','rename']as$op)btrdExecConfined($ctx,$op,['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','name'=>'Книги_日本_é']]);return array_column($GLOBALS['btrd_test_calls'],1);`,{files:{'/helper':'fixture'},process_results:['create','snapshot','rename'].map(operation=>({schema:1,ok:true,operation,data:{}}))});
 for(const wire of result){assert.ok(wire.includes('Книги_日本_é'));assert.ok(!wire.includes('\\u'));assert.equal(JSON.parse(wire).payload.name,'Книги_日本_é');}
});

test('Perl file selection preserves ordinary reserved-looking names at every depth',()=>{
 const result=execFileSync('perl',['-e',`require './src/scripts/btrd-file-ops.pl'; for my $name ('folder/.btrd-not-internal/file','.btrd-user-file','.btrfs-director-not-internal','folder/.btrfs-director/file') { print path_bytes(token($name))."\\n"; }`],{encoding:'utf8'});
 assert.deepEqual(result.trim().split('\n'),['folder/.btrd-not-internal/file','.btrd-user-file','.btrfs-director-not-internal','folder/.btrfs-director/file']);
});

test('Perl directory enumeration does not silently exclude reserved-looking user files',()=>{
 const result=execFileSync('perl',['-MFile::Temp=tempdir','-e',`require './src/scripts/btrd-file-ops.pl';my $dir=tempdir(CLEANUP=>1);for my $name ('.btrd-user','.btrfs-director','ordinary'){open(my $f,'>',$dir.'/'.$name)or die$!;close$f;}open(my $fh,'<',$dir)or die$!;no warnings 'redefine';*anchor=sub{return$dir};print join("\\n",names($fh));`],{encoding:'utf8'});
 assert.deepEqual(result.trim().split('\n'),['.btrd-user','.btrfs-director','ordinary']);
});

test('native quota rescan repairs enabled inconsistent accounting while limits stay blocked',()=>{
 const result=execFileSync('perl',['-e',`require './src/scripts/btrd-file-ops.pl';no warnings 'redefine';*quota_status=sub{return{enabled=>JSON::PP::true(),consistent=>JSON::PP::false(),rescan_running=>JSON::PP::false()}};*quota_groups=sub{return{enabled=>JSON::PP::true(),consistent=>JSON::PP::true(),rescan_running=>JSON::PP::false(),groups=>[]}};*command=sub{return''};my$r=quota_apply(undef,{action=>'rescan'});print $r->{verified}?'verified':die'not verified';eval{quota_apply(undef,{action=>'limit',qgroup=>'0/256',bytes=>'1'})};die'limit accepted' unless$@=~/QUOTA_INCONSISTENT/;`],{encoding:'utf8'});
 assert.equal(result,'verified');
});

test('native discovery enumerates subvolume references without scanning directory contents',async()=>{
 const {readFile}=await import('node:fs/promises');const source=await readFile('src/native/btrd-fs.c','utf8');
 const listing=source.slice(source.indexOf('static bool listing('),source.indexOf('static int run_capture('));
 assert.ok(listing.includes('BTRFS_IOC_GET_SUBVOL_ROOTREF'));assert.ok(listing.includes('BTRFS_IOC_INO_LOOKUP_USER'));assert.ok(!listing.includes('readdir('));assert.ok(listing.includes('sv.treeid!=treeid'));assert.ok(listing.includes('sv.dirid!=dirid'));
});

test('native create and snapshot refuse unauthenticated public creation parents',async()=>{
 const {readFile}=await import('node:fs/promises');const source=await readFile('src/native/btrd-fs.c','utf8');
 assert.match(source,/static void creation_parent\(int fd\)/);assert.match(source,/creation_parent\(r->fd\)/);assert.match(source,/creation_parent\(d->fd\)/);
});

test('PHP quota review allows inconsistent rescan and keeps inconsistent limits blocked',async()=>{
 const script="$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$ref=['kind'=>'filesystem','fsid'=>'11111111-1111-4111-8111-111111111111','subvol_id'=>'5','mount_identity'=>['boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','mount_id'=>'31','root_token'=>btrdPathTokenEncode('/mnt/pool'),'device'=>'0:31']];return btrdQuotaPlan($ctx,$GLOBALS['action'],['ref'=>$ref,'qgroup'=>'0/256','bytes'=>'1']);";
 const identity={fsid:root.fsid,uuid:null,subvol_id:'5',ino:'256',mount_id:'31',ro:false,path_token:''};
 const replies=[{schema:1,ok:true,operation:'identity',data:{identity}},{schema:1,ok:true,operation:'list',data:{identity,subvolumes:[],complete:true}},{schema:1,ok:true,operation:'quota-state',data:{enabled:true,consistent:false,rescan_running:false}}];
 for(const action of ['rescan','limit']){const result=await scenario("$GLOBALS['action']='"+action+"';"+script,{files:{'/helper':'fixture','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:replies});assert.equal(result.ok,action==='rescan');assert.equal(result.code,action==='rescan'?'QUOTA_PLANNED':'QUOTA_INCONSISTENT');}
});

test('retained original identity carries its exact durable absolute recovery path',()=>{
 const result=execFileSync('perl',['-e',"require './src/scripts/btrd-file-ops.pl';no warnings 'redefine';*root_identity=sub{my($fh,$approved,$path)=@_;return{uuid=>'original-uuid',subvol_id=>'999',fsid=>$approved->{fsid},ro=>JSON::PP::true(),ino=>'256',mount_id=>'31',path_token=>token($path)}};my$r=recovery_original_identity(undef,{fsid=>'filesystem',path_token=>token('/mnt/pool/live/')},token('.btrd-restore-job'));print JSON::PP->new->canonical->encode($r);"],{encoding:'utf8'});
 const identity=JSON.parse(result);assert.equal(identity.uuid,'original-uuid');assert.equal(identity.subvol_id,'999');assert.equal(identity.ro,true);assert.equal(Buffer.from(identity.path_token,'base64url').toString(),'/mnt/pool/live/.btrd-restore-job/original');
});

test('ordinary root prefix directories stay accessible; authenticated transaction roots fail explicitly',()=>{
 const result=execFileSync('perl',['-e',"require './src/scripts/btrd-file-ops.pl';no warnings 'redefine';my$marker=0;*child_sig=sub{my($dir,$name)=@_;return{type=>'directory',uid=>0,mode=>0700}if$name eq'.btrd-restore-job';return$marker?{type=>'file',uid=>0,mode=>0600}:undef};*open_beneath=sub{my$line=qq({\"event\":\"intent\",\"job_id\":\"job\"}\\n);open(my$fh,'<',\\$line)or die$!;return$fh};internal_root_guard(undef,'.btrd-restore-job/user-file');$marker=1;eval{internal_root_guard(undef,'.btrd-restore-job/user-file')};die'authenticated internal root accepted' unless$@=~/INTERNAL_NAMESPACE/;internal_root_guard(undef,'folder/.btrd-restore-job/file');print'guarded';"],{encoding:'utf8'});
 assert.equal(result,'guarded');
});
