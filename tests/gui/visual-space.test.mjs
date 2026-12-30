// Screenshots and overflow checks of the S08-S10 screens with synthetic data only.
// PNGs are written when BTRD_LANE_B_VISUAL_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inventoryWith, subvolume} from './support.mjs';
import {diagnostics, quotaState} from './space-quota.fixture.mjs';

const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
const css=['./unraid-stock.css','../../src/frontend/tokens.css','../../src/frontend/components.css','../../src/frontend/BTRDWorkspace.css'].map(read).join('\n');
const script=read('../../src/frontend/BTRDWorkspace.js');

export function scenarioData(){
  const data=subvolume('data','b');data.ref.subvol_id='256';
  const inventory=inventoryWith([data]);
  inventory.capabilities.quota={available:true};
  inventory.capabilities.defrag={available:true};
  return {inventory,diagnostics,quota:quotaState({},{alerts:[{severity:'warning',reason:'Qgroup 0/256 uses 83.3% of its referenced limit.'}]})};
}

/** Each screen: how to get there from a fresh page. */
export const screens=[
  {stage:'S08',name:'filesystem-space',async open(page){await subvolumes(page);await page.click('[data-ref-fsid="a"]');await page.waitForSelector('.btrd-usage-table');await page.locator('.btrd-usage-values').scrollIntoViewIfNeeded();}},
  {stage:'S08',name:'subvolume-space',data:()=>({replies:{space_du:{ok:true,total:String(120*1024**3),exclusive:String(24*1024**3),set_shared:String(96*1024**3),partial:false}}}),async open(page){await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('[data-space-du]');await page.waitForSelector('.btrd-space-du dl');await page.locator('[data-space-du]').scrollIntoViewIfNeeded();}},
  {stage:'S08',name:'quota-dialog',async open(page){await subvolumes(page);await page.click('[data-ref-fsid="a"]');await page.click('button:text-is("Quota settings")');await page.waitForSelector('[role="dialog"] .btrd-quota-table');}},
  {stage:'S08',name:'quota-disable-review',async open(page){await subvolumes(page);await page.click('[data-ref-fsid="a"]');await page.click('button:text-is("Quota settings")');await page.selectOption('[role="dialog"] [name="quota_action"]','disable');await page.click('[role="dialog"] button:text-is("Review")');await page.waitForSelector('[role="dialog"] [name="acknowledge"]');await page.locator('[role="dialog"] [name="acknowledge"]').scrollIntoViewIfNeeded();}},
  {stage:'S08',name:'subvolume-filter-note',data:()=>({inventory:filtered}),async open(page){await subvolumes(page);await page.waitForSelector('[data-filtered-objects]');}},
  {stage:'S08',name:'subvolume-filter-setting',data:()=>({replies:{preferences:{menu_location:'Main:2',subvolume_exclusion:'^pool/temp(?:/|$)'},preferences_preview:{valid:true,snapshot_preview:'subvolume-2026-12-26-000000-<id>-xxxx',errors:{}},credentials:[],hooks:{hooks:[],directory:''}}}),async open(page){await page.click('button:has-text("Settings")');await page.click('summary:text-is("General settings")');await page.click('summary:text-is("Advanced")');await page.locator('[name="subvolume_exclusion"]').scrollIntoViewIfNeeded();await page.locator('button:text-is("Save subvolume filter")').scrollIntoViewIfNeeded();}},
  {stage:'S08',name:'retention-reasons',data:()=>({replies:{definitions:[policy],retention_plan:retention}}),async open(page){await page.click('button:has-text("Snapshot Policies")');await page.evaluate(()=>[...document.querySelectorAll('button')].find((node)=>node.textContent==='Preview retention').click());await page.waitForSelector('.btrd-retention-table');}},
  {stage:'S08',name:'hooks-help',data:()=>({replies:{hooks:{directory:'/boot/config/plugins/btrfs.director/hooks',hooks:[{name:'stop.sh',usable:true}]}}}),async open(page){await page.click('button:has-text("Snapshot Policies")');await page.click('button:text-is("New policy")');await page.waitForSelector('.btrd-policy-hooks li');await page.locator('.btrd-policy-hooks li').last().scrollIntoViewIfNeeded();}},
  {stage:'S08',name:'device-jobs',data:()=>({replies:{jobs:deviceJobs}}),async open(page){await page.click('button:has-text("Jobs")');await page.click('[data-job-id="j1"] summary');await page.waitForSelector('[data-job-id="j1"] .btrd-job-body');}},
  {stage:'S08',name:'usage-card',data:()=>({replies:{usage:usageReply}}),async open(page){await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('[data-usage-check]');await page.waitForSelector('.btrd-usage-references');await page.locator('[data-usage-check]').scrollIntoViewIfNeeded();}},
  {stage:'S09',name:'compression-card',data:()=>({inventory:compressed,replies:{compression_probe:measured}}),async open(page){await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('[data-compression-measure]');await page.waitForSelector('.btrd-compression-measure dl');await page.locator('[data-compression-measure]').scrollIntoViewIfNeeded();}},
  {stage:'S10',name:'defrag-form',async open(page){await defrag(page);await page.waitForSelector('[role="dialog"] select[name="compression"]');}},
  {stage:'S10',name:'defrag-review',data:()=>({summary:review}),async open(page){await defrag(page);await page.click('[role="dialog"] button:text-is("Review")');await page.waitForSelector('[role="dialog"] .btrd-confirmation-values');}},
  {stage:'R6',name:'property-read-only',async open(page){await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('[data-tab="properties"]');await page.click('button:has-text("Change property")');await page.selectOption('[role="dialog"] [name="property"]','ro');}},
  {stage:'R6',name:'quota-limit',async open(page){await subvolumes(page);await page.click('[data-ref-fsid="a"]');await page.click('button:text-is("Quota settings")');await page.waitForSelector('[role="dialog"] .btrd-quota-table');await page.selectOption('[role="dialog"] [name="qgroup"]','0/256');await page.click('[role="dialog"] button:text-is("Review")');}},
  {stage:'R6',name:'running-now',data:()=>({replies:{jobs:{active:[],jobs:[],total:0,offset:0,limit:10,running:1,operation:{job:'j1',label:'the scrub of /mnt/pool',minutes:12,blocks:true}}}}),async open(page){await page.waitForSelector('.btrd-operation-bar:not([hidden])');}},
  {stage:'R6',name:'restore-refused',data:()=>({inventory:restorable,replies:{files:restoreFiles,review:{reject:'IDENTITY_CHANGED'}}}),async open(page){await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('[data-tab="snapshots"]');await page.click('tr[data-snapshot-uuid="c"] button:text-is("File Manager / Diff")');await page.click('input[aria-label="Select a.conf"]');await page.click('button[aria-label="Restore files"]');await page.click('button:text-is("Review restore")');}},
  {stage:'R6',name:'policy-of-unreadable-filesystem',data:()=>({inventory:broken,replies:{definitions:[{...policy,enabled:true,source:{...policy.source,fsid:'z'}}]}}),async open(page){await page.click('button:has-text("Snapshot Policies")');await page.click('text=nightly');await page.waitForSelector('button:text-is("Disable") >> visible=true');}},
  {stage:'R6',name:'filter-error',data:()=>({inventory:{...filtered,filter_error:'The subvolume filter in Settings could not be applied (Backtrack limit exhausted), so nothing is hidden.'}}),async open(page){await subvolumes(page);await page.waitForSelector('[data-filter-error]');}},
];
const restorable=inventoryWith([subvolume('data','b'),subvolume('data-snap','c',{ro:true,parent_uuid:'b'})]);
const restoreFiles={entries:[{name:'a.conf',type:'file',path_token:Buffer.from('a.conf').toString('base64url'),size:12,mtime:1798000000,mode:33188,uid:0,gid:0}],total:1,offset:0,limit:100,display_path:'/',parent_token:''};
const broken=(()=>{
  const value=inventoryWith([subvolume('data','b')]);
  value.filesystems.push({fsid:'z',mountpoint:'/mnt/broken',ro:false,complete:false,checked:true,subvolumes:[],root_ref:{kind:'filesystem',fsid:'z',subvol_id:'5'}});
  value.complete=value.mutable=false;value.issues=[{mountpoint:'/mnt/broken',code:'NATIVE_DISCOVERY_FAILED',message:'This disk could not be checked'}];
  return value;
})();
const filtered=(()=>{
  const data=subvolume('data','b');data.ref.subvol_id='256';
  return inventoryWith([data,subvolume('temp','t',{hidden_by_filter:true}),subvolume('temp/cache','u',{hidden_by_filter:true})]);
})();
const policy={id:'p1',kind:'policy',revision:2,name:'nightly',source:subvolume('data','b').ref,timing:{frequency:'daily',hour:3,minute:0,timezone:'UTC'},retention:{daily:7,weekly:4},targets:[],cleanup:true,enabled:false};
const kept={'btrd_p1.20261226T030000+0000':'latest','btrd_p1.20261225T030000+0000':'daily','btrd_p1.20261220T030000+0000':'weekly','btrd_p1.20261201T030000+0000':'protected','btrd_p1.20261101T030000+0000':'replication','manual-before-update':'foreign'};
const retention={blocked:false,keep:Object.keys(kept),delete:[{ref:{uuid:'btrd_p1.20261001T030000+0000'},target_id:null}],decisions:{'snapshots/p1':{keep:Object.keys(kept),delete:[],reasons:kept}},targets:[],warnings:[]};
const poolRoot={kind:'filesystem',fsid:'a',subvol_id:'5',mount_identity:{root_token:Buffer.from('/mnt/pool').toString('base64url')}};
const disks={device_plan:{devid:'2',current:{path:'/dev/sdc',model:'WDC WD40EFZX-68AWUN0',serial:'WD-WX12D80OLD2',total_bytes:'4000787030016',by_id:'/dev/disk/by-id/ata-WDC_WD40EFZX_WD-WX12D80OLD2'},device:{path:'/dev/sdd',model:'WDC WD80EFZZ-68BTXN0',serial:'WD-CA3NEW9',bytes:'8001563222016',by_id:'/dev/disk/by-id/ata-WDC_WD80EFZZ_WD-CA3NEW9'}}};
const deviceJobs={jobs:[{id:'j1',type:'device-replace',state:'completed',scope:{objects:[poolRoot],targets:[]},payload:disks,stages:[],created:1798000000}],active:[],total:1};
const review={ok:true,path:'/mnt/pool/data',compression:'zstd',reserve_bytes:String(800*1024**3),free_bytes:String(2510*1024**3),snapshots:4,nested:1,measured:{files:2000,data_bytes:String(120*1024**3),shared_bytes:String(96*1024**3),compressed_bytes:'0',truncated:true}};
async function defrag(page){
  await subvolumes(page);await page.click('[data-ref-uuid="b"]');await page.click('.btrd-tabs button:has-text("Actions")');await page.click('[data-action="defrag"]');
}
const compressed=(()=>{
  const data=subvolume('data','b');data.ref.subvol_id='256';
  Object.assign(data,{compression:'none',compression_property:'',compression_effective:{algorithm:'zstd',level:'3',source:'mount',forced:false}});
  const inventory=inventoryWith([data]);inventory.capabilities.quota={available:true};
  inventory.filesystems[0].compression_mount={algorithm:'zstd',level:'3',force:false};
  return inventory;
})();
const measured={files:2000,data_bytes:String(12*1024**3),compressed_bytes:String(7*1024**3),shared_bytes:String(2*1024**3),unreadable_entries:0,skipped_nested:1,truncated:true};
const usageReply={
  smb:{status:'known',entries:[{name:'data',path:'/mnt/pool/data'}],reason:''},
  nfs:{status:'known',entries:[],reason:''},
  docker:{status:'known',entries:[{name:'web',state:'running',path:'/mnt/pool',destination:'/srv',evidence:'parent_folder'}],reason:''},
  vm:{status:'unavailable',entries:null,reason:'Trusted Libvirt client is unavailable'},
};
async function subvolumes(page){
  await page.click('button:has-text("Subvolumes")');
}

test('S08-S10 screens fit desktop and narrow viewports in both themes',async(t)=>{
  if(!existsSync(chrome)){t.skip('Google Chrome unavailable');return;}
  const {chromium}=await import('playwright');
  const root=process.env.BTRD_LANE_B_VISUAL_DIR?resolve(process.env.BTRD_LANE_B_VISUAL_DIR):null;
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  const data=scenarioData();
  try{
    for(const theme of ['black','white'])for(const [width,height] of [[1440,900],[1280,800],[390,844]])for(const screen of screens.filter((item)=>!process.env.BTRD_LANE_B_STAGE||item.stage===process.env.BTRD_LANE_B_STAGE)){
      const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
      const page=await context.newPage();
      const errors=[];page.on('pageerror',(error)=>errors.push(error.message));
      const html=`<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${css}\nbody{margin:0;padding:12px;background:var(--bg-canvas,${theme==='black'?'#09090b':'#fff'});}</style></head><body data-theme="${theme}"><div id="btrfs-director" data-palette="${theme}"></div></body></html>`;
      await page.route('https://fixture.invalid/**',(route)=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
      await page.goto('https://fixture.invalid/');
      await page.addScriptTag({content:script});
      await page.evaluate(async([values,theme])=>{
        const api=async(action,payload)=>{
          if(action in (values.replies||{})){const reply=values.replies[action];if(reply?.reject)throw new Error(reply.reject);return reply;}
          if(action==='inventory'||action==='refresh')return values.inventory;
          if(action==='overview')return {timestamp:1,filesystems:[{fsid:'a',mountpoint:'/mnt/pool',health:'healthy',diagnostics:values.diagnostics}],alerts:[],protection:[]};
          if(action==='diagnostics')return values.diagnostics;
          if(action==='quota_state')return values.quota;
          if(action==='definitions'||action==='jobs'||action==='credentials')return [];
          if(action==='review')return {action:payload.action,token:'signed',summary:values.summary,scope:payload};
          return {};
        };
        await window.btrdCreateWorkspace({root:document.getElementById('btrfs-director'),api,theme}).refresh();
      },[{...data,...(screen.data?screen.data():{})},theme]);
      try{await screen.open(page);}catch(error){await page.screenshot({path:"/tmp/agent-r6-fail.png"});throw error;}
      const label=`${screen.stage} ${screen.name} ${theme} ${width}x${height}`;
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1),false,'Horizontal overflow: '+label);
      assert.deepEqual(errors,[],'Page errors: '+label);
      if(root&&width!==390){const directory=resolve(root,screen.stage);mkdirSync(directory,{recursive:true});await page.screenshot({path:resolve(directory,`${screen.name}-${theme}-${width}x${height}.png`)});}
      await context.close();
    }
  }finally{await browser.close();}
});
