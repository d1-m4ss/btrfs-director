// R-02: after a gap the newest N snapshots of every period stay. btrbk's own schedule (run by perl) is the oracle
// for the period boundaries and for the choice inside a period.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {call,scenario} from '../php-runtime.mjs';

const vendor=readFileSync('src/vendor/btrbk/btrbk','utf8');
assert.ok(vendor.includes('\nMAIN:\n'),'vendored btrbk has its MAIN block');
const driver=vendor.slice(0,vendor.indexOf('\nMAIN:\n'))+`
use JSON::PP ();
my $in = JSON::PP->new->decode(do { local $/; <STDIN> });
my @out;
foreach my $run (@$in) {
  @tm_now = localtime($run->{now});
  my @s = map { { value => $_->[0], btrbk_date => [ $_->[1], 0, 1 ] } } @{$run->{snaps}};
  my ($keep, $delete) = schedule(schedule => \\@s, preserve => { dow => 'sunday', hod => 0, %{$run->{preserve}} });
  push @out, { keep => $keep, delete => $delete };
}
print JSON::PP->new->encode(\\@out);
`;
function btrbk(zone,runs,script=driver){
 const directory=mkdtempSync(join(tmpdir(),'agent-btrbk-'));
 try{
  writeFileSync(join(directory,'schedule.pl'),script);
  return JSON.parse(execFileSync('perl',[join(directory,'schedule.pl')],{input:JSON.stringify(runs),env:{PATH:process.env.PATH,TZ:zone},maxBuffer:64<<20,timeout:60000}).toString());
 }finally{rmSync(directory,{recursive:true,force:true});}
}
/** Many PHP calls in one interpreter. */
async function php(body,input){
 const encoded=Buffer.from(JSON.stringify(input)).toString('base64');
 return scenario(`$input=json_decode(base64_decode('${encoded}'),true);${body}`);
}
const floors=cases=>php(`return array_map(static fn($c)=>btrdRetentionFloor($c['records'],btrdRetentionSettings($c['settings']),$c['now'],$c['timing']),$input);`,cases);
const decides=cases=>php(`return array_map(static fn($c)=>btrdRetentionDecide($c['records'],$c['settings'],['targets'=>[['reachable'=>true]]],$c['candidates'],$c['now'],[],$c['timing']),$input);`,cases);
const record=(uuid,at,extra={})=>({uuid,owner:'managed',created_at:at,...extra});
const utc=text=>Date.parse(text+'Z')/1000;
const MINUTE=60,HOUR=3600,DAY=86400;
const PERIODS={hourly:'h',daily:'d',weekly:'w',monthly:'m',yearly:'y'};
const zones=['UTC','Europe/Athens','Asia/Kathmandu','America/Santiago','Australia/Lord_Howe'];
const random=seed=>()=>(seed=(seed*48271)%2147483647)/2147483647;
/** Every clock change of the zone in the range, found by the offset. */
function transitions(zone,from,to){
 const format=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'});
 const offset=t=>format.formatToParts(new Date(t*1000)).find(part=>part.type==='timeZoneName').value;
 const found=[];
 for(let t=from;t<to;t+=DAY){
  if(offset(t)===offset(t+DAY))continue;
  let low=t,high=t+DAY;while(high-low>MINUTE){const middle=Math.floor((low+high)/2);if(offset(middle)===offset(low))low=middle;else high=middle;}
  found.push(high);
 }
 return found;
}

test('the period boundaries and the choice inside a period are btrbk\'s own, clock changes and irregular times included',async()=>{
 const from=utc('2023-11-20T00:00:00'),to=utc('2026-02-10T00:00:00');
 for(const zone of zones){
  const next=random(zone.length*7919);const times=new Set();
  for(let t=from;t<to;t+=Math.floor(next()*3*DAY)+MINUTE)times.add(t);
  const changes=transitions(zone,from,to);
  if(!['UTC','Asia/Kathmandu'].includes(zone))assert.ok(changes.length>=4,zone+' has clock changes in the range');
  for(const change of changes)for(let t=change-3*HOUR;t<=change+3*HOUR;t+=17*MINUTE)times.add(t);
  // Around new year and around midnight of the first sundays.
  for(const day of ['2023-12-31','2024-01-07','2024-12-29','2025-01-05','2025-06-01','2025-12-31','2026-01-04'])for(let t=utc(day+'T00:00:00')-14*HOUR;t<utc(day+'T00:00:00')+14*HOUR;t+=47*MINUTE)times.add(t);
  const sorted=[...times].sort((a,b)=>a-b);const now=sorted.at(-1)+MINUTE;
  const snaps=sorted.map((t,i)=>['s'+i,t]);
  const oracle=btrbk(zone,Object.values(PERIODS).map(key=>({now,snaps,preserve:{[key]:'all'}})));
  const records=snaps.map(([id,t])=>record(id,t));const timing={frequency:'daily',timezone:zone};
  const cases=[];for(const period of Object.keys(PERIODS))for(const n of [100000,3])cases.push({records,settings:{[period]:n},now,timing});
  const out=await floors(cases);
  Object.keys(PERIODS).forEach((period,i)=>{
   assert.deepEqual(out[2*i].slice().sort(),oracle[i].keep.slice().sort(),zone+' '+period+': same snapshot of every period');
   const newest=oracle[i].keep.map(id=>Number(id.slice(1))).sort((a,b)=>a-b).slice(-3).map(n=>'s'+n);
   assert.deepEqual(out[2*i+1].slice().sort(),newest.sort(),zone+' '+period+': the newest three periods that have one');
  });
 }
});

// The policy run by run, as before the floor: what btrbk and the windows delete is gone for the next run.
const simulator=vendor.slice(0,vendor.indexOf('\nMAIN:\n'))+`
use JSON::PP ();
my $in = JSON::PP->new->decode(do { local $/; <STDIN> });
my %take = map { $_ => 1 } @{$in->{cuts}};
my (@alive, @out);
sub plan {
  my $now = shift;
  @tm_now = localtime($now);
  my @s = map { { value => $_->[0], btrbk_date => [ $_->[1], 0, 1 ] } } @alive;
  my (undef, $delete) = schedule(schedule => \\@s, preserve => { dow => 'sunday', hod => 0, %{$in->{preserve}} });
  my %gone = map { $_ => 1 } @$delete;
  return [ grep { $gone{$_->[0]} && $_->[1] != $alive[-1][1] && !($in->{recent} && $_->[1] >= $now - $in->{recent}) && !($in->{minimum} && $_->[1] >= $now - $in->{minimum}) } @alive ];
}
my $snaps = $in->{snaps};
foreach my $i (0 .. $#$snaps) {
  push @alive, $snaps->[$i];
  my $now = $snaps->[$i][1] + 30;
  my $delete = plan($now);
  if($take{$i}) {
    push @out, { now => $now, snaps => [ @alive ], delete => [ map { $_->[0] } @$delete ] };
  }
  my %gone = map { $_->[0] => 1 } @$delete;
  @alive = grep { !$gone{$_->[0]} } @alive;
  # A preview shortly before the next run.
  if($take{$i} && $i < $#$snaps && $snaps->[$i + 1][1] - 3600 > $now) {
    my $later = $snaps->[$i + 1][1] - 3600;
    push @out, { now => $later, snaps => [ @alive ], delete => [ map { $_->[0] } @{ plan($later) } ] };
  }
}
print JSON::PP->new->encode(\\@out);
`;
/** The times the scheduler's presets run at, in the zone's wall time. */
function presetRuns(zone,kind,from,to,next){
 const format=new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric'});
 const wall=t=>Object.fromEntries(format.formatToParts(new Date(t*1000)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));
 const at=(y,m,d,h)=>{const guess=Date.UTC(y,m-1,d,h)/1000;let t=guess;for(let i=0;i<2;i++){const w=wall(t);t+=guess-Date.UTC(w.year,w.month-1,w.day,w.hour,w.minute)/1000;}return t;};
 const times=[];
 if(kind==='frequent'||kind==='hourly'){const step=kind==='frequent'?15*MINUTE:HOUR;for(let t=from;t<to;t+=step)times.push(t);}
 else for(let civil=from-from%DAY;civil<to;civil+=DAY){
  const date=new Date(civil*1000);const [y,m,d]=[date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate()];
  if(kind==='daily'||(kind==='weekly'&&date.getUTCDay()===1)||(kind==='monthly'&&d===1)||(kind==='yearly'&&m===1&&d===1))times.push(at(y,m,d,3));
 }
 return times.map(t=>t+Math.floor(next()*4*MINUTE));
}
const SPANS={frequent:35*DAY,hourly:90*DAY,daily:1200*DAY,weekly:2000*DAY,monthly:3300*DAY,yearly:5500*DAY};
const TEMPLATES={
 balanced:{hourly:24,daily:7,weekly:4,monthly:12},
 archive:{daily:30,weekly:12,monthly:24,yearly:5},
 frequent:{hourly:48,daily:14,frequent_minutes:60,minimum_hours:24},
 'finer with a coarser one':{frequent_minutes:45,hourly:30,daily:10,monthly:6},
 'every period':{hourly:5,daily:3,weekly:2,monthly:3,yearly:2},
};
/** A template takes part with a schedule when one of its periods is at least as coarse as the schedule. */
const reaches=(settings,kind)=>Object.keys(PERIODS).slice(Math.max(0,['frequent','hourly','daily','weekly','monthly','yearly'].indexOf(kind)-1)).some(period=>settings[period]);

test('without a gap the floor changes nothing: the shipped templates and finer periods on every preset schedule',async()=>{
 for(const zone of ['UTC','Europe/Athens'])for(const kind of Object.keys(SPANS)){
  const next=random(kind.length*104729+zone.length);const end=utc('2026-11-05T01:05:00');
  const times=presetRuns(zone,kind,end-SPANS[kind],end,next);
  const stride=Math.max(1,Math.floor(times.length/40));
  // Every run of the sparse schedules; a sample of the dense ones, both clock changes included.
  const cuts=new Set(times.map((_,i)=>i).filter(i=>i%stride===0||i>=times.length-3));
  for(const change of transitions(zone,end-SPANS[kind],end)){const i=times.findIndex(t=>t>change);for(let k=i-1;k<=i+1;k++)if(k>=0&&k<times.length)cuts.add(k);}
  const cases=[],names=[];
  for(const [name,settings] of Object.entries(TEMPLATES)){
   if(!reaches(settings,kind))continue;
   const preserve=settings.minimum_hours?{min_q:'h',min_n:settings.minimum_hours}:{min_q:'latest'};
   for(const [period,key] of Object.entries(PERIODS))if(settings[period])preserve[key]=settings[period];
   const runs=btrbk(zone,{snaps:times.map((t,i)=>['s'+i,t]),cuts:[...cuts],preserve,recent:(settings.frequent_minutes??0)*MINUTE,minimum:(settings.minimum_hours??0)*HOUR},simulator);
   for(const run of runs){
    cases.push({records:run.snaps.map(([id,t])=>record(id,t)),settings:{minimum_hours:0,frequent_minutes:0,...settings},candidates:run.delete,now:run.now,timing:{frequency:kind,interval:15,day:1,month:1,weekday:1,hour:3,minute:0,timezone:zone}});
    names.push(zone+', '+kind+', '+name);
   }
  }
  const out=await decides(cases);
  cases.forEach((c,i)=>{
   const counted=Object.entries(out[i].reasons).filter(([,reason])=>reason==='count').map(([id])=>id);
   assert.deepEqual(counted,[],names[i]+' at '+new Date(c.now*1000).toISOString()+': no extra keep');
  });
  assert.ok(out.some(result=>result.delete.length>0),zone+', '+kind+' does delete something');
 }
});

test('a period finer than the schedule takes no part beside a coarser one, and counts when it is all there is',async()=>{
 const timing={frequency:'daily',timezone:'UTC'};
 const records=[];for(let n=0;n<30;n++)records.push(day(n));records.push(day(90));
 const candidates=records.slice(0,-1).map(r=>r.uuid);const now=day(90).created_at+10;
 const run=settings=>({records,settings,candidates,now,timing});
 const [mixed,alone,weekly,unknown]=await decides([run({hourly:24,daily:7}),run({hourly:24}),
  {records,settings:{daily:7},candidates,now,timing:{frequency:'weekly',timezone:'UTC'}},
  {records,settings:{hourly:24,daily:7},candidates,now,timing:{timezone:'UTC'}}]);
 const kept=result=>result.keep.length;
 assert.equal(kept(mixed),7,'the seven newest days, not 24');
 assert.equal(kept(alone),24,'nothing coarser: the hourly count protects the history');
 assert.equal(kept(weekly),7,'a daily period alone on a weekly schedule');
 assert.equal(kept(unknown),24,'a schedule that cannot be read keeps the more careful count');
});

const day=(n,extra={})=>record('d'+n,utc('2025-05-01T03:00:00')+n*DAY,extra);
test('after a gap the newest N snapshots of each enabled period stay, with the reason count',async()=>{
 const timing={frequency:'daily',timezone:'UTC'};
 // Seven dailies, ten days off, then the run's own new snapshot.
 const records=[0,1,2,3,4,5,6,17].map(n=>day(n));const candidates=records.slice(0,7).map(r=>r.uuid);
 // Daily 7 and weekly 4 before 40 days off.
 const long=[];for(let n=0;n<=20;n++)long.push(day(n));long.push(day(61));
 const out=await decides([
  {records,settings:{daily:7},candidates,now:day(17).created_at+10,timing},
  {records:long,settings:{daily:3,weekly:3},candidates:long.slice(0,-1).map(r=>r.uuid),now:day(61).created_at+10,timing},
 ]);
 assert.deepEqual(out[0].delete,['d0'],'seven days with a snapshot: today and the six before the gap');
 assert.deepEqual(out[0].reasons,{d1:'count',d2:'count',d3:'count',d4:'count',d5:'count',d6:'count',d17:'latest'});
 // d19 and d20 are the newest earlier days; d3 (May 4) and d10 (May 11) and d17 are sundays: weeks start there.
 assert.deepEqual(out[1].keep.slice().sort(),['d10','d17','d19','d20','d61']);
 assert.equal(out[1].reasons.d10,'count');
});

test('a month the schedule cannot fill takes a slot, a month a missed run should have filled does not',async()=>{
 // Monthly on the 1st: the run belongs to the month of the Sunday before it, so October 2024 gets none.
 const first=(y,m)=>record(y+'-'+m,utc(y+'-'+String(m).padStart(2,'0')+'-01T03:00:00'));
 const records=[];for(let m=1;m<=12;m++)records.push(first(2024,m));
 // Off from January to August 2025.
 records.push(first(2025,9));
 const timing={frequency:'monthly',day:1,timezone:'UTC'};
 const out=await floors([{records,settings:{monthly:8},now:records.at(-1).created_at+30,timing}]);
 // Back from 2025-9: the gap itself takes nothing, though it spans months no run can fill; the empty months
 // before it (of August and November 2024) each take one of the eight. 2024-10 shares September with 2024-9.
 assert.deepEqual(out[0].slice().sort(),['2024-11','2024-12','2024-7','2024-8','2024-9','2025-9']);
});

test('only the policy\'s own snapshots take a slot: foreign, future and names btrbk does not date take none',async()=>{
 const now=day(30).created_at;
 const records=[day(1),day(2),day(3),day(4,{owner:'unknown',created_at:null}),day(5,{named_at:null}),
  record('future',now+DAY),record('ahead',now-10,{named_at:now+2*DAY})];
 const out=await decides([{records,settings:{daily:2},candidates:['d1','d2','d3'],now,timing:{frequency:'daily',timezone:'UTC'}}]);
 assert.deepEqual(out[0].delete,['d1']);
 assert.equal(out[0].reasons.d2,'count');assert.equal(out[0].reasons.d3,'count');
});

test('the date in the name, not the transfer time, decides the slot',async()=>{
 const now=day(30).created_at;
 // Sent to a receiver long after they were taken, in reverse order.
 const records=[1,2,3].map((n,i)=>record('d'+n,now-i-1,{named_at:day(n).created_at}));
 const out=await floors([{records,settings:{daily:2},now,timing:{frequency:'daily',timezone:'UTC'}}]);
 assert.deepEqual(out[0].slice().sort(),['d2','d3']);
});

test('frequent minutes count as the snapshots the window holds at the schedule\'s own interval',async()=>{
 const start=utc('2025-05-01T00:00:00');const records=[0,1,2,3,4,5].map(n=>record('f'+n,start+n*15*MINUTE));records.push(record('new',start+3*DAY));
 const now=start+3*DAY+5;const candidates=records.map(r=>r.uuid);
 const out=await decides([
  {records,settings:{frequent_minutes:60},candidates,now,timing:{frequency:'frequent',interval:15,timezone:'UTC'}},
  {records,settings:{frequent_minutes:60},candidates,now,timing:{frequency:'daily',timezone:'UTC'}},
  {records,settings:{},candidates,now,timing:{frequency:'frequent',interval:15,timezone:'UTC'}},
 ]);
 assert.deepEqual(out[0].delete,['f0','f1','f2'],'the four newest stay, however old');
 assert.equal(out[0].reasons.f3,'count');assert.equal(out[0].reasons.new,'latest');
 assert.deepEqual(out[1].delete,records.slice(0,-1).map(r=>r.uuid),'a daily schedule puts no second snapshot into one hour');
 assert.deepEqual(out[2].delete,records.slice(0,-1).map(r=>r.uuid),'no period, no floor: unchanged');
});

test('the ownership record carries the date and sequence of the snapshot name, locally and at a receiver',async()=>{
 const token=name=>Buffer.from(name).toString('base64url');
 const names=['.btrfs-director/snapshots/p1/btrd_p1.20250102T030405+0200','targets/btrd_p1.20250102T030405-0330_2','.btrfs-director/snapshots/p1/by-hand'];
 const rows=await php(`$out=[];foreach($input as$i=>$token){$ref=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb'.$i,'subvol_id'=>(string)(300+$i),'path_token'=>$token,'mount_identity'=>'m'];$source=['path_token'=>'']+$ref;
  $owner=['managed'=>true,'definition_id'=>'p1','kind'=>'snapshot','source'=>$source,'created'=>5];
  $out[]=btrdRetentionOwned($ctx,['id'=>'p1','source'=>$source],['ref'=>$ref,'mode'=>'auto-prune'],[btrdObjectKey($ref)=>$owner]);}return$out;`,names.map(token));
 assert.deepEqual(rows.map(row=>[row.named_at,row.sequence]),[[Date.parse('2025-01-02T03:04:05+02:00')/1000,0],[Date.parse('2025-01-02T03:04:05-03:30')/1000,2],[null,0]]);
});
