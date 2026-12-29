<?php
declare(strict_types=1);
/**
 * btrbk counts its windows from the current time, so after a gap it keeps the newest snapshot only. As sanoid does
 * under ZFS Director, the newest N of each period also stay: for every period the snapshot btrbk's schedule would
 * choose (same local hours and days, weeks from Sunday, months and years from their first Sunday, same first-of
 * chain) in the N newest ones that have a snapshot. It only ever keeps more.
 */
function btrdRetentionFloor(array $records,array $settings,int $now,array $timing=[]): array {
 $zone=new DateTimeZone(btrdTimezone($timing['timezone']??'UTC'));$rows=[];
 foreach($records as$record){$id=$record['uuid']??null;$created=$record['created_at']??null;
  // btrbk dates a snapshot by its name; one it cannot date is never its candidate and takes no slot.
  $time=array_key_exists('named_at',$record)?$record['named_at']:$created;
  if(is_string($id)&&($record['owner']??'')==='managed'&&is_int($created)&&is_int($time)&&$created<=$now&&$time<=$now)$rows[]=[$time,$record['sequence']??0,$id];
 }
 sort($rows);$keep=[];
 // sanoid's "frequently" is a count too: as many of the newest snapshots as the window holds at the schedule's interval.
 $every=match($timing['frequency']??null){'frequent'=>(int)($timing['interval']??15),'hourly'=>60,'daily'=>1440,default=>0};
 $count=$every>0?intdiv($settings['frequent_minutes'],$every):0;
 if($count>0)foreach(array_slice($rows,-$count)as$row)$keep[$row[2]]=true;
 $level=[];foreach($rows as[$time,,$id]){$local=(new DateTimeImmutable('@'.$time))->setTimezone($zone);
  // The Sunday that starts the week, as a calendar date: it also decides the month and the year.
  $sunday=gmmktime(0,0,0,(int)$local->format('n'),(int)$local->format('j'),(int)$local->format('Y'))-86400*(int)$local->format('w');
  $level[]=['id'=>$id,'hourly'=>$local->format('YmdH'),'daily'=>$local->format('Ymd'),'weekly'=>gmdate('Ymd',$sunday),'monthly'=>gmdate('Ym',$sunday),'yearly'=>gmdate('Y',$sunday)];
 }
 // A period finer than the schedule has nothing to choose between and would count runs instead: it stands back
 // while a period at least as coarse as the schedule is set. Alone it counts, or a gap could take everything.
 $periods=['hourly','daily','weekly','monthly','yearly'];$rank=(int)array_search($timing['frequency']??null,$periods,true);
 $finest=array_filter(array_slice($periods,$rank),static fn($period)=>$settings[$period]>0)?$rank:0;
 // Each period chooses among the choices of the finer one.
 foreach($periods as$index=>$period){$first=[];foreach($level as$row)$first[$row[$period]]??=$row;ksort($first);$level=array_values($first);
  if($index<$finest)continue;
  // Matching the schedule, a month or year no run can fall into uses a slot as in btrbk, counted from today's.
  $own=$period===($timing['frequency']??null)&&($period==='monthly'||$period==='yearly');
  $slots=$settings[$period];$newer=(new DateTimeImmutable('@'.$now))->setTimezone($zone)->format($period==='monthly'?'Ym':'Y');
  foreach(array_reverse($level)as$row){
   if($own)$slots-=btrdRetentionIdlePeriods($period,$row[$period],$newer,$timing,$now);
   if($slots<=0)break;$keep[$row['id']]=true;$slots--;$newer=$row[$period];
  }
 }
 return array_map('strval',array_keys($keep));
}
/**
 * The empty months or years between two chosen snapshots that no run of the schedule was due in: a run on the 1st
 * to 6th may belong to the month or year of the Sunday before it, some months lack the day, and the next run may
 * still be ahead. 0 when a run that should have filled one is missing: a gap takes no slot.
 */
function btrdRetentionIdlePeriods(string $period,string $older,string $newer,array $timing,int $now): int {
 $monthly=$period==='monthly';$number=static fn(string $key): int=>$monthly?intdiv((int)$key,100)*12+(int)$key%100-1:(int)$key;
 $day=(int)($timing['day']??1);$count=0;$run=(new DateTimeImmutable('@'.$now))->setTimezone(new DateTimeZone($timing['timezone']??'UTC'));
 for($bucket=$number($older)+1,$end=$number($newer);$bucket<$end;$bucket++,$count++){
  // Only the runs of this month or year and of the next can fall into it.
  foreach([$bucket,$bucket+1]as$at){[$year,$month]=$monthly?[intdiv($at,12),$at%12+1]:[$at,(int)($timing['month']??1)];
   if(!checkdate($month,$day,$year)||$run->setDate($year,$month,$day)->setTime((int)($timing['hour']??0),(int)($timing['minute']??0))->getTimestamp()>$now)continue;
   $date=gmmktime(0,0,0,$month,$day,$year);if($number(gmdate($monthly?'Ym':'Y',$date-86400*(int)gmdate('w',$date)))===$bucket)return 0;}
 }
 return$count;
}
function btrdRetentionDecide(array $records,array $settings,array $references,array $nativeCandidates,int $now,array $rules=[],array $timing=[]): array {
 $settings=btrdRetentionSettings($settings);$keep=[];$delete=[];$reasons=[];$blocked=($references['unknown']??false)===true;
 foreach($references['targets']??[]as$target)if(($target['reachable']??false)!==true)$blocked=true;
 $floor=array_flip(btrdRetentionFloor($records,$settings,$now,$timing));
 $latest=[];$latestTime=-1;foreach($records as$record){if(($record['owner']??'')==='managed'&&is_int($record['created_at']??null)){if($record['created_at']>$latestTime){$latest=[$record['uuid']];$latestTime=$record['created_at'];}elseif($record['created_at']===$latestTime)$latest[]=$record['uuid'];}}
 foreach($records as$record){$id=$record['uuid']??null;if(!is_string($id)){$blocked=true;continue;}$time=$record['created_at']??null;
  // Why it stays, the strongest reason first; null when nothing keeps it.
  $reason=match(true){
   !empty($record['protected'])=>'protected',
   in_array($id,$references['replication']??[],true)=>'replication',
   in_array($id,$references['snapshots']??[],true)=>'in_use',
   ($record['owner']??'')!=='managed'||!is_int($time)=>'foreign',
   $time>$now=>'future',
   in_array($id,$latest,true)=>'latest',
   $settings['minimum_hours']>0&&$time>=$now-$settings['minimum_hours']*3600=>'minimum',
   $time>=$now-$settings['frequent_minutes']*60=>'recent',
   !in_array($id,$nativeCandidates,true)=>$rules[$id]??'schedule',
   isset($floor[$id])=>'count',
   default=>null,
  };
  if($blocked)$reason='evidence';
  if($reason===null)$delete[]=$id;else{$keep[]=$id;$reasons[$id]=$reason;}
 }
 return['keep'=>array_values(array_unique($keep)),'delete'=>$blocked?[]:array_values(array_unique($delete)),'reasons'=>$reasons,'blocked'=>$blocked,'reason'=>$blocked?'Incomplete target/reference evidence':'Native candidates filtered by Director ownership and protections'];
}
function btrdRetentionResolveCandidates(array $transactions,array $entries): array {
 $urls=[];foreach($entries as$entry){$ref=btrdObjectRef($entry['ref']??[]);$url=$entry['url']??null;if(!is_string($url)||isset($urls[$url]))btrdFail('RETENTION_INVENTORY_CHANGED','Ambiguous retention URL inventory');$urls[$url]=$entry;}
 $candidates=[];foreach($transactions as$row){if(!in_array($row['type']??null,['delete_snapshot','delete_target'],true)||($row['status']??null)!=='dryrun_success')continue;$url=$row['target_url']??null;if(!is_string($url)||!isset($urls[$url]))btrdFail('RETENTION_INVENTORY_CHANGED','Native retention candidate no longer maps to one exact UUID');$entry=$urls[$url];if(($row['type']==='delete_snapshot')!==($entry['mode']==='auto-prune'))btrdFail('RETENTION_INVENTORY_CHANGED','Native candidate changes object role');$candidates[]=$entry['ref']['uuid'];}return array_values(array_unique($candidates));
}
/**
 * The rule of btrbk's schedule that keeps each snapshot (hourly … yearly, latest, minimum age).
 * A schedule that would delete something else than the plan's run is not used at all.
 */
function btrdRetentionRules(string $schedule,array $entries,array $candidates): array {
 $urls=[];foreach($entries as$entry)$urls[$entry['url']]=$entry['ref']['uuid'];$rules=[];$deleted=[];
 foreach(explode("\n",$schedule)as$line){
  if(!preg_match('~^(?:snapshot|backup) {2,}(delete|-) {2,}(\S+) {2,}(.+)$~D',rtrim($line),$found)||!isset($urls[$found[2]]))continue;$uuid=$urls[$found[2]];
  if($found[1]==='delete')$deleted[$uuid]=true;
  elseif(preg_match('/^preserve (hourly|daily|weekly|monthly|yearly):/',$found[3],$rule))$rules[$uuid]=$rule[1];
  elseif(str_starts_with($found[3],'preserve min: latest'))$rules[$uuid]='latest';
  elseif(str_starts_with($found[3],'preserve min: '))$rules[$uuid]='minimum';
  elseif(str_starts_with($found[3],'preserve forced: '))$rules[$uuid]='future';
 }
 return count($deleted)===count($candidates)&&!array_diff($candidates,array_keys($deleted))?$rules:[];
}
function btrdRetentionRemoteEntries(array $credential,array $target,array $rows): array {
 btrdSshTargetValidate($target);$entries=[];$seen=[];$prefix=btrdSshTargetUrl($credential,'targets/'.$target['id']);foreach($rows as$row){$ref=btrdSshReceivedRef($target,$row);$name=btrdPathTokenDecode($ref['path_token']);if($name===''||str_contains($name,'/')||$ref['fsid']!==$target['ref']['fsid']||isset($seen[$name])||isset($seen[$ref['uuid']]))btrdFail('RETENTION_INVENTORY_CHANGED','Remote retention requires unambiguous direct received identities');$seen[$name]=true;$seen[$ref['uuid']]=true;$entries[]=['url'=>$prefix.'/'.$name,'ref'=>$ref,'mode'=>'target-prune','target_id'=>$target['id'],'group'=>'targets/'.$target['id'],'transport'=>'ssh','receiver_ref'=>$target['ref'],'ro'=>($row['ro']??false)===true,'received_uuid'=>$row['received_uuid']??null];}return$entries;
}
/** Ownership rows of the objects and of their recorded origins, read in two batches for the whole run. */
function btrdRetentionOwnershipRows(array $ctx,array $refs): array {
 $keys=[];foreach($refs as$ref)$keys[btrdObjectKey($ref)]=true;$rows=btrdStateReadMany($ctx,'ownership',array_keys($keys));
 $origins=[];foreach($rows as$row)if(isset($row['source']))$origins[btrdObjectKey($row['source'])]=true;return$rows+btrdStateReadMany($ctx,'ownership',array_keys(array_diff_key($origins,$rows)));
}
function btrdRetentionOwned(array $ctx,array $definition,array $entry,array $rows=[]): array {
 $read=static function(array $ref)use($ctx,$rows): ?array{$key=btrdObjectKey($ref);return array_key_exists($key,$rows)?$rows[$key]:btrdStateReadOptional($ctx,'ownership',$key);};
 $ref=$entry['ref'];$owner=$read($ref);$managed=($owner['managed']??false)===true&&($owner['definition_id']??null)===$definition['id'];
 if($managed&&$entry['mode']==='auto-prune')$managed=($owner['kind']??null)==='snapshot'&&btrdSameObject($owner['source']??[],$definition['source']);
 elseif($managed){$origin=isset($owner['source'])?$read($owner['source']):null;$managed=($owner['kind']??null)==='received'&&($origin['managed']??false)===true&&($origin['definition_id']??null)===$definition['id']&&btrdSameObject($origin['source']??[],$definition['source']);}
 if(($entry['transport']??null)==='ssh')$managed=$managed&&btrdIdentityMatches($owner['ref']??[],$ref)&&($entry['ro']??false)===true&&($entry['received_uuid']??null)===($owner['source']['uuid']??null);
 // The date btrbk reads from the name (timestamp_format long-iso) and the _N of a second run in the same second.
 $named=null;$sequence=0;if(preg_match('/\.(\d{8}T\d{6}[+-]\d{4})(?:_(\d+))?$/D',btrdPathTokenDecode($ref['path_token']??''),$name)){$date=DateTimeImmutable::createFromFormat('!Ymd\THisO',$name[1]);if($date!==false){$named=$date->getTimestamp();$sequence=(int)($name[2]??0);}}
 return['uuid'=>$ref['uuid'],'named_at'=>$named,'sequence'=>$sequence,'created_at'=>$managed?($owner['created']??null):null,'owner'=>$managed?'managed':'unknown','protected'=>($owner['protected']??false)===true];
}
function btrdRetentionPlan(array $ctx,array $definition,bool $readOnly=false): array {
 $cleanup=[];
 try{return btrdRetentionPlanWith($ctx,$definition,$readOnly,$cleanup);}
 finally{foreach($cleanup as$directory){foreach(['key','known_hosts']as$name)if(is_file($directory.'/'.$name))@unlink($directory.'/'.$name);@rmdir($directory);}}
}
/** A preview reads SSH targets with keys in RAM, listed in $cleanup; it writes nothing to the flash for them. */
function btrdRetentionPlanWith(array $ctx,array $definition,bool $readOnly,array &$cleanup): array {
 $cacheId=null;$now=null;
 if($readOnly){$cacheId=hash('sha256',btrdCanonical([$definition['id']??null,$definition['revision']??null,$definition['source']??null,$definition['targets']??[],$definition['retention']??[],$definition['timing']??[]]));$now=($ctx['clock'])();$cached=btrdStateReadOptional($ctx,'retention_previews',$cacheId);if(is_array($cached)&&($cached['definition_id']??null)===$definition['id']&&($cached['definition_revision']??null)===$definition['revision']&&is_int($cached['expires']??null)&&$cached['expires']>=$now&&is_array($cached['plan']??null))return$cached['plan'];}
 $current=btrdCurrentRef($ctx,$definition['source']);$namespace=$readOnly?'btrdPrivateNamespaceRead':'btrdPrivateNamespace';try{$private=btrdSnapshotNamespace($ctx,$current['filesystem'],$definition,$readOnly);}catch(BTRDException $error){if(!$readOnly||$error->errorCode!=='RETENTION_NAMESPACE_MISSING')throw$error;$plan=['schema'=>1,'definition_id'=>$definition['id'],'definition_revision'=>$definition['revision'],'source'=>$definition['source'],'delete'=>[],'keep'=>[],'blocked'=>true,'targets'=>[],'warnings'=>[['code'=>'RETENTION_NAMESPACE_MISSING']],'decisions'=>[]];$plan['plan_hash']=hash('sha256',btrdCanonical($plan));return$plan;}$native=['id'=>$definition['id'],'source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>$definition['timing']??[],'native_scope'=>['roots'=>[btrdObjectRoot($current),$private['root']]],'retention'=>$definition['retention']];$entries=[];$targetEvidence=[];$warnings=[];$unknown=false;$groupSettings=[$private['root']['alias']=>$definition['retention']];
 $collect=static function(array $rows,string $relative,string $alias,string $mode,?string $targetId=null)use(&$entries):void{$prefix=rtrim($relative,'/').'/';foreach($rows as$row){$path=btrdPathTokenDecode($row['ref']['path_token']);if(!str_starts_with($path,$prefix))continue;$name=substr($path,strlen($prefix));if(str_contains($name,'/'))continue;$entries[]=['url'=>'/btrd/'.$alias.'/'.$name,'ref'=>$row['ref'],'mode'=>$mode,'target_id'=>$targetId,'group'=>$alias];}};
 $collect($current['filesystem']['subvolumes'],$private['relative'],$private['root']['alias'],'auto-prune');
 foreach($definition['targets']as$target){try{
   if($target['type']==='local'){$receiver=btrdCurrentRef($ctx,$target['ref']);$destination=$namespace($ctx,$receiver['filesystem'],'receives',$target['id']);$receiver=btrdCurrentRef($ctx,$target['ref']);$targetRows=$receiver['filesystem']['subvolumes'];$native['native_scope']['roots'][]=$destination['root'];$native['targets'][]=['id'=>$target['id'],'alias'=>$destination['root']['alias'],'retention'=>$target['retention']??$definition['retention']];$groupSettings[$destination['root']['alias']]=$target['retention']??$definition['retention'];$collect($receiver['filesystem']['subvolumes'],$destination['relative'],$destination['root']['alias'],'target-prune',$target['id']);}
   else{$credential=$readOnly?btrdCredentialFilesPreview($ctx,$target['credential_id'],$cleanup):btrdCredentialFiles($ctx,$target['credential_id']);$listing=btrdSshQuery($ctx,$credential,[btrdObjectRoot($current)],'list');btrdSshTargetValidate($credential,$target,$listing);$targetRows=$listing['subvolumes'];$native['targets'][]=['id'=>$target['id'],'alias'=>'targets/'.$target['id'],'type'=>'ssh','credential'=>$credential,'retention'=>$target['retention']??$definition['retention']];$groupSettings['targets/'.$target['id']]=$target['retention']??$definition['retention'];$entries=array_merge($entries,btrdRetentionRemoteEntries($credential,$target,$targetRows));}
   $reference=btrdStateReadOptional($ctx,'references',hash('sha256',$definition['id'].':'.$target['id']));$known=($reference['reachable']??false)===true&&($reference['definition_id']??null)===$definition['id']&&($reference['target_id']??null)===$target['id']&&btrdRetentionParentPresent($reference,$current['filesystem']['subvolumes'],$targetRows,$target);
   if($known){$sourceOwner=btrdRetentionOwned($ctx,$definition,['ref'=>$reference['source'],'mode'=>'auto-prune']);$targetOwner=btrdRetentionOwned($ctx,$definition,['ref'=>$reference['target'],'mode'=>'target-prune']);$known=$sourceOwner['owner']==='managed'&&$targetOwner['owner']==='managed';}$targetEvidence[]=['id'=>$target['id'],'reachable'=>true,'parent_known'=>$known];if(!$known)$unknown=true;
  }catch(BTRDException $error){$targetEvidence[]=['id'=>$target['id'],'reachable'=>false,'code'=>$error->errorCode];$unknown=true;}}
 if($readOnly&&$unknown)$candidates=[];else{$raw=btrdBtrbk($ctx,'plan-retention',$native);if(($raw['data']['exit']??1)!==0)btrdFail('RETENTION_PLAN_FAILED','Native retention dry-run did not complete');$candidates=btrdRetentionResolveCandidates($raw['data']['transactions']??[],$entries);}
 // Only a preview shows reasons: the same dry run once more, this time with btrbk's schedule.
 $rules=[];if($readOnly&&!$unknown&&$entries){try{$schedule=btrdBtrbk($ctx,'plan-schedule',$native);if(($schedule['data']['exit']??1)===0)$rules=btrdRetentionRules($schedule['data']['schedule'],$entries,$candidates);}catch(BTRDException){}}
 $groups=[];$referenced=[];$replicated=[];
 $rows=btrdRetentionOwnershipRows($ctx,array_column($entries,'ref'));$graph=btrdReferenceGraph($ctx);
 foreach($entries as$entry){$record=btrdRetentionOwned($ctx,$definition,$entry,$rows);$groups[$entry['group']][]=$record;$held=btrdReferences($ctx,$entry['ref'],$graph);if($held['blocked'])$referenced[]=$entry['ref']['uuid'];if(in_array('replication-parent',array_column($held['references'],'kind'),true))$replicated[]=$entry['ref']['uuid'];}
 $decisions=[];$delete=[];$keep=[];foreach($groups as$group=>$records){$decision=btrdRetentionDecide($records,$groupSettings[$group]??$definition['retention'],['unknown'=>$unknown,'targets'=>$targetEvidence,'snapshots'=>$referenced,'replication'=>$replicated],$candidates,($ctx['clock'])(),$rules,$definition['timing']??[]);if(btrdRetentionEmpty($groupSettings[$group]??$definition['retention'])){foreach($decision['delete']as$id)$decision['reasons'][$id]='no_rules';$decision['keep']=array_values(array_unique(array_merge($decision['keep'],$decision['delete'])));$decision['delete']=[];$warnings['RETENTION_REQUIRED']=['code'=>'RETENTION_REQUIRED'];}if(!$readOnly)unset($decision['reasons']);$decisions[$group]=$decision;$keep=array_merge($keep,$decision['keep']);foreach($entries as$entry)if($entry['group']===$group&&in_array($entry['ref']['uuid'],$decision['delete'],true))$delete[]=$entry;}
 $plan=['schema'=>1,'definition_id'=>$definition['id'],'definition_revision'=>$definition['revision'],'source'=>$definition['source'],'delete'=>$delete,'keep'=>array_values(array_unique($keep)),'blocked'=>$unknown,'targets'=>$targetEvidence,'warnings'=>array_values($warnings),'decisions'=>$decisions];$plan['plan_hash']=hash('sha256',btrdCanonical($plan));if($readOnly&&$cacheId!==null){try{$old=btrdStateReadOptional($ctx,'retention_previews',$cacheId);btrdStateCas($ctx,'retention_previews',$cacheId,$old['revision']??0,['schema'=>1,'definition_id'=>$definition['id'],'definition_revision'=>$definition['revision'],'source'=>$definition['source'],'created'=>$now,'expires'=>$now+60,'plan'=>$plan]);}catch(BTRDException $error){if($error->errorCode!=='STATE_CONFLICT')throw$error;}}return$plan;
}
function btrdRetentionApply(array $ctx,array $job,array $plan): array {
 $job=btrdRunningOperation($ctx,$job,['policy','replication']);$definition=btrdDefinitionForJob($ctx,$job);if(($definition['cleanup']??false)!==true||($plan['definition_id']??null)!==$definition['id']||($plan['definition_revision']??null)!==$definition['revision']||!btrdIdentityMatches($plan['source']??[],$definition['source']))btrdFail('RETENTION_REVIEW_CHANGED','Cleanup is outside the reviewed definition');$hash=$plan['plan_hash']??'';$unsigned=$plan;unset($unsigned['plan_hash']);if(!is_string($hash)||!hash_equals($hash,hash('sha256',btrdCanonical($unsigned))))btrdFail('RETENTION_REVIEW_CHANGED','Retention plan changed');
 $fresh=btrdRetentionPlan($ctx,$definition);$allowed=[];foreach($fresh['delete']as$entry)$allowed[btrdObjectKey($entry['ref'])]=$entry;$deleted=[];$skipped=[];
 $selected=[];$refs=[];$requests=[];
 foreach($plan['delete']as$entry){$ref=btrdObjectRef($entry['ref']);$key=btrdObjectKey($ref);if(!isset($allowed[$key])||btrdCanonical($allowed[$key])!==btrdCanonical($entry)){$skipped[]=['ref'=>$ref,'code'=>'RETENTION_SCOPE_CHANGED'];continue;}$request=['mode'=>$entry['mode'],'definition_id'=>$definition['id'],'job_id'=>$job['id']];if($entry['target_id']!==null)$request['target_id']=$entry['target_id'];$selected[]=$entry;$refs[]=$ref;$requests[]=$request;}
 // Every local identity and every guard is checked against one inventory and one ledger read before the first removal.
 $here=[];foreach($selected as$index=>$entry)if(($entry['transport']??null)!=='ssh')$here[$index]=$refs[$index];
 $resolve=null;$roots=[];foreach($selected as$index=>$entry)if(($entry['transport']??null)!=='ssh'){$resolve??=btrdRefResolver($ctx,btrdInventoryOf($ctx,$here));$roots[$index]=btrdObjectRoot($resolve($refs[$index]));}
 $signature=btrdRetentionSignature($ctx,$job['id']);$guards=$selected?btrdDeleteGuardMany($ctx,$refs,['mode'=>'auto-prune'],false,$requests):[];
 $intended=[];$journaled=[];foreach($selected as$index=>$entry)if($guards[$index]['ok']){$intended[]=$row=['ref'=>$refs[$index],'mode'=>$entry['mode'],'target_id'=>$entry['target_id'],'transport'=>$entry['transport']??'local'];$journaled[]=isset($entry['receiver_ref'])?$row+['receiver'=>$entry['receiver_ref']]:$row;}
 // One durable intent for the whole run: the job record is not rewritten once per snapshot.
 // The job record shows a window of them; the journal keeps every one until the run is read back.
 $journal=btrdRetentionJournalWrite($ctx,$job['id'],$definition['id'],$journaled);
 if($intended)btrdJobCheckpoint($ctx,$job['id'],'retention-delete-intent',['definition_id'=>$definition['id'],'refs'=>$intended]);
 $local=[];$remote=[];$finished=false;
 try{
  foreach($selected as$index=>$entry){$ref=$refs[$index];
   // A restore or archive queued during the run protects its snapshot: guard again as soon as the ledger grows.
   $now=btrdRetentionSignature($ctx,$job['id']);if($now!==$signature){$signature=$now;$rest=array_slice(array_keys($selected),array_search($index,array_keys($selected),true));$fresher=btrdDeleteGuardMany($ctx,array_map(static fn($i)=>$refs[$i],$rest),['mode'=>'auto-prune'],false,array_map(static fn($i)=>$requests[$i],$rest));foreach($rest as$position=>$i)if($guards[$i]['ok'])$guards[$i]=$fresher[$position];}
   if(!$guards[$index]['ok']){$skipped[]=['ref'=>$ref,'code'=>$guards[$index]['code']];continue;}
   if(($entry['transport']??null)!=='ssh'){btrdExecConfined($ctx,'delete',['expected_scope'=>['roots'=>[$roots[$index]]],'payload'=>['alias'=>'source/0']]);$local[]=$ref;continue;}
   $id=$entry['target_id'];
   if(!isset($remote[$id])){$targets=array_values(array_filter($definition['targets'],static fn($target)=>$target['id']===$id&&$target['type']==='ssh'));if(count($targets)!==1)btrdFail('REMOTE_SCOPE_CHANGED','Retention target changed');$target=$targets[0];
    // One lock and one listing per receiver; the receiver verifies each exact identity again before deleting.
    $remote[$id]=['target'=>$target,'lock'=>btrdSshTargetLock($ctx,$target),'rows'=>[],'deleted'=>[]];$remote[$id]['roots']=[btrdObjectRoot(btrdCurrentRef($ctx,$definition['source']))];$remote[$id]['credential']=btrdCredentialFiles($ctx,$target['credential_id']);$listing=btrdSshQuery($ctx,$remote[$id]['credential'],$remote[$id]['roots'],'list');btrdSshTargetValidate($remote[$id]['credential'],$target,$listing);foreach(btrdRetentionRemoteEntries($remote[$id]['credential'],$target,$listing['subvolumes'])as$row)$remote[$id]['rows'][btrdCanonical($row)]=true;}
   if(!isset($remote[$id]['rows'][btrdCanonical($entry)]))btrdFail('RETENTION_SCOPE_CHANGED','Remote candidate changed before deletion');
   btrdSshDeleteRetained($ctx,$remote[$id]['credential'],$remote[$id]['roots'],$remote[$id]['target'],$entry);$remote[$id]['deleted'][]=$ref;
  }
  $finished=true;
 }finally{
  // Only what a readback shows as gone is recorded as deleted, also when a later removal failed.
  try{$deleted=btrdRetentionReadback($ctx,$job['id'],$local,$remote);if($finished)btrdStateDeleteMany($ctx,'retention_journal',$journal);}finally{foreach($remote as$receiver){flock($receiver['lock'],LOCK_UN);fclose($receiver['lock']);}}
 }
 return btrdOutcome(true,'RETENTION_APPLIED',['verified'=>true,'deleted'=>$deleted,'skipped'=>$skipped,'blocked'=>$fresh['blocked']]);
}
/** Job and definition records other than the running job; a change means new references may exist. */
function btrdRetentionSignature(array $ctx,string $jobId): string {
 $names=[];foreach(['jobs','definitions']as$collection)foreach(glob($ctx['paths']['state'].'/'.$collection.'/*.json')?:[]as$path)if(basename($path)!==$jobId.'.json'){clearstatcache(true,$path);$names[]=$collection.'/'.basename($path).':'.fileinode($path);}return hash('sha256',implode("\n",$names));
}
/** Read every touched filesystem back once, record what is gone, then refuse if anything remains. */
function btrdRetentionReadback(array $ctx,string $jobId,array $local,array $remote): array {
 $gone=[];$present=0;
 if($local){$inventory=btrdInventoryOf($ctx,$local);if(!$inventory['complete'])btrdFail('READBACK_UNVERIFIED','Deletion inventory is incomplete');[$gone,$remaining,$unknown]=btrdRetentionLocalGone($inventory,$local,true);$present=count($remaining)+count($unknown);}
 foreach($remote as$receiver){if(!$receiver['deleted'])continue;[$absent,$remaining]=btrdRetentionRemoteGone($ctx,$receiver,$receiver['deleted']);$gone=array_merge($gone,$absent);$present+=count($remaining);}
 if($gone){btrdJobCheckpoint($ctx,$jobId,'retention-deleted',['verified'=>true,'objects'=>[],'deleted'=>$gone]);btrdRetentionMarkDeleted($ctx,$jobId,$gone);}
 if($present)btrdFail('READBACK_UNVERIFIED','Deleted UUID remains present');return$gone;
}
/** Split local refs into gone, still present and unknown; an unmounted filesystem proves nothing, nor does a nested mount point over the place unless the refs were $listed right before. */
function btrdRetentionLocalGone(array $inventory,array $refs,bool $listed=false): array {
 $mounted=[];$rows=[];foreach($inventory['filesystems']as$fs){$mounted[$fs['fsid']]=$fs;foreach($fs['subvolumes']as$row)$rows[btrdObjectKey($row['ref'])]=true;}
 $gone=[];$present=[];$unknown=[];foreach($refs as$ref){if(!isset($mounted[$ref['fsid']]))$unknown[]=$ref;elseif(isset($rows[btrdObjectKey($ref)]))$present[]=$ref;elseif(!$listed&&btrdInventoryBehindMount($mounted[$ref['fsid']],$ref))$unknown[]=$ref;else$gone[]=$ref;}return[$gone,$present,$unknown];
}
/** One listing of the pinned receiver: which of these refs it no longer has. */
function btrdRetentionRemoteGone(array $ctx,array $receiver,array $refs): array {
 $after=btrdSshQuery($ctx,$receiver['credential'],$receiver['roots'],'list');btrdSshTargetValidate($receiver['credential'],$receiver['target'],$after);$uuids=[];$ids=[];foreach($after['subvolumes']as$row){$uuids[(string)($row['uuid']??'')]=true;$ids[(string)($row['subvol_id']??'')]=true;}
 $gone=[];$present=[];foreach($refs as$ref)if(isset($uuids[$ref['uuid']])||isset($ids[$ref['subvol_id']]))$present[]=$ref;else$gone[]=$ref;return[$gone,$present];
}
function btrdRetentionMarkDeleted(array $ctx,string $jobId,array $gone): void {
 $owners=[];foreach(btrdStateReadMany($ctx,'ownership',array_map('btrdObjectKey',$gone))as$key=>$owner)if($owner!==null&&!isset($owner['deleted'])){$owner['deleted']=($ctx['clock'])();$owner['deletion_job']=$jobId;$owners[$key]=$owner;}btrdStateUpdateMany($ctx,'ownership',$owners);
}
/** Write the run's intended removals in bounded chunks; returns their revisions for removal. */
function btrdRetentionJournalWrite(array $ctx,string $jobId,string $definitionId,array $entries): array {
 $written=[];foreach(array_chunk($entries,500)as$n=>$chunk){$id=$jobId.'-'.$n;$written[$id]=btrdStateWrite($ctx,'retention_journal',$id,['schema'=>1,'job_id'=>$jobId,'definition_id'=>$definitionId,'entries'=>$chunk])['revision'];}return$written;
}
/** One receiver listing from a tick may not hold up schedules, stop or upgrade. */
const BTRD_RECONCILE_LIMIT=30;
/** After this long without a readback the run is closed as unverified. */
const BTRD_RECONCILE_GIVE_UP=604800;
/** Journal chunks; a record that cannot be used is set aside once, so it cannot stop the tick. */
function btrdRetentionJournalRead(array $ctx): array {
 $directory=dirname(btrdStatePath($ctx,'retention_journal','probe'));if(!is_dir($directory))return[];
 $ids=array_map(static fn($path)=>basename($path,'.json'),glob($directory.'/*.json')?:[]);$records=btrdStateReadMany($ctx,'retention_journal',$ids,$errors);$chunks=[];
 foreach($ids as$id){
  if(isset($errors[$id])&&$errors[$id]!=='STATE_CORRUPT'){btrdAudit($ctx,['action'=>'retention-reconcile-deferred','id'=>$id,'code'=>$errors[$id]]);continue;}
  $record=$records[$id]??null;if($record===null&&!isset($errors[$id]))continue;
  $usable=is_string($record['job_id']??null)&&is_string($record['definition_id']??null)&&is_array($record['entries']??null);
  if($usable)foreach($record['entries']as$entry){try{btrdObjectKey($entry['ref']??[]);}catch(Throwable){$usable=false;}if(!in_array($entry['transport']??null,['local','ssh'],true))$usable=false;}
  if($usable){$chunks[]=$record;continue;}
  // Its run says so before the record moves; a run still writing is left to finish first.
  try{if(!btrdRetentionMarkDamaged($ctx,preg_replace('/-\d+$/D','',$id)))continue;}catch(BTRDException$error){if($error->errorCode!=='STATE_CORRUPT'){btrdAudit($ctx,['action'=>'retention-reconcile-deferred','id'=>$id,'code'=>$error->errorCode]);continue;}}
  if(!rename($directory.'/'.$id.'.json',$directory.'/'.$id.'.json.damaged'))btrdFail('STATE_UNAVAILABLE','A damaged retention journal cannot be set aside');btrdAudit($ctx,['action'=>'retention-journal-damaged','id'=>$id]);
 }
 return$chunks;
}
/** False while the run is still active. A run that no longer has a record needs no mark. */
function btrdRetentionMarkDamaged(array $ctx,string $jobId): bool {
 $job=btrdStateReadOptional($ctx,'jobs',$jobId);if($job===null)return true;if(in_array($job['state'],['queued','running'],true))return false;
 foreach($job['stages']as$stage)if(($stage['evidence']['code']??null)==='JOURNAL_DAMAGED')return true;
 $job['stages'][]=['name'=>'retention-unverified','time'=>($ctx['clock'])(),'verified'=>false,'objects'=>[],'evidence'=>['verified'=>false,'code'=>'JOURNAL_DAMAGED']];btrdJobSave($ctx,$job);return true;
}
/**
 * A run that was killed or interrupted recorded nothing: finish its bookkeeping from the
 * journal by readback. Nothing is removed or retried; what cannot be read waits with a
 * growing pause, and what can never be read is closed as not verified.
 */
function btrdRetentionReconcile(array $ctx): void {
 $runs=[];foreach(btrdRetentionJournalRead($ctx)as$chunk)$runs[$chunk['job_id']][]=$chunk;
 $ctx['execution_limits']['ssh-query']=min(BTRD_RECONCILE_LIMIT,$ctx['execution_limits']['ssh-query']??BTRD_RECONCILE_LIMIT);$down=[];
 foreach($runs as$jobId=>$chunks){if(btrdStopRequested($ctx))break;try{btrdRetentionReconcileRun($ctx,(string)$jobId,$chunks,$down);}catch(BTRDException$error){btrdAudit($ctx,['action'=>'retention-reconcile-deferred','id'=>(string)$jobId,'code'=>$error->errorCode]);}}
}
/** The receiver the journal was written for, not whatever now answers to the same target ID. */
function btrdRetentionSameReceiver(array $entry,array $target): bool {
 $ref=$entry['ref'];$receiver=$target['ref']??[];
 if(($ref['fsid']??null)!==($receiver['fsid']??null)||btrdCanonical($ref['mount_identity']??null)!==btrdCanonical($receiver['mount_identity']??null))return false;
 return!isset($entry['receiver'])||btrdIdentityMatches($entry['receiver'],$receiver);
}
/** $down remembers receivers that failed in this pass, so each is asked only once. */
function btrdRetentionReconcileRun(array $ctx,string $jobId,array $chunks,array &$down): void {
 $job=btrdStateReadOptional($ctx,'jobs',$jobId);if($job!==null&&in_array($job['state'],['queued','running'],true))return;
 $now=($ctx['clock'])();$retry=$chunks[0]['retry']??null;if($retry!==null&&$now>=$retry['last']&&$now<$retry['next'])return;
 $entries=[];foreach($chunks as$chunk)$entries=array_merge($entries,$chunk['entries']);$owners=btrdStateReadMany($ctx,'ownership',array_map(static fn($entry)=>btrdObjectKey($entry['ref']),$entries));
 $local=[];$remote=[];foreach($entries as$entry){if(isset($owners[btrdObjectKey($entry['ref'])]['deleted']))continue;if($entry['transport']==='ssh')$remote[$entry['target_id']][]=$entry;else$local[]=$entry['ref'];}
 $gone=[];$waiting=[];$unverified=[];
 if($local){$inventory=btrdInventoryOf($ctx,$local);if($inventory['complete']){[$gone,,$unknown]=btrdRetentionLocalGone($inventory,$local);if($unknown)$waiting['RECEIVER_UNAVAILABLE']=$unknown;}else$waiting['INVENTORY_INCOMPLETE']=$local;}
 $definition=$remote?btrdStateReadOptional($ctx,'definitions',$chunks[0]['definition_id']):null;
 foreach($remote as$targetId=>$rows){
  // Nothing is recorded yet: the whole journal waits for the next pass.
  if(btrdStopRequested($ctx))return;
  $targets=array_values(array_filter($definition['targets']??[],static fn($target)=>$target['id']===(string)$targetId&&$target['type']==='ssh'));
  if(count($targets)!==1){$unverified['RECEIVER_REMOVED']=array_merge($unverified['RECEIVER_REMOVED']??[],array_column($rows,'ref'));continue;}
  $target=$targets[0];$refs=[];foreach($rows as$entry)if(btrdRetentionSameReceiver($entry,$target))$refs[]=$entry['ref'];else$unverified['RECEIVER_CHANGED'][]=$entry['ref'];
  if(!$refs)continue;$key=btrdCanonical($target['ref']);
  if(!isset($down[$key]))try{$receiver=['target'=>$target,'roots'=>[btrdObjectRoot(btrdCurrentRef($ctx,$definition['source']))],'credential'=>btrdCredentialFiles($ctx,$target['credential_id'])];$gone=array_merge($gone,btrdRetentionRemoteGone($ctx,$receiver,$refs)[0]);continue;}catch(BTRDException$error){$down[$key]=$error->errorCode;}
  $waiting[$down[$key]]=array_merge($waiting[$down[$key]]??[],$refs);
 }
 $since=$retry['since']??$now;if($waiting&&$now-$since>=BTRD_RECONCILE_GIVE_UP){$unverified=array_merge_recursive($unverified,$waiting);$waiting=[];}
 $stages=[];if($gone)$stages[]=['name'=>'retention-reconciled','time'=>$now,'verified'=>true,'objects'=>[],'evidence'=>btrdJournalEvidence(['verified'=>true,'deleted'=>$gone])];
 // Nothing here is marked deleted: the record only says that the outcome could not be checked.
 if($unverified&&!$waiting){$codes=array_keys($unverified);$stages[]=['name'=>'retention-unverified','time'=>$now,'verified'=>false,'objects'=>[],'evidence'=>btrdJournalEvidence(['verified'=>false,'code'=>$codes[0],'codes'=>$codes,'unverified'=>array_merge(...array_values($unverified))])];btrdAudit($ctx,['action'=>'retention-unverified','id'=>$jobId,'codes'=>$codes]);}
 if($stages&&$job!==null){$job['stages']=array_merge($job['stages'],$stages);btrdJobSave($ctx,$job);}
 if($gone)btrdRetentionMarkDeleted($ctx,$jobId,$gone);
 if(!$waiting){$revisions=[];foreach($chunks as$chunk)$revisions[$chunk['id']]=$chunk['revision'];btrdStateDeleteMany($ctx,'retention_journal',$revisions);return;}
 $attempts=($retry['attempts']??0)+1;$first=$chunks[0];$first['retry']=['since'=>$since,'attempts'=>$attempts,'last'=>$now,'next'=>$now+min(3600,300*2**min(4,$attempts-1))];btrdStateCas($ctx,'retention_journal',$first['id'],$first['revision'],$first);
}
/** The recorded pair is looked for by its permanent identity: a restart gives every local mount new numbers. An SSH receiver keeps its endpoint in the ref. */
function btrdRetentionParentPresent(array $reference,array $sourceRows,array $targetRows,array $target): bool {
 try{$source=btrdObjectRef($reference['source']??[]);$received=btrdObjectRef($reference['target']??[]);$sources=[];$destinations=[];foreach($sourceRows as$row)if(isset($row['ref'])&&btrdRecoveryStableMatch($row['ref'],$source))$sources[]=$row;foreach($targetRows as$row){if(($target['type']??null)==='ssh'?btrdIdentityMatches(btrdSshReceivedRef($target,$row),$received):btrdRecoveryStableMatch($row['ref']??[],$received))$destinations[]=$row;}return count($sources)===1&&count($destinations)===1&&($sources[0]['ro']??false)===true&&($destinations[0]['ro']??false)===true&&($destinations[0]['received_uuid']??null)===$source['uuid'];}catch(BTRDException){return false;}
}
