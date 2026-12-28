import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const read = (p) => readFileSync(p, "utf8");
test("HTTP requests set request scope and cap native budgets", () => {
  const http = read("src/include/BTRDHttp.php");
  const readBody = http.slice(
    http.indexOf("function btrdHttpRead("),
    http.indexOf("function btrdApiIntent("),
  );
  const mutBody = http.slice(http.indexOf("function btrdHttpMutation("));
  assert.ok(readBody.includes("$ctx['request_scoped']=true;"));
  assert.ok(mutBody.includes("$ctx['request_scoped']=true;"));
  const proc = read("src/include/BTRDProcess.php");
  assert.ok(
    proc.includes("$requestScoped=($ctx['request_scoped']??false)===true"),
  );
  assert.ok(proc.includes("$wait=10;") && proc.includes("$timeout=min($timeout,$wait);"));
  assert.ok(
    proc.includes("Bounded request preview exceeded its execution limit"),
  );
});
test("archive preview traversal and execute re-plan are bounded", () => {
  const archive = read("src/include/BTRDArchive.php");
  const http = read("src/include/BTRDHttp.php");
  assert.ok(archive.includes("bool $boundedPreview=false"));
  assert.ok(
    archive.includes(
      "$maxEntries=$boundedPreview?2000:100000;$maxListings=$boundedPreview?128:100000",
    ),
  );
  assert.ok(
    archive.includes(
      "Archive preview exceeds the bounded directory listing limit",
    ),
  );
  assert.ok(
    archive.includes("Archive selection exceeds the bounded preview limit"),
  );
  assert.ok(http.includes("btrdArchivePlan($ctx,$payload['selection'],true)"));
});
test("retention preview uses a short-TTL cache and skips redundant dry-run when blocked", () => {
  const ret = read("src/include/BTRDRetention.php");
  assert.ok(ret.includes("'retention_previews'"));
  assert.ok(ret.includes("'expires'=>$now+60"));
  assert.ok(ret.includes("if($readOnly&&$unknown)$candidates=[];"));
  assert.ok(ret.includes("btrdStateCas($ctx,'retention_previews',$cacheId"));
});
test("ACL preview is bounded and restore preview hashes no file content", () => {
  const acl = read("src/include/BTRDACL.php");
  const perl = read("src/scripts/btrd-file-ops.pl");
  assert.ok(
    acl.includes(
      "'max_targets'=>($ctx['request_scoped']??false)===true?1000:100000",
    ),
  );
  assert.ok(perl.includes("my($root,$recursive,$max)=@_;$max//=100000;"));
  assert.ok(perl.includes("if@targets>=$max;"));
  assert.ok(perl.includes("entry($src,$path,\\%links,0)"));
  assert.ok(perl.includes("entry($dst,$to,\\%dstlinks,0)"));
  const entry = perl.slice(
    perl.indexOf("sub entry {"),
    perl.indexOf("sub names {"),
  );
  assert.ok(entry.includes("my$hash=$content//1;"));
  assert.ok(entry.includes("if($hash){my$digest=Digest::SHA->new(256);"));
  const verify = perl.slice(
    perl.indexOf("sub verify_rows {"),
    perl.indexOf("sub restore_files {"),
  );
  assert.ok(verify.includes("entry($source,$path,\\%source_links)"));
  assert.ok(verify.includes("entry($target,$to,\\%target_links)"));
});
test("Perl restore preview metadata omits content sha256 while full entry keeps it", () => {
  const code = `require './src/scripts/btrd-file-ops.pl';no warnings 'redefine';*internal_root_guard=sub{};*parent_of=sub{return(undef,'x')};my$s={type=>'file',ino=>'2',mode=>0100644,uid=>0,gid=>0,size=>3,mtime=>'1:0',ctime=>'1:0'};*child_sig=sub{return$s};*sig=sub{return$s};*xattrs=sub{return{}};*open_beneath=sub{open(my$fh,'<','/dev/null')or die$!;return$fh};my$a=entry(undef,'x',{},0);my$b=entry(undef,'x',{});print JSON::PP->new->canonical->encode({preview=>exists$a->{metadata}{sha256}?1:0,full=>exists$b->{metadata}{sha256}?1:0,size=>$a->{metadata}{size}});`;
  const out = JSON.parse(
    execFileSync("perl", ["-e", code], { encoding: "utf8" }),
  );
  assert.deepEqual(out, { preview: 0, full: 1, size: 3 });
});
