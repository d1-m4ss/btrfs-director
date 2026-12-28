<?php
declare(strict_types=1);
/** True or false for "one of the patterns matches"; null when PCRE could not finish, which proves nothing. */
function btrdExternalMatch(array $patterns,string $text): ?bool {
 foreach($patterns as$pattern){$hit=preg_match($pattern,$text);if($hit===false)return null;if($hit===1)return true;}
 return false;
}
/** Inspect configuration as data. This function never invokes a user script.
 * design notes: a file blocks Enable by what it says about snapshot tools,
 * not by how its shell is written. Every pattern is linear; one that PCRE cannot finish makes the file unknown. */
function btrdExternalParse(string $path,string $bytes): array {
 $record=['path'=>$path,'status'=>'inactive','reason'=>'No storage automation directives found'];
 $unreadable=['status'=>'unknown','reason'=>'Configuration cannot be inspected'];
 if(strlen($bytes)>1048576||str_contains($bytes,"\0"))return array_replace($record,['status'=>'unknown','reason'=>'Unsupported or oversized configuration']);
 // Without the byte order mark and full-line comments, and with continued lines joined.
 $text=preg_replace(['/^\xEF\xBB\xBF/','/^[\t ]*+#.*$/m','/\\\\\r?\n/'],['','',' '],$bytes);
 if($text===null)return array_replace($record,$unreadable);
 // Unraid's update_cron merges every plugin schedule into cron.d, so a live Snapshots line is recognised by its path.
 if(preg_match('#(?:^|/)etc/cron\.d/#',$path)&&str_contains($text,'/plugins/snapshots/'))return array_replace($record,['status'=>'active','reason'=>'Snapshots plugin schedule','owner'=>'snapshots-plugin']);
 $config=preg_match('#(?:^|/)(?:etc/btrbk\.conf$|etc/btrbk/|config/plugins/btrbk/)#',$path)===1;
 // btrfs takes any unambiguous beginning of a subcommand: "btrfs -q sub snap".
 $options='(?:[ \t]++(?:--(?:format|log)[ \t]++\S++|-{1,2}[\w=-]++))*+';
 $verb=$options.'[ \t]++["\']?';
 $changes='(?:su[a-z]*+'.$verb.'(?:sn|d[a-z]*+\b)|se[a-z]*+\b|rec)';
 $built='(?:(?:su[a-z]*+'.$verb.')?[$`])';
 $btrfs='(?<![\w.-])btrfs["\']?(?![\w./-])';
 $included=$config?btrdExternalMatch(['~^[ \t]*+include[ \t]~m'],$text):false;
 if($included!==false)return array_replace($record,$included?['status'=>'unknown','reason'=>'Included configuration needs explicit inspection']:$unreadable);
 $active=btrdExternalMatch(array_merge(['~(?<![\w.-])(?:btrbk|snapper|timeshift)(?:[\w-]*+\.sh\b)?(?![\w./-])~','~'.$btrfs.$verb.$changes.'~'],
  $config?['~^[ \t]*+(?:volume|subvolume|target)[ \t]~m']:[]),$text);
 if($active!==false)return array_replace($record,$active?['status'=>'active','reason'=>'External snapshot or replication configuration found']:$unreadable);
 // "mount -t btrfs $device" names a filesystem type, not the command.
 $hidden=btrdExternalMatch(['~(?<!-t )(?<!-t)(?<!type )(?<!types )(?<!=)'.$btrfs.$verb.$built.'~'],$text);
 if($hidden===false){
  // B=/sbin/btrfs; $B subvolume ... : the tool run through a variable.
  $names=[];$found=preg_match_all('~\b([A-Za-z_]\w*+)=\(?["\']?(?:\$\{\w++:?[-=])?(?:\$\((?:which|command[ \t]++-v|type[ \t]++-[pP])[ \t]++|`which[ \t]++)?(?:[\w.+\~${}-]*+/)*+btrfs(?![\w./-])~',$text,$names);
  if($found===false)$hidden=null;
  elseif($found){$names=array_unique($names[1]);$hidden=count($names)>50?true:btrdExternalMatch(['~(?<!-t )(?<!-t ")\$\{?(?:'.implode('|',$names).')(?!\w)(?:\[[@*0-9]\])?\}?"?'.$verb.'(?:'.$changes.'|'.$built.')~'],$text);}
 }
 // The Snapshots plugin's own settings are about snapshots, so anything computed in them stays unreadable.
 if($hidden===false&&str_contains($path,'/plugins/snapshots/'))$hidden=btrdExternalMatch(['~\$\((?!\()|`~'],$text);
 if($hidden!==false)return array_replace($record,$hidden?['status'=>'unknown','reason'=>'A snapshot command is built while the script runs']:$unreadable);
 // Listed, but not a refusal: nothing here names a snapshot tool.
 $runs=btrdExternalMatch(['~(?<![\w./$-])(?<!\$\{)(?:include|source|eval)(?![\w./=-])~','%(?:^|[;&|({"\']|\b(?:then|do|else))[ \t]*+\\\\?\.[ \t]++(?=["\']?(?:[/\~$]|\./))%m'],$text);
 if($runs!==false)return array_replace($record,$runs?['status'=>'unchecked','reason'=>'Runs other files that were not checked']:$unreadable);
 return$record;
}
/** What a refused Enable says: the files to fix, never their content. */
function btrdExternalRefusal(array $blockers): string {
 $paths=array_column($blockers,'path');
 if(!$paths)return 'Resolve external storage automation before enabling Director';
 $more=count($paths)-3;
 return 'An outside schedule or script may manage the same snapshots: '.implode(', ',array_slice($paths,0,3)).($more>0?' and '.$more.' more':'').'. Turn it off or move its snapshot commands out, then enable this job again. Details: External sources below.';
}
function btrdExternalInspect(array $ctx): array {
 $sources=$ctx['paths']['external_sources']??['/etc/btrbk.conf','/etc/btrbk/*.conf','/boot/config/plugins/btrbk/*','/boot/config/plugins/user.scripts/scripts/*/script','/etc/cron.d/*'];$records=[];$complete=true;
 // The "Snapshots" plugin: its files count only while it is installed. Removing it deletes the schedules and keeps the cfg files.
 $installed=file_exists($ctx['paths']['snapshots_plugin']??'/boot/config/plugins/snapshots.plg');$own=$ctx['paths']['snapshots_config']??'/boot/config/plugins/snapshots';if($installed)$sources=array_merge($sources,[$own.'/*.cfg',$own.'/*.cron']);
 foreach($sources as$pattern){$paths=strpbrk($pattern,'*?[')!==false?glob($pattern):[$pattern];if($paths===false){$complete=false;continue;}foreach($paths as$path){if(!file_exists($path)&&!is_link($path))continue;$st=@lstat($path);$owner=$installed&&str_starts_with($path,$own.'/')?['owner'=>'snapshots-plugin']:[];if($st===false||($st['mode']&0170000)!==0100000||!is_readable($path)){$complete=false;$records[]=['path'=>$path,'status'=>'unknown','reason'=>'Configuration cannot be inspected']+$owner;continue;}$data=file_get_contents($path,false,null,0,1048577);if($data===false){$complete=false;continue;}$record=btrdExternalParse($path,$data);if($installed&&str_starts_with($path,$own.'/')){if(str_ends_with($path,'.cron')&&preg_match('/^[\t ]*[^#\s]/m',$data)!==0)$record=['path'=>$path,'status'=>'active','reason'=>'Snapshots plugin schedule'];$record['owner']='snapshots-plugin';}if($record['status']!=='inactive')$records[]=$record;}}
 return['complete'=>$complete,'records'=>$records,'blockers'=>array_values(array_filter($records,static fn($r)=>in_array($r['status'],['active','unknown'],true))),'automatic_transfer'=>false,'snapshots_plugin'=>$installed];
}
