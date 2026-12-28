<?php
declare(strict_types=1);
function btrdAclForm(string $text): array {
 if(strlen($text)>16384||$text==='')btrdFail('INVALID_ACL','Supply POSIX ACL entries');$entries=[];foreach(explode(',',$text)as$part){if(!preg_match('/^(d:)?([ugmo]):([0-9]*):([r-][w-][x-])$/D',trim($part),$m))btrdFail('INVALID_ACL','Use numeric POSIX ACL entries, for example u::rwx,g::r-x,m::r-x,o::---');$entries[]=['default'=>$m[1]!== '','tag'=>['u'=>'user','g'=>'group','m'=>'mask','o'=>'other'][$m[2]],'qualifier'=>$m[3],'permissions'=>$m[4]];}btrdAclNormalize($entries);return['entries'=>$entries,'recursive'=>false];
}
