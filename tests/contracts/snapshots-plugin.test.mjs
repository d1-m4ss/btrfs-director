import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// SimonFair "Snapshots": installed while its .plg is present; removing it deletes *.cron and keeps the cfg files.
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'test'};
const definition={id:'p1',name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'hourly',timezone:'UTC'},retention:{daily:7},targets:[]};
const dir='/boot/config/plugins/snapshots';
const plg={'/boot/config/plugins/snapshots.plg':'<PLUGIN name="snapshots"/>'};
const cfg={[dir+'/subvol.cfg']:'[/mnt/cache/home]\nsnapshotnameschema = "$(date)"\n',[dir+'/subvolsch.cfg']:'[/mnt/cache/home]\nsnapscheduleenabled = "yes"\ncron = "0 1 * * *"\n'};
const cron={[dir+'/home.cron']:'# Generated snapshot schedule for:/mnt/cache/home\n0 1 * * * /usr/local/emhttp/plugins/snapshots/include/snapping.php "/mnt/cache/home" > /dev/null 2>&1 \n\n'};
// external_sources stays at its default so that what the product reads by itself is what is tested.
const inspect=files=>scenario(`
 btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));
 $before=btrdExternalInspect($ctx);$review=btrdDefinitionReview($ctx,['id'=>'p1','revision'=>1,'action'=>'enable']);$code=null;$message=null;
 try{btrdDefinitionControl($ctx,['id'=>'p1','revision'=>1,'action'=>'enable','token'=>$review['token']]);}catch(BTRDException $e){$code=$e->errorCode;$message=$e->getMessage();}
 return ['plugin'=>$before['snapshots_plugin'],'blockers'=>array_column($before['blockers'],'path'),'code'=>$code,'message'=>$message,'enabled'=>btrdStateRead($ctx,'definitions','p1')['enabled']];`,
 {now:100000,files,settings:{paths:{state:'/state'},auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}}});

test('without the plugin nothing is reported and Enable works',async()=>{
 assert.deepEqual(await inspect({}),{plugin:false,blockers:[],code:null,message:null,enabled:true});
});

test('an installed plugin without a schedule is reported but does not block',async()=>{
 const out=await inspect({...plg,[dir+'/subvol.cfg']:'',[dir+'/subvolsch.cfg']:'',[dir+'/empty.cron']:'# nothing\n\n'});
 assert.deepEqual(out,{plugin:true,blockers:[],code:null,message:null,enabled:true});
});

test('an active Snapshots schedule blocks Enable, names the plugin and says what to do',async()=>{
 const out=await inspect({...plg,...cron});
 assert.equal(out.plugin,true);assert.deepEqual(out.blockers,[dir+'/home.cron']);assert.equal(out.code,'SNAPSHOTS_PLUGIN_ACTIVE');assert.equal(out.enabled,false);
 assert.match(out.message,/Snapshots plugin/);assert.match(out.message,/Plugins → Installed Plugins/);assert.match(out.message,/snapshots stay on disk/);
});

test('after the plugin is removed its leftover settings no longer block',async()=>{
 assert.deepEqual(await inspect(cfg),{plugin:false,blockers:[],code:null,message:null,enabled:true});
});

test('the settings of an installed plugin are still inspected',async()=>{
 const out=await inspect({...plg,...cfg});
 assert.equal(out.plugin,true);assert.deepEqual(out.blockers,[dir+'/subvol.cfg']);assert.equal(out.code,'SNAPSHOTS_PLUGIN_ACTIVE');
});

// An ordinary Unraid crontab: plugin scripts live under /include/ directories.
const unraid=[
 '# Generated docker monitoring schedule:',
 '10 0 * * * /usr/local/emhttp/plugins/dynamix.docker.manager/scripts/dockerupdate check &> /dev/null',
 '*/10 * * * * /usr/local/emhttp/plugins/dynamix.file.manager/include/Cleanup.php &> /dev/null',
 '40 3 * * * /usr/local/sbin/mover |& logger -t move',
 "0 1 * * * /usr/bin/php '/usr/local/emhttp/plugins/zfs.master.ui/scripts/zfsm-protection.php' 'policy' 'a1' >/dev/null 2>&1",
 '',
].join('\n');

test('ordinary Unraid schedules, ZFS Director among them, do not block Enable',async()=>{
 assert.deepEqual(await inspect({'/etc/cron.d/root':unraid}),{plugin:false,blockers:[],code:null,message:null,enabled:true});
});

test('a live Snapshots schedule in cron.d is recognised without the plugin file',async()=>{
 const line='0 1 * * * /usr/local/emhttp/plugins/snapshots/include/snapping.php "/mnt/cache/home" > /dev/null 2>&1 \n';
 const out=await inspect({'/etc/cron.d/root':unraid+line});
 assert.deepEqual(out.blockers,['/etc/cron.d/root']);assert.equal(out.code,'SNAPSHOTS_PLUGIN_ACTIVE');assert.equal(out.enabled,false);
});

test('a btrbk include directive still blocks Enable',async()=>{
 const out=await inspect({'/etc/btrbk/btrbk.conf':'timestamp_format long\n  include /etc/btrbk/conf.d/*.conf\n'});
 assert.deepEqual(out.blockers,['/etc/btrbk/btrbk.conf']);assert.equal(out.code,'EXTERNAL_OWNER');
});

test('a Snapshots schedule that cannot be read still names the plugin',async()=>{
 // A directory where a file is expected takes the same path as a symlink or an unreadable file.
 const out=await inspect({...plg,[dir+'/home.cron/inside']:''});
 assert.deepEqual(out.blockers,[dir+'/home.cron']);assert.equal(out.code,'SNAPSHOTS_PLUGIN_ACTIVE');
});

test('only files that name a snapshot tool block Enable',async()=>{
 const parsed=await scenario(`
  $lines=json_decode(base64_decode('${Buffer.from(JSON.stringify([
   'include /etc/x.conf','0 1 * * * cd /x && source env',
   'btrfs subvolume snapshot -r /a /b','0 2 * * * btrbk run','0 1 * * * /usr/bin/btrfs send /a',
   '*/10 * * * * /usr/local/emhttp/plugins/a/include/x.php &> /dev/null','0 1 * * * /etc/source.d/run',
  ])).toString('base64')}'),true);
  return array_map(static fn($l)=>btrdExternalParse('/etc/cron.d/x',$l."\n")['status'],$lines);`,{});
 assert.deepEqual(parsed,['unchecked','unchecked','active','active','active','inactive','inactive']);
});
