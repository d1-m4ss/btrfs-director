import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync('src/native/btrd-fs.c','utf8');
test('btrbk validates its timezone before starting and passes it through the sanitized child environment',()=>{
 const btrbk=source.slice(source.indexOf('static void btrbk_run('),source.indexOf('static void ssh_query('));
 assert.match(btrbk,/btrbk_timezone\(payload,timezone\)/);
 assert.ok(btrbk.indexOf('btrbk_timezone(payload,timezone)')<btrbk.indexOf('open("/tmp/btrbk.conf"'));
 assert.match(btrbk,/command_output_sent\([^;]*timezone,send\)/);
 assert.match(source,/"TZ=:\/usr\/share\/zoneinfo\/%s"/);
 assert.match(source,/if\(timezone\)env\[count\+\+\]=tz_env;/);
});
test('native timezone validation pins a trusted TZif beneath the fixed zoneinfo root',()=>{
 const validation=source.slice(source.indexOf('static void btrbk_timezone('),source.indexOf('static void btrbk_run('));
 assert.match(validation,/"UTC"/);
 assert.match(validation,/strchr\(out,'\/'\)/);
 assert.match(validation,/"\/usr\/share\/zoneinfo"/);
 assert.match(validation,/RESOLVE_BENEATH\|RESOLVE_NO_MAGICLINKS/);
 assert.match(validation,/memcmp\([^;]*"TZif",4\)/);
 assert.match(validation,/INVALID_TIMEZONE/);
 assert.match(validation,/st_uid!=0/);
 assert.match(validation,/st_mode&0022/);
});
