// The jobs answer says whether a job's ZIP still exists and until when.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scenario } from "../php-runtime.mjs";

const fixture = {
  settings: {
    native_helper: "/helper",
    helper_sha256: createHash("sha256").update("verified").digest("hex"),
    auth: { authenticated: true, method: "POST", csrf_valid: true, session_id: "s" },
  },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
  },
  process_results: [],
};

test("history rows carry the state and expiry of their archive", async () => {
  const out = await scenario(
    `$ref=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000001','subvol_id'=>'256','path_token'=>'ZGF0YQ','mount_identity'=>'m'];
    $ids=['kept'=>str_repeat('ab',24),'gone'=>str_repeat('cd',24)];
    btrdStateCas($ctx,'artifact_records',$ids['kept'],0,['schema'=>1,'state'=>'complete','created'=>10,'expires'=>9999999999,'session_hash'=>'x','ref'=>$ref]);
    file_put_contents(btrdStateDirectory($ctx,'artifacts').'/'.$ids['kept'].'.zip','zip');chmod('/state/artifacts/'.$ids['kept'].'.zip',0600);
    foreach($ids as$name=>$id)btrdStateCas($ctx,'jobs',$name,0,['schema'=>1,'type'=>'archive','state'=>'completed','definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'created'=>10,'updated'=>10,'stages'=>[['name'=>'archive-staging','time'=>10,'evidence'=>['artifact_id'=>$id]]],'retained'=>[]]);
    btrdStateCas($ctx,'jobs','plain',0,['schema'=>1,'type'=>'snapshot','state'=>'completed','definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'created'=>10,'updated'=>10,'stages'=>[],'retained'=>[]]);
    $rows=array_column(btrdHistory($ctx,[])['jobs'],null,'id');
    return ['kept'=>$rows['kept']['artifact']??null,'gone'=>$rows['gone']['artifact']??null,'plain'=>array_key_exists('artifact',$rows['plain']),'ids'=>$ids];`,
    fixture,
  );
  assert.deepEqual(out.kept, { id: out.ids.kept, state: "complete", expires: 9999999999 });
  assert.deepEqual(out.gone, { id: out.ids.gone, state: "removed", expires: 0 });
  assert.equal(out.plain, false);
});
