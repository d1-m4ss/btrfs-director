import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const styles=['./unraid-stock.css','../../src/frontend/tokens.css','../../src/frontend/components.css','../../src/frontend/BTRDWorkspace.css'].map(read).join('\n');
const workspaceJs=read('../../src/frontend/BTRDWorkspace.js');
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const fsid='11111111-1111-1111-1111-111111111111';
const rootRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:{root_token:Buffer.from('/mnt/disks/usb').toString('base64url'),mount_id:'30'}};
const device=(devid,path,extra={})=>({devid,path,missing:false,total_bytes:'4000787030016',used_bytes:'1200000000000',errors:['0','0','0','0','0'],state:'online',health:'ok',rotation:'hdd',serial:'WD-'+devid,...extra});
const diagnostics={schema:1,fsid,readonly:false,complete:true,health:'healthy',warnings:[],spaces:[],profiles:[{kind:'Data',profile:'single',total_bytes:'1288490188800',used_bytes:'1200000000000',space_level:null}],
  devices:[device('1','/dev/sdb'),device('2','/dev/sdc')],maintenance:{balance:{known:true,active:false},replace:{known:true,active:false},scrub:{known:true,active:false}},platform:{kernel:'6.12.0',btrfs_progs:'btrfs-progs v6.14',known:true},capability_matrix:{}};
const names=['device-add','device-remove','device-replace','device-resize'];
const inventory={schema:1,timestamp:1798000000,checked_at:1798000000,refresh:{hdd:0,ssd:30},complete:true,mutable:true,server_timezone:'UTC',
  capabilities:{inventory:{available:true,reason:''},...Object.fromEntries(names.map(n=>[n,{available:true,reason:''}]))},
  filesystems:[{fsid,mountpoint:'/mnt/disks/usb',aliases:['/mnt/disks/usb'],device:'0:40',media:'hdd',ro:false,checked:true,checked_at:1798000000,root_ref:rootRef,subvolumes:[],complete:true,diagnostics}]};
const candidates=[
  {name:'sdd',path:'/dev/sdd',by_id:'/dev/disk/by-id/ata-WDC_WD40_X1',rdev:'8:48',bytes:'4000787030016',serial:'X1',model:'WDC WD40',refusals:[]},
  {name:'sde',path:'/dev/sde',by_id:null,rdev:'8:64',bytes:'16000000000',serial:null,model:'Flash',refusals:['Unraid boot flash']},
];

/* The page and Playwright run the same fake server; it is serialized into the browser. */
function fakeApi(inv,answer,log){
  return async(action,payload={})=>{
    log.push({action,payload});
    if(action==='inventory'||action==='refresh')return inv;
    if(action==='overview')return{schema:1,cached:true,filesystems:[],issues:[],maintenance_history:[],maintenance_schedules:{complete:true,schedules:[]}};
    if(action==='jobs')return answer.jobs||[];
    if(action==='definitions')return[];
    if(action==='preferences')return{refresh_hdd:0,refresh_ssd:30,...answer.safety};
    if(action==='diagnostics')return inv.filesystems[0].diagnostics;
    if(action==='device_options')return answer;
    if(action==='review'){
      if(payload.action==='device-stats-reset')return{action:payload.action,token:'signed-1',scope:{objects:[payload.ref]},summary:answer.stats};
      const plan={action:payload.action,mountpoint:'/mnt/disks/usb',devid:payload.device?.devid};
      if(plan.devid)plan.current={path:'/dev/sdc',uuid:'dddd-0002',total_bytes:'4000787030016',missing:false,serial:'WD-OLD2',model:'WDC WD40',by_id:'/dev/disk/by-id/ata-OLD_2'};
      if(payload.device?.device){plan.device=answer.candidates[0];plan.checked='No known signature, samples of the disk are zero';if(payload.action==='device-replace')plan.warnings=answer.warnings;}
      if(payload.device?.size){plan.size=payload.device.size;plan.device_bytes='4000787030016';}
      return{action:payload.action,token:'signed-1',scope:{objects:[payload.ref]},summary:plan};
    }
    if(action==='execute')return{job:{id:'job-1',state:'queued',type:payload.action}};
    return{};
  };
}
const members={2:{by_id:'/dev/disk/by-id/ata-OLD_2',serial:'WD-OLD2',model:'WDC WD40'}};
const options=(extra={})=>({managed:null,candidates,members,replace:{state:'never',progress_1000:0,write_errors:'0',read_errors:'0'},job_id:null,...extra});
const wait=(ms=40)=>new Promise(r=>setTimeout(r,ms));

// Open windows keep their poll timers, and with them the process, alive.
const windows=[];test.after(()=>{for(const window of windows)window.close();});
async function boot(answer,settings={}){
  const {window}=new JSDOM(`<!doctype html><html><body><div id="btrfs-director" data-palette="black" data-csrf="t"></div></body></html>`,{url:'http://localhost/Main/BTRFSDirector',runScripts:'outside-only'});
  windows.push(window);
  const log=[];window.eval(workspaceJs);
  const app=window.btrdCreateWorkspace({root:window.document.getElementById('btrfs-director'),api:fakeApi(settings.inventory||inventory,answer,log),theme:'black',...settings});
  await app.refresh();await wait();
  const press=async(label,scope=window.document)=>{const found=[...scope.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(label));assert.ok(found,'button '+label);found.click();await wait();return found;};
  await press('Devices & Health');await press('Devices & profiles');
  return{window,log,press};
}
const dialog=window=>window.document.querySelector('[role="dialog"]');
const action=(window,name,row=0)=>window.document.querySelectorAll(`[data-device-action="${name}"]`)[row];

test('Add device: only unused disks can be chosen, Review says Confirmation required, Confirm executes the reviewed request',async()=>{
  const {window,log,press}=await boot(options());
  action(window,'device-add').click();await wait();
  const select=dialog(window).querySelector('select');
  assert.deepEqual([...select.options].map(o=>[o.value,o.disabled]),[['',false],['sdd',false],['sde',true]]);
  assert.match(select.options[2].textContent,/Unraid boot flash/);
  await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/Choose the new device/);
  select.value='sdd';await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/Confirmation required/);
  assert.match(dialog(window).textContent,/ata-WDC_WD40_X1/);
  assert.match(dialog(window).textContent,/No known signature, samples of the disk are zero/);
  assert.doesNotMatch(dialog(window).textContent,/formatted over|overwrites/i);
  assert.match(dialog(window).textContent,/Type the last 4 characters of the serial number/);
  const confirm=[...dialog(window).querySelectorAll('button')].find(b=>b.textContent.trim()==='Confirm');
  const typed=dialog(window).querySelector('input[name="confirm"]');
  const type=text=>{typed.value=text;typed.dispatchEvent(new window.Event('input'));};
  assert.equal(confirm.disabled,true);type('X2');assert.equal(confirm.disabled,true);type('x1');assert.equal(confirm.disabled,false);
  await press('Confirm',dialog(window));
  const execute=log.find(c=>c.action==='execute').payload;
  assert.equal(execute.confirm,'x1');
  assert.deepEqual(JSON.parse(JSON.stringify(execute.payload)),{action:'device-add',ref:rootRef,device:{device:'sdd'}});
});

test('Remove, Replace and Resize send the exact device id',async()=>{
  const {window,log,press}=await boot(options());
  action(window,'device-remove',1).click();await wait();
  await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/Btrfs moves all data/);
  await press('Close',dialog(window));
  action(window,'device-replace',1).click();await wait();
  assert.match(dialog(window).textContent,/WDC WD40 · S\/N WD-OLD2 · .*ata-OLD_2/);
  dialog(window).querySelector('select').value='sdd';await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/S\/N WD-OLD2[^]*S\/N X1/);
  assert.match(dialog(window).textContent,/Device UUID[^]*dddd-0002/);
  await press('Close',dialog(window));
  assert.match(window.document.body.textContent,/ata-OLD_2/);
  action(window,'device-resize',0).click();await wait();
  dialog(window).querySelector('input[type="number"]').value='100';await press('Review',dialog(window));await press('Close',dialog(window));
  action(window,'device-resize',0).click();await wait();
  dialog(window).querySelector('input[type="checkbox"]').click();await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/Whole device/);
  assert.deepEqual(JSON.parse(JSON.stringify(log.filter(c=>c.action==='review').map(c=>c.payload.device))),[
    {devid:'2'},{devid:'2',device:'sdd'},{devid:'1',size:String(100*2**30)},{devid:'1',size:'max'}]);
});

test('Destructive Mode off: no adding, replacing or removing; a resize may only grow',async()=>{
  const safety={destructive_mode:false,destructive_actions:['device-add','device-remove','device-replace'],destructive_shrink_actions:['device-resize']};
  const {window,log,press}=await boot(options({safety}));
  for(const name of ['device-add','device-replace','device-remove']){assert.equal(action(window,name).disabled,true,name);assert.match(action(window,name).title,/Needs Destructive Mode/);}
  assert.match(window.document.querySelector('.btrd-device-actions [data-destructive-note]').textContent,/Destructive Mode is disabled\. Enable it in Settings to add, remove, replace or shrink devices\./);
  assert.equal(action(window,'device-resize').disabled,false);
  action(window,'device-resize').click();await wait();
  dialog(window).querySelector('input[type="number"]').value='100';await press('Review',dialog(window));
  assert.match(dialog(window).textContent,/Destructive Mode is disabled\. Enable it in Settings before shrinking a device\./);
  assert.equal(log.filter(c=>c.action==='review').length,0);
  dialog(window).querySelector('input[type="number"]').value='4000';await press('Review',dialog(window));
  assert.equal(log.filter(c=>c.action==='review').length,1);
});

test('a pulled disk the kernel still names can be replaced or removed, not resized',async()=>{
  const pulled={...inventory,filesystems:[{...inventory.filesystems[0],diagnostics:{...diagnostics,devices:[device('1','/dev/sdb'),device('2','/dev/sdc',{state:'missing',health:'missing'})]}}]};
  const {window}=await boot(options(),{inventory:pulled});
  const row=window.document.querySelectorAll('.btrd-device-row-buttons')[1];
  assert.deepEqual([...row.querySelectorAll('button')].map(b=>b.dataset.deviceAction),['device-replace','device-remove']);
  assert.ok(action(window,'device-resize',0));
  // Nothing is stored on a disk that is gone: no used space, no unallocated space.
  const cells=[...row.closest('tr').querySelectorAll('td')].map(td=>td.textContent.trim());
  assert.ok(cells.includes('—'),JSON.stringify(cells));assert.ok(!row.closest('tr').querySelector('.btrd-device-free'));
});
test('a filesystem Unraid assigns explains itself and offers no device action',async()=>{
  const {window}=await boot(options({managed:'Unraid keeps the device assignment of this filesystem: it is an Unraid array disk.',candidates:[],replace:null}));
  assert.match(window.document.body.textContent,/Unraid keeps the device assignment/);
  assert.equal(window.document.querySelectorAll('[data-device-action]').length,0);
});

test('a running replace shows its progress, offers Cancel replace only for Director and blocks the other actions',async()=>{
  const running={state:'running',progress_1000:425,write_errors:'0',read_errors:'0'};
  const answer=options({replace:running,job_id:'job-7'});
  const {window,log,press}=await boot(answer,{jobsPoll:20});
  assert.match(window.document.body.textContent,/Replace running: 42\.5%/);
  assert.equal(action(window,'device-add').disabled,true);
  running.progress_1000=900;await wait(80);
  assert.match(window.document.body.textContent,/Replace running: 90\.0%/);
  action(window,'replace-cancel').click();await wait();
  await press('Review',dialog(window));await press('Confirm & cancel replace',dialog(window));
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(c=>c.action==='execute').payload.payload)),{action:'replace-cancel',ref:rootRef});
  const paused=await boot(options({replace:{...running,state:'suspended'},job_id:'job-7'}));
  assert.match(paused.window.document.querySelector('.btrd-device-replace').textContent,/Replace suspended/);
  assert.notEqual(action(paused.window,'replace-cancel'),undefined);
  assert.equal(action(paused.window,'device-add').disabled,true);
  const outside=await boot(options({replace:{...running},job_id:null}));
  assert.match(outside.window.document.body.textContent,/Started outside BTRFS Director/);
  assert.equal(action(outside.window,'replace-cancel'),undefined);
});

test('Playwright Chromium renders device actions, dialog and review without overflow',async(t)=>{
  if(!existsSync(chrome)){t.skip('Google Chrome unavailable');return;}
  const {chromium}=await import('playwright');
  const [s06,s07]=['BTRD_S06_VISUAL_DIR','BTRD_S07_VISUAL_DIR'].map(key=>process.env[key]?resolve(process.env[key]):null);
  for(const dir of [s06,s07])if(dir)mkdirSync(dir,{recursive:true});
  let visual=s06;
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  try{
    for(const theme of ['black','white'])for(const [width,height] of [[1440,900],[1280,800],[390,844]]){
      const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'}),page=await context.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      const html=`<!doctype html><html><head><meta charset="utf-8"><style>${styles}\nbody{margin:0;padding:12px;background:var(--bg-canvas,#09090b);}</style></head><body data-theme="${theme}"><div id="btrfs-director" data-palette="${theme}" data-csrf="t"></div></body></html>`;
      await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
      const open=async answer=>{
        await page.goto('https://fixture.invalid/');
        await page.addScriptTag({content:workspaceJs});
        await page.evaluate(async([inv,reply,mode,factory])=>{const api=new Function('return '+factory)()(inv,reply,[]);await window.btrdCreateWorkspace({root:document.getElementById('btrfs-director'),api,theme:mode}).refresh();},[inventory,answer,theme,fakeApi.toString()]);
        await page.click('button:has-text("Devices & Health")');
        await page.click('button:has-text("Devices & profiles")');
      };
      await open(options({warnings:['The old disk has recorded errors. What cannot be read from it and has no other copy is lost.','Some data has no second copy: what cannot be read from the old disk is lost.']}));
      const shot=async name=>{
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1),false,`overflow: ${name} ${theme} ${width}`);
        if(visual)await page.screenshot({path:resolve(visual,`${name}-${theme}-${width}x${height}.png`)});
      };
      await page.waitForSelector('[data-device-action="device-add"]',{timeout:5000});
      await shot('devices');
      await page.click('[data-device-action="device-add"]');
      await page.selectOption('[role="dialog"] select','sdd');
      await shot('add-dialog');
      await page.click('[role="dialog"] button:has-text("Review")');
      await page.waitForSelector('[role="dialog"] button:has-text("Confirm")',{timeout:5000});
      await shot('add-review');
      await page.click('[role="dialog"] button:has-text("Close")');
      visual=s07;
      for(const [name,control,fill] of [['replace','device-replace',()=>page.selectOption('[role="dialog"] select','sdd')],['resize','device-resize',()=>page.fill('[role="dialog"] input[type="number"]','1000')]]){
        await page.click(`[data-device-action="${control}"]`);
        await fill();
        await shot(name+'-dialog');
        await page.click('[role="dialog"] button:has-text("Review")');
        await page.waitForSelector('[role="dialog"] button:has-text("Confirm")',{timeout:5000});
        await shot(name+'-review');
        await page.click('[role="dialog"] button:has-text("Close")');
      }
      for(const [name,extra,sign] of [['replace-running',{replace:{state:'running',progress_1000:425,write_errors:'0',read_errors:'0'},job_id:'job-7'},'.btrd-device-replace'],['remove-running',{busy:{operation:'remove',job_id:'job-9'}},'.btrd-device-busy'],['unraid-managed',{managed:'Unraid keeps the device assignment of this filesystem: it is an Unraid array disk. Change its devices on the Unraid Main page.',candidates:[],replace:null},'.btrd-device-actions .btrd-callout']]){
        await open(options(extra));
        await page.waitForSelector(sign,{timeout:5000});
        await shot(name);
      }
      const plan={devid:'2',current:{path:'/dev/sdc',total_bytes:'4000787030016',missing:false},device:{...candidates[0],bytes:'8000000000000'}};
      await open(options({jobs:['completed','cancelled'].map((state,i)=>({id:'job-'+i,type:'device-replace',state,scope:{objects:[rootRef],targets:[]},payload:{device_plan:plan},stages:[{name:'device-intent'}],created_at:1798000000}))}));
      await page.click('button:has-text("Jobs")');
      await page.waitForSelector('.btrd-job-next',{state:'attached',timeout:5000});
      await shot('replace-jobs');
      await open(options({jobs:[['completed',{payload:{device_plan:{devid:'2',current:{path:'',total_bytes:'4000787030016',missing:true},device:candidates[0]}}}],['recovery_required',{error:'INTERRUPTED_EXECUTION'}],['failed',{error:'REPLACE_WRITE_ERRORS'}],['failed',{error:'DEVICE_NOT_FINISHED'}]].map(([state,extra],i)=>deviceJob('end-'+i,'device-replace',state,extra))}));
      await page.click('button:has-text("Jobs")');
      await page.waitForSelector('.btrd-job-next',{state:'attached',timeout:5000});
      await shot('replace-end-states');
      await open(options({blocked:{2:'This is the only member on a partition. Without one, Unassigned Devices could not mount the filesystem again. To move to another disk, format it in Unassigned Devices and copy the data to it, or replicate it there with BTRFS Director.'}}));
      await page.waitForSelector('[data-device-action="device-add"]',{timeout:5000});
      await shot('devices-last-partition');
      visual=s06;
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});

test('a removal that runs can be cancelled, and the screen says how long it takes and what waits',async()=>{
  const {window,log,press}=await boot(options({busy:{operation:'remove',job_id:'job-9'}}));
  const callout=window.document.querySelector('.btrd-device-busy');
  assert.match(callout.textContent,/removing a device/i);assert.match(callout.textContent,/days/);
  assert.match(callout.textContent,/snapshots, replication, balance and scrub on this filesystem wait/);
  assert.equal(action(window,'device-add').disabled,true);
  action(window,'remove-cancel').click();await wait();
  assert.match(dialog(window).textContent,/Cancel removal/);
  await press('Review',dialog(window));await press('Confirm & cancel removal',dialog(window));
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(c=>c.action==='execute').payload.payload)),{action:'replace-cancel',ref:rootRef,device:{operation:'remove'}});
});

test('a device job names the old and the new disk by model, serial, size and stable name',async()=>{
  const plan={devid:'2',current:{path:'/dev/sdc',total_bytes:'4000787030016',missing:false,model:'WDC WD40',serial:'WD-OLD2',by_id:'/dev/disk/by-id/ata-OLD_2'},device:candidates[0]};
  const {window,press}=await boot(options({jobs:[{id:'job-3',type:'device-replace',state:'completed',scope:{objects:[rootRef],targets:[]},payload:{device_plan:plan},stages:[{name:'device-intent'}],created_at:1798000000}]}));
  await press('Jobs');await wait(80);
  assert.match(window.document.body.textContent,/S\/N WD-OLD2 · 3\.64 TiB · ata-OLD_2 → \/dev\/sdd · WDC WD40 · S\/N X1/);
});

test('a finished replace is called copied, not verified, and a cancelled one says the new disk is not blank',async()=>{
  const plan={devid:'2',current:{path:'/dev/sdc',total_bytes:'4000787030016',missing:false},device:{...candidates[0],bytes:'8000000000000'}};
  const job=(id,state)=>({id,type:'device-replace',state,scope:{objects:[rootRef],targets:[]},payload:{device_plan:plan},stages:[{name:'device-intent'}],created_at:1798000000});
  const {window,press}=await boot(options({jobs:[job('job-4','completed'),job('job-5','cancelled')]}));
  await press('Jobs');await wait(80);
  const steps=[...window.document.querySelectorAll('.btrd-job-next')].map(node=>node.textContent).join('\n');
  assert.match(steps,/copied, not verified[^\n]*run a Scrub/i);
  assert.match(steps,/additional room[^\n]*Resize/);
  assert.match(steps,/new disk is no longer blank/);
});

test('a running replace shows no read error count, which the kernel never counts',async()=>{
  const {window}=await boot(options({replace:{state:'running',progress_1000:425,write_errors:'0',read_errors:'0'},job_id:'job-7'}));
  const text=window.document.querySelector('.btrd-device-replace').textContent;
  assert.match(text,/write errors 0/);assert.doesNotMatch(text,/read errors/);
});

test('a disk that is not blank is not answered with advice that does not work',()=>{
  for(const source of [workspaceJs,read('../../src/native/btrd-device.c'),read('../../src/include/BTRDDevices.php')]){
    assert.doesNotMatch(source,/Erase it first/);
    assert.match(source,/A new disk, or one filled with zeros completely, is needed\. Preclear leaves its signature and Clear of Unassigned Devices removes only signatures\./);
  }
});

const deviceJob=(id,type,state,extra={})=>({id,type,state,scope:{objects:[rootRef],targets:[]},payload:{device_plan:{devid:'2',current:{path:'/dev/sdc',total_bytes:'4000787030016',missing:false},device:candidates[0]}},stages:[{name:'device-intent'}],created_at:1798000000,...extra});
// What the job page tells the user to do, one job at a time.
async function nextSteps(jobs,settings){
  const {window,press}=await boot(options({jobs}),settings);
  await press('Jobs');await wait(80);
  return[...window.document.querySelectorAll('.btrd-job-next')].map(node=>node.textContent);
}

test('BLOCKER-1: no end state of a device job tells to erase a disk that may hold the data',async()=>{
  const kept=/may be part of the filesystem\. Do not erase it\. Check Devices\./;
  for(const [name,job] of [
    ['interrupted replace',deviceJob('a','device-replace','recovery_required',{error:'INTERRUPTED_EXECUTION'})],
    ['write errors',deviceJob('b','device-replace','failed',{error:'REPLACE_WRITE_ERRORS'})],
    ['other disk',deviceJob('c','device-replace','failed',{error:'IDENTITY_CHANGED'})],
    ['not finished',deviceJob('d','device-replace','failed',{error:'DEVICE_NOT_FINISHED'})],
    ['old record closed by a review',deviceJob('e','device-replace','cancelled',{resolution:'acknowledge-retained'})],
    ['interrupted add',deviceJob('f','device-add','recovery_required')],
    ['failed add',deviceJob('g','device-add','failed',{error:'DEVICE_FAILED'})],
  ]){
    const [step]=await nextSteps([job]);
    assert.match(step,kept,name);assert.doesNotMatch(step,/zero|stays in use/i,name);
  }
  for(const job of [deviceJob('h','device-replace','cancelled'),deviceJob('i','device-replace','cancelled',{resolution:'acknowledge-retained',device_outcome:'cancelled'})]){
    const [step]=await nextSteps([job]);
    assert.match(step,/old disk stays in use\. The new disk is no longer blank\./);assert.doesNotMatch(step,/zero/i);
  }
  const [unstarted]=await nextSteps([deviceJob('j','device-replace','cancelled',{stages:[]})]);
  assert.doesNotMatch(unstarted,/blank|zero|erase/i);
  for(const source of [workspaceJs,read('../../src/native/btrd-device.c'),read('../../src/include/BTRDDevices.php')])
    assert.match(source,/Zeroing a disk destroys everything on it\./);
});

const missingPlan={device_plan:{devid:'2',current:{path:'',total_bytes:'4000787030016',missing:true},device:candidates[0]}};

test('MEDIUM-4: after a replace the old disk is kept unformatted and never joined again; a missing one is only not connected again',async()=>{
  const [done]=await nextSteps([deviceJob('a','device-replace','completed')]);
  assert.match(done,/The old disk cannot be mounted any more, but its data is still on it: do not format it until a scrub is clean, and never connect a repaired old disk together with the new one\./);
  const [errors]=await nextSteps([deviceJob('b','device-replace','failed',{error:'REPLACE_WRITE_ERRORS'})]);
  assert.match(errors,/Do not erase it[^]*do not format it until a scrub is clean/);
  for(const job of [deviceJob('c','device-replace','completed',{payload:missingPlan}),deviceJob('d','device-replace','failed',{error:'REPLACE_WRITE_ERRORS',payload:missingPlan})]){
    const [step]=await nextSteps([job]);assert.doesNotMatch(step,/old disk/i);assert.match(step,/If the missing disk turns up again, never connect it together with the new one\./);assert.match(step,/Scrub|Check Devices/);
  }
  assert.doesNotMatch(workspaceJs+read('../../src/include/BTRDDevices.php'),/[Kk]eep the old disk/);
});

test('MEDIUM-7: several profiles after a missing device was replaced call for a conversion outside the plugin',async()=>{
  const mixed=structuredClone(inventory);
  mixed.filesystems[0].diagnostics.profiles=[{kind:'Data',profile:'single',total_bytes:'1',used_bytes:'1'},{kind:'Data',profile:'RAID1',total_bytes:'1',used_bytes:'1'},{kind:'Metadata',profile:'RAID1',total_bytes:'1',used_bytes:'1'},{kind:'GlobalReserve',profile:'single',total_bytes:'1',used_bytes:'0'}];
  const job=deviceJob('e','device-replace','completed',{payload:missingPlan});
  const [step]=await nextSteps([job],{inventory:mixed});
  assert.match(step,/Data has several profiles \(RAID1, single\): part of it has no second copy until it is converted to RAID1\./);
  assert.match(step,/BTRFS Director does not convert profiles; do it on the server with: btrfs balance start -dconvert=raid1,soft \/mnt\/disks\/usb(?![\w-])/);
  const spaced=structuredClone(mixed);spaced.filesystems[0].mountpoint="/mnt/my pool";
  spaced.filesystems[0].diagnostics.profiles.push({kind:'Metadata',profile:'single',total_bytes:'1',used_bytes:'1'});
  const [both]=await nextSteps([job],{inventory:spaced});
  assert.ok(both.includes("btrfs balance start -dconvert=raid1,soft -mconvert=raid1,soft '/mnt/my pool'"),both);
  assert.doesNotMatch(step,/Metadata has/);
  const [whole]=await nextSteps([job]);assert.doesNotMatch(whole,/Balance/);
  const [present]=await nextSteps([deviceJob('f','device-replace','completed')],{inventory:mixed});assert.doesNotMatch(present,/Balance/);
});

test('MEDIUM-5: the only member on a partition offers no Replace or Remove and says the way out',async()=>{
  const reason='This is the only member on a partition. Without one, Unassigned Devices could not mount the filesystem again. To move to another disk, format it in Unassigned Devices and copy the data to it, or replicate it there with BTRFS Director.';
  const {window}=await boot(options({blocked:{2:reason}}));
  assert.equal(action(window,'device-replace',1).disabled,true);assert.equal(action(window,'device-remove',1).disabled,true);
  assert.equal(action(window,'device-resize',1).disabled,false);assert.equal(action(window,'device-replace',0).disabled,false);
  // Under the table: in a cell the sentence would stretch the row on a narrow screen.
  const note=window.document.querySelector('.btrd-device-blocked');
  assert.equal(note.textContent,'Device 2: '+reason);assert.equal(note.closest('table'),null);
  assert.ok(workspaceJs.includes(reason));
});

// R-04: the counts can be set back to zero; the review names them and says that nothing is repaired.
test('Reset error counters is offered only for a counter that is not zero, and reviews what it clears',async t=>{
  const quiet=await boot(options());
  assert.ok(![...quiet.window.document.querySelectorAll('button')].some(b=>b.textContent==='Reset error counters'));
  const data=structuredClone(inventory);
  data.filesystems[0].diagnostics.devices=[device('1','/dev/sdb',{errors:['3','0','0','2','0']}),device('2','/dev/sdc')];
  const summary={action:'device-stats-reset',mountpoint:'/mnt/disks/usb',fsid,devices:[{devid:'1',uuid:'dddd-0001',path:'/dev/sdb',stats:{write:'3',read:'0',flush:'0',corruption:'2',generation:'0'}}],missing:['2']};
  const {window,log,press}=await boot(options({stats:summary}),{inventory:data});
  await press('Reset error counters');
  await press('Review',dialog(window));
  const text=dialog(window).textContent;
  assert.match(text,/Device 1 · \/dev\/sdbwrite 3 · corruption 2/);
  assert.match(text,/Device 2 is missing: its counts stay\./);
  assert.match(text,/It only clears the counts and repairs nothing\. The old values stay in the job\./);
  await press('Confirm',dialog(window));
  const execute=log.find(c=>c.action==='execute').payload;
  assert.equal(execute.action,'device-stats-reset');
  assert.deepEqual(JSON.parse(JSON.stringify(execute.payload)),{action:'device-stats-reset',ref:rootRef});
});
