<?php
declare(strict_types=1);
function btrdRuntimeReadyProof(array $ctx): string {
 $boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));btrdUuid($boot);
 return btrdCanonical(['schema'=>1,'boot_id'=>$boot,'helper_sha256'=>$ctx['helper_sha256']??null,'state_pin'=>$ctx['state_pin'],'state_identity'=>$ctx['state_identity']]);
}
function btrdRuntimeReady(array $ctx): bool {
 if(($ctx['paths']['run']??null)!==BTRD_RUN_STATE)return true;
 $file=btrdRuntimeOwner().'/.ready';if(!file_exists($file)&&!is_link($file))return false;btrdPrivateFile($file);
 if(filesize($file)>4096)btrdFail('STATE_CORRUPT','Runtime readiness proof is invalid');return hash_equals(btrdRuntimeReadyProof($ctx),(string)file_get_contents($file));
}
function btrdRuntimeMarkReady(array $ctx): void {
 if(($ctx['paths']['run']??null)!==BTRD_RUN_STATE)return;
 btrdStateAvailable($ctx);btrdWritePrivateText(btrdRuntimeOwner().'/.ready',btrdRuntimeReadyProof($ctx));
}
function btrdRuntimeInvalidate(): void {
 $dir=btrdRuntimeOwner();$file=$dir.'/.ready';if(!file_exists($file)&&!is_link($file))return;btrdPrivateFile($file);
 if(!unlink($file))btrdFail('STATE_UNAVAILABLE','Runtime readiness could not be revoked');btrdStateSyncDirectory($dir);
}
