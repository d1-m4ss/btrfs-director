import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';

const now=1000000;
const record=(uuid,age,extra={})=>({uuid,owner:'managed',created_at:age===null?null:now-age,...extra});
const settings={daily:7,minimum_hours:1,frequent_minutes:180};
const references={snapshots:['parent','held'],replication:['parent'],targets:[{reachable:true}]};

test('every kept snapshot names what keeps it, from the decision that keeps it',async()=>{
 const records=[record('new',10),record('protected',90000,{protected:true}),record('parent',90000),record('held',90000),record('manual',90000,{owner:'unknown',created_at:null}),
  record('future',-100),record('minimum',1800),record('recent',7200),record('daily',90000),record('other',90000),record('gone',90000)];
 const ids=records.map(row=>row.uuid);
 const out=await call('btrdRetentionDecide',[records,settings,references,['gone','parent'],now,{daily:'daily'}]);
 assert.deepEqual(out.delete,['gone']);
 assert.deepEqual(Object.keys(out.reasons).sort(),out.keep.slice().sort());
 assert.equal(out.keep.length,ids.length-1);
 assert.deepEqual(out.reasons,{new:'minimum',protected:'protected',parent:'replication',held:'in_use',manual:'foreign',future:'future',minimum:'minimum',recent:'recent',daily:'daily',other:'schedule'});
});

test('the newest snapshot says latest, and incomplete evidence says so for all',async()=>{
 const records=[record('old',90000),record('new',5000)];
 const out=await call('btrdRetentionDecide',[records,{},{targets:[{reachable:true}]},['old'],now]);
 assert.deepEqual(out.reasons,{new:'latest'});
 const blocked=await call('btrdRetentionDecide',[records,{},{unknown:true},['old'],now,{old:'daily'}]);
 assert.deepEqual(blocked.reasons,{old:'evidence',new:'evidence'});
});

const schedule=[
 'SNAPSHOT SCHEDULE','-----------------',
 'snapshot  -       /btrd/snapshots/p1/a  preserve yearly: first weekly of year 2025 (1 years ago, 4d after sunday 00:00)',
 'snapshot  -       /btrd/snapshots/p1/b  preserve daily: first of day, 1 days ago, 9h after 00:00',
 'snapshot  delete  /btrd/snapshots/p1/c  -',
 'snapshot  -       /btrd/snapshots/p1/d  preserve min: latest',
 'backup    -       /btrd/targets/t1/a    preserve min: 3 hours ago',
 'backup    -       /btrd/targets/t1/b    preserve forced: 4 hours in the future',
 'WARNING: something','','TRANSACTION LOG','-  -  -  -',
].join('\n');
const entry=(url,uuid)=>({url,ref:{uuid}});
const entries=[entry('/btrd/snapshots/p1/a','A'),entry('/btrd/snapshots/p1/b','B'),entry('/btrd/snapshots/p1/c','C'),entry('/btrd/snapshots/p1/d','D'),entry('/btrd/targets/t1/a','TA'),entry('/btrd/targets/t1/b','TB')];

test('the rule of each snapshot is read from btrbk\'s schedule; a schedule that differs from the plan gives none',async()=>{
 assert.deepEqual(await call('btrdRetentionRules',[schedule,entries,['C']]),{A:'yearly',B:'daily',D:'latest',TA:'minimum',TB:'future'});
 assert.deepEqual(await call('btrdRetentionRules',[schedule,entries,[]]),[]);
 assert.deepEqual(await call('btrdRetentionRules',[schedule,entries,['C','A']]),[]);
});
