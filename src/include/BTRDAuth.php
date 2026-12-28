<?php
declare(strict_types=1);
/** The Unraid web server authenticates the route. Require a submitted CSRF
 * token as well, and bind grants to the caller's actual session cookie. */
function btrdHttpSession(array $cookies,string $expected): string {
 $sessions=[];foreach($cookies as$name=>$value)if(is_string($name)&&preg_match('/session|auth|^unraid_[a-f0-9]{32}$/i',$name)&&is_string($value)&&$value!=='')$sessions[$name]=$value;if(!$sessions)btrdFail('AUTH_REQUIRED','Authenticated browser session required');return hash('sha256',$expected.btrdCanonical($sessions));
}
function btrdHttpAuth(array $server,array $post,array $cookies,string $expected): array {
 if(($server['REQUEST_METHOD']??null)!=='POST')btrdFail('AUTH_REQUIRED','POST and authenticated Unraid context required');$provided=$server['HTTP_X_BTRD_CSRF_TOKEN']??$post['csrf_token']??$server['HTTP_X_CSRF_TOKEN']??null;if($expected===''||!is_string($provided)||!hash_equals($expected,$provided))btrdFail('AUTH_REQUIRED','Explicit browser CSRF token required');return['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>btrdHttpSession($cookies,$expected)];
}
