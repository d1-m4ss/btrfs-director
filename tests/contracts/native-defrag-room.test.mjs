// The metadata room of a recompression counts only disks that can take a new chunk.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build,cut} from '../c-harness.mjs';

// No room is left in the metadata chunks, so only a new chunk on the devices can answer yes.
const room=build(String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <errno.h>
struct btrfs_ioctl_space_info{uint64_t flags,total_bytes,used_bytes;};
struct btrfs_ioctl_space_args{uint64_t space_slots,total_spaces;struct btrfs_ioctl_space_info spaces[];};
struct btrfs_ioctl_fs_info_args{uint64_t max_id;};
struct btrfs_ioctl_dev_info_args{uint64_t devid,bytes_used,total_bytes;uint8_t path[64];};
#define BTRFS_IOC_SPACE_INFO 1
#define BTRFS_IOC_FS_INFO 2
#define BTRFS_IOC_DEV_INFO 3
#define BTRFS_SPACE_INFO_GLOBAL_RSV (1ULL<<49)
#define BTRFS_BLOCK_GROUP_METADATA 4
#define BTRFS_BLOCK_GROUP_RAID1 16
#define BTRFS_BLOCK_GROUP_DUP 32
#define BTRFS_BLOCK_GROUP_RAID10 64
#define BTRFS_BLOCK_GROUP_RAID5 128
#define BTRFS_BLOCK_GROUP_RAID6 256
#define BTRFS_BLOCK_GROUP_RAID1C3 512
#define BTRFS_BLOCK_GROUP_RAID1C4 1024
static const char*mode;
static void syserr(const char*code){puts(code);exit(1);}
static int fake_ioctl(int request,void*argument){
 if(request==BTRFS_IOC_SPACE_INFO){
  struct btrfs_ioctl_space_args*a=argument;a->total_spaces=2;
  if(a->space_slots>=2){
   a->spaces[0]=(struct btrfs_ioctl_space_info){BTRFS_BLOCK_GROUP_METADATA|(!strcmp(mode,"full-counter")?0:BTRFS_BLOCK_GROUP_RAID1),1<<20,1<<20};
   a->spaces[1]=(struct btrfs_ioctl_space_info){BTRFS_SPACE_INFO_GLOBAL_RSV,1<<20,0};
  }
  return 0;
 }
 if(request==BTRFS_IOC_FS_INFO){((struct btrfs_ioctl_fs_info_args*)argument)->max_id=!strcmp(mode,"full-counter")?1:2;return 0;}
 struct btrfs_ioctl_dev_info_args*d=argument;
 d->total_bytes=1ULL<<30;d->bytes_used=!strcmp(mode,"full-counter")?UINT64_MAX-1:0;
 if(!(d->devid==2&&!strcmp(mode,"missing")))strcpy((char*)d->path,"/dev/sdz");
 return 0;
}
#define ioctl(fd,request,argument) fake_ioctl(request,argument)
`+cut('src/native/btrd-defrag.c','static int btrd_defrag_metadata_room(','/* What the extent records')+String.raw`
int main(int argc,char**argv){(void)argc;mode=argv[1];printf("%d",btrd_defrag_metadata_room(0));return 0;}
`);

test('a missing device takes no new metadata chunk',()=>{
  assert.equal(room(['present']).stdout,'1');
  assert.equal(room(['missing']).stdout,'0');
});

test('a used counter near the end of its range does not wrap into free room',()=>{
  assert.equal(room(['full-counter']).stdout,'0');
});
