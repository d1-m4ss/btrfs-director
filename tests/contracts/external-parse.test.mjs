import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// design notes
const script='/boot/config/plugins/user.scripts/scripts/job/script',cron='/etc/cron.d/x',config='/etc/btrbk/btrbk.conf';
// One PHP runtime answers for the whole table: [text, path] -> status.
const statuses=async lines=>scenario(`
 $rows=json_decode(base64_decode('${Buffer.from(JSON.stringify(lines)).toString('base64')}'),true);
 return array_map(static fn($row)=>btrdExternalParse($row[1],$row[0]."\\n")['status'],$rows);`,{});
async function expect(status,lines,path=script){
 const got=await statuses(lines.map(line=>[line,path]));
 assert.deepEqual(lines.map((line,i)=>[line,got[i]]),lines.map(line=>[line,status]));
}

test('a snapshot tool that changes snapshots blocks however the shell is written',async()=>{
 await expect('active',[
  'btrbk run','/usr/bin/btrbk -c /x run','snapper create','timeshift --create','CMD=snapper\n$CMD create',
  '/mnt/user/appdata/scripts/btrbk.sh','bash /mnt/user/appdata/scripts/btrbk-daily.sh run',
  'btrfs subvolume snapshot -r /a /b','btrfs -q subvolume snapshot /a /b','btrfs -q subvolume delete /x','btrfs -q send /a','btrfs sub snap /a /b','btrfs sub del /x',
  '/usr/sbin/btrfs subvolume delete /x','btrfs --format json subvolume delete /x','btrfs -v receive /x','btrfs subvolume \\\n  snapshot /a /b','"/sbin/btrfs" subvolume delete "$x"',
  "ssh host 'btrfs receive /mnt/x'","trap 'btrbk run' EXIT",'bash -c "btrfs subvolume snapshot /a /b"','d=$(date)\nbtrfs subvolume snapshot /a "/b/$d"',
 ]);
 await expect('active',['0 1 * * * /usr/bin/btrfs send /a','0 2 * * * btrbk run'],cron);
 await expect('active',['volume /mnt/data\n  subvolume home','target /mnt/backup'],config);
});

test('a snapshot command built while the script runs blocks',async()=>{
 await expect('unknown',[
  'btrfs $X /a','btrfs "$(cat /x)" /a','btrfs `cat /x` /a','btrfs -q $X /a','btrfs subvolume "$X" /a','btrfs subvolume $(cat x) /a',
  'B=/sbin/btrfs; $B subvolume snapshot /a /b','B="/usr/sbin/btrfs"\n"$B" sub del /x','B=btrfs\n${B} send /a','B=$(which btrfs)\n$B -q subvolume delete /x','B=/sbin/btrfs\n"$B" "$@"',
  'B="${BTRFS_BIN:-/sbin/btrfs}"\n$B subvolume snapshot /a /b','B=${BTRFS:-btrfs}\n$B send /a','cmd=(btrfs -q)\n"${cmd[@]}" subvolume snapshot /a /b',
 ]);
});

test('an included btrbk configuration blocks',async()=>{
 await expect('unknown',['include /etc/btrbk/conf.d/*.conf','timestamp_format long\n  include /x.conf\nvolume /mnt/data'],config);
});

test('reading and maintenance commands do not block, also next to a substitution',async()=>{
 await expect('inactive',[
  'btrfs filesystem usage /x','btrfs filesystem show','btrfs scrub start -B /mnt/cache','btrfs balance start -dusage=50 /x','btrfs device stats /x',
  'btrfs subvolume list /x','btrfs sub show /x','btrfs subvolume set-default 5 /x','d=$(date)\nbtrfs scrub status /x','btrfs filesystem usage "$(pwd)"',
  'btrfs subvolume list "$dir"','rsync -a /mnt/btrfs-backup/ "/mnt/user/$(date +%F)/"','mount -t btrfs $dev /mnt/x','FS=btrfs\nmount -t $FS $dev /mnt/x',
  'B=/sbin/btrfs\n$B scrub start /x','B=/sbin/btrfs\n$B subvolume list /x',
  'ls /mnt/btrbk-backups/','du -sh /mnt/x/btrbk-backups','B="${BTRFS_BIN:-/sbin/btrfs}"\n$B scrub start /x','cmd=(btrfs -q)\n"${cmd[@]}" filesystem show',
 ]);
});

test('a file that runs other files is listed and does not block',async()=>{
 await expect('unchecked',[
  'include /etc/x.conf','source /x','. /x','  . ./env','cd /x && source env','eval "$c"',"bash -lc '. /x'",'if [ -f e ]; then . ./e; fi',
  'btrfs scrub status /x\nsource /etc/env',
 ]);
});

test('paths, variables, substitutions and ordinary User Scripts are not listed',async()=>{
 await expect('inactive',[
  '/usr/local/emhttp/plugins/a/include/x.php','/etc/source.d/run','run --include=a --exclude b','source=/mnt/x','cp "$source" "${source}.bak"',
  'find . -name x','cp x/. y','tar -czf a.tgz -C /x .','d=$(date +%F)','echo "Backup $(date)"','$(which rsync) -a a b',
  `#!/bin/bash
# Nightly backup, not btrbk
source_dir="/mnt/user/appdata"
day=$(date +%F)
rsync -a --delete --exclude 'cache/' "$source_dir/" "/mnt/user/backup/$day/"`,
  `#!/bin/bash
for c in $(docker ps -a --format '{{.Names}}'); do docker pull "$(docker inspect -f '{{.Config.Image}}' "$c")"; done`,
 ]);
 await expect('inactive',['* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php &> /dev/null\n0 3 * * * /usr/local/bin/backup "$(date)"'],cron);
});

test('a megabyte of hostile text is judged in under a second without JIT',async()=>{
 const out=await scenario(`ini_set('pcre.jit','0');
  $rows=[];foreach(['a=','a/','btrfs ','btrfs -q ','B=btrfs ',"btrfs\\t",'; . ','(',' ','$','x=$(which ','source_','. ','"'] as $unit){
   $text=substr(str_repeat($unit,intdiv(1048576,strlen($unit))+1),0,1048576);$at=microtime(true);$status=btrdExternalParse('${script}',$text)['status'];$rows[]=[$unit,$status,round(microtime(true)-$at,3)];
  }
  $at=microtime(true);$status=btrdExternalParse('${script}','btrfs'.str_repeat(' ',1048000).'x')['status'];$rows[]=['spaces',$status,round(microtime(true)-$at,3)];
  return $rows;`,{});
 for(const[unit,status,seconds]of out)assert.ok(seconds<1,JSON.stringify([unit,status,seconds]));
});

test('a pattern that PCRE cannot finish makes the file unknown',async()=>{
 const status=await scenario(`ini_set('pcre.jit','0');ini_set('pcre.backtrack_limit','1');ini_set('pcre.recursion_limit','1');
  return btrdExternalParse('${script}',str_repeat("echo hello world ",50)."\\n")['status'];`,{});
 assert.equal(status,'unknown');
});

const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'test'};
const definition={id:'p1',name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'hourly',timezone:'UTC'},retention:{daily:7},targets:[]};
const enable=files=>scenario(`
 btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));$review=btrdDefinitionReview($ctx,['id'=>'p1','revision'=>1,'action'=>'enable']);
 try{return ['ok',btrdDefinitionControl($ctx,['id'=>'p1','revision'=>1,'action'=>'enable','token'=>$review['token']])['enabled']];}catch(BTRDException $e){return [$e->errorCode,$e->getMessage()];}`,
 {now:100000,files,settings:{paths:{state:'/state'},auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}}});
const jobs=count=>Object.fromEntries(Array.from({length:count},(_,i)=>['/etc/cron.d/job'+(i+1),'0 1 * * * root btrbk run secret-'+i+'\n']));
const text=list=>'An outside schedule or script may manage the same snapshots: '+list+'. Turn it off or move its snapshot commands out, then enable this job again. Details: External sources below.';

test('the refusal names the files to fix and never their content',async()=>{
 assert.deepEqual(await enable(jobs(1)),['EXTERNAL_OWNER',text('/etc/cron.d/job1')]);
 assert.deepEqual(await enable(jobs(5)),['EXTERNAL_OWNER',text('/etc/cron.d/job1, /etc/cron.d/job2, /etc/cron.d/job3 and 2 more')]);
});
test('a schedule that only runs other files does not refuse Enable',async()=>{
 assert.deepEqual(await enable({'/etc/cron.d/job1':'0 1 * * * root bash -c ". /boot/config/env; rsync a b"\n'}),['ok',true]);
});
