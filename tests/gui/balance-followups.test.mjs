import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const unraidStockCss=readFileSync(new URL('./unraid-stock.css',import.meta.url),'utf8');

const tokensCss=readFileSync(new URL('../../src/frontend/tokens.css',import.meta.url),'utf8');
const componentsCss=readFileSync(new URL('../../src/frontend/components.css',import.meta.url),'utf8');
const workspaceCss=readFileSync(new URL('../../src/frontend/BTRDWorkspace.css',import.meta.url),'utf8');
const workspaceJs=readFileSync(new URL('../../src/frontend/BTRDWorkspace.js',import.meta.url),'utf8');

const uuidRe=/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i;
const tokenRe=/L21udC|L3N1Yg|path_token|mount_identity|"fsid"/;

function baseCaps(enabled=true){
  const cap=(on,reason='')=>({available:on,reason:on?'':reason});
  return{
    inventory:cap(true),
    'scrub-start':cap(true),
    'scrub-resume':cap(true),
    'scrub-cancel':cap(false,'Kernel cancellation is filesystem-wide'),
    'balance-status':cap(enabled,'Native capability unavailable'),
    'balance-start':cap(enabled,'Native capability unavailable'),
    'balance-pause':cap(enabled,'Native capability unavailable'),
    'balance-resume':cap(enabled,'Native capability unavailable'),
    'balance-cancel':cap(enabled,'Native capability unavailable'),
  };
}

function makeFs(id,mountpoint,{ro=false,checked=true,balance=null,scrubActive=false,extScrubActive=false,replaceActive=false,matrixAvailable=true}={}){
  const fsid=`${id.repeat(8)}-${id.repeat(4)}-${id.repeat(4)}-${id.repeat(4)}-${id.repeat(12)}`;
  const rootToken=Buffer.from(mountpoint).toString('base64url');
  const rootRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:{root_token:rootToken,mount_id:'30'}};
  const diag=checked?{
    schema:1,
    fsid,
    readonly:ro,
    complete:true,
    health:ro||scrubActive||extScrubActive||replaceActive||(balance&&balance.active)?'warning':'healthy',
    warnings:ro?['Filesystem mounted read only']:[],
    spaces:[{flags:'1',kind:'Data',profile:'RAID1',total_bytes:'536870912000',used_bytes:'152471339008',pressure:false}],
    devices:[{devid:'1',path:'/dev/sdb1',missing:false,total_bytes:'536870912000',used_bytes:'152471339008',errors:['0','0','0','0','0'],state:'online',health:'ok',rotation:'ssd'}],
    maintenance:{
      balance:{known:balance?balance.known:true,active:balance?balance.active:false,running:balance?balance.running:false,paused:balance?balance.paused:false,pause_requested:balance?Boolean(balance.pause_requested):false,cancel_requested:balance?balance.cancel_requested:false,expected:balance?balance.expected:'0',considered:balance?balance.considered:'0',completed:balance?balance.completed:'0'},
      scrub:{known:true,active:extScrubActive},
      replace:{known:true,active:replaceActive,state:'0'},
    },
    scrub:{known:true,kernel_active:scrubActive,finished:!scrubActive,cancelled:false,text:''},
    balance:balance||{known:true,active:false,running:false,paused:false,pause_requested:false,cancel_requested:false,expected:'0',considered:'0',completed:'0',owned_by_director:false,owner_job_id:null,schedule_warning:null},
    platform:{kernel:'6.12.0',btrfs_progs:'btrfs-progs v6.11',known:true},
    capability_matrix:{balance:{available:matrixAvailable,requires:{capabilities:['balance-start','balance-status'],kernel:'4.0',btrfs_progs:'4.0'},reason:matrixAvailable?'':'Kernel 4.0+ required'}},
  }:null;
  return{fsid,mountpoint,aliases:[mountpoint],device:'0:40',media:'ssd',ro,checked,checked_at:checked?1766690000:null,root_ref:rootRef,subvolumes:[],complete:checked,diagnostics:diag};
}

function makeSixStateInventory(){
  return{
    schema:1,
    timestamp:1766690000,
    checked_at:1766690000,
    refresh:{hdd:0,ssd:30},
    complete:true,
    mutable:true,
    server_timezone:'UTC',
    capabilities:baseCaps(true),
    filesystems:[
      makeFs('1','/mnt/disk1'), // Idle
      makeFs('2','/mnt/disk2',{balance:{known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'12',considered:'4',completed:'3',owned_by_director:true,owner_job_id:'job-run',filters:{dusage:15,musage:null,limit:10,full_balance:false}}}), // Running (Director)
      makeFs('3','/mnt/disk3',{balance:{known:true,active:true,running:false,paused:true,cancel_requested:false,expected:'12',considered:'4',completed:'3',owned_by_director:true,owner_job_id:'job-pause',filters:{dusage:15,musage:null,limit:10,full_balance:false}}}), // Paused (Director)
      makeFs('4','/mnt/disk4',{balance:{known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'8',considered:'2',completed:'1',owned_by_director:false,owner_job_id:null}}), // External active
      makeFs('5','/mnt/disk5',{ro:true}), // Read-only (Blocked)
      makeFs('6','/mnt/disk6',{checked:false}), // Unchecked (Unknown)
    ],
  };
}

const wait=async(ms=30)=>new Promise(r=>setTimeout(r,ms));

async function bootApp(inventory,extraOverview={},hooks={},options={}){
  const dom=new JSDOM(`<!doctype html><html><body data-theme="black"><div id="btrfs-director" data-palette="black" data-csrf="csrf-test"></div></body></html>`,{url:'http://localhost/Main/BTRFSDirector',runScripts:'outside-only'});
  const {window}=dom;
  const calls=[];
  const reviews=[];
  const executes=[];
  const api=async(action,payload={})=>{
    calls.push({action,payload});
    if(hooks.onApi){const custom=await hooks.onApi(action,payload);if(custom!==undefined)return custom;}
    if(action==='inventory'||action==='refresh')return inventory;
    if(action==='overview')return{schema:1,cached:true,filesystems:[],issues:[],maintenance_history:[],maintenance_schedules:{complete:true,schedules:[{owner:'Unraid',section:'balance_disk1',type:'balance',pool:'disk1',active:true,mode:2,schedule:{}}]},...extraOverview};
    if(action==='jobs')return[];
    if(action==='definitions')return[];
    if(action==='preferences')return{refresh_hdd:0,refresh_ssd:30};
    if(action==='balance_status'){
      const fs=inventory.filesystems.find(f=>f.root_ref.fsid===payload.ref.fsid);
      return fs?.diagnostics?.balance||{known:false,active:null};
    }
    if(action==='review'){
      reviews.push(payload);
      return{action:payload.action,token:'signed-tok-1',scope:{objects:[payload.ref]},summary:{action:payload.action.replace('balance-',''),mountpoint:inventory.filesystems.find(f=>f.root_ref.fsid===payload.ref.fsid)?.mountpoint||'/mnt/disk1',filters:payload.balance,filter_summary:payload.balance?.full_balance?{data:'Full balance (unfiltered)',metadata:'Full balance (unfiltered)'}:{data:`usage=${payload.balance?.dusage??15},limit=${payload.balance?.limit??10}`,metadata:'Not modified'},ownership:'Tracked by Director (allows Pause / Resume / Cancel)',schedule_warning:'Unraid already has an active balance schedule for this pool. Avoid overlapping runs.'}};
    }
    if(action==='execute'){
      executes.push(payload);
      return{job:{id:'bal-job-1',state:'queued',type:payload.action}};
    }
    return{};
  };
  window.eval(workspaceJs);
  const app=window.btrdCreateWorkspace({root:window.document.getElementById('btrfs-director'),api,theme:'black',...options});
  await app.refresh();
  await wait(40);
  const subBtn=[...window.document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Subvolumes');
  assert.ok(subBtn,'Subvolumes nav button present');
  subBtn.click();
  await wait(60);
  const maintBtn=[...window.document.querySelectorAll('button')].find(b=>b.textContent.trim().includes('Filesystem & scrub'));
  assert.ok(maintBtn,'Filesystem & scrub button present');
  maintBtn.click();
  await wait(60);
  return{dom,window,calls,reviews,executes,app};
}

const card=(window,mount)=>[...window.document.querySelectorAll('section.btrd-card')].find(c=>c.querySelector('h3')?.textContent.trim()===mount);
const pill=node=>node.querySelector('.btrd-balance-subhead .btrd-device-pill')?.textContent;
const button=(node,label)=>[...node.querySelectorAll('button')].find(b=>b.textContent.trim()===label);

test('a stored "Running" balance with no job left is asked once and shows the kernel state (cancelled from Jobs)',async()=>{
  const inv=makeSixStateInventory(),target=inv.filesystems[1];
  const {dom,window,calls}=await bootApp(inv,{},{
    onApi:async(action,payload)=>{
      if(action==='jobs')return{active:[],running:0,jobs:[],total:0};
      if(action==='balance_status'&&payload.ref.fsid===target.fsid)return{known:true,active:false,running:false,paused:false,cancel_requested:false,expected:'0',considered:'0',completed:'0',owned_by_director:false,owner_job_id:null};
      return undefined;
    },
  },{jobsPoll:20});
  try{
    await wait(200);
    const running=card(window,'/mnt/disk2');
    assert.equal(pill(running),'Idle');
    assert.equal(button(running,'Balance cancel').disabled,true);
    assert.equal(calls.filter(c=>c.action==='balance_status'&&c.payload.ref.fsid===target.fsid).length,1,'asked once, then left alone');
    assert.equal(pill(card(window,'/mnt/disk3')),'Paused','a balance the kernel still carries keeps its state');
    assert.equal(calls.some(c=>c.action==='balance_status'&&c.payload.ref.fsid===inv.filesystems[0].fsid),false,'an idle stored result asks nothing');
  }finally{dom.window.close();}
});

test('the balance Review says that a confirmation is required',async()=>{
  const {dom,window}=await bootApp(makeSixStateInventory());
  try{
    button(card(window,'/mnt/disk3'),'Balance resume').click();
    await wait(60);
    const dialog=window.document.querySelector('[role="dialog"]');
    button(dialog,'Review').click();
    await wait(60);
    const badge=node=>[...node.querySelectorAll('.btrd-device-pill')].find(n=>n.textContent==='Confirmation required')?.getAttribute('data-severity');
    assert.equal(badge(dialog),'warning','resume');
    button(dialog,'Close').click();
    await wait(30);
    button(card(window,'/mnt/disk1'),'Balance start…').click();
    await wait(40);
    const start=window.document.querySelector('[role="dialog"]');
    assert.equal(badge(start),undefined,'the form is not a confirmation yet');
    button(start,'Review balance').click();
    await wait(60);
    assert.equal(badge(start),'warning','start');
  }finally{dom.window.close();}
});
