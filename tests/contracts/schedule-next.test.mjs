import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';
const epoch=value=>Date.parse(value)/1000;
const definition=timing=>({schema:1,id:'p1',revision:1,created_at:0,enabled:true,timing:{timezone:'UTC',...timing}});
test('next calendar run skips missing month days and non-leap years without normalization',async()=>{
 const monthly=await call('btrdScheduleNext',[definition({frequency:'monthly',day:31,hour:3}),epoch('2026-04-01T00:00Z')]);
 assert.deepEqual(monthly,{scheduled_at:epoch('2026-05-31T03:00Z'),timezone:'UTC',key:'UTC:2026-05:monthly'});
 const leap=await call('btrdScheduleNext',[definition({frequency:'yearly',month:2,day:29,hour:3}),epoch('2027-01-01T00:00Z')]);
 assert.deepEqual(leap,{scheduled_at:epoch('2028-02-29T03:00Z'),timezone:'UTC',key:'UTC:2028:yearly'});
 assert.equal(await call('btrdScheduleNext',[definition({frequency:'yearly',month:4,day:31}),epoch('2027-01-01T00:00Z')]),null);
});
test('next weekly daily hourly and frequent slots are actual upcoming aligned instants',async()=>{
 const cases=[
  [{frequency:'weekly',weekday:1,hour:3},'2026-10-22T09:00Z','2026-10-26T03:00Z','UTC:2026-44:weekly'],
  [{frequency:'daily',hour:3,minute:15},'2026-10-22T09:00Z','2026-10-23T03:15Z','UTC:2026-10-23:daily'],
  [{frequency:'hourly',minute:15},'2026-10-22T09:16Z','2026-10-22T10:15Z','UTC:2026-10-22:10:hourly'],
  [{frequency:'frequent',interval:17},'2026-10-22T09:17:01Z','2026-10-22T09:34Z','UTC:2026-10-22:09:34:frequent'],
 ];
 for(const [timing,now,next,key]of cases)assert.deepEqual(await call('btrdScheduleNext',[definition(timing),epoch(now)]),{scheduled_at:epoch(next),timezone:'UTC',key});
});
test('next spring-gap slot matches the one actual catch-up key and then advances a day',async()=>{
 const d=definition({timezone:'Europe/Athens',frequency:'daily',hour:3});
 const next=await call('btrdScheduleNext',[d,epoch('2026-03-29T00:30Z')]);assert.equal(next.scheduled_at,epoch('2026-03-29T01:00Z'));
 const due=await call('btrdScheduleDue',[d,epoch('2026-03-29T01:15Z')]);assert.equal(due.slots.length,1);assert.equal(due.slots[0].key,next.key);
 const after=await call('btrdScheduleNext',[{...d,seen_slots:[next.key],last_run:next.scheduled_at},epoch('2026-03-29T01:15Z')]);assert.equal(after.scheduled_at,epoch('2026-03-30T00:00Z'));
});
test('fall-back next run skips the repeated local hour already recorded by the scheduler',async()=>{
 const d={...definition({timezone:'Europe/Athens',frequency:'hourly',minute:0}),last_run:epoch('2026-10-25T00:00Z'),seen_slots:['Europe/Athens:2026-10-25:03:hourly']};
 const next=await call('btrdScheduleNext',[d,epoch('2026-10-25T00:15Z')]);assert.equal(next.scheduled_at,epoch('2026-10-25T02:00Z'));assert.equal(next.key,'Europe/Athens:2026-10-25:04:hourly');
});
test('next run respects future creation exact current slots last-run and clock rollback',async()=>{
 const d=definition({frequency:'hourly',minute:15});const now=epoch('2026-10-22T09:15Z');
 assert.equal((await call('btrdScheduleNext',[d,now])).scheduled_at,now);
 assert.equal((await call('btrdScheduleNext',[{...d,last_run:now},now])).scheduled_at,now+3600);
 assert.equal((await call('btrdScheduleNext',[{...d,enabled:false,created_at:epoch('2026-10-22T12:30Z')},now])).scheduled_at,epoch('2026-10-22T13:15Z'));
 assert.equal(await call('btrdScheduleNext',[{...d,last_run:now+1},now]),null);
});
test('authenticated definitions derive next-run from cursor without state writes and isolate legacy errors',async()=>{
 const now=epoch('2026-04-10T02:00Z');
 const data={hourly:definition({frequency:'hourly',minute:15}),calendar:definition({frequency:'monthly',day:31,hour:3}),disabled:{...definition({frequency:'daily',hour:3}),enabled:false},legacy:definition({frequency:'daily',timezone:'GMT'}),rollback:definition({frequency:'daily',hour:3})};
 const encoded=Buffer.from(JSON.stringify(data)).toString('base64');
 const result=await scenario(`$values=json_decode(base64_decode('${encoded}'),true);foreach($values as$id=>$d)btrdStateCas($ctx,'definitions',$id,0,$d);btrdStateCas($ctx,'schedule','hourly',0,['schema'=>1,'definition_revision'=>99,'seen_slots'=>['UTC:2026-04-10:02:hourly'],'last_run'=>${now-3600}]);btrdStateCas($ctx,'schedule','rollback',0,['schema'=>1,'seen_slots'=>[],'last_run'=>${now+3600}]);$before=btrdStateList($ctx,'definitions');$cursor=btrdStateList($ctx,'schedule');$rows=btrdHttpRead('definitions',[],$ctx);return['rows'=>array_column($rows,null,'id'),'unchanged'=>$before===btrdStateList($ctx,'definitions')&&$cursor===btrdStateList($ctx,'schedule'),'jobs'=>btrdStateList($ctx,'jobs')];`,{now,settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'next-run'}}});
 assert.equal(result.rows.hourly.next_run.scheduled_at,epoch('2026-04-10T03:15Z'));assert.equal(result.rows.hourly.schedule_reason,null);
 assert.equal(result.rows.calendar.next_run.scheduled_at,epoch('2026-05-31T03:00Z'));assert.equal(result.rows.calendar.schedule_reason,'CALENDAR_DATE_SKIPPED');
 assert.equal(result.rows.disabled.next_run.scheduled_at,epoch('2026-04-10T03:00Z'));assert.equal(result.rows.disabled.schedule_reason,'DISABLED');
 assert.equal(result.rows.legacy.next_run,null);assert.equal(result.rows.legacy.schedule_reason,'INVALID_TIMING');
 assert.equal(result.rows.rollback.next_run,null);assert.equal(result.rows.rollback.schedule_reason,'CLOCK_ROLLBACK');assert.equal(result.unchanged,true);assert.deepEqual(result.jobs,[]);
 await assert.rejects(call('btrdHttpRead',['definitions',{},{$ctx:true}]),{code:'AUTH_REQUIRED'});
});
test('pure next-run calculation does not depend on host TZif availability but definitions read does',async()=>{
 const d=definition({frequency:'daily',timezone:'Europe/Athens',hour:3});const encoded=Buffer.from(JSON.stringify(d)).toString('base64');
 const result=await scenario(`$d=json_decode(base64_decode('${encoded}'),true);btrdStateCas($ctx,'definitions','p1',0,$d);unlink('/usr/share/zoneinfo/Europe/Athens');$pure=btrdScheduleNext($d,${epoch('2026-04-10T02:00Z')});return['pure'=>$pure,'row'=>btrdHttpRead('definitions',[],$ctx)[0]];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'next-run'}}});
 assert.ok(result.pure.scheduled_at);assert.equal(result.row.next_run,null);assert.equal(result.row.schedule_reason,'TIMEZONE_UNAVAILABLE');
});
test('next calendar slot in a repeated local hour is the first real instant the scheduler fires',async()=>{
 const cases=[
  [{timezone:'Europe/Athens',frequency:'daily',hour:3},'2026-10-24T12:00Z','2026-10-25T00:00Z','Europe/Athens:2026-10-25:daily'],
  [{timezone:'America/New_York',frequency:'daily',hour:1,minute:30},'2026-10-31T12:00Z','2026-11-01T05:30Z','America/New_York:2026-11-01:daily'],
  [{timezone:'Europe/Athens',frequency:'weekly',weekday:7,hour:3},'2026-10-19T00:00Z','2026-10-25T00:00Z','Europe/Athens:2026-43:weekly'],
  [{timezone:'Europe/Athens',frequency:'monthly',day:25,hour:3},'2026-10-01T00:00Z','2026-10-25T00:00Z','Europe/Athens:2026-10:monthly'],
  [{timezone:'Europe/Athens',frequency:'yearly',month:10,day:25,hour:3},'2026-01-01T00:00Z','2026-10-25T00:00Z','Europe/Athens:2026:yearly'],
 ];
 for(const [timing,now,first,key]of cases){
  const d={...definition(timing),created_at:epoch(now)};
  const next=await call('btrdScheduleNext',[d,epoch(now)]);assert.deepEqual(next,{scheduled_at:epoch(first),timezone:timing.timezone,key},JSON.stringify(timing));
  // The scheduler polls each minute: the first polled instant of the slot must fire exactly the predicted key, and nothing fires before it.
  const before=await call('btrdScheduleDue',[d,epoch(first)-60]);assert.deepEqual(before.slots,[],JSON.stringify(timing));
  const due=await call('btrdScheduleDue',[d,epoch(first)]);assert.equal(due.slots.length,1,JSON.stringify(timing));assert.equal(due.slots[0].key,key);assert.equal(due.slots[0].scheduled_at,epoch(first));
 }
 // Once the first occurrence ran, the repeated wall time does not schedule again and the next slot is the following period.
 const ran={...definition({timezone:'Europe/Athens',frequency:'daily',hour:3}),created_at:epoch('2026-10-24T00:00Z'),last_run:epoch('2026-10-25T00:00Z'),seen_slots:['Europe/Athens:2026-10-25:daily']};
 assert.equal((await call('btrdScheduleNext',[ran,epoch('2026-10-25T00:30Z')])).scheduled_at,epoch('2026-10-26T01:00Z'));
});
