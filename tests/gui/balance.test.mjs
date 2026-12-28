import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';

const unraidStockCss=readFileSync(new URL('./unraid-stock.css',import.meta.url),'utf8');
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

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
      return{action:payload.action,token:'signed-tok-1',scope:{objects:[payload.ref]},summary:{action:payload.action.replace('balance-',''),mountpoint:inventory.filesystems.find(f=>f.root_ref.fsid===payload.ref.fsid)?.mountpoint||'/mnt/disk1',filters:payload.balance,filter_summary:payload.balance?.full_balance?{data:'Full balance (unfiltered)',metadata:'Full balance (unfiltered)'}:{data:`usage=${payload.balance?.dusage??15},limit=${payload.balance?.limit??10}`,metadata:'Not modified'},ownership:'Tracked by Director (allows Pause / Resume / Cancel)',schedule_warning:'Unraid already has an active balance schedule for this pool. Avoid overlapping runs.',space_warning:'Only 0.3 GiB can still be allocated for new chunks.'}};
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

test('Maintenance Balance renders all 6 states with exact wording, guards, and zero raw identifiers',async()=>{
  const inv=makeSixStateInventory();
  const {dom,window}=await bootApp(inv);
  try{
    const cards=[...window.document.querySelectorAll('section.btrd-card')];
    const byMount=(m)=>cards.find(c=>c.querySelector('h3')?.textContent.trim()===m);
    const btn=(card,label)=>[...card.querySelectorAll('button')].find(b=>b.textContent.trim()===label);

    // 1. Idle
    const idle=byMount('/mnt/disk1');
    assert.ok(idle.textContent.includes('Idle'));
    assert.ok(idle.textContent.includes('No balance is running.'));
    assert.equal(btn(idle,'Balance status').disabled,false);
    assert.equal(btn(idle,'Balance start…').disabled,false);
    assert.equal(btn(idle,'Balance pause').disabled,true);
    assert.equal(btn(idle,'Balance resume').disabled,true);
    assert.equal(btn(idle,'Balance cancel').disabled,true);

    // 2. Running (Director)
    const running=byMount('/mnt/disk2');
    assert.ok(running.textContent.includes('Running'));
    assert.ok(running.textContent.includes('3 of 12 chunks completed · Owned by Director'));
    assert.equal(btn(running,'Balance status').disabled,false);
    assert.equal(btn(running,'Balance start…').disabled,true);
    assert.equal(btn(running,'Balance pause').disabled,false);
    assert.equal(btn(running,'Balance resume').disabled,true);
    assert.equal(btn(running,'Balance cancel').disabled,false);
    assert.equal(btn(running,'Balance start…').title,'Balance is running');
    assert.equal(btn(running,'Balance resume').title,'Balance is running');

    // 3. Paused (Director)
    const paused=byMount('/mnt/disk3');
    assert.ok(paused.textContent.includes('Paused'));
    assert.ok(paused.textContent.includes('3 of 12 chunks completed · Owned by Director'));
    assert.equal(btn(paused,'Balance status').disabled,false);
    assert.equal(btn(paused,'Balance start…').disabled,true);
    assert.equal(btn(paused,'Balance pause').disabled,true);
    assert.equal(btn(paused,'Balance resume').disabled,false);
    assert.equal(btn(paused,'Balance cancel').disabled,false);

    // 4. External active
    const ext=byMount('/mnt/disk4');
    assert.ok(ext.textContent.includes('External balance'));
    assert.ok(ext.textContent.includes('Active outside BTRFS Director (read-only)'));
    assert.equal(btn(ext,'Balance status').disabled,false);
    for(const l of ['Balance start…','Balance pause','Balance resume','Balance cancel']){
      assert.equal(btn(ext,l).disabled,true,l);
      assert.equal(btn(ext,l).title,'Cannot control a balance started outside BTRFS Director');
    }

    // 5. Blocked (Read-only)
    const ro=byMount('/mnt/disk5');
    assert.ok(ro.textContent.includes('Blocked'));
    assert.ok(ro.textContent.includes('Filesystem is mounted read-only'));
    assert.equal(btn(ro,'Balance status').disabled,false);
    assert.equal(btn(ro,'Balance start…').disabled,true);

    // 6. Unchecked (Unknown)
    const unk=byMount('/mnt/disk6');
    assert.ok(unk.textContent.includes('Unknown'));
    assert.ok(unk.textContent.includes('This disk has not been checked'));
    for(const l of ['Balance status','Balance start…','Balance pause','Balance resume','Balance cancel']){
      assert.equal(btn(unk,l).disabled,true,l);
    }

    // Zero raw UUID / path_token / JSON leakage
    const visible=window.document.body.textContent;
    assert.doesNotMatch(visible,uuidRe);
    assert.doesNotMatch(visible,tokenRe);
  }finally{dom.window.close();}
});

test('Balance handles Cancelling pill, external scrub/replace blocks, readonly pause/cancel, and unavailable capability',async()=>{
  const inv={
    schema:1,
    timestamp:1766690000,
    checked_at:1766690000,
    refresh:{hdd:0,ssd:30},
    complete:true,
    mutable:true,
    server_timezone:'UTC',
    capabilities:baseCaps(true),
    filesystems:[
      makeFs('1','/mnt/cancelling',{balance:{known:true,active:true,running:true,paused:false,cancel_requested:true,expected:'10',considered:'5',completed:'4',owned_by_director:true,owner_job_id:'job-c'}}),
      makeFs('2','/mnt/extscrub',{extScrubActive:true}),
      makeFs('3','/mnt/replace',{replaceActive:true}),
      makeFs('4','/mnt/rorun',{ro:true,balance:{known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'10',considered:'3',completed:'2',owned_by_director:true,owner_job_id:'job-r'}}),
      makeFs('5','/mnt/nocap-idle',{matrixAvailable:false}),
      makeFs('6','/mnt/nocap-active',{matrixAvailable:false,balance:{known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'9',considered:'2',completed:'1',owned_by_director:true,owner_job_id:'job-x'}}),
    ],
  };
  const {dom,window}=await bootApp(inv);
  try{
    const cards=[...window.document.querySelectorAll('section.btrd-card')];
    const byMount=(m)=>cards.find(c=>c.querySelector('h3')?.textContent.trim()===m);
    const btn=(card,label)=>[...card.querySelectorAll('button')].find(b=>b.textContent.trim()===label);

    const cancelling=byMount('/mnt/cancelling');
    assert.ok(cancelling.textContent.includes('Cancelling'));
    assert.equal(btn(cancelling,'Balance pause').disabled,true);
    assert.equal(btn(cancelling,'Balance pause').title,'Cancellation requested');

    const extScrub=byMount('/mnt/extscrub');
    assert.ok(extScrub.textContent.includes('Blocked'));
    assert.ok(extScrub.textContent.includes('Another maintenance operation is active'));
    assert.equal(btn(extScrub,'Balance start…').disabled,true);

    const replace=byMount('/mnt/replace');
    assert.ok(replace.textContent.includes('Blocked'));
    assert.equal(btn(replace,'Balance start…').disabled,true);

    const rorun=byMount('/mnt/rorun');
    assert.equal(btn(rorun,'Balance pause').disabled,true);
    assert.equal(btn(rorun,'Balance pause').title,'Filesystem is mounted read-only');
    assert.equal(btn(rorun,'Balance cancel').disabled,true);
    assert.equal(btn(rorun,'Balance cancel').title,'Filesystem is mounted read-only');

    const nocapIdle=byMount('/mnt/nocap-idle');
    assert.ok(nocapIdle.textContent.includes('Not available on this server'));
    assert.equal(btn(nocapIdle,'Balance start…').disabled,true);

    // Active balance must remain visible even when capability matrix reports unavailable
    const nocapActive=byMount('/mnt/nocap-active');
    assert.ok(nocapActive.textContent.includes('Running'));
    assert.ok(nocapActive.textContent.includes('1 of 9 chunks completed · Owned by Director'));
    assert.equal(btn(nocapActive,'Balance pause').disabled,true);
    assert.equal(btn(nocapActive,'Balance cancel').disabled,true);
    assert.equal(btn(nocapActive,'Balance pause').title,'Kernel 4.0+ required');
  }finally{dom.window.close();}
});

test('Balance status guard, modal presets/custom/full_balance, Back/Confirm, review single alert, and control review dialogs',async()=>{
  const inv=makeSixStateInventory();
  let statusCalls=0;
  let resolveStatus=null;
  let failReviewOnce=true;
  let failExecuteOnce=true;
  let executeAttempts=0;
  const {dom,window,reviews,executes}=await bootApp(inv,{},{
    onApi:async(action,payload)=>{
      if(action==='balance_status'){
        statusCalls++;
        if(statusCalls===1){
          return new Promise(r=>{resolveStatus=()=>r(inv.filesystems[1].diagnostics.balance);});
        }
      }
      if(action==='review'&&payload.action==='balance-start'&&failReviewOnce){
        failReviewOnce=false;
        throw new Error('Balance review blocked by test');
      }
      if(action==='execute'&&payload.action==='balance-start'){
        executeAttempts++;
        if(failExecuteOnce){
          failExecuteOnce=false;
          throw new Error('Stale review token');
        }
      }
      return undefined;
    },
  });
  try{
    const cards=[...window.document.querySelectorAll('section.btrd-card')];
    const idle=cards.find(c=>c.querySelector('h3')?.textContent.trim()==='/mnt/disk1');
    const running=cards.find(c=>c.querySelector('h3')?.textContent.trim()==='/mnt/disk2');
    const paused=cards.find(c=>c.querySelector('h3')?.textContent.trim()==='/mnt/disk3');
    const btn=(el,label)=>[...el.querySelectorAll('button')].find(b=>b.textContent.trim()===label);

    // Double-click guard on Balance status
    const statusBtn=btn(running,'Balance status');
    statusBtn.click();
    assert.equal(statusBtn.disabled,true,'Status button disabled while in flight');
    statusBtn.click();
    assert.equal(statusCalls,1,'Second click ignored while status call is in flight');
    resolveStatus();
    await wait(60);
    assert.equal(statusBtn.disabled,false,'Status button re-enabled after completion');
    const dlg=window.document.querySelector('[role="dialog"]');
    assert.ok((dlg?.textContent||'').includes('Balance status — /mnt/disk2'));
    btn(dlg,'Close').click();
    await wait(30);

    // Pause / Resume / Cancel review dialogs
    btn(running,'Balance pause').click();
    await wait(60);
    let ctlDlg=window.document.querySelector('[role="dialog"]');
    assert.ok(ctlDlg?.textContent.includes('Balance pause'));
    assert.ok(ctlDlg?.textContent.includes('/mnt/disk2'));
    btn(ctlDlg,'Close').click();
    await wait(30);

    btn(paused,'Balance resume').click();
    await wait(60);
    ctlDlg=window.document.querySelector('[role="dialog"]');
    assert.ok(ctlDlg?.textContent.includes('Balance resume'));
    assert.ok(ctlDlg?.textContent.includes('/mnt/disk3'));
    btn(ctlDlg,'Close').click();
    await wait(30);

    btn(running,'Balance cancel').click();
    await wait(60);
    ctlDlg=window.document.querySelector('[role="dialog"]');
    assert.ok(ctlDlg?.textContent.includes('Balance cancel'));
    assert.ok(ctlDlg?.textContent.includes('/mnt/disk2'));
    btn(ctlDlg,'Close').click();
    await wait(30);

    // Filtered Balance start modal
    btn(idle,'Balance start…').click();
    await wait(40);
    const startDlg=window.document.querySelector('[role="dialog"]');
    const dInput=startDlg.querySelector('#btrd-balance-dusage');
    const mInput=startDlg.querySelector('#btrd-balance-musage');
    const lInput=startDlg.querySelector('#btrd-balance-limit');
    const preset=startDlg.querySelector('#btrd-balance-preset');
    const fullCheck=startDlg.querySelector('input[name="full_balance"]');

    // Manual edit resets presetSelect to custom
    dInput.value='25';
    dInput.dispatchEvent(new window.Event('input',{bubbles:true}));
    assert.equal(preset.value,'custom');

    // Empty validation shows local alert
    dInput.value='';mInput.value='';lInput.value='';
    btn(startDlg,'Review balance').click();
    await wait(20);
    assert.ok(startDlg.querySelector('[role="alert"]')?.textContent.includes('Specify at least one filter'));

    // Toggle full_balance disables inputs
    fullCheck.checked=true;
    fullCheck.dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(dInput.disabled,true);
    assert.equal(mInput.disabled,true);
    assert.equal(lInput.disabled,true);
    assert.equal(preset.disabled,true);
    fullCheck.checked=false;
    fullCheck.dispatchEvent(new window.Event('change',{bubbles:true}));

    // Preset switch back to light
    preset.value='light';
    preset.dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(dInput.value,'15');
    assert.equal(lInput.value,'10');

    // Failed review shows exactly ONE alert (dialogError, not duplicated into errLine)
    btn(startDlg,'Review balance').click();
    await wait(60);
    const visibleAlerts=[...startDlg.querySelectorAll('[role="alert"]')].filter(a=>!a.hidden&&a.textContent.trim()!=='');
    assert.equal(visibleAlerts.length,1,'Review failure must show only one visible alert');
    assert.ok(visibleAlerts[0].textContent.includes('Balance review blocked by test'));

    // Successful review -> execute fails -> confirm stays disabled -> Back clears error
    btn(startDlg,'Review balance').click();
    await wait(60);
    const confirmBtn=btn(startDlg,'Confirm & start balance');
    assert.ok(startDlg.textContent.includes('Only 0.3 GiB can still be allocated for new chunks.'),'the review says that little space is left');
    assert.equal(confirmBtn.disabled,false);
    confirmBtn.click();
    await wait(60);
    assert.equal(confirmBtn.disabled,true,'Confirm stays disabled after execute failure');
    assert.ok(startDlg.querySelector('.btrd-dialog-error')?.textContent.includes('Stale review token'));
    btn(startDlg,'Back').click();
    await wait(20);
    assert.equal(startDlg.querySelector('.btrd-dialog-error'),null,'Back clears dialog error');

    // Re-review and confirm cleanly
    btn(startDlg,'Review balance').click();
    await wait(60);
    btn(startDlg,'Confirm & start balance').click();
    await wait(80);
    assert.equal(executeAttempts,2);
    assert.equal(executes.length,1);
    assert.equal(reviews.length>=2,true);
    assert.equal(window.document.querySelector('[role="dialog"]'),null,'Dialog closes after successful execute');
  }finally{dom.window.close();}
});

test('an active balance job paints its card from balance_status without any disk check, and waits while hidden',async()=>{
  const inv=makeSixStateInventory();
  const target=inv.filesystems[0]; // the stored disk result says Idle
  let jobActive=true;
  let kernel={known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'12',considered:'2',completed:'1',owned_by_director:true,owner_job_id:'job-live'};
  const {dom,window,calls,app}=await bootApp(inv,{},{
    onApi:async(action)=>{
      if(action==='jobs'){
        const active=jobActive?[{id:'job-live',type:'balance-start',state:'running',scope:{objects:[target.root_ref]}}]:[];
        return{active,running:active.length,jobs:[],total:0};
      }
      if(action==='balance_status')return kernel;
      return undefined;
    },
  },{jobsPoll:20});
  const card=()=>[...window.document.querySelectorAll('section.btrd-card')].find(c=>c.querySelector('h3')?.textContent.trim()==='/mnt/disk1');
  const count=name=>calls.filter(c=>c.action===name).length;
  let visibility='visible';
  Object.defineProperty(window.document,'visibilityState',{get:()=>visibility,configurable:true});
  try{
    const checks=count('refresh'),diagnosed=count('diagnostics');
    await wait(120);
    assert.ok(card().textContent.includes('1 of 12 chunks completed · Owned by Director'));
    kernel={...kernel,completed:'7'};
    await wait(120);
    assert.ok(card().textContent.includes('7 of 12 chunks completed'));
    assert.equal(count('refresh'),checks,'no disk check');
    assert.equal(count('diagnostics'),diagnosed);
    visibility='hidden';
    window.document.dispatchEvent(new window.Event('visibilitychange'));
    await wait(60);
    const hiddenCalls=count('balance_status');
    await wait(120);
    assert.equal(count('balance_status'),hiddenCalls,'polling waits while the page is hidden');
    visibility='visible';
    window.document.dispatchEvent(new window.Event('visibilitychange'));
    await wait(120);
    assert.ok(count('balance_status')>hiddenCalls,'polling resumes');
    // The job ends: the card goes back to the stored result and polling stops.
    jobActive=false;
    await wait(200);
    assert.ok(card().textContent.includes('No balance is running.'));
    const ended=count('balance_status');
    await wait(120);
    assert.equal(count('balance_status'),ended);
    jobActive=true;
    app.stop();
    const stoppedCalls=count('balance_status');
    await wait(120);
    assert.equal(count('balance_status'),stoppedCalls,'nothing after stop()');
  }finally{dom.window.close();}
});

test('a disabled button reason is readable without hover, and only where the card does not already say it',async()=>{
  const inv=makeSixStateInventory();
  inv.filesystems.push(makeFs('7','/mnt/paused-scrub',{scrubActive:true,balance:{known:true,active:true,running:false,paused:true,cancel_requested:false,expected:'12',considered:'4',completed:'3',owned_by_director:true,owner_job_id:'job-p'}}));
  inv.filesystems.push(makeFs('8','/mnt/rorun',{ro:true,balance:{known:true,active:true,running:true,paused:false,cancel_requested:false,expected:'10',considered:'3',completed:'2',owned_by_director:true,owner_job_id:'job-r'}}));
  const {dom,window}=await bootApp(inv);
  try{
    const lines=mount=>[...[...window.document.querySelectorAll('section.btrd-card')].find(c=>c.querySelector('h3')?.textContent.trim()===mount).querySelectorAll('.btrd-balance-section p')].map(p=>p.textContent);
    assert.deepEqual(lines('/mnt/paused-scrub').slice(1),['Another maintenance operation is active']);
    assert.deepEqual(lines('/mnt/rorun').slice(1),['Filesystem is mounted read-only']);
    for(const mount of ['/mnt/disk1','/mnt/disk2','/mnt/disk3','/mnt/disk4','/mnt/disk5','/mnt/disk6'])assert.equal(lines(mount).length,1,mount);
  }finally{dom.window.close();}
});

test('Playwright Chromium renders S05 Balance cards & modal with zero overflow across viewports & themes',async(t)=>{
  if(!existsSync(chrome)){
    t.skip('Google Chrome unavailable');
    return;
  }
  const {chromium}=await import('playwright');
  const visualDir=process.env.BTRD_S05_VISUAL_DIR?resolve(process.env.BTRD_S05_VISUAL_DIR):null;
  if(visualDir)mkdirSync(visualDir,{recursive:true});

  const inv=makeSixStateInventory();
  const html=`<!doctype html><html><head><meta charset="utf-8"><style>${unraidStockCss}\n${tokensCss}\n${componentsCss}\n${workspaceCss}\nbody{margin:0;padding:12px;background:var(--bg-canvas,#09090b);}</style></head><body data-theme="black"><div id="btrfs-director" data-palette="black" data-csrf="csrf-test"></div></body></html>`;
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  const viewports=[[1440,900,'1440x900'],[1280,800,'1280x800'],[390,844,'390x844']];
  const themes=['black','white'];
  try{
    for(const theme of themes){
      for(const [width,height,vpName] of viewports){
        const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
        const page=await ctx.newPage();
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        const themedHtml=html.replace(/data-theme="black"/,`data-theme="${theme}"`).replace(/data-palette="black"/,`data-palette="${theme}"`);
        await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:themedHtml}));
        await page.goto('https://fixture.invalid/');
        await page.addScriptTag({content:workspaceJs});
        await page.evaluate(async([invData,t])=>{
          const api=async(action)=>{
            if(action==='inventory'||action==='refresh')return invData;
            if(action==='overview')return{schema:1,cached:true,filesystems:[],issues:[],maintenance_history:[],maintenance_schedules:{complete:true,schedules:[{owner:'Unraid',section:'balance_disk1',type:'balance',pool:'disk1',active:true,mode:2,schedule:{}}]}};
            if(action==='jobs')return[];
            if(action==='definitions')return[];
            if(action==='preferences')return{refresh_hdd:0,refresh_ssd:30};
            if(action==='review')return{action:'balance-start',token:'signed-tok-1',summary:{action:'start',mountpoint:'/mnt/disk1',filters:{dusage:15,limit:10},filter_summary:{data:'usage=15,limit=10',metadata:'Not modified'},ownership:'Tracked by Director (allows Pause / Resume / Cancel)',schedule_warning:'Unraid already has an active balance schedule for this pool. Avoid overlapping runs.'}};
            return{};
          };
          await window.btrdCreateWorkspace({root:document.getElementById('btrfs-director'),api,theme:t}).refresh();
        },[inv,theme]);
        await page.waitForSelector('button:has-text("Subvolumes")',{timeout:5000});
        await page.click('button:has-text("Subvolumes")');
        await page.waitForSelector('button:has-text("Filesystem & scrub")',{timeout:5000});
        await page.click('button:has-text("Filesystem & scrub")');
        await page.waitForSelector('h4:has-text("Balance")',{timeout:5000});
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1);
        assert.equal(overflow,false,`Horizontal overflow on Maintenance cards ${theme} ${vpName}`);
        assert.deepEqual(errors,[],`Page errors on ${theme} ${vpName}`);
        if(visualDir){
          await page.screenshot({path:resolve(visualDir,`maintenance-${theme}-${vpName}.png`),fullPage:false});
        }
        await page.click('section.btrd-card:has(h3:has-text("/mnt/disk1")) button:has-text("Balance start…")');
        await page.waitForSelector('[role="dialog"] #btrd-balance-preset',{timeout:5000});
        const modalOverflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1);
        assert.equal(modalOverflow,false,`Horizontal overflow on Balance modal ${theme} ${vpName}`);
        if(visualDir){
          await page.screenshot({path:resolve(visualDir,`modal-${theme}-${vpName}.png`),fullPage:false});
        }
        await page.click('[role="dialog"] button:has-text("Review balance")');
        await page.waitForSelector('[role="dialog"] button:has-text("Confirm & start balance")',{timeout:5000});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1),false,`Horizontal overflow on Balance review ${theme} ${vpName}`);
        if(visualDir&&width!==1280){
          await page.screenshot({path:resolve(visualDir,`review-${theme}-${vpName}.png`),fullPage:false});
          await page.keyboard.press('Escape');
          await page.waitForSelector('[role="dialog"]',{state:'detached',timeout:5000});
          for(const [name,mount] of [['external','/mnt/disk4'],['blocked','/mnt/disk5'],['unknown','/mnt/disk6']])
            await page.locator(`section.btrd-card:has(h3:has-text("${mount}"))`).screenshot({path:resolve(visualDir,`${name}-${theme}-${vpName}.png`)});
        }
        await ctx.close();
      }
    }
  }finally{
    await browser.close();
  }
});
