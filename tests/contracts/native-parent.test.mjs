// Delete and rename of a subvolume in an ordinary Unraid pool: its root is nobody:users 0777.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build,cut} from '../c-harness.mjs';

// One directory of objects; a rename moves a name, never an object. Object 0 is the reviewed subvolume.
const stubs=String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdbool.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <limits.h>
#include <stdarg.h>
#include <sys/stat.h>
typedef struct{char path[PATH_MAX],fsid[37],uuid[37];int fd;uint64_t id,mount_id;}Root;
struct btrfs_ioctl_fs_info_args{char fsid[37];};
struct btrfs_ioctl_get_subvol_info_args{char uuid[37];uint64_t treeid;};
struct open_how{uint64_t flags,mode,resolve;};
#define RESOLVE_BENEATH 1
#define RESOLVE_NO_MAGICLINKS 2
#define RESOLVE_NO_SYMLINKS 4
#define RESOLVE_NO_XDEV 8
#define SYS_openat2 1
#define SYS_renameat2 2
static const char*mode;
static char names[8][32];
static int renames;
static Root reviewed,parent;
static const char*object_uuid[]={"reviewed","other","third"};
static int lookup(const char*name){for(int i=0;i<3;i++)if(!strcmp(names[i],name))return i;return-1;}
static void dump(void){for(int i=0;i<3;i++)if(*names[i])printf(" %s=%s",object_uuid[i],names[i]);printf(" renames=%d\n",renames);}
static void fail(const char*code,const char*message){(void)message;printf("%s",code);dump();exit(1);}
static void syserr(const char*code){fail(code,"");}
static long fake_syscall(long number,...){
 va_list args;va_start(args,number);
 int fd=va_arg(args,int);const char*name=va_arg(args,const char*);(void)fd;
 if(number==SYS_openat2){
  va_end(args);
  int i=lookup(name);
  if(i<0){errno=ENOENT;return-1;}
  if(i==1&&!strcmp(mode,"swap-link")){errno=ENOTDIR;return-1;}
  return 200+i;
 }
 int to_fd=va_arg(args,int);const char*to=va_arg(args,const char*);unsigned flags=va_arg(args,unsigned);(void)to_fd;va_end(args);
 /* Someone takes the reviewed name between the check and the call. */
 if(!renames&&!strncmp(mode,"swap",4)){strcpy(names[0],"elsewhere");strcpy(names[1],"old");}
 int i=lookup(name);
 if(i<0){errno=ENOENT;return-1;}
 if(lookup(to)>=0&&(flags&1)){errno=EEXIST;return-1;}
 strcpy(names[i],to);
 renames++;
 if(renames==1&&!strcmp(mode,"swap-stuck"))strcpy(names[2],"old");
 return 0;
}
static void info(int fd,struct btrfs_ioctl_fs_info_args*fs,struct btrfs_ioctl_get_subvol_info_args*sv){
 strcpy(fs->fsid,"fs");strcpy(sv->uuid,object_uuid[fd-200]);sv->treeid=256+fd-200;
}
static int beneath(int fd,const char*path,int flags){
 struct open_how how={(uint64_t)flags,0,0};
 int n=(int)fake_syscall(SYS_openat2,fd,path,&how,sizeof how);
 if(n<0)syserr("IDENTITY_CHANGED");
 return n;
}
static int absolute_open(const char*path){(void)path;return 100;}
/* The pool root of Unraid. */
static int fake_fstat(int fd,struct stat*st){(void)fd;memset(st,0,sizeof*st);st->st_uid=99;st->st_gid=100;st->st_mode=S_IFDIR|0777;return 0;}
static void uuid(const char*from,char*out){snprintf(out,37,"%s",from);}
static uint64_t mntid(int fd){(void)fd;return 7;}
static int field(int t,const char*key){(void)t;(void)key;return-1;}
static void getstr(int t,const char*key,char*out,size_t cap){(void)t;(void)key;snprintf(out,cap,"p");}
static void decode(int t,char*out,size_t cap,bool absolute){(void)t;(void)out;(void)cap;(void)absolute;}
static void single_name(int t,const char*key,char*out,size_t cap){(void)t;snprintf(out,cap,"%s",!strcmp(key,"name")?"new":"old");}
static Root*findroot(const char*alias){(void)alias;return&parent;}
static void identity_json(int fd,const char*path,uint64_t mount){(void)path;(void)mount;printf("{\"uuid\":\"%s\"}",object_uuid[fd-200]);}
#define syscall(...) fake_syscall(__VA_ARGS__)
#define fstat(fd,st) fake_fstat(fd,st)
#define close(fd) ((void)(fd))
#define fsync(fd) 0
`;
const main=String.raw`
int main(int argc,char**argv){
 (void)argc;mode=argv[2];
 strcpy(reviewed.path,"/mnt/pool/old");strcpy(reviewed.fsid,"fs");strcpy(reviewed.uuid,"reviewed");reviewed.id=256;reviewed.mount_id=7;
 strcpy(parent.fsid,"fs");parent.fd=100;parent.id=5;
 strcpy(names[0],"old");
 if(!strcmp(mode,"occupied"))strcpy(names[1],"new");
 if(!strcmp(mode,"replaced")){strcpy(names[0],"elsewhere");strcpy(names[1],"old");}
 if(!strncmp(mode,"swap",4))strcpy(names[1],"waiting");
 if(!strcmp(argv[1],"delete"))delete_parent_guard(&reviewed);
 else btrd_rename(&reviewed,0);
 printf(" OK");dump();return 0;
}
`;
const run=build(stubs
  +cut('src/native/btrd-fs.c','static void delete_parent_guard(',"/* The plugin's own state")
  +cut('src/native/btrd-properties.c','static void btrd_rename(')
  +main);
const out=(action,mode)=>run([action,mode]).stdout.trim();

test('delete passes the parent check in a pool root that everyone may write',()=>{
  assert.equal(out('delete','ok'),'OK reviewed=old renames=0');
});

test('delete still refuses another object under the reviewed name',()=>{
  assert.match(out('delete','replaced'),/^IDENTITY_CHANGED /);
});

test('rename works in a pool root that everyone may write',()=>{
  assert.equal(out('rename','ok'),'{"identity":{"uuid":"reviewed"},"verified":true} OK reviewed=new renames=1');
});

test('rename refuses an occupied name and another object under the reviewed name, changing nothing',()=>{
  assert.equal(out('rename','occupied'),'NAME_OCCUPIED reviewed=old other=new renames=0');
  assert.equal(out('rename','replaced'),'IDENTITY_CHANGED reviewed=elsewhere other=old renames=0');
});

test('a name taken over between the check and the rename is put back',()=>{
  for(const mode of ['swap','swap-link'])assert.equal(out('rename',mode),'IDENTITY_CHANGED reviewed=elsewhere other=old renames=2',mode);
});

test('a rename that cannot be undone is reported as such and removes nothing',()=>{
  assert.equal(out('rename','swap-stuck'),'RENAME_NOT_REVERTED reviewed=elsewhere other=new third=old renames=1');
});
