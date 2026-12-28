<?php
declare(strict_types=1);
// Sanitized support bundle, ported from ZFS Director (ZFSMCompatibility.php). Allowlisted fields of stored
// records only: never credentials, settings, job payloads, raw job errors, hook text or private paths. A filesystem
// is named by its pool name (/mnt/<pool>), as ZFS Director names a pool; any other mount point is left out.
// Nothing is read from a disk and nothing is written.

function btrdBundleText(mixed $value,int $limit=200): string {
 if(!is_string($value))return'Unknown';
 $text=trim((string)preg_replace('/[\x00-\x1F\x7F]+/',' ',$value));
 // Paths first, then the two maskers of the project; the cut is last so that no half of a secret survives it.
 $text=(string)preg_replace('/(?<=^|[\s"\'(\[=:])\/(?!dev\/)[^\s"\'\)\]]+/','[path-redacted]',$text);
 $text=btrdRedact(btrdHookMask($text));
 $text=strlen($text)>$limit?(string)preg_replace('/(?:[\xC2-\xDF]|[\xE0-\xEF][\x80-\xBF]?|[\xF0-\xF4][\x80-\xBF]{0,2})$/','',substr($text,0,$limit)):$text;
 return$text===''?'Unknown':$text;
}
/** A code or a name of ours; anything else is dropped. */
function btrdBundleCode(mixed $value): ?string {return is_string($value)&&preg_match('/^[A-Za-z0-9_.-]{1,64}$/D',$value)===1?$value:null;}
function btrdBundleUnraidVersion(array $ctx): string {
 $file=$ctx['paths']['unraid_version']??'/etc/unraid-version';
 if(is_link($file)||!is_file($file)||filesize($file)>4096)return'Unknown';
 return preg_match('/^\s*version\s*=\s*"?([A-Za-z0-9][A-Za-z0-9._-]{0,39})"?\s*$/m',(string)@file_get_contents($file,false,null,0,4096),$match)?$match[1]:'Unknown';
}
function btrdBundlePluginVersion(): string {
 foreach(['liveplugin.json','plugin.json']as$name){
  $file=dirname(__DIR__).'/'.$name;if(is_link($file)||!is_file($file)||filesize($file)>65536)continue;
  $data=json_decode((string)@file_get_contents($file,false,null,0,65536),true,32);
  if(is_array($data)&&btrdBundleCode($data['version']??null)!==null)return$data['version'];
 }
 return'Unknown';
}
function btrdBundleFilesystem(array $fs): array {
 $d=is_array($fs['diagnostics']??null)?$fs['diagnostics']:[];
 $pick=static function(array $rows,array $keys,int $limit): array {$out=[];foreach(array_slice($rows,0,$limit)as$row){if(!is_array($row))continue;$item=[];foreach($keys as$key)if(array_key_exists($key,$row))$item[$key]=is_string($row[$key])?btrdBundleText($row[$key],80):(is_array($row[$key])?array_map(static fn($v)=>btrdBundleText($v,40),array_slice($row[$key],0,8)):$row[$key]);$out[]=$item;}return$out;};
 $issues=[];foreach(array_slice(is_array($fs['issues']??null)?$fs['issues']:[],0,20)as$issue)if(($code=btrdBundleCode($issue['code']??null))!==null)$issues[]=$code;
 return['name'=>preg_match('/^\/mnt\/(?!disks$|user$|remotes$)([^\/]+)$/D',(string)($fs['mountpoint']??''),$pool)===1?btrdBundleText($pool[1],64):'[path-redacted]','checked_at'=>$fs['checked_at']??null,'health'=>btrdBundleCode($d['health']??null)??'unknown','complete'=>$d['complete']??null,'readonly'=>$d['readonly']??null,
  'reasons'=>array_map('btrdBundleText',array_slice(is_array($d['warnings']??null)?$d['warnings']:[],0,50)),
  'profiles'=>$pick(is_array($d['profiles']??null)?$d['profiles']:[],['kind','profile','total_bytes','used_bytes','space_level'],32),
  'devices'=>$pick(is_array($d['devices']??null)?$d['devices']:[],['devid','path','state','kernel_state','health','missing','total_bytes','used_bytes','errors'],64),
  'issues'=>$issues];
}
function btrdDiagnosticBundle(array $ctx): array {
 $bundle=['schema'=>1,'generated_at'=>gmdate('c'),
  'compatibility'=>['collected_at'=>gmdate('c'),'plugin'=>btrdBundlePluginVersion(),'php'=>PHP_VERSION,'architecture'=>btrdBundleText(php_uname('m'),40),'kernel'=>btrdBundleText(php_uname('r'),80),'unraid'=>btrdBundleUnraidVersion($ctx),'btrfs_progs'=>'Unknown'],
  'filesystems'=>[],'jobs'=>['counts'=>['active'=>0,'needs_attention'=>0,'completed'=>0],'items'=>[]],'audit'=>['entries'=>[]]];
 // The stored results of the last check.
 try{
  $inventory=btrdStoredInventory($ctx);
  foreach(array_slice($inventory['filesystems'],0,16)as$fs){
   $progs=$fs['diagnostics']['platform']['btrfs_progs']??null;if(is_string($progs))$bundle['compatibility']['btrfs_progs']=btrdBundleText($progs,80);
   $fs['issues']=array_values(array_filter($inventory['issues'],static fn($issue)=>($issue['mountpoint']??null)===($fs['mountpoint']??null)));
   $bundle['filesystems'][]=btrdBundleFilesystem($fs);
  }
 }catch(Throwable){$bundle['filesystems_error']='Filesystem diagnostics unavailable';}
 // Jobs: summaries only, never payloads or error messages.
 try{
  $jobs=btrdStateList($ctx,'jobs');
  foreach($jobs as$job)$bundle['jobs']['counts'][in_array($job['state']??null,['queued','running'],true)?'active':(in_array($job['state']??null,['failed','recovery_required'],true)?'needs_attention':'completed')]++;
  usort($jobs,static fn($a,$b)=>($b['updated']??0)<=>($a['updated']??0));
  foreach(array_slice($jobs,0,50)as$job){
   $stages=$job['stages']??[];$last=$stages?end($stages):null;
   $bundle['jobs']['items'][]=array_filter(['id'=>btrdBundleCode($job['id']??null),'type'=>btrdBundleCode($job['type']??null),'state'=>btrdBundleCode($job['state']??null),'stage'=>btrdBundleCode($last['name']??null),'created'=>$job['created']??null,'updated'=>$job['updated']??null,'finished_at'=>$job['finished_at']??null,'error_code'=>btrdBundleCode($job['error']??null)],static fn($v)=>$v!==null);
  }
 }catch(Throwable){$bundle['jobs_error']='Job summaries unavailable';}
 // Audit: what happened and with which code; no commands, targets or records.
 try{
  $audit=btrdStateReadOptional($ctx,'audit','events');
  foreach(array_slice($audit['entries']??[],-100)as$entry){
   $event=is_array($entry['event']??null)?$entry['event']:[];
   $bundle['audit']['entries'][]=array_filter(['time'=>$entry['time']??null,'action'=>btrdBundleCode($event['action']??null),'code'=>btrdBundleCode($event['code']??null),'count'=>is_int($event['count']??null)?$event['count']:null],static fn($v)=>$v!==null);
  }
 }catch(Throwable){$bundle['audit_error']='Audit history unavailable';}
 return$bundle;
}
