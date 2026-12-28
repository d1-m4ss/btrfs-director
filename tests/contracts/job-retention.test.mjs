import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scenario } from "../php-runtime.mjs";

const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const uuid = "cccccccc-cccc-4ccc-8ccc-000000000001";
const auth = {
  authenticated: true,
  method: "POST",
  csrf_valid: true,
  session_id: "retention",
};
const fixture = {
  settings: {
    native_helper: "/helper",
    helper_sha256: createHash("sha256").update("verified").digest("hex"),
    auth,
  },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
  },
  process_results: [],
};
const now = 2_000_000_000;
const old = now - 8 * 86400;
const recent = now - 6 * 86400;
const setup = `$ref=['fsid'=>'${fsid}','uuid'=>'${uuid}','subvol_id'=>'256','path_token'=>'ZGF0YQ','mount_identity'=>'m'];
$job=static fn($state,$updated,$extra=[])=>$extra+['schema'=>1,'type'=>'snapshot','state'=>$state,'definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'created'=>$updated,'updated'=>$updated,'stages'=>[],'retained'=>[]];
$clock=${now};$ctx['clock']=static function()use(&$clock){return $clock;};
$left=static function()use($ctx){$ids=array_column(btrdStateList($ctx,'jobs'),'id');sort($ids);return $ids;};
$scheduler=array_replace($ctx,['auth'=>['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'director-scheduler']]);`;

test("finished jobs are kept seven days unless the setting says otherwise", async () => {
  const out = await scenario(
    `${setup}$refused=static function($input,$context){try{btrdHttpMutation('preferences_save',$input,$context);return 'saved';}catch(BTRDException$e){return $e->errorCode;}};
    $first=btrdHttpRead('preferences',[],$ctx);$history=btrdHistory($ctx,[])['policy'];
    $saved=btrdHttpMutation('preferences_save',['job_retention_days'=>30],$ctx);
    $codes=[$refused(['job_retention_days'=>-1],$ctx),$refused(['job_retention_days'=>4000],$ctx),$refused(['job_retention_days'=>'7'],$ctx),$refused(['job_retention_days'=>1],array_replace($ctx,['auth'=>array_replace($ctx['auth'],['csrf_valid'=>false])]))];
    return ['first'=>$first,'history'=>$history,'saved'=>$saved,'again'=>btrdHttpRead('preferences',[],$ctx),'codes'=>$codes];`,
    fixture,
  );
  const extra = { menu_location: "Main:2", subvolume_exclusion: "", notifications_enabled: true, space_warning_percent: 80, space_critical_percent: 90, snap_max_days_alert: 30, snap_prefix: "", snap_pattern: "Y-m-d-His", snapshot_folder: "", show_subvolume_sizes: true };
  for (const answer of [out.first, out.saved, out.again]) {
    delete answer.destructive_mode; delete answer.destructive_actions; delete answer.destructive_shrink_actions;
  }
  assert.deepEqual(out.first, { job_retention_days: 7, refresh_hdd: 0, refresh_ssd: 30, ...extra });
  assert.deepEqual(out.history, { days: 7 });
  assert.deepEqual(out.saved, { job_retention_days: 30, refresh_hdd: 0, refresh_ssd: 30, ...extra });
  assert.deepEqual(out.again, { job_retention_days: 30, refresh_hdd: 0, refresh_ssd: 30, ...extra });
  assert.deepEqual(out.codes, [
    "INVALID_INPUT",
    "INVALID_INPUT",
    "INVALID_INPUT",
    "CSRF_INVALID",
  ]);
});

test("cleanup removes only old finished records that nothing else needs", async () => {
  const out = await scenario(
    `${setup}btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'enabled'=>false,'source'=>$ref]);
    foreach([
      'done'=>$job('completed',${old}),'failed'=>$job('failed',${old}),'cancelled'=>$job('cancelled',${old}),
      'released'=>$job('completed',${old},['retained'=>[['reason'=>'native-create-stage']]]),
      'recent'=>$job('completed',${recent}),'queued'=>$job('queued',${old}),'running'=>$job('running',${old}),
      'recovery'=>$job('recovery_required',${old}),
      'original'=>$job('completed',${old},['retained'=>[['reason'=>'retained-original','ref'=>$ref]]]),
      'scrub'=>$job('completed',${old},['type'=>'scrub-start']),
      'journal'=>$job('completed',${old}),
      'older'=>$job('completed',${old}-200,['definition_id'=>'p1']),
      'verified'=>$job('completed',${old}-100,['definition_id'=>'p1']),
      'newest'=>$job('failed',${old},['definition_id'=>'p1']),
    ]as$id=>$row)btrdStateCas($ctx,'jobs',$id,0,$row);
    btrdStateCas($ctx,'dispatches','done',0,['schema'=>1]);
    btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'scrub']);
    btrdStateCas($ctx,'retention_journal','journal-0',0,['schema'=>1,'job_id'=>'journal','definition_id'=>'p1','entries'=>[]]);
    $result=btrdHistoryExpire($scheduler);
    return ['deleted'=>$result['deleted'],'left'=>$left(),'dispatches'=>count(btrdStateList($ctx,'dispatches'))];`,
    fixture,
  );
  // Recorded results stay, as with "Delete finished jobs" without Everything.
  assert.equal(out.deleted, 4);
  assert.deepEqual(out.left, [
    "journal",
    "newest",
    "original",
    "queued",
    "recent",
    "recovery",
    "released",
    "running",
    "scrub",
    "verified",
  ]);
  assert.equal(out.dispatches, 0);
});

test("a closed replace that may still go on stays with the cleanup and Delete finished jobs, not with Everything", async () => {
  const out = await scenario(
    `${setup}foreach(['left'=>'unreadable','ended'=>'cancelled']as$id=>$outcome)btrdStateCas($ctx,'jobs',$id,0,$job('failed',${old},['type'=>'device-replace','device_outcome'=>$outcome]));
    $expired=btrdHistoryExpire($scheduler)['deleted'];$afterCleanup=$left();
    $finished=btrdHistoryDeleteFinished($ctx,[]);$afterFinished=$left();$all=btrdHistoryDeleteFinished($ctx,['everything'=>true])['deleted'];
    return ['expired'=>$expired,'cleanup'=>$afterCleanup,'finished'=>$finished,'left'=>$afterFinished,'all'=>$all,'end'=>$left()];`,
    fixture,
  );
  assert.equal(out.expired, 1);
  assert.deepEqual(out.cleanup, ["left"]);
  assert.equal(out.finished.deleted, 0);
  assert.match(out.finished.message, /Kept 1: 1 needed to control a replace that may go on/);
  assert.deepEqual(out.left, ["left"]);
  assert.equal(out.all, 1);
  assert.deepEqual(out.end, []);
});

test("cleanup runs at most hourly, only for the scheduler, and never at zero days", async () => {
  const out = await scenario(
    `${setup}$add=static fn($id)=>btrdStateCas($ctx,'jobs',$id,0,$job('completed',${old}));
    try{btrdHistoryExpire($ctx);$web='ran';}catch(BTRDException$e){$web=$e->errorCode;}
    btrdHttpMutation('preferences_save',['job_retention_days'=>0],$ctx);$add('a');$off=btrdHistoryExpire($scheduler)['deleted'];
    btrdHttpMutation('preferences_save',['job_retention_days'=>7],$ctx);$first=btrdHistoryExpire($scheduler)['deleted'];
    $add('b');$clock+=600;$soon=btrdHistoryExpire($scheduler)['deleted'];$clock+=3600;$later=btrdHistoryExpire($scheduler)['deleted'];
    return ['web'=>$web,'off'=>$off,'first'=>$first,'soon'=>$soon,'later'=>$later];`,
    fixture,
  );
  assert.deepEqual(out, {
    web: "GRANT_REQUIRED",
    off: 0,
    first: 1,
    soon: 0,
    later: 1,
  });
});

test("a replication reports which source snapshot each receiver verified", async () => {
  const out = await scenario(
    `${setup}$timing=['timezone'=>'UTC','frequency'=>'daily','hour'=>3,'minute'=>0];
    btrdStateCas($ctx,'definitions','r1',0,['schema'=>1,'kind'=>'replication','enabled'=>false,'source'=>$ref,'timing'=>$timing,'targets'=>[['id'=>'t1','type'=>'local'],['id'=>'t2','type'=>'ssh']]]);
    btrdStateCas($ctx,'references',hash('sha256','r1:t1'),0,['schema'=>1,'kind'=>'replication-parent','state'=>'active','definition_id'=>'r1','target_id'=>'t1','reachable'=>true,'source'=>array_replace($ref,['uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000009'])]);
    return btrdScheduledDefinitions($ctx)[0]['verified_sources'];`,
    fixture,
  );
  assert.deepEqual(out, [
    { target_id: "t1", uuid: "cccccccc-cccc-4ccc-8ccc-000000000009" },
    { target_id: "t2", uuid: null },
  ]);
});
