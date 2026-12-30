<?php
declare(strict_types=1);
function btrdLoadContext(array $auth,string $settingsPath='/boot/config/plugins/btrfs.director/settings.json'): array {
 $settings=btrdSettingsRead($settingsPath);$base=btrdInstalledRuntime();if(!hash_equals($settings['helper_sha256'],$base['helper_sha256']))btrdFail('DEPENDENCY_CHANGED','Start the verified installed runtime before using updated code');$state=dirname($settingsPath).'/state';$base['paths']=['state'=>$state,'run'=>btrdRunRoot(),'settings'=>$settingsPath,'menu_cfg'=>dirname($settingsPath).'/btrfs.director.cfg'];$base['capabilities']=array_intersect_key(btrdPlatformCapabilities($base),array_filter($settings['capabilities'],static fn($v)=>$v===true));$base['auth']=$auth;
 // Reading the mount table and the marker is enough proof; no process and no disk is involved.
 $base['state_probe']=static function()use($state){btrdStateRootCheck($state);return array_intersect_key(btrdStateMount($state),['mount_id'=>1,'device'=>1]);};
 $ctx=btrdContext($base);$ctx['identity_probe']=static fn($ref)=>btrdCurrentRef($ctx,$ref)['ref'];$ctx['identity_probe_batch']=static function(array $refs)use($ctx){$refs=array_map('btrdScopeRef',$refs);$resolve=btrdRefResolver($ctx,btrdInventoryOf($ctx,$refs));return array_map(static fn($ref)=>$resolve($ref)['ref'],$refs);};$ctx['job_check']=static fn(array $job)=>btrdCheckAfterJob($ctx,$job);return$ctx;
}
function btrdRegisterHandlers(array $ctx): array {
 foreach(['create','snapshot','clone','rename','delete','protect','unprotect']as$action)$ctx['handlers'][$action]=static function($context,$job)use($action){$context['active_job']=$job['id'];return $action==='snapshot'&&!empty($job['payload']['children'])?btrdSnapshotGroup($context,$job):btrdSubvolume($context,$action,$job);};
 $map=['archive'=>'btrdArchive','diff'=>'btrdDiffExecute','restore'=>'btrdRestore','rollback'=>'btrdRollback','acl'=>'btrdAcl','quota'=>'btrdQuota','properties'=>'btrdPropertyJob','defrag'=>'btrdDefrag','policy'=>'btrdPolicyExecute','replication'=>'btrdReplicate','delete-snapshots'=>'btrdDeleteSnapshots'];
 foreach($map as$type=>$handler)$ctx['handlers'][$type]=static function($context,$job)use($handler){$context['active_job']=$job['id'];if(!function_exists($handler))btrdFail('CAPABILITY_UNAVAILABLE','Handler unavailable');return$handler($context,$job);};
 foreach(BTRD_DIRECTORY_ACTIONS as$action)$ctx['handlers'][$action]=static function($context,$job){$context['active_job']=$job['id'];return btrdDirectory($context,$job);};
 foreach(['scrub-start','scrub-resume','scrub-cancel']as$action)$ctx['handlers'][$action]=static function($context,$job)use($action){$context['active_job']=$job['id'];return btrdScrub($context,$job);};
 foreach(['balance-start','balance-pause','balance-resume','balance-cancel']as$action)$ctx['handlers'][$action]=static function($context,$job)use($action){$context['active_job']=$job['id'];return btrdBalance($context,$job);};
 foreach([...BTRD_DEVICE_JOBS,'replace-cancel']as$action)$ctx['handlers'][$action]=static function($context,$job)use($action){$context['active_job']=$job['id'];return btrdDevice($context,$job);};
 $ctx['handlers']['device-stats-reset']=static function($context,$job){$context['active_job']=$job['id'];return btrdStatsReset($context,$job);};
 return$ctx;
}
