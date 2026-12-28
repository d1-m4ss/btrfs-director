import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';

// Output of btrfs-progs 6.14 on a synthetic two-device filesystem.
const filesystem=`Overall:
    Device size:\t\t        2147483648
    Device allocated:\t\t         457965568
    Device unallocated:\t\t        1689518080
    Device missing:\t\t                 0
    Device slack:\t\t                 0
    Used:\t\t\t          26705920
    Free (estimated):\t\t        1889796096\t(min: 1045037056)
    Free (statfs, df):\t\t        1887698944
    Data ratio:\t\t\t              1.00
    Global reserve:\t\t           5767168\t(used: 0)

Data,single: Size:226492416, Used:26214400 (11.57%)
   /dev/loop0\t   8388608
`;
const devices=`/dev/loop0, ID: 1
   Device size:          1073741824
   Device slack:                  0
   Data,single:             8388608
   Metadata,RAID1:        107347968
   System,RAID1:            8388608
   Unallocated:           949616640

/dev/loop1, ID: 2
   Device size:          1073741824
   Device slack:                  0
   Data,single:           218103808
   Unallocated:           739901440

`;

test('space usage keeps exact bytes per device, kind and profile',async()=>{
 const out=await call('btrdSpaceUsageData',[{filesystem,devices,deleted:'ID 258 gen 10 top level 0 path DELETED\n'}]);
 assert.equal(out.overall.device_unallocated,'1689518080');
 assert.equal(out.overall.free_estimated,'1889796096');
 assert.equal(out.overall.free_min,'1045037056');
 assert.equal(out.overall.global_reserve,'5767168');
 assert.equal(out.overall.global_reserve_used,'0');
 assert.equal(out.devices.length,2);
 assert.deepEqual(out.devices[0].kinds.map(k=>[k.kind,k.profile,k.bytes]),[['Data','single','8388608'],['Metadata','RAID1','107347968'],['System','RAID1','8388608']]);
 assert.equal(out.devices[1].unallocated,'739901440');
 assert.equal(out.pending_deletion,1);
});

test('an unreadable section is unknown, never zero',async()=>{
 const out=await call('btrdSpaceUsageData',[{filesystem:'ERROR: not a btrfs filesystem\n',devices:'/dev/sda, ID: 1\n   Device size: broken\n',deleted:null}]);
 assert.deepEqual([out.overall,out.devices,out.pending_deletion],[null,null,null]);
 assert.equal((await call('btrdSpaceUsageData',[{deleted:''}])).pending_deletion,0);
 assert.equal((await call('btrdSpaceUsageData',[{deleted:'ERROR: can\'t perform the search: Operation not permitted\n'}])).pending_deletion,null);
 assert.equal(await call('btrdSpaceUsageData',[null]),null);
});

// btrfs-progs prints the stripe count after a striped profile and can print a negative Unallocated.
for(const profile of ['single','DUP','RAID0/2','RAID1','RAID1C3','RAID1C4','RAID10/4','RAID5/3','RAID6/4'])test(`device table keeps the profile ${profile}`,async()=>{
 const out=await call('btrdSpaceUsageData',[{devices:`/dev/sdb1, ID: 1\n   Device size:          1073741824\n   Device slack:                  0\n   Data,${profile}:           218103808\n   Unallocated:           739901440\n\n`}]);
 assert.deepEqual(out.devices?.[0].kinds,[{kind:'Data',profile,bytes:'218103808'}]);
});

test('a negative Unallocated and a column without padding are read',async()=>{
 const out=await call('btrdSpaceUsageData',[{devices:'/dev/sdb1, ID: 1\n   Data+Metadata,RAID1C4:1234567890123\n   Unallocated:            -1048576\n'}]);
 assert.equal(out.devices?.[0].unallocated,'-1048576');
 assert.equal(out.devices?.[0].kinds[0].bytes,'1234567890123');
});

test('an unknown section names its reason',async()=>{
 const broken=await call('btrdSpaceUsageData',[{filesystem:'nonsense',devices:'nonsense',deleted:null}]);
 assert.equal(broken.devices_reason,'The output of btrfs device usage was not understood.');
 assert.equal(broken.overall_reason,'The output of btrfs filesystem usage was not understood.');
 const silent=await call('btrdSpaceUsageData',[{filesystem:null,devices:null}]);
 assert.equal(silent.devices_reason,'btrfs device usage did not answer.');
 assert.equal(silent.overall_reason,'btrfs filesystem usage did not answer.');
});


// btrfs-progs 7.1 prints the same standard output as 6.14 and, without /dev, warns on standard error.
// The helper sends messages as base64url: they can name files in any language.
const sent=(text)=>Buffer.from(text).toString('base64url');
const warning=sent('WARNING: failed to get device size for /dev/loop0: No such file or directory\nWARNING: failed to get device size for /dev/loop1: No such file or directory\n');
test('btrfs-progs 7.1 warnings are a message beside the tables, never part of them',async()=>{
 const out=await call('btrdSpaceUsageData',[{filesystem,devices,deleted:'',filesystem_messages:warning,devices_messages:warning}]);
 assert.equal(out.devices.length,2);
 assert.equal(out.overall.device_unallocated,'1689518080');
 assert.equal(out.devices_reason,undefined);
 const failed=await call('btrdSpaceUsageData',[{filesystem:null,devices:null,devices_messages:sent('ERROR: cannot read chunk tree of /btrd/source/0/Фото: Input/output error\n'),deleted:null,deleted_messages:sent('ERROR: no\n')}]);
 assert.equal(failed.devices_reason,'btrfs device usage did not answer. It said: ERROR: cannot read chunk tree of the filesystem/Фото: Input/output error');
 assert.equal(failed.pending_deletion_reason,'btrfs subvolume list -d did not answer. It said: ERROR: no');
 assert.equal(failed.overall_reason,'btrfs filesystem usage did not answer.');
});

test('a negative overall Device unallocated is kept',async()=>{
 const out=await call('btrdSpaceUsageData',[{filesystem:filesystem.replace(/(Device unallocated:\s+)1689518080/,'$1-1048576')}]);
 assert.equal(out.overall?.device_unallocated,'-1048576');
});

test('the du result tells files that changed apart from another failure',async()=>{
 const du='     Total   Exclusive  Set shared  Filename\n       4096         4096            0  /btrd/source/0\n';
 const result=(data)=>call('btrdSpaceDuResult',[data]);
 assert.equal((await result({exit:0,output:du,messages:sent('')})).partial,false);
 assert.equal((await result({exit:0,output:du,messages:sent("WARNING: cannot access 'x': Permission denied\n")})).partial,true);
 assert.equal((await result({exit:1,output:'',messages:sent("WARNING: cannot access 'x': No such file or directory\nERROR: cannot check space of '/btrd/source/0': No such file or directory\n")})).reason,'Files changed while they were counted. Count again.');
 assert.equal((await result({exit:1,output:'',messages:sent('ERROR: cannot check space of /btrd/source/0: Input/output error\n')})).reason,'btrfs filesystem du failed. It said: ERROR: cannot check space of the filesystem: Input/output error');
});
