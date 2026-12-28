<?php
declare(strict_types=1);
function btrdRequireMutationAuth(array $ctx): array {
 $auth=$ctx['auth']??[];if(($auth['authenticated']??false)!==true||empty($auth['session_id']))btrdFail('AUTH_REQUIRED','Authentication required');if(($auth['method']??'')!=='POST')btrdFail('METHOD_NOT_ALLOWED','Mutation requires POST');if(($auth['csrf_valid']??false)!==true)btrdFail('CSRF_INVALID','CSRF validation required');return$auth;
}
function btrdReviewPayload(array $payload): array {
 btrdFields($payload,['scope','revision','definition_revision','definition_id','request'],['scope']);$payload['scope']=btrdScope($payload['scope']);$revision=$payload['definition_revision']??$payload['revision']??null;if(!is_int($revision)||$revision<0)btrdFail('INVALID_INPUT','Review requires an exact revision');return$payload;
}
function btrdReviewSecret(array $ctx): string {
 $record=btrdStateReadOptional($ctx,'secrets','review');if($record===null){try{$record=btrdStateCas($ctx,'secrets','review',0,['schema'=>1,'key'=>bin2hex(random_bytes(32))]);}catch(BTRDException $e){if($e->errorCode!=='STATE_CONFLICT')throw$e;$record=btrdStateRead($ctx,'secrets','review');}}if(!preg_match('/^[a-f0-9]{64}$/D',$record['key']??''))btrdFail('STATE_CORRUPT','Invalid signing secret');return$record['key'];
}
function btrdReviewCreate(array $ctx,string $action,array $payload): array {
 $auth=btrdRequireMutationAuth($ctx);if(!preg_match('/^[a-z][a-z0-9_-]{0,47}$/D',$action))btrdFail('INVALID_INPUT','Invalid action');$payload=btrdReviewPayload($payload);btrdScopeAction($payload['scope'],$action);$id=bin2hex(random_bytes(24));$now=($ctx['clock'])();$record=['schema'=>1,'action'=>$action,'payload_hash'=>hash('sha256',btrdCanonical($payload)),'session_hash'=>hash('sha256',$auth['session_id']),'created'=>$now,'expires'=>$now+600,'consumed'=>false];btrdStateCas($ctx,'reviews',$id,0,$record);$token=$id.'.'.hash_hmac('sha256',$id,btrdReviewSecret($ctx));return['token'=>$token,'action'=>$action,'expires'=>$now+600,'scope'=>$payload['scope']];
}
function btrdReviewConsume(array $ctx,string $token,array $payload): array {
 $auth=btrdRequireMutationAuth($ctx);$payload=btrdReviewPayload($payload);if(!preg_match('/^([a-f0-9]{48})\.([a-f0-9]{64})$/D',$token,$m)||!hash_equals(hash_hmac('sha256',$m[1]??'',btrdReviewSecret($ctx)),$m[2]??''))btrdFail('REVIEW_INVALID','Invalid signed review');
 $record=btrdStateReadOptional($ctx,'reviews',$m[1]);if($record===null)btrdFail('REVIEW_INVALID','Unknown review');if($record['consumed'])btrdFail('REVIEW_REPLAY','Review already consumed');$now=($ctx['clock'])();if($now<$record['created']||$now>=$record['expires'])btrdFail('REVIEW_EXPIRED','Review expired');if(!hash_equals($record['session_hash'],hash('sha256',$auth['session_id'])))btrdFail('REVIEW_INVALID','Review belongs to another session');if(!hash_equals($record['payload_hash'],hash('sha256',btrdCanonical($payload))))btrdFail('REVIEW_SCOPE_CHANGED','Review scope or revision changed');$record['consumed']=true;$record['consumed_at']=$now;
 try{btrdStateCas($ctx,'reviews',$m[1],$record['revision'],$record);}catch(BTRDException $e){if($e->errorCode==='STATE_CONFLICT')btrdFail('REVIEW_REPLAY','Concurrent review consumption');throw$e;}return btrdOutcome(true,'REVIEW_CONSUMED',['action'=>$record['action'],'scope'=>$payload['scope'],'revision'=>$payload['definition_revision']??$payload['revision']]);
}
function btrdGrantCheck(array $ctx,array $definition,array $scope): array {
 btrdStateAvailable($ctx);$scope=btrdScope($scope);$grant=$definition['grant']??null;if(!is_array($grant)||($grant['revision']??null)!==($definition['revision']??null))return btrdOutcome(false,'GRANT_REVISION_CHANGED');
 if(!isset($grant['scope'])||btrdCanonical(btrdScope($grant['scope']))!==btrdCanonical($scope))return btrdOutcome(false,'GRANT_SCOPE_CHANGED');return btrdOutcome(true,'GRANT_VALID');
}
