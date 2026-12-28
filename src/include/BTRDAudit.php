<?php
declare(strict_types=1);
function btrdRedact(mixed $value,?string $key=null): mixed {
 if($key!==null&&preg_match('/secret|password|private.?key|passphrase|credential|token|authorization|cookie/i',$key))return'[REDACTED]';
 if(is_array($value)){foreach($value as$k=>$v)$value[$k]=btrdRedact($v,(string)$k);return$value;}
 if(is_string($value)){if(preg_match('/-----BEGIN .*PRIVATE KEY-----/',$value))return'[REDACTED]';$value=preg_replace('/\b(password|token|secret|authorization)\s*[:=]\s*[^\s,;]+/i','$1=[REDACTED]',$value);
  // A cut through a character would make the whole record unsavable.
  return strlen($value)<=4096?$value:preg_replace('/(?:[\xC2-\xDF]|[\xE0-\xEF][\x80-\xBF]?|[\xF0-\xF4][\x80-\xBF]{0,2})$/','',substr($value,0,4096));}return$value;
}
/** Private operational journals need exact identities, unlike bounded audit text. */
function btrdJournalEvidence(mixed $value,?string $key=null): mixed {
 $identity=in_array($key,['path_token','root_token','credential_id','credential_revision'],true);
 if(!$identity&&$key!==null&&preg_match('/secret|password|private.?key|passphrase|credential|token|authorization|cookie/i',$key))return'[REDACTED]';
 if(is_array($value)){if($identity)return'[REDACTED]';foreach($value as$k=>$v)$value[$k]=btrdJournalEvidence($v,(string)$k);return$value;}
 if(is_string($value)){if(preg_match('/-----BEGIN .*PRIVATE KEY-----/',$value))return'[REDACTED]';return$identity?$value:btrdRedact($value);}return$value;
}
/**
 * A step that is postponed comes back on every minute pass, and the whole log is one record on the flash drive: the same
 * postponement is written once a day. Reasons may take turns, so each is compared with its own last record; anything else
 * written about this id in between is a change of state.
 */
function btrdAuditRepeated(array $entries,array $event,int $now): bool {
 if(!str_ends_with((string)($event['action']??''),'-deferred'))return false;
 for($i=count($entries)-1;$i>=0;$i--){$seen=$entries[$i]['event']??[];if(($seen['id']??null)!==($event['id']??null))continue;if(!str_ends_with((string)($seen['action']??''),'-deferred'))return false;if($seen['action']!==$event['action']||($seen['code']??null)!==($event['code']??null))continue;$age=$now-($entries[$i]['time']??0);return$age>=0&&$age<86400&&btrdCanonical($seen)===btrdCanonical($event);}
 return false;
}
function btrdAudit(array $ctx,array $event): array {
 $event=btrdRedact($event);if(strlen(btrdCanonical($event))>16384)btrdFail('INVALID_INPUT','Audit event too large');
 for($attempt=0;$attempt<8;$attempt++){$old=btrdStateReadOptional($ctx,'audit','events');$entries=$old['entries']??[];$now=($ctx['clock'])();if($old!==null&&btrdAuditRepeated($entries,$event,$now))return$old;$entries[]=['time'=>$now,'event'=>$event];$entries=array_slice($entries,-256);while(strlen(btrdCanonical($entries))>524288)array_shift($entries);try{return btrdStateCas($ctx,'audit','events',$old['revision']??0,['schema'=>1,'entries'=>$entries]);}catch(BTRDException $e){if($e->errorCode!=='STATE_CONFLICT')throw$e;}}
 btrdFail('STATE_CONFLICT','Audit log is busy');
}
