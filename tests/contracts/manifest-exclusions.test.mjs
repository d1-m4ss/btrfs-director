import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
const manifest={verified:true,manifest_sha256:'a'.repeat(64),entries:2};
test('transfer manifest preserves explicit nested placeholder exclusions',async()=>{
 const excluded={path_token:Buffer.from('nested').toString('base64url'),code:'NESTED_SUBVOLUME_PLACEHOLDER'};
 assert.deepEqual((await call('btrdManifestData',[{...manifest,exclusions:[excluded]}])).exclusions,[excluded]);
 assert.deepEqual((await call('btrdManifestData',[manifest])).exclusions,[]);
 const evidence=await call('btrdManifestExclusionEvidence',[{...manifest,exclusions:[excluded]}]);
 assert.deepEqual((await call('btrdRedact',[{manifest_exclusions:evidence,token:'secret'}])).manifest_exclusions,[{relative_path_base64:excluded.path_token,code:excluded.code}]);
});
test('manifest exclusions cannot silently describe arbitrary files or escaped paths',async()=>{
 for(const excluded of [{path_token:'',code:'NESTED_SUBVOLUME_PLACEHOLDER'},{path_token:Buffer.from('../outside').toString('base64url'),code:'NESTED_SUBVOLUME_PLACEHOLDER'},{path_token:Buffer.from('payload').toString('base64url'),code:'SKIP_FILE'}])await assert.rejects(call('btrdManifestData',[{...manifest,exclusions:[excluded]}]));
});
