import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {call,scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const rootIdentity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',ino:'256',ro:false};
const subIdentity={fsid,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'256',mount_id:'31',ino:'256',ro:false};
const subRow={uuid:subIdentity.uuid,subvol_id:'256',path_token:Buffer.from('vms').toString('base64url'),ro:false,name:'vms'};
const mountIdentity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const subRef={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
const fsRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const helperHash=createHash('sha256').update('verified').digest('hex');
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'s1'};
const tok=s=>Buffer.from(s).toString('base64url');

const makeFixture=(mountOpts='rw,space_cache=v2',extraResults=[])=>({
 settings:{native_helper:'/helper',helper_sha256:helperHash,auth},
 files:{'/helper':'verified','/proc/self/mountinfo':`31 1 0:31 / /mnt/pool rw,noatime - btrfs /dev/vdb ${mountOpts}\n`},
 process_results:[
  reply('identity',{identity:rootIdentity}),
  reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'5'}),
  ...extraResults,
 ],
});

test('HTTP backend routes nocow_probe through its read allowlist',()=>{
 const api=readFileSync('src/backend/BTRDApi.php','utf8');
 assert.match(api,/\$reads=\[[^;]*'nocow_probe'/);
});

test('mountinfo parses nodatacow and nodatasum superblock options into inventory and diagnostics warnings without disk scans',async()=>{
 const diagRaw={
  schema:1,fsid,readonly:false,counters_reset:false,complete:true,
  platform:{kernel:'6.6.78-Unraid',btrfs_progs:'btrfs-progs v6.14',known:true},
  spaces:[{flags:'1',total_bytes:'1073741824',used_bytes:'1048576'}],
  devices:[{devid:'1',uuid:subIdentity.uuid,path_token:tok('/dev/vdb'),missing:false,total_bytes:'1073741824',used_bytes:'1048576',errors:['0','0','0','0','0']}],
  maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},
 };
 const out=await scenario(
  `$inv=btrdInventory($ctx);$diag=btrdDiagnostics($ctx,$inv['filesystems'][0]);return ['flags'=>$inv['filesystems'][0]['mount_flags'],'nocow_mount'=>$diag['nocow_mount'],'health'=>$diag['health'],'warnings'=>$diag['warnings']];`,
  makeFixture('rw,nodatacow,nodatasum,space_cache=v2',[reply('diagnostics',diagRaw)]),
 );
 assert.deepEqual(out.flags,{nodatacow:true,nodatasum:true});
 assert.deepEqual(out.nocow_mount,{nodatacow:true,nodatasum:true});
 assert.equal(out.health,'warning');
 const mountWarnings=out.warnings.filter(w=>/mounted with nodata(?:cow|sum)/.test(w));
 assert.equal(mountWarnings.length,1,'-o nodatacow,nodatasum emits one combined mount warning');
 assert.match(mountWarnings[0],/copy-on-write/);
 assert.match(mountWarnings[0],/data checksums/);

 // Normal mount has false flags and never invokes nocow-probe during inventory
 const clean=await call('btrdInventory',[{$ctx:true}],makeFixture('rw,compress=zstd:3,space_cache=v2'));
 assert.deepEqual(clean.filesystems[0].mount_flags,{nodatacow:false,nodatasum:false});

 // mountinfo edge cases: \040 escaped mountpoint, left-to-right overrides, CRLF, missing/malformed mountinfo
 const edges=await scenario(
  `return [
   'escaped'=>btrdMounts("31 1 0:31 / /mnt/my\\\\040pool rw,nodatacow - btrfs /dev/vdb rw,space_cache=v2\\r\\n"),
   'override_cow'=>btrdMountFlags('rw,nodatacow,datacow'),
   'override_sum'=>btrdMountFlags('rw,nodatasum,datasum'),
   'override_both'=>btrdMountFlags('rw,nodatacow,datacow,datasum'),
   'override_datasum_clears_cow'=>btrdMountFlags('rw,nodatacow,datasum'),
   'malformed'=>btrdMounts("garbage line\\n31 1 0:31 / /mnt/x rw - btrfs\\n"),
  ];`,
  makeFixture(),
 );
 assert.equal(edges.escaped.length,1);
 assert.equal(edges.escaped[0].path,'/mnt/my pool');
 assert.deepEqual(edges.escaped[0].mount_flags,{nodatacow:true,nodatasum:true});
 assert.deepEqual(edges.override_cow,{nodatacow:false,nodatasum:true});
 assert.deepEqual(edges.override_sum,{nodatacow:false,nodatasum:false});
 assert.deepEqual(edges.override_both,{nodatacow:false,nodatasum:false});
 assert.deepEqual(edges.override_datasum_clears_cow,{nodatacow:false,nodatasum:false});
 assert.deepEqual(edges.malformed,[]);

 // -o nodatasum-only reports nodatacow:false, nodatasum:true with a single nodatasum warning
 const nodatasumOnly=await scenario(
  `$inv=btrdInventory($ctx);$diag=btrdDiagnostics($ctx,$inv['filesystems'][0]);return ['flags'=>$inv['filesystems'][0]['mount_flags'],'nocow_mount'=>$diag['nocow_mount'],'health'=>$diag['health'],'warnings'=>$diag['warnings']];`,
  makeFixture('rw,nodatasum,space_cache=v2',[reply('diagnostics',diagRaw)]),
 );
 assert.deepEqual(nodatasumOnly.flags,{nodatacow:false,nodatasum:true});
 assert.deepEqual(nodatasumOnly.nocow_mount,{nodatacow:false,nodatasum:true});
 assert.equal(nodatasumOnly.health,'warning');
 const sumWarnings=nodatasumOnly.warnings.filter(w=>/mounted with nodata(?:cow|sum)/.test(w));
 assert.equal(sumWarnings.length,1);
 assert.match(sumWarnings[0],/nodatasum/);
 assert.equal(sumWarnings[0].includes('nodatacow'),false);

 // btrdDiagnosticData(..., null) keeps nocow_mount strictly null when mount flags are unavailable
 const nullFlags=await scenario(
  `$raw=json_decode(${JSON.stringify(JSON.stringify(diagRaw))},true);return btrdDiagnosticData($raw,null,$ctx,null);`,
  makeFixture(),
 );
 assert.strictEqual(nullFlags.nocow_mount,null);

 // btrdStoredInventory() overrides stale stored check mount_flags with live mountinfo flags
 const storedOverride=await scenario(
  `$groups=btrdCheckGroups();btrdCheckStore($ctx,$groups[0]);$stale=btrdStoredInventory($ctx)['filesystems'][0]['mount_flags'];file_put_contents('/proc/self/mountinfo',"31 1 0:31 / /mnt/pool rw,noatime - btrfs /dev/vdb rw,nodatacow,space_cache=v2\\n");$live=btrdStoredInventory($ctx)['filesystems'][0]['mount_flags'];return ['stale'=>$stale,'live'=>$live];`,
  makeFixture('rw,space_cache=v2',[
   reply('identity',{identity:rootIdentity}),
   reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'5'}),
   reply('compression-get',{compression:'none',verified:true,rewrites_extents:false}),
   reply('diagnostics',diagRaw),
   {schema:1,ok:false,operation:'scrub-status',error:{code:'SCRUB_STATE_MISSING',message:'missing'}},
   reply('quota-state',{enabled:false,consistent:false,rescan_running:false}),
  ]),
 );
 assert.deepEqual(storedOverride.stale,{nodatacow:false,nodatasum:false});
 assert.deepEqual(storedOverride.live,{nodatacow:true,nodatasum:true});

 const missingMountinfo=makeFixture();
 delete missingMountinfo.files['/proc/self/mountinfo'];
 const missingInv=await call('btrdInventory',[{$ctx:true}],missingMountinfo);
 assert.equal(missingInv.complete,false);
 assert.equal(missingInv.issues[0].code,'MOUNTINFO_UNAVAILABLE');
});

test('nocow_probe reports clean, detected NOCOW flags, bounded truncation, unreadable entries and mount flags via read API',async()=>{
 const cleanReply=reply('nocow-probe',{
  root_nocow:false,scanned_entries:42,nocow_files:0,nocow_dirs:0,skipped_nested:1,unreadable_entries:0,truncated:false,max_entries:1000,max_depth:8,sample_tokens:[],
 });
 const clean=await call('btrdHttpRead',['nocow_probe',{ref:subRef},{$ctx:true}],makeFixture('rw', [cleanReply]));
 assert.equal(clean.has_nocow,false);
 assert.equal(clean.inode_nocow,false);
 assert.equal(clean.scope,'vms');
 assert.equal(clean.scanned_entries,42);
 assert.equal(clean.skipped_nested,1);
 assert.equal(clean.unreadable_entries,0);
 assert.equal(clean.truncated,false);
 assert.deepEqual(clean.warnings,[]);
 assert.deepEqual(clean.samples,[]);

 const dirtyReply=reply('nocow-probe',{
  root_nocow:true,scanned_entries:500,nocow_files:3,nocow_dirs:1,skipped_nested:2,unreadable_entries:2,truncated:true,max_entries:500,max_depth:4,
  sample_tokens:[tok('domains/win11.img'),tok('db/pgdata')],
 });
 const dirty=await call('btrdHttpRead',['nocow_probe',{ref:subRef,max_entries:500,max_depth:4},{$ctx:true}],makeFixture('rw,nodatacow',[dirtyReply]));
 assert.equal(dirty.has_nocow,true);
 assert.equal(dirty.inode_nocow,true);
 assert.equal(dirty.mount_nodatacow,true);
 assert.equal(dirty.mount_nodatasum,true);
 assert.equal(dirty.root_nocow,true);
 assert.equal(dirty.nocow_files,3);
 assert.equal(dirty.nocow_dirs,1);
 assert.equal(dirty.unreadable_entries,2);
 assert.equal(dirty.truncated,true);
 assert.deepEqual(dirty.samples,['domains/win11.img','db/pgdata']);
 const dirtyMountWarnings=dirty.warnings.filter(w=>/mounted with nodata(?:cow|sum)/.test(w));
 assert.equal(dirtyMountWarnings.length,1,'single combined nodatacow warning');
 assert.ok(dirty.warnings.some(w=>/NOCOW flag \(\+C\) detected/.test(w)));
 assert.ok(dirty.warnings.some(w=>/2 entries could not be inspected/.test(w)));
 assert.ok(dirty.warnings.some(w=>/500 entries \/ depth 4/.test(w)));

 // Control characters and invalid UTF-8 bytes are sanitized instead of aborting the probe
 const weirdReply=reply('nocow-probe',{
  root_nocow:false,scanned_entries:3,nocow_files:3,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,max_entries:100,max_depth:4,
  sample_tokens:[
   tok('notes\t1.img'),
   tok('bad\nfile'),
   Buffer.from([0x64,0x69,0x72,0x2f,0xff,0xfe,0x2e,0x69,0x6d,0x67]).toString('base64url'),
  ],
 });
 const weird=await call('btrdHttpRead',['nocow_probe',{ref:subRef},{$ctx:true}],makeFixture('rw',[weirdReply]));
 assert.deepEqual(weird.samples,['notes\\x091.img','bad\\x0afile','dir/\\xff\\xfe.img']);
 assert.doesNotThrow(()=>JSON.stringify(weird));

 // btrdSanitizeDisplayPath rejects invalid UTF-8 sequences, escapes DEL, and preserves valid 4-byte UTF-8
 const sanitized=await scenario(
  `return [
   'overlong'=>btrdSanitizeDisplayPath(hex2bin('c0af')),
   'surrogate'=>btrdSanitizeDisplayPath(hex2bin('eda080')),
   'above_max'=>btrdSanitizeDisplayPath(hex2bin('f4908080')),
   'trunc2'=>btrdSanitizeDisplayPath(hex2bin('61e282')),
   'trunc3'=>btrdSanitizeDisplayPath(hex2bin('61f09f98')),
   'del'=>btrdSanitizeDisplayPath(hex2bin('7f')),
   'valid4'=>btrdSanitizeDisplayPath(hex2bin('f09f9a80')),
  ];`,
  makeFixture(),
 );
 assert.deepEqual(sanitized,{
  overlong:'\\xc0\\xaf',
  surrogate:'\\xed\\xa0\\x80',
  above_max:'\\xf4\\x90\\x80\\x80',
  trunc2:'a\\xe2\\x82',
  trunc3:'a\\xf0\\x9f\\x98',
  del:'\\x7f',
  valid4:'🚀',
 });

 // Filesystem-level probe is also supported
 const fsClean=await call('btrdHttpRead',['nocow_probe',{ref:fsRef,max_entries:10,max_depth:0},{$ctx:true}],makeFixture('rw',[cleanReply]));
 assert.equal(fsClean.scope,'/mnt/pool');
});

test('nocow_probe rejects invalid bounds, malformed native payloads, confinement violations and auth failures',async()=>{
 for(const [value,code] of [[undefined,'AUTH_REQUIRED'],[{...auth,method:'GET'},'METHOD_NOT_ALLOWED'],[{...auth,csrf_valid:false},'CSRF_INVALID']]){
  const fx=makeFixture();
  if(value===undefined)delete fx.settings.auth;else fx.settings.auth=value;
  await assert.rejects(call('btrdHttpRead',['nocow_probe',{ref:subRef},{$ctx:true}],fx),{code});
 }
 for(const badOpts of [{max_entries:0},{max_entries:2001},{max_entries:'10'},{max_depth:-1},{max_depth:17},{max_depth:'2'}]){
  await assert.rejects(call('btrdHttpRead',['nocow_probe',{ref:subRef,...badOpts},{$ctx:true}],makeFixture()),{code:'INVALID_INPUT'});
 }
 // Stale identity ref -> IDENTITY_CHANGED
 const staleRef={...subRef,uuid:'99999999-9999-9999-9999-999999999999'};
 await assert.rejects(call('btrdHttpRead',['nocow_probe',{ref:staleRef},{$ctx:true}],makeFixture()),{code:'IDENTITY_CHANGED'});
 // Internal namespace subvolume -> INTERNAL_NAMESPACE
 const internalRow={uuid:'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',subvol_id:'300',path_token:tok('.btrfs-director/snapshots/p1'),ro:true,name:'.btrfs-director/snapshots/p1'};
 const internalRef={fsid,uuid:internalRow.uuid,subvol_id:'300',path_token:internalRow.path_token,mount_identity:mountIdentity};
 const internalFx={
  settings:{native_helper:'/helper',helper_sha256:helperHash,auth},
  files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw,noatime - btrfs /dev/vdb rw\n'},
  process_results:[
   reply('identity',{identity:rootIdentity}),
   reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow,internalRow],default_subvol_id:'5'}),
  ],
 };
 await assert.rejects(call('btrdHttpRead',['nocow_probe',{ref:internalRef},{$ctx:true}],internalFx),{code:'INTERNAL_NAMESPACE'});

 const badPayloads=[
  {root_nocow:'yes',scanned_entries:0,nocow_files:0,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:[]},
  {root_nocow:false,scanned_entries:-1,nocow_files:0,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:[]},
  {root_nocow:false,scanned_entries:1,nocow_files:1,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:[tok('../etc/passwd')]},
  {root_nocow:false,scanned_entries:1,nocow_files:1,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:[tok('/etc/passwd')]},
  {root_nocow:false,scanned_entries:1,nocow_files:1,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:[tok('bad\0file')]},
  {root_nocow:false,scanned_entries:1,nocow_files:1,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:['not!base64url']},
  {root_nocow:false,scanned_entries:1,nocow_files:1,nocow_dirs:0,skipped_nested:0,unreadable_entries:0,truncated:false,sample_tokens:Array.from({length:21},(_,i)=>tok('f'+i))},
 ];
 for(const payload of badPayloads){
  await assert.rejects(call('btrdHttpRead',['nocow_probe',{ref:subRef},{$ctx:true}],makeFixture('rw',[reply('nocow-probe',payload)])),{code:'NATIVE_PROTOCOL'});
 }
});

test('native allowlists strictly prohibit btrfs check --repair and automatic filesystem repair',()=>{
 const cSrc=readFileSync('src/native/btrd-fs.c','utf8');
 const pSrc=readFileSync('src/include/BTRDProcess.php','utf8');
 assert.equal(cSrc.includes('--repair'),false,'native C helper must never invoke --repair');
 assert.equal(cSrc.includes('"check"'),false,'native C helper must never allow btrfs check');
 assert.equal(pSrc.includes('repair'),false,'PHP process allowlist must never include repair');
});
