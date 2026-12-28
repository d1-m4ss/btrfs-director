<?php
declare(strict_types=1);
/** User-visible defaults for alerts and snapshot naming. State records are read without touching disks. */
const BTRD_ALERT_DEFAULTS=['notifications_enabled'=>true,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30];
const BTRD_SNAP_DEFAULTS=['snap_prefix'=>'','snap_pattern'=>'Y-m-d-His'];
/** Unraid reads the menu of a .page only from an INI file, so this one setting lives in the plugin .cfg and nowhere else. */
const BTRD_MENU_CFG='/boot/config/plugins/btrfs.director/btrfs.director.cfg';
const BTRD_MENU_LOCATIONS=['Main:2','Utilities'];
function btrdMenuPath(array $ctx): string {return$ctx['paths']['menu_cfg']??BTRD_MENU_CFG;}
/** The bytes of the file, or null when there is none. Anything but a small regular file is refused. */
function btrdMenuText(string $path): ?string {
 clearstatcache(true,$path);$stat=@lstat($path);if($stat===false)return null;
 $text=($stat['mode']&0170000)===0100000&&$stat['size']<=65536?@file_get_contents($path):false;
 if($text===false)btrdFail('STATE_UNAVAILABLE','The menu settings file is not a readable regular file');return$text;
}
function btrdMenuLocationFrom(?string $text): string {
 $row=$text===null?false:@parse_ini_string($text);$value=is_array($row)?($row['menu_location']??null):null;
 return in_array($value,BTRD_MENU_LOCATIONS,true)?$value:'Main:2';
}
function btrdMenuLocation(array $ctx): string {try{return btrdMenuLocationFrom(btrdMenuText(btrdMenuPath($ctx)));}catch(BTRDException){return'Main:2';}}
/** The file with this menu location; every other line stays as it is. */
function btrdMenuWith(?string $text,string $value): string {
 // NUL bytes (a torn write) end the file for the INI parser: they are dropped.
 $line='menu_location="'.$value.'"';$text=str_replace("\0",'',$text??'');$next=preg_replace('/^[ \t]*menu_location[ \t]*=[^\r\n]*/m',$line,$text,-1,$count);
 if($count===0)$next=$text.($text===''||str_ends_with($text,"\n")?'':"\n").$line."\n";
 // A file Unraid cannot parse would keep the page where it was: say so instead of reporting a save.
 $row=@parse_ini_string($next);if(!is_array($row)||($row['menu_location']??null)!==$value)btrdFail('STATE_CORRUPT','The menu settings file could not be read. It was not changed.');
 return$next;
}
/** The subvolume filter, ZFS Director's dataset_exclusion with the same pattern rules. */
// The delimiter is a byte a stored pattern cannot hold: nothing in the pattern needs escaping.
function btrdExclusionRegex(string $pattern): string {return"\x01".$pattern."\x01iu";}
function btrdExclusionError(mixed $pattern): ?string {
 if(!is_string($pattern)||strlen($pattern)>1024||preg_match('/[\0\x01\r\n]/',$pattern))return'Use at most 1024 bytes without unsupported control characters.';
 return trim($pattern)!==''&&@preg_match(btrdExclusionRegex($pattern),'')===false?'Invalid PCRE pattern. Example: ^cache/temp(?:/|$)':null;
}
function btrdExclusion(array $ctx): string {$value=btrdStateReadOptional($ctx,'preferences','view')['subvolume_exclusion']??'';return btrdExclusionError($value)===null?$value:'';}
const BTRD_EXCLUSION_STEPS='100000';
/**
 * Marks what the Subvolumes list leaves out. The pattern matches "filesystem/path" (/mnt/cache/temp is cache/temp).
 * Only the answer to the page carries the mark: policies, replication, retention and reviews never read it.
 */
function btrdHideFiltered(array $ctx,array $inventory): array {
 $pattern=btrdStateReadOptional($ctx,'preferences','view')['subvolume_exclusion']??'';if(!is_string($pattern)||trim($pattern)==='')return$inventory;
 $failed=static fn(string $why)=>$inventory+['filter_error'=>'The subvolume filter in Settings could not be applied ('.$why.'), so nothing is hidden.'];
 if(btrdExclusionError($pattern)!==null)return$failed('the saved pattern is not valid');
 $regex=btrdExclusionRegex($pattern);$marked=$inventory;$steps=ini_set('pcre.backtrack_limit',BTRD_EXCLUSION_STEPS);
 try{foreach($marked['filesystems']as&$filesystem){
  $pool=preg_replace('~^/(?:mnt/)?~','',$filesystem['mountpoint']);$matched=[];$hidden=[];
  foreach($filesystem['subvolumes']as$row){$found=@preg_match($regex,$pool.'/'.$row['name']);
   // A name that is not valid UTF-8 cannot match; any other error would repeat on every name.
   if($found===false&&preg_last_error()!==PREG_BAD_UTF8_ERROR)return$failed(preg_last_error_msg());
   if($found===1)$matched[$row['name']]=true;}
  if(!$matched)continue;
  // What lies under a hidden subvolume goes with it, as child datasets do.
  foreach($filesystem['subvolumes']as&$row){$path='';foreach(explode('/',$row['name'])as$part){$path.=($path===''?'':'/').$part;if(isset($matched[$path])){$row['hidden_by_filter']=true;$hidden[$row['uuid']??'']=true;break;}}}
  unset($row);unset($hidden['']);
  // So do its snapshots, wherever they are stored.
  foreach($filesystem['subvolumes']as&$row)if(($row['ro']??false)===true&&isset($hidden[$row['parent_uuid']??'']))$row['hidden_by_filter']=true;
  unset($row);
 }
 unset($filesystem);return$marked;
 }finally{if($steps!==false)ini_set('pcre.backtrack_limit',$steps);}
}
/**
 * ZFS Director's Destructive Mode: off until it is turned on in Settings. The one list of what it gates, checked at
 * review, at confirmation and again by the worker. Automatic work, cancel and the recovery of a started job are not in it.
 */
const BTRD_DESTRUCTIVE_ACTIONS=['delete','delete-snapshots','rollback','movedirectory','deletedirectory','cleanupmutation','convertdirectory','resumeconversion','convert','restore','device-add','device-remove','device-replace','stop_processes'];
/** A resize is gated only when it makes a device smaller. */
const BTRD_DESTRUCTIVE_SHRINK=['device-resize'];
function btrdDestructiveMode(array $ctx): bool {return(btrdStateReadOptional($ctx,'preferences','safety')['destructive_mode']??false)===true;}
function btrdDestructiveGuard(array $ctx,string $action,array $request=[]): void {
 if(in_array($action,BTRD_DESTRUCTIVE_SHRINK,true)){$plan=$request['device_plan']??[];$size=$plan['size']??null;$now=$plan['current']['total_bytes']??null;
  if($size==='max'||(is_numeric($size)&&is_numeric($now)&&(float)$size>=(float)$now))return;}
 elseif(!in_array($action,BTRD_DESTRUCTIVE_ACTIONS,true))return;
 if(!btrdDestructiveMode($ctx))btrdFail('DESTRUCTIVE_MODE_OFF','Destructive Mode is disabled. Enable it in Settings before this operation.');
}
function btrdAlertPreferencesFromRow(?array $row): array {
 $warning=$row['space_warning_percent']??null;$critical=$row['space_critical_percent']??null;
 $validWarning=is_int($warning)&&$warning>=1&&$warning<=99;$validCritical=is_int($critical)&&$critical>=2&&$critical<=100;
 // A corrupt pair falls back together so a partially damaged record never exposes warning >= critical.
 if(!$validWarning||!$validCritical||$critical<=$warning){$warning=BTRD_ALERT_DEFAULTS['space_warning_percent'];$critical=BTRD_ALERT_DEFAULTS['space_critical_percent'];}
 $days=$row['snap_max_days_alert']??null;if(!is_int($days)||$days<0||$days>36500)$days=BTRD_ALERT_DEFAULTS['snap_max_days_alert'];
 return['notifications_enabled'=>($row['notifications_enabled']??BTRD_ALERT_DEFAULTS['notifications_enabled'])===true,'space_warning_percent'=>$warning,'space_critical_percent'=>$critical,'snap_max_days_alert'=>$days];
}
function btrdAlertPreferences(array $ctx): array {return btrdAlertPreferencesFromRow(btrdStateReadOptional($ctx,'preferences','alerts'));}
/** Validate a prefix/date pattern by formatting several real days; only names accepted by btrdObjectName pass. */
function btrdSnapshotNamingCheck(string $prefix,string $pattern,int $now): array {
 $errors=[];$printable=static fn(string $value): bool=>preg_match('//u',$value)===1&&preg_match('/[\p{C}\p{Zl}\p{Zp}\/\\\\]/u',$value)===0;
 if(strlen($prefix)>128||!$printable($prefix))$errors['snap_prefix']='Use at most 128 bytes without path separators or control characters.';
 if($pattern===''||strlen($pattern)>128||!$printable($pattern))$errors['snap_pattern']='Enter a date format of 1–128 bytes without path separators or control characters. Example: Y-m-d-His';
 $preview='';
 if(!$errors){
  // Cover every month and weekday name (including September, Wednesday and leap years).
  $samples=[$now,0,951782400,1798757999];for($year=2024;$year<=2028;$year++)for($month=1;$month<=12;$month++)$samples[]=gmmktime(12,0,0,$month,15,$year);
  foreach(array_unique($samples)as$timestamp){
   $stamp=gmdate($pattern,$timestamp);if(!$printable($stamp)||strlen($prefix.$stamp)>180){$errors['snap_pattern']='The prefix and date format are too long together. Use at most 180 bytes for the generated part.';break;}$name='sample-'.$prefix.$stamp.'-0-abcd';
   try{btrdObjectName($name);}catch(BTRDException $error){$errors['snap_pattern']='The generated snapshot name is not valid. Use date format characters; the result must be one snapshot name component.';break;}
  }
  if(!$errors)$preview='subvolume-'.$prefix.gmdate($pattern,$now).'-<id>-xxxx';
 }
 return['valid'=>!$errors,'errors'=>$errors,'snapshot_preview'=>$preview];
}
function btrdSnapshotPreferencesFromRow(?array $row,int $now): array {
 $prefix=$row['snap_prefix']??null;$pattern=$row['snap_pattern']??null;
 if(!is_string($prefix)||!is_string($pattern))return BTRD_SNAP_DEFAULTS;
 $check=btrdSnapshotNamingCheck($prefix,$pattern,$now);
 return $check['valid']?['snap_prefix'=>$prefix,'snap_pattern'=>$pattern]:BTRD_SNAP_DEFAULTS;
}
function btrdSnapshotPreferences(array $ctx): array {return btrdSnapshotPreferencesFromRow(btrdStateReadOptional($ctx,'preferences','naming'),($ctx['clock'])());}
function btrdPreferencesPreview(array $ctx,array $query): array {
 btrdFields($query,['snap_prefix','snap_pattern']);$prefix=array_key_exists('snap_prefix',$query)?$query['snap_prefix']:BTRD_SNAP_DEFAULTS['snap_prefix'];$pattern=array_key_exists('snap_pattern',$query)?$query['snap_pattern']:BTRD_SNAP_DEFAULTS['snap_pattern'];
 if(!is_string($prefix)||!is_string($pattern))btrdFail('INVALID_INPUT','Snapshot prefix and pattern must be text');
 return btrdSnapshotNamingCheck($prefix,$pattern,($ctx['clock'])());
}
