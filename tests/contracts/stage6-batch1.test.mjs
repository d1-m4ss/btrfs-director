import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(path, "utf8");

// Pure-Node source guards for Stage 6 batch 1. Behavioral PHP contract tests live in the
// php-wasm suites (jobs/explorer/runtime-review); the native timeout proof lives in tests/native/faults.php.

test("native timeout terminates non-session-leader children with bounded waits before closing", () => {
  const source = read("src/include/BTRDProcess.php");
  assert.ok(source.includes("function btrdNativeTerminate("));
  const terminate = source.slice(
    source.indexOf("function btrdNativeTerminate("),
    source.indexOf("function btrdNativeProcess("),
  );
  assert.ok(terminate.indexOf("proc_terminate($process,15)") >= 0);
  assert.ok(
    terminate.indexOf("proc_terminate($process,9)") >
      terminate.indexOf("proc_terminate($process,15)"),
  );
  assert.ok(
    (terminate.match(/hrtime\(true\)\+(2e9|\$grace)/g) || []).length >= 2,
    "SIGTERM and SIGKILL waits are both bounded",
  );
  const body = source.slice(
    source.indexOf("function btrdNativeProcess("),
    source.indexOf("function btrdProcessIdentity("),
  );
  assert.ok(body.includes("btrdNativeTerminate($process)"));
  assert.ok(
    body.indexOf("btrdNativeTerminate($process)") <
      body.indexOf("btrdFail('PROCESS_LIMIT'"),
    "child terminates before PROCESS_LIMIT",
  );
  assert.ok(
    body.includes("($identity['pgid']??null)===$identity['pid']"),
    "native cancel only for a verified session leader",
  );
  assert.ok(
    body.includes("['cancel'=>false]"),
    "nested cancellation never recurses",
  );
});

test("lifecycle transition waits boundedly instead of failing immediately on shared admission", () => {
  const source = read("src/include/BTRDRuntime.php");
  const enter = source.slice(
    source.indexOf("function btrdRuntimeTransitionEnter("),
    source.indexOf("function btrdRuntimeStart("),
  );
  assert.ok(enter.includes("int $waitMilliseconds=30000"));
  assert.ok(
    enter.includes("while(!flock($gate,LOCK_EX|LOCK_NB))") &&
      enter.includes("usleep(100000)"),
  );
  assert.ok(enter.includes("btrdFail('RUNTIME_BUSY'"));
});

test("cancel and dispatcher finish serialize on one job gate and merge CAS conflicts", () => {
  const jobs = read("src/include/BTRDJobs.php"),
    worker = read("src/include/BTRDWorker.php");
  assert.ok(
    jobs.includes("function btrdJobTransitionGate(") &&
      jobs.includes("function btrdJobMerge("),
  );
  assert.ok(jobs.includes("'/.transition-'.hash('sha256',$jobId)"));
  const cancel = jobs.slice(
    jobs.indexOf("function btrdCancel("),
    jobs.indexOf("function btrdReconcileJobs("),
  );
  assert.ok(cancel.includes("btrdJobTransitionGate($ctx,$jobId)"));
  assert.ok(
    cancel.indexOf("btrdJobTransitionGate") <
      cancel.indexOf("finally{flock($gate,LOCK_UN)"),
  );
  assert.ok(
    cancel.includes("'CANCEL_FAILED'"),
    "terminator failures become explicit recovery",
  );
  const finish = worker.slice(
    worker.indexOf("function btrdDispatchFinish("),
    worker.indexOf("function btrdDispatchWorker("),
  );
  assert.ok(finish.includes("btrdJobTransitionGate($ctx,$jobId)"));
  assert.ok(
    finish.includes("'CANCEL_UNVERIFIED'") &&
      finish.includes("cancel_requested"),
  );
  assert.ok(finish.includes("btrdArchiveReferencesRelease($ctx,$job)"));
});

test("reused PID without the job marker counts as a quiet worker for recovery and reconciliation", () => {
  const source = read("src/include/BTRDRecovery.php");
  const quiet = source.slice(
    source.indexOf("function btrdRecoveryProcessQuiet("),
    source.indexOf("function btrdRecoveryStableMatch("),
  );
  assert.ok(
    quiet.includes(
      "if(in_array($error->errorCode,['PROCESS_GONE','PROCESS_OWNERSHIP_UNPROVEN','PROCESS_IDENTITY_UNKNOWN'],true))return true;throw$error;",
    ),
  );
});

test("terminal archive jobs release and stop reporting their archive reference", () => {
  const refs = read("src/include/BTRDReferences.php"),
    jobs = read("src/include/BTRDJobs.php"),
    worker = read("src/include/BTRDWorker.php"),
    archive = read("src/include/BTRDArchive.php");
  assert.ok(refs.includes("function btrdArchiveReferencesRelease("));
  assert.ok(
    refs.includes("if($row['kind']==='archive'&&isset($row['job_id']))"),
  );
  assert.ok(jobs.includes("btrdArchiveReferencesRelease($ctx,$job)"));
  assert.ok(worker.includes("btrdArchiveReferencesRelease($ctx,$job)"));
  assert.ok(archive.includes("'kind'=>'archive','state'=>'running','job_id'"));
});
