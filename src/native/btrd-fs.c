/* BTRFS Director confined native protocol v1. GPL-2.0-or-later.
 * No shell/exec command is accepted from an HTTP request. Roots are opened once,
 * checked by ioctls/statx, then bind mounted by FD in a private mount namespace.
 * This protects against unprivileged pathname writers, not hostile root/kernel.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <ctype.h>
#include <stdlib.h>
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <dirent.h>
#include <sched.h>
#include <signal.h>
#include <poll.h>
#include <sys/statvfs.h>
#include <sys/resource.h>
#include <sys/types.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/xattr.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <linux/openat2.h>
#include <linux/btrfs.h>
#include <linux/btrfs_tree.h>
#include <linux/magic.h>
#include <linux/stat.h>
#include <linux/mount.h>
#include <endian.h>
#ifndef STATX_MNT_ID_UNIQUE
#define STATX_MNT_ID_UNIQUE 0x00004000U
#endif
#define BTRD_MAX_INPUT 262144
#define MAX_TOKENS 4096
#define MAX_ROOTS 32
static char input[BTRD_MAX_INPUT+1];
typedef struct {
  int start,end,next;
  char type;
}
Token;
static Token tokens[MAX_TOKENS];
static int ntokens;
static const char *operation;
static const char *stage="init";
static char stage_detail[256];
static char jail[64];
static int scrub_mount_fd=-1;
static void scrub_install(void);
static FILE *response;
static char *response_buf;
static size_t response_length;
#define printf(...) fprintf(response,__VA_ARGS__)
#define putchar(c) fputc((c),response)
#define puts(s) (fputs((s),response),fputc('\n',response))
static void jsonstr(const char *s){
  putchar('"');
  for(const unsigned char*p=(const unsigned char*)s;*p;p++){
    if(*p=='"'||*p=='\\'){
      putchar('\\');
      putchar(*p);
    }
    else if(*p<32||*p>126)printf("\\u%04x",*p);
    else putchar(*p);
  }
  putchar('"');
}
static void fail(const char *code,const char *message){
  response=stdout;
  printf("{\"schema\":1,\"ok\":false,\"error\":{\"code\":");
  jsonstr(code);
  printf(",\"message\":");
  jsonstr(message);
  puts("}}");
  fflush(stdout);
  exit(1);
}
static void syserr(const char *code){
  int error=errno;
  char msg[256];
  /* A full filesystem is named as such, by the errno of the call that just failed. */
  if((error==ENOSPC||error==EDQUOT)&&!strcmp(code,"STATE_UNAVAILABLE"))code="NO_SPACE";
  snprintf(msg,sizeof msg,"Native boundary %s: %s",stage,strerror(error));
  fail(code,msg);
}
static void skipws(int *p){
  while(input[*p]==' '||input[*p]=='\n'||input[*p]=='\r'||input[*p]=='\t')(*p)++;
}
static int parse(int *p,int depth){
  skipws(p);
  if(depth>30||ntokens>=MAX_TOKENS)fail("NATIVE_PROTOCOL","JSON complexity limit");
  int i=ntokens++;
  tokens[i].start=*p;
  char c=input[*p];
  tokens[i].type=c;
  if(c=='{'||c=='['){
    char end=c=='{'?'}':']';
    (*p)++;
    skipws(p);
    if(input[*p]!=end){
      for(;;){
        if(c=='{'){
          int key=parse(p,depth+1);
          if(tokens[key].type!='"')fail("NATIVE_PROTOCOL","JSON key required");
          skipws(p);
          if(input[(*p)++]!=':')fail("NATIVE_PROTOCOL","JSON colon required");
        }
        parse(p,depth+1);
        skipws(p);
        if(input[*p]==end)break;
        if(input[(*p)++]!=',')fail("NATIVE_PROTOCOL","JSON comma required");
      }
    }
    (*p)++;
  }
  else if(c=='"'){
    (*p)++;
    while(input[*p]&&input[*p]!='"'){
      if((unsigned char)input[*p]<32)fail("NATIVE_PROTOCOL","Invalid JSON string");
      if(input[*p]=='\\'){
        (*p)++;
        if(!input[*p])fail("NATIVE_PROTOCOL","Invalid JSON escape");
      }
      (*p)++;
    }
    if(input[(*p)++]!='"')fail("NATIVE_PROTOCOL","Unterminated JSON string");
  }
  else{
    while(input[*p]&&strchr(",]} \r\n\t",input[*p])==NULL)(*p)++;
    if(*p==tokens[i].start)fail("NATIVE_PROTOCOL","Invalid JSON token");
  }
  tokens[i].end=*p;
  tokens[i].next=ntokens;
  return i;
}
static bool eq(int t,const char*s){
  return t>=0&&tokens[t].type=='"'&&tokens[t].end-tokens[t].start==(int)strlen(s)+2&&memcmp(input+tokens[t].start+1,s,strlen(s))==0;
}
static int field(int t,const char*key){
  if(t<0||tokens[t].type!='{')return-1;
  for(int p=t+1;p<tokens[t].next;){
    int k=p,v=k+1;
    if(eq(k,key))return v;
    p=tokens[v].next;
  }
  return-1;
}
static bool nulltoken(int t){
  return t<0||(tokens[t].end-tokens[t].start==4&&memcmp(input+tokens[t].start,"null",4)==0);
}
static void strval(int t,char*out,size_t cap){
  if(t<0||tokens[t].type!='"')fail("NATIVE_PROTOCOL","String field required");
  size_t n=0;
  for(int p=tokens[t].start+1;p<tokens[t].end-1;p++){
    unsigned char c=input[p];
    if(c=='\\'){
      c=input[++p];
      if(c=='n')c='\n';
      else if(c=='r')c='\r';
      else if(c=='t')c='\t';
      else if(c=='b')c='\b';
      else if(c=='f')c='\f';
      else if(c!='"'&&c!='\\'&&c!='/')fail("NATIVE_PROTOCOL","Non-ASCII escaped input forbidden");
    }
    if(n+1>=cap||c==0)fail("NATIVE_PROTOCOL","String limit exceeded");
    out[n++]=(char)c;
  }
  out[n]=0;
}
static void getstr(int t,const char*k,char*out,size_t cap){
  strval(field(t,k),out,cap);
}
static bool istrue(int t){
  return t>=0&&tokens[t].end-tokens[t].start==4&&memcmp(input+tokens[t].start,"true",4)==0;
}
static const char b64[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
static void encode(const unsigned char*s,size_t n,bool standard){
  putchar('"');
  for(size_t i=0;i<n;i+=3){
    unsigned v=(unsigned)s[i]<<16;
    if(i+1<n)v|=(unsigned)s[i+1]<<8;
    if(i+2<n)v|=s[i+2];
    for(int j=0;j<4;j++){
      if((j==2&&i+1>=n)||(j==3&&i+2>=n)){
        if(standard)putchar('=');
        continue;
      }
      char c=b64[(v>>(18-j*6))&63];
      if(standard&&c=='-')c='+';
      if(standard&&c=='_')c='/';
      putchar(c);
    }
  }
  putchar('"');
}
static void decode(int t,char*out,size_t cap,bool absolute){
  char token[PATH_MAX*2];
  strval(t,token,sizeof token);
  if(strlen(token)%4==1)fail("INVALID_PATH_TOKEN","Noncanonical path token length");
  unsigned value=0,bits=0;
  size_t n=0;
  for(size_t i=0;token[i];i++){
    const char*p=strchr(b64,token[i]);
    if(!p)fail("INVALID_PATH_TOKEN","Invalid opaque path");
    value=(value<<6)|(unsigned)(p-b64);
    bits+=6;
    if(bits>=8){
      bits-=8;
      unsigned char c=(value>>bits)&255;
      if(!c||n+1>=cap)fail("INVALID_PATH_TOKEN","Invalid path length");
      out[n++]=(char)c;
    }
  }
  if(bits&&(value&((1u<<bits)-1)))fail("INVALID_PATH_TOKEN","Noncanonical path token");
  out[n]=0;
  if((n&&out[0]=='/')!=absolute)fail("PATH_OUTSIDE_ROOT","Wrong path boundary");
  char copy[PATH_MAX];
  snprintf(copy,sizeof copy,"%s",out);
  char*save=NULL;
  for(char*p=strtok_r(copy,"/",&save);p;p=strtok_r(NULL,"/",&save))if(!strcmp(p,".")||!strcmp(p,".."))fail("PATH_OUTSIDE_ROOT","Path traversal forbidden");
}
static int beneath(int fd,const char *path,int flags){
  struct open_how how={
    .flags=(uint64_t)flags,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV
  }
  ;
  int n=(int)syscall(SYS_openat2,fd,*path?path:".",&how,sizeof how);
  if(n<0){
    if(errno==ENOSYS||errno==EINVAL)syserr("CAPABILITY_UNAVAILABLE");
    syserr("IDENTITY_CHANGED");
  }
  return n;
}
static int absolute_open(const char*path){
  stage="openat2 root";
  int fd=open("/",O_PATH|O_DIRECTORY|O_CLOEXEC);
  if(fd<0)syserr("CAPABILITY_UNAVAILABLE");
  struct open_how how={
    .flags=O_RDONLY|O_DIRECTORY|O_CLOEXEC,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_SYMLINKS
  }
  ;
  int n=(int)syscall(SYS_openat2,fd,path+1,&how,sizeof how);
  close(fd);
  if(n<0)syserr(errno==ENOSYS?"CAPABILITY_UNAVAILABLE":"IDENTITY_CHANGED");
  return n;
}
static void uuid(const unsigned char*u,char*out){
  snprintf(out,37,"%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",u[0],u[1],u[2],u[3],u[4],u[5],u[6],u[7],u[8],u[9],u[10],u[11],u[12],u[13],u[14],u[15]);
}
typedef struct {
  char alias[128],path[PATH_MAX],fsid[37],uuid[37];
  int fd,mount_fd;
  uint64_t id,mount_id,ino;
  bool has_uuid;
  int state;
}
Root;
static Root roots[MAX_ROOTS];
static int nroots;
static uint64_t mntid(int fd){
  stage="statx mount id";
  struct statx st;
  /* The classic mount ID is reused right after an unmount, so a remount would pass identity checks.
     STATX_MNT_ID_UNIQUE (Linux 6.8+) is never reused; older kernels ignore the bit and return the classic ID. */
  if(syscall(SYS_statx,fd,"",AT_EMPTY_PATH|AT_STATX_SYNC_AS_STAT,STATX_MNT_ID_UNIQUE,&st)<0)syserr("CAPABILITY_UNAVAILABLE");
  if(!(st.stx_mask&STATX_MNT_ID_UNIQUE)&&(syscall(SYS_statx,fd,"",AT_EMPTY_PATH|AT_STATX_SYNC_AS_STAT,STATX_MNT_ID,&st)<0||!(st.stx_mask&STATX_MNT_ID)))syserr("CAPABILITY_UNAVAILABLE");
  return st.stx_mnt_id;
}
static void info(int fd,struct btrfs_ioctl_fs_info_args*fs,struct btrfs_ioctl_get_subvol_info_args*sv){
  struct statfs s;
  if(fstatfs(fd,&s)<0)syserr("IDENTITY_CHANGED");
  if(s.f_type!=BTRFS_SUPER_MAGIC)fail("NOT_BTRFS","Native root is not Btrfs");
  memset(fs,0,sizeof*fs);
  stage="FS_INFO ioctl";
  if(ioctl(fd,BTRFS_IOC_FS_INFO,fs)<0)syserr("IDENTITY_UNKNOWN");
  memset(sv,0,sizeof*sv);
  stage="GET_SUBVOL_INFO ioctl";
  if(ioctl(fd,BTRFS_IOC_GET_SUBVOL_INFO,sv)<0)syserr("IDENTITY_UNKNOWN");
}
static bool validalias(const char*s){
  const char*p;
  if(!strncmp(s,"source/",7)){
    p=s+7;
    if(!*p)return false;
    for(;*p;p++)if(*p<'0'||*p>'9')return false;
    return true;
  }
  if(!strncmp(s,"snapshots/",10))p=s+10;
  else if(!strncmp(s,"targets/",8))p=s+8;
  else return false;
  if(!*p)return false;
  for(;*p;p++)if(!((*p>='a'&&*p<='z')||(*p>='A'&&*p<='Z')||(*p>='0'&&*p<='9')||*p=='_'||*p=='-'))return false;
  return true;
}
static Root*findroot(const char*alias){
  for(int i=0;i<nroots;i++)if(!strcmp(roots[i].alias,alias))return&roots[i];
  fail("INVALID_SCOPE","Unknown root alias");
  return NULL;
}
static void delete_parent_guard(Root*r){
  char parent[PATH_MAX];
  snprintf(parent,sizeof parent,"%s",r->path);
  char*name=strrchr(parent,'/');
  if(!name||!name[1])fail("PARENT_NOT_PRIVATE","Deletion requires a direct verified parent");
  char leaf[256];
  if(strlen(name+1)>=sizeof leaf)fail("INVALID_INPUT","Invalid subvolume basename");
  snprintf(leaf,sizeof leaf,"%s",name+1);
  if(name==parent)name[1]=0;
  else*name=0;
  int pfd=absolute_open(parent);
  int child=beneath(pfd,leaf,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  struct btrfs_ioctl_fs_info_args fs;
  struct btrfs_ioctl_get_subvol_info_args sv;
  info(child,&fs,&sv);
  char u[37],f[37];
  uuid(fs.fsid,f);
  uuid(sv.uuid,u);
  if(strcmp(u,r->uuid)||strcmp(f,r->fsid)||sv.treeid!=r->id||mntid(child)!=r->mount_id)fail("IDENTITY_CHANGED","Deletion parent no longer contains the pinned subvolume");
  close(child);
  close(pfd);
}
/* The plugin's own state is the only root that need not be Btrfs, and only at these exact paths. */
#define DURABLE_STATE "/boot/config/plugins/btrfs.director/state"
#define RUN_STATE "/var/lib/btrfs.director/run"
#ifndef MSDOS_SUPER_MAGIC
#define MSDOS_SUPER_MAGIC 0x4d44
#endif
#ifndef ZFS_SUPER_MAGIC
#define ZFS_SUPER_MAGIC 0x2fc12fc1
#endif
#ifndef TMPFS_MAGIC
#define TMPFS_MAGIC 0x01021994
#endif
#ifndef RAMFS_MAGIC
#define RAMFS_MAGIC 0x858458f6
#endif
static int state_kind(const Root*r){
  if(!strcmp(r->alias,"snapshots/jobstate")&&!strcmp(r->path,DURABLE_STATE))return 1;
  if(!strcmp(r->alias,"snapshots/scrubstate")){
    if(strcmp(r->path,RUN_STATE))fail("STATE_SCOPE_REQUIRED","Scrub statistics stay in the runtime state folder");
    return 2;
  }
  return 0;
}
static void state_root(Root*r,int entry){
  struct statfs s;
  if(fstatfs(r->fd,&s)<0)syserr("STATE_UNAVAILABLE");
  if(r->state==1?s.f_type!=MSDOS_SUPER_MAGIC&&s.f_type!=ZFS_SUPER_MAGIC:s.f_type!=TMPFS_MAGIC&&s.f_type!=RAMFS_MAGIC)fail("STATE_UNAVAILABLE","State folder is not on the expected filesystem");
  struct stat st;
  if(fstat(r->fd,&st)<0||st.st_uid!=0||(st.st_mode&0777)!=0700)fail("STATE_UNAVAILABLE","State folder is not private");
  const char*marker=r->state==1?"btrfs.director:state:1\n":"btrfs.director:run:1\n";
  char content[128];
  int fd=openat(r->fd,".state-owner",O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
  struct stat owner;
  ssize_t n=fd<0?-1:read(fd,content,sizeof content);
  if(fd<0||fstat(fd,&owner)<0||!S_ISREG(owner.st_mode)||owner.st_uid!=0||(owner.st_mode&0777)!=0600||owner.st_nlink!=1||n!=(ssize_t)strlen(marker)||memcmp(content,marker,strlen(marker)))fail("STATE_NAMESPACE_FOREIGN","State owner marker mismatch");
  close(fd);
  const char*foreign[]={"fsid","uuid","subvol_id","ino"};
  for(int k=0;k<4;k++)if(!nulltoken(field(entry,foreign[k])))fail("INVALID_SCOPE","State folder has no subvolume identity");
  r->ino=st.st_ino;
  r->mount_id=mntid(r->fd);
  int pin=field(entry,"mount_id");
  if(!nulltoken(pin)){
    char want[32],got[32];
    strval(pin,want,sizeof want);
    snprintf(got,sizeof got,"%llu",(unsigned long long)r->mount_id);
    if(strcmp(want,got))fail("IDENTITY_CHANGED","State mount changed");
  }
}
static void roots_load(int request,bool mutation){
  int arr=field(field(request,"expected_scope"),"roots");
  if(arr<0||tokens[arr].type!='[')fail("INVALID_SCOPE","Expected roots");
  for(int p=arr+1;p<tokens[arr].next;p=tokens[p].next){
    if(nroots>=MAX_ROOTS)fail("INVALID_SCOPE","Root limit");
    Root*r=&roots[nroots++];
    getstr(p,"alias",r->alias,sizeof r->alias);
    if(!validalias(r->alias))fail("INVALID_SCOPE","Invalid alias");
    for(int j=0;j<nroots-1;j++)if(!strcmp(r->alias,roots[j].alias))fail("INVALID_SCOPE","Duplicate alias");
    decode(field(p,"path_token"),r->path,sizeof r->path,true);
    if(!strncmp(r->path,"/mnt/user/",10)||!strcmp(r->path,"/mnt/user")||!strncmp(r->path,"/mnt/user0",10))fail("PATH_OUTSIDE_ROOT","User shares are not native roots");
    r->fd=absolute_open(r->path);
    r->state=state_kind(r);
    if(r->state){
      state_root(r,p);
      continue;
    }
    struct btrfs_ioctl_fs_info_args fs;
    struct btrfs_ioctl_get_subvol_info_args sv;
    info(r->fd,&fs,&sv);
    uuid(fs.fsid,r->fsid);
    uuid(sv.uuid,r->uuid);
    struct stat st;
    if(fstat(r->fd,&st)<0)syserr("IDENTITY_CHANGED");
    r->ino=st.st_ino;
    r->id=sv.treeid;
    r->mount_id=mntid(r->fd);
    r->has_uuid=strcmp(r->uuid,"00000000-0000-0000-0000-000000000000")!=0;
    const char*keys[]={
      "fsid","uuid","subvol_id","mount_id","ino"
    }
    ;
    for(int k=0;k<5;k++){
      int v=field(p,keys[k]);
      if(nulltoken(v)){
        if(mutation&&(k==0||k==2||k==4||(k==1&&r->id!=5)))fail("IDENTITY_REQUIRED","Filesystem, owning tree, inode and object identity required");
        continue;
      }
      char want[128],got[128];
      strval(v,want,sizeof want);
      if(k==0)snprintf(got,sizeof got,"%s",r->fsid);
      else if(k==1)snprintf(got,sizeof got,"%s",r->uuid);
      else snprintf(got,sizeof got,"%llu",(unsigned long long)(k==2?r->id:k==3?r->mount_id:r->ino));
      if(strcmp(want,got))fail("IDENTITY_CHANGED","Pinned filesystem/object identity changed");
    }
  }
  for(int i=0;i<nroots;i++){
    stage="clone pinned mount";
    roots[i].mount_fd=(int)syscall(SYS_open_tree,roots[i].fd,"",OPEN_TREE_CLONE|OPEN_TREE_CLOEXEC|AT_EMPTY_PATH|(strcmp(operation,"space-du")&&strcmp(operation,"subvolume-size")?AT_RECURSIVE:0));
    if(roots[i].mount_fd<0)syserr("CAPABILITY_UNAVAILABLE");
    /* Detached clones do not participate in the later recursive propagation
     * change on namespace /. Break inherited shared peers before attachment. */
    struct mount_attr attributes={
      .propagation=MS_PRIVATE
    }
    ;
    stage="make detached mount tree private";
    if(syscall(SYS_mount_setattr,roots[i].mount_fd,"",AT_EMPTY_PATH|AT_RECURSIVE,&attributes,sizeof attributes)<0)syserr("CAPABILITY_UNAVAILABLE");
  }
  if(!nroots)fail("INVALID_SCOPE","No native roots");
  if(mutation)for(int i=0;i<nroots;i++)if(!roots[i].state&&roots[i].ino!=256){
    /* Selected ordinary directory requires explicit inode pin at protocol boundary. */int a=field(field(request,"expected_scope"),"roots"),entry=a+1;
    for(int j=0;j<i;j++)entry=tokens[entry].next;
    if(nulltoken(field(entry,"ino")))fail("IDENTITY_REQUIRED","Directory inode pin required");
  }
}
static void mkdirs(const char*path){
  char tmp[PATH_MAX];
  snprintf(tmp,sizeof tmp,"%s",path);
  for(char*p=tmp+1;*p;p++)if(*p=='/'){
    *p=0;
    if(mkdir(tmp,0700)<0&&errno!=EEXIST)syserr("CAPABILITY_UNAVAILABLE");
    *p='/';
  }
  if(mkdir(tmp,0700)<0&&errno!=EEXIST)syserr("CAPABILITY_UNAVAILABLE");
}
static void bindpath(const char*from,const char*to,bool readonly){
  struct stat st;
  if(stat(from,&st)<0)syserr("CAPABILITY_UNAVAILABLE");
  if(S_ISDIR(st.st_mode))mkdirs(to);
  else{
    char parent[PATH_MAX];
    snprintf(parent,sizeof parent,"%s",to);
    char*p=strrchr(parent,'/');
    *p=0;
    mkdirs(parent);
    struct stat target;
    if(lstat(to,&target)<0){
      if(errno!=ENOENT)syserr("CAPABILITY_UNAVAILABLE");
      int fd=open(to,O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
      if(fd<0)syserr("CAPABILITY_UNAVAILABLE");
      close(fd);
    }
  }
  snprintf(stage_detail,sizeof stage_detail,"bind %.96s to %.96s",from,to);
  stage=stage_detail;
  if(mount(from,to,NULL,MS_BIND,NULL)<0)syserr("CAPABILITY_UNAVAILABLE");
  if(readonly){
    snprintf(stage_detail,sizeof stage_detail,"remount readonly %.160s",to);
    stage=stage_detail;
    if(mount(NULL,to,NULL,MS_BIND|MS_REMOUNT|MS_RDONLY|MS_NOSUID|MS_NODEV,NULL)<0)syserr("CAPABILITY_UNAVAILABLE");
  }
}
static uint64_t uintfield(int,const char*,uint64_t,uint64_t);
#include "btrd-ssh.c"
static const char*fixed_tool(const char*const*paths){
  for(int i=0;paths[i];i++){
    struct stat st;
    if(stat(paths[i],&st)==0){
      if(!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0022))fail("DEPENDENCY_CHANGED","Fixed runtime tool is not protected");
      return paths[i];
    }
    if(errno!=ENOENT)syserr("DEPENDENCY_CHANGED");
  }
  fail("DEPENDENCY_CHANGED","Required fixed runtime tool is missing");
  return NULL;
}
/* mountinfo writes space, tab, newline and backslash as three octal digits. */
static void mount_path(char*path){
  char*to=path;
  for(const char*from=path;*from;){
    if(from[0]=='\\'&&from[1]>='0'&&from[1]<='3'&&from[2]>='0'&&from[2]<='7'&&from[3]>='0'&&from[3]<='7'){
      *to++=(char)((from[1]-'0')*64+(from[2]-'0')*8+(from[3]-'0'));
      from+=4;
    }
    else *to++=*from++;
  }
  *to=0;
}
/* The namespace started as a copy of every mount of the host, and a copy holds its filesystem: the host's umount would
   succeed while the disk stays in use. The jail needs none of them, so all but its own and those it stands on go. They
   are private by now, nothing of this reaches the host. A mount hidden under another one shows up in the next pass. */
static void detach_host_mounts(void){
  stage="detach host mounts";
  char root[PATH_MAX];
  if(!realpath(jail,root))syserr("CAPABILITY_UNAVAILABLE");
  size_t length=strlen(root);
  /* Held from before: /proc itself is one of the mounts that go. */
  int self=open("/proc/self",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  if(self<0)syserr("CAPABILITY_UNAVAILABLE");
  int detached;
  do{
    detached=0;
    int descriptor=openat(self,"mountinfo",O_RDONLY|O_CLOEXEC);
    FILE*mounts=descriptor<0?NULL:fdopen(descriptor,"r");
    if(!mounts)syserr("CAPABILITY_UNAVAILABLE");
    char*line=NULL;
    size_t capacity=0;
    while(getline(&line,&capacity,mounts)>0){
      char*save=NULL,*point=strtok_r(line," ",&save);
      for(int i=0;i<4&&point;i++)point=strtok_r(NULL," ",&save);
      if(!point)fail("NATIVE_PROTOCOL","Unreadable mount table");
      mount_path(point);
      size_t n=strlen(point);
      bool below=!strncmp(point,root,length)&&(point[length]==0||point[length]=='/');
      bool above=!strcmp(point,"/")||(n<length&&!strncmp(root,point,n)&&root[n]=='/');
      if(!below&&!above&&umount2(point,MNT_DETACH|UMOUNT_NOFOLLOW)==0)detached++;
    }
    if(ferror(mounts))syserr("CAPABILITY_UNAVAILABLE");
    free(line);
    fclose(mounts);
  }
  while(detached);
  close(self);
}
/* SIGTERM to the supervisor: the worker, the first process of its PID namespace, is killed and with it all below. */
static volatile sig_atomic_t supervised_child=0,supervisor_ended=0;
static void end_supervised(int number){
  (void)number;
  supervisor_ended=1;
  if(supervised_child>0)kill((pid_t)supervised_child,SIGKILL);
}
static void setup_jail(bool tools,const char*btrbk,const char*fileops){
  stage="mount jail tmpfs";
  if(mount("tmpfs",jail,"tmpfs",MS_NOSUID|MS_NODEV,"size=32m,mode=0700")<0)syserr("CAPABILITY_UNAVAILABLE");
  char to[PATH_MAX];
  for(int i=0;i<nroots;i++){
    if(snprintf(to,sizeof to,"%s/btrd/%.127s",jail,roots[i].alias)>=(int)sizeof to)fail("INVALID_SCOPE","Alias path too long");
    mkdirs(to);
    stage="attach pinned detached mount";
    if(syscall(SYS_move_mount,roots[i].mount_fd,"",AT_FDCWD,to,MOVE_MOUNT_F_EMPTY_PATH)<0)syserr("CAPABILITY_UNAVAILABLE");
    close(roots[i].mount_fd);
    roots[i].mount_fd=-1;
  }
  if(tools){
    const char*paths[]={
      "/usr","/bin","/sbin","/lib","/lib64",NULL
    }
    ;
    for(int i=0;paths[i];i++){
      struct stat st;
      if(stat(paths[i],&st)<0){
        if(errno==ENOENT)continue;
        syserr("CAPABILITY_UNAVAILABLE");
      }
      if(snprintf(to,sizeof to,"%s%s",jail,paths[i])>=(int)sizeof to)fail("NATIVE_PROTOCOL","Tool path limit");
      bindpath(paths[i],to,true);
    }
    if(btrbk){
      snprintf(to,sizeof to,"%s/tools/btrbk",jail);
      bindpath(btrbk,to,true);
      /* S13: without the kernel's feature list btrfs send assumes stream version 1. Read only, no filesystem data. */
      struct stat features;
      if(stat("/sys/fs/btrfs/features",&features)==0){
        snprintf(to,sizeof to,"%s/sys/fs/btrfs/features",jail);
        bindpath("/sys/fs/btrfs/features",to,true);
      }else if(errno!=ENOENT)syserr("CAPABILITY_UNAVAILABLE");
    }
  }
  if(tools){
    char self[PATH_MAX];
    ssize_t n=readlink("/proc/self/exe",self,sizeof self-1);
    if(n<=0||n>=(ssize_t)sizeof self)syserr("CAPABILITY_UNAVAILABLE");
    self[n]=0;
    snprintf(to,sizeof to,"%s/tools/btrfs-real",jail);
    const char*const btrfs_candidates[]={
      "/usr/bin/btrfs","/usr/sbin/btrfs","/sbin/btrfs","/bin/btrfs",NULL
    }
    ;
    bindpath(fixed_tool(btrfs_candidates),to,true);
    const char*tool_paths[]={
      "/usr/bin/btrfs","/usr/sbin/btrfs","/bin/btrfs","/sbin/btrfs",NULL
    }
    ;
    for(int i=0;tool_paths[i];i++){
      snprintf(to,sizeof to,"%s%s",jail,tool_paths[i]);
      struct stat exists;
      if(stat(to,&exists)==0)bindpath(self,to,true);
    }
  }
  if(tools){
    char self[PATH_MAX];
    ssize_t n=readlink("/proc/self/exe",self,sizeof self-1);
    if(n<=0||n>=(ssize_t)sizeof self)syserr("CAPABILITY_UNAVAILABLE");
    self[n]=0;
    snprintf(to,sizeof to,"%s/tools/cat-real",jail);
    const char*const cat_candidates[]={
      "/usr/bin/cat","/bin/cat",NULL
    }
    ;
    bindpath(fixed_tool(cat_candidates),to,true);
    const char*cats[]={
      "/usr/bin/cat","/bin/cat",NULL
    }
    ;
    for(int i=0;cats[i];i++){
      snprintf(to,sizeof to,"%s%s",jail,cats[i]);
      struct stat exists;
      if(stat(to,&exists)==0)bindpath(self,to,true);
    }
  }
  if(fileops){
    snprintf(to,sizeof to,"%s/tools/btrd-file-ops.pl",jail);
    bindpath(fileops,to,true);
  }
  snprintf(to,sizeof to,"%s/proc",jail);
  mkdirs(to);
  stage="mount private proc";
  if(mount("proc",to,"proc",MS_NOSUID|MS_NODEV|MS_NOEXEC,NULL)<0)syserr("CAPABILITY_UNAVAILABLE");
  snprintf(to,sizeof to,"%s/tmp",jail);
  mkdirs(to);
  snprintf(to,sizeof to,"%s/dev/null",jail);
  bindpath("/dev/null",to,false);
  snprintf(to,sizeof to,"%s/tmp/btrd-aliases",jail);
  int map_fd=open(to,O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
  if(map_fd<0)syserr("CAPABILITY_UNAVAILABLE");
  FILE*map=fdopen(map_fd,"w");
  if(!map)syserr("CAPABILITY_UNAVAILABLE");
  for(int i=0;i<nroots;i++)fprintf(map,"%s %llu\n",roots[i].alias,(unsigned long long)roots[i].id);
  if(fclose(map)!=0)syserr("CAPABILITY_UNAVAILABLE");
  snprintf(to,sizeof to,"%s/etc",jail);
  mkdirs(to);
  snprintf(to,sizeof to,"%s/etc/passwd",jail);
  int passwd=open(to,O_CREAT|O_WRONLY|O_CLOEXEC,0600);
  if(passwd<0)syserr("CAPABILITY_UNAVAILABLE");
  const char*pw="root:x:0:0:root:/root:/bin/sh\n";
  if(write(passwd,pw,strlen(pw))!=(ssize_t)strlen(pw))syserr("CAPABILITY_UNAVAILABLE");
  close(passwd);
  ssh_install();
  scrub_install();
  detach_host_mounts();
  if(chdir(jail)<0||chroot(".")<0||chdir("/")<0)syserr("CAPABILITY_UNAVAILABLE");
  for(int i=0;i<nroots;i++){
    close(roots[i].fd);
    snprintf(to,sizeof to,"/btrd/%.127s",roots[i].alias);
    roots[i].fd=open(to,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    if(roots[i].fd<0)syserr("IDENTITY_CHANGED");
    if(roots[i].state){
      struct stat st;
      if(fstat(roots[i].fd,&st)<0||(uint64_t)st.st_ino!=roots[i].ino)fail("IDENTITY_CHANGED","Pinned state folder readback changed");
      continue;
    }
    struct btrfs_ioctl_fs_info_args fs;
    struct btrfs_ioctl_get_subvol_info_args sv;
    info(roots[i].fd,&fs,&sv);
    char f[37],u[37];
    uuid(fs.fsid,f);
    uuid(sv.uuid,u);
    if(strcmp(f,roots[i].fsid)||strcmp(u,roots[i].uuid)||sv.treeid!=roots[i].id)fail("IDENTITY_CHANGED","Pinned mount readback changed");
  }
}
static void identity_json(int fd,const char*path,uint64_t original_mount){
  struct btrfs_ioctl_fs_info_args fs;
  struct btrfs_ioctl_get_subvol_info_args sv;
  info(fd,&fs,&sv);
  char f[37],u[37],p[37],r[37];
  uuid(fs.fsid,f);
  uuid(sv.uuid,u);
  uuid(sv.parent_uuid,p);
  uuid(sv.received_uuid,r);
  printf("{\"fsid\":\"%s\",\"uuid\":",f);
  if(!strcmp(u,"00000000-0000-0000-0000-000000000000"))printf("null");
  else jsonstr(u);
  printf(",\"subvol_id\":\"%llu\",\"parent_uuid\":",(unsigned long long)sv.treeid);
  if(!strcmp(p,"00000000-0000-0000-0000-000000000000"))printf("null");
  else jsonstr(p);
  printf(",\"received_uuid\":");
  if(!strcmp(r,"00000000-0000-0000-0000-000000000000"))printf("null");
  else jsonstr(r);
  printf(",\"ro\":%s,\"generation\":\"%llu\",\"send_transid\":\"%llu\",\"receive_transid\":\"%llu\",\"otime\":{\"sec\":%llu,\"nsec\":%u},\"mount_id\":\"%llu\",\"path_token\":",(sv.flags&BTRFS_ROOT_SUBVOL_RDONLY)?"true":"false",(unsigned long long)sv.generation,(unsigned long long)sv.stransid,(unsigned long long)sv.rtransid,(unsigned long long)sv.otime.sec,(unsigned)sv.otime.nsec,(unsigned long long)original_mount);
  encode((const unsigned char*)path,strlen(path),false);
  struct stat st;
  if(fstat(fd,&st)<0)syserr("IDENTITY_CHANGED");
  printf(",\"ino\":\"%llu\",\"confined\":true}",(unsigned long long)st.st_ino);
}
static void single_name(int payload,const char*key,char*out,size_t cap){
  getstr(payload,key,out,cap);
  if(!*out||!strcmp(out,".")||!strcmp(out,"..")||strchr(out,'/')||strlen(out)>255)fail("INVALID_INPUT","Single component name required");
}
#include "btrd-properties.c"
/* Enumerate root references, not user directory contents. Any inaccessible,
 * changed or oversized branch makes the returned inventory view-only. */
/* The first branch listing() could not read, and how many there were: the page names it. */
static struct{unsigned count;const char*reason;int error;uint64_t treeid;char path[PATH_MAX];}listing_miss;
static void listing_missed(const char*reason,int error,uint64_t treeid,const char*path){
  if(listing_miss.count++)return;
  listing_miss.reason=reason;
  listing_miss.error=error;
  listing_miss.treeid=treeid;
  if(snprintf(listing_miss.path,sizeof listing_miss.path,"%s",path)>=(int)sizeof listing_miss.path)listing_miss.path[0]=0;
}
/* "path" is the subvolume itself for OPEN and CHANGED, and the folder that was being read for the rest. */
static void listing_miss_json(void){
  if(!listing_miss.count){printf("null");return;}
  printf("{\"count\":%u,\"reason\":\"%s\",\"errno\":%d,\"subvol_id\":",listing_miss.count,listing_miss.reason,listing_miss.error);
  if(listing_miss.treeid)printf("\"%llu\"",(unsigned long long)listing_miss.treeid);
  else printf("null");
  printf(",\"path_token\":");
  encode((const unsigned char*)listing_miss.path,strlen(listing_miss.path),false);
  putchar('}');
}
/* A subvolume behind a nested mount point (Docker mounts its own btrfs folder) belongs to whoever
 * mounted it: no operation crosses that boundary, so it is counted by its mount point, not listed. */
static struct{unsigned count;char path[PATH_MAX];}listing_skips[8];
static unsigned listing_skip_places,listing_skip_total;
static bool listing_skip(int fd,const char*prefix,const char*relative){
  char part[PATH_MAX],place[PATH_MAX];
  size_t length=strlen(relative);
  if(!length||length>=sizeof part)return false;
  for(size_t i=1;i<=length;i++){
    if(relative[i]&&relative[i]!='/')continue;
    memcpy(part,relative,i);
    part[i]=0;
    struct open_how how={.flags=O_RDONLY|O_DIRECTORY|O_CLOEXEC,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV};
    int probe=(int)syscall(SYS_openat2,fd,part,&how,sizeof how);
    if(probe>=0){close(probe);continue;}
    if(errno!=EXDEV)return false;
    if(snprintf(place,sizeof place,"%s%s%s",prefix,*prefix?"/":"",part)>=(int)sizeof place)return false;
    listing_skip_total++;
    for(unsigned k=0;k<listing_skip_places;k++)if(!strcmp(listing_skips[k].path,place)){listing_skips[k].count++;return true;}
    if(listing_skip_places<sizeof listing_skips/sizeof*listing_skips){
      memcpy(listing_skips[listing_skip_places].path,place,strlen(place)+1);
      listing_skips[listing_skip_places++].count=1;
    }
    return true;
  }
  return false;
}
static void listing_skip_json(void){
  printf("{\"count\":%u,\"places\":[",listing_skip_total);
  for(unsigned k=0;k<listing_skip_places;k++){
    printf("%s{\"count\":%u,\"path_token\":",k?",":"",listing_skips[k].count);
    encode((const unsigned char*)listing_skips[k].path,strlen(listing_skips[k].path),false);
    putchar('}');
  }
  printf("]}");
}
static bool listing(int fd,const char*prefix,uint64_t rootid,uint64_t mount_id,int depth,int*count,bool*first){
  if(depth>64||*count>=20000){listing_missed("LIMIT",0,0,prefix);return false;}
  bool complete=true;
  struct btrfs_ioctl_get_subvol_rootref_args refs={0};
  for(;;){
    uint64_t minimum=refs.min_treeid;
    int result=ioctl(fd,BTRFS_IOC_GET_SUBVOL_ROOTREF,&refs);
    if(result<0&&errno!=EOVERFLOW){listing_missed("ROOTREF",errno,0,prefix);return false;}
    if(!refs.num_items)return complete;
    if(refs.min_treeid<=minimum){listing_missed("ROOTREF",0,0,prefix);return false;}
    for(unsigned i=0;i<refs.num_items;i++){
      if(*count>=20000){listing_missed("LIMIT",0,0,prefix);return false;}
      uint64_t treeid=refs.rootref[i].treeid,dirid=refs.rootref[i].dirid;
      struct btrfs_ioctl_ino_lookup_user_args lookup={.dirid=dirid,.treeid=treeid};
      if(ioctl(fd,BTRFS_IOC_INO_LOOKUP_USER,&lookup)<0){listing_missed("LOOKUP",errno,treeid,prefix);complete=false;continue;}
      if(!memchr(lookup.name,0,sizeof lookup.name)||!memchr(lookup.path,0,sizeof lookup.path)||!lookup.name[0]||strchr(lookup.name,'/')){listing_missed("NAME",0,treeid,prefix);complete=false;continue;}
      char relative[PATH_MAX],path[PATH_MAX];
      if(snprintf(relative,sizeof relative,"%s%s",lookup.path,lookup.name)>=(int)sizeof relative||
         snprintf(path,sizeof path,"%s%s%s",prefix,*prefix?"/":"",relative)>=(int)sizeof path){listing_missed("PATH_TOO_LONG",0,treeid,prefix);complete=false;continue;}
      struct open_how how={.flags=O_RDONLY|O_DIRECTORY|O_CLOEXEC,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV};
      int child=(int)syscall(SYS_openat2,fd,relative,&how,sizeof how);
      if(child<0){
        int reason=errno;
        if(reason==EXDEV&&listing_skip(fd,prefix,relative))continue;
        listing_missed("OPEN",reason,treeid,path);complete=false;continue;
      }
      struct btrfs_ioctl_get_subvol_info_args sv={0};
      struct stat st;
      /* Match the enumerated reference, not whatever now occupies its path. */
      if(ioctl(child,BTRFS_IOC_GET_SUBVOL_INFO,&sv)<0||fstat(child,&st)<0||st.st_ino!=256||
         sv.treeid!=treeid||sv.parent_id!=rootid||sv.dirid!=dirid||strcmp(sv.name,lookup.name)){
        close(child);listing_missed("CHANGED",0,treeid,path);complete=false;continue;
      }
      (*count)++;
      if(!*first)putchar(',');
      *first=false;
      identity_json(child,path,mount_id);
      if(!listing(child,path,treeid,mount_id,depth+1,count,first))complete=false;
      close(child);
    }
  }
}
/* Creation ioctls return no descriptor. Until creation-FID proof is available
 * for subvolumes, prohibit unprivileged parent writers across create+lookup. */
static void creation_parent(int fd){
  struct stat st;
  if(fstat(fd,&st)<0)syserr("IDENTITY_CHANGED");
  if(st.st_uid!=0||(st.st_mode&0022))fail("PARENT_NOT_PRIVATE","Creation requires a root-owned parent without unprivileged writers");
  errno=0;
  ssize_t acl=fgetxattr(fd,"system.posix_acl_access",NULL,0);
  if(acl>=0||(errno!=ENODATA&&errno!=EOPNOTSUPP))fail("PARENT_NOT_PRIVATE","Creation requires a parent without an access ACL");
}
/* Where standard error goes while it must not mix with the output that is parsed; -1 joins them. */
static int capture_messages=-1;
/* Set for a send: btrbk and all it starts carry their job, so that PHP can tell when nothing of it writes any more. */
static char transfer_mark[128];
static int run_capture_env(char*const argv[],char**out,size_t*length,const char*timezone){
  int pipefd[2];
  if(pipe2(pipefd,O_CLOEXEC)<0)syserr("NATIVE_FAILED");
  pid_t pid=fork();
  if(pid<0)syserr("NATIVE_FAILED");
  if(!pid){
    if(dup2(pipefd[1],1)<0||dup2(capture_messages<0?pipefd[1]:capture_messages,2)<0)_exit(127);
    close(pipefd[0]);
    close(pipefd[1]);
    for(int i=0;i<nroots;i++)close(roots[i].fd);
    char tz_env[sizeof "TZ=:/usr/share/zoneinfo/"+256];
    if(timezone)snprintf(tz_env,sizeof tz_env,"TZ=:/usr/share/zoneinfo/%s",timezone);
    char*env[]={
      "PATH=/usr/sbin:/usr/bin:/sbin:/bin","LC_ALL=C","HOME=/tmp","TMPDIR=/tmp",NULL,NULL,NULL
    }
    ;
    int count=4;
    if(timezone)env[count++]=tz_env;
    if(*transfer_mark)env[count++]=transfer_mark;
    execve(argv[0],argv,env);
    _exit(127);
  }
  close(pipefd[1]);
  size_t cap=4096,n=0;
  char*buf=malloc(cap);
  if(!buf)syserr("NATIVE_FAILED");
  size_t max_cap=(operation&&!strcmp(operation,"file-diff"))?64*1024*1024:16*1024*1024;
  for(;;){
    if(n+4096+1>cap){
      cap*=2;
      if(cap>max_cap)fail("PROCESS_LIMIT","Native output limit");
      char*next=realloc(buf,cap);
      if(!next)syserr("NATIVE_FAILED");
      buf=next;
    }
    ssize_t got=read(pipefd[0],buf+n,cap-n-1);
    if(got<0){
      if(errno==EINTR)continue;
      syserr("NATIVE_FAILED");
    }
    if(!got)break;
    n+=(size_t)got;
  }
  close(pipefd[0]);
  buf[n]=0;
  int status;
  if(waitpid(pid,&status,0)<0)syserr("NATIVE_FAILED");
  *out=buf;
  *length=n;
  return WIFEXITED(status)?WEXITSTATUS(status):128+(WIFSIGNALED(status)?WTERMSIG(status):0);
}
static int run_capture(char*const argv[],char**out,size_t*length){
  return run_capture_env(argv,out,length,NULL);
}
/* Read the filesystem default subvolume through the pinned btrfs tool; never set it here. */
static bool default_subvolume_id(const Root*r,uint64_t*value){
  char path[PATH_MAX];
  if(snprintf(path,sizeof path,"/btrd/%.127s",r->alias)>=(int)sizeof path)return false;
  char*argv[]={
    "/tools/btrfs-real","subvolume","get-default",path,NULL
  }
  ;
  char*out=NULL;size_t length=0;
  int code=run_capture(argv,&out,&length);
  if(code!=0||!out){free(out);return false;}
  bool found=false;
  char*p=out;
  while(*p){
    if((p==out||p[-1]=='\n')&&!strncmp(p,"ID ",3)){
      char*end=NULL;
      errno=0;
      unsigned long long parsed=strtoull(p+3,&end,10);
      if(!errno&&end&&end!=p+3&&parsed>=5&&(*end=='\0'||*end=='\n'||*end==' '||*end=='(')){*value=(uint64_t)parsed;found=true;break;}
    }
    p=strchr(p,'\n');
    if(!p)break;
    p++;
  }
  free(out);return found;
}
static void default_subvolume_json(const Root*r){
  uint64_t id=0;
  if(default_subvolume_id(r,&id))printf("\"%llu\"",(unsigned long long)id);
  else printf("null");
}
static void default_subvolume_guard(const Root*r){
  uint64_t id=0;
  if(!default_subvolume_id(r,&id))fail("DEFAULT_SUBVOLUME_UNKNOWN","The filesystem default subvolume could not be verified");
  if(id==r->id)fail("DEFAULT_SUBVOLUME_FORBIDDEN","The filesystem default subvolume cannot be deleted or renamed");
}
static void sent_records(void);
static void command_output_sent(char*const argv[],const char*timezone,bool sent){
  char*out;
  size_t length;
  int code=run_capture_env(argv,&out,&length,timezone);
  printf("{\"exit\":%d,\"output_base64\":",code);
  encode((unsigned char*)out,length,true);
  if(sent)sent_records();
  puts("}");
  free(out);
}
static void command_output_env(char*const argv[],const char*timezone){
  command_output_sent(argv,timezone,false);
}
static void command_output(char*const argv[]){
  command_output_env(argv,NULL);
}
static uint64_t uintfield(int object,const char*key,uint64_t fallback,uint64_t maximum){
  int t=field(object,key);
  if(t<0)return fallback;
  int n=tokens[t].end-tokens[t].start;
  if(n<1||n>20)fail("INVALID_INPUT","Numeric field outside bounds");
  uint64_t result=0;
  for(int p=tokens[t].start;p<tokens[t].end;p++){
    char c=input[p];
    if(c<'0'||c>'9'||result>(maximum-(unsigned)(c-'0'))/10)fail("INVALID_INPUT","Numeric field outside bounds");
    result=result*10+(unsigned)(c-'0');
  }
  return result;
}
#include "btrd-scrub.c"
#include "btrd-space.c"
#include "btrd-defrag.c"
#include "btrd-diagnostics.c"
#include "btrd-balance.c"
/* R-04: "btrfs device stats -z" for the reviewed devices only. The kernel hands out each counter as it zeroes it. */
static void device_stats_reset(Root*r,int payload){
  int list=field(payload,"devids");
  if(list<0||tokens[list].type!='[')fail("INVALID_INPUT","Reviewed devices are required");
  uint64_t ids[128];
  int count=0;
  /* Every device is checked before the first counter is touched. */
  for(int p=list+1;p<tokens[list].next;p=tokens[p].next){
    char text[24],*end=NULL;
    strval(p,text,sizeof text);
    errno=0;
    uint64_t id=strtoull(text,&end,10);
    if(errno||*text<'1'||*text>'9'||*end||count>=128)fail("INVALID_INPUT","Invalid device id");
    struct btrfs_ioctl_dev_info_args dev={0};
    dev.devid=id;
    if(ioctl(r->fd,BTRFS_IOC_DEV_INFO,&dev)<0||!dev.path[0])fail("IDENTITY_CHANGED","A reviewed device is no longer present");
    ids[count++]=id;
  }
  if(!count)fail("INVALID_INPUT","Reviewed devices are required");
  printf("{\"devices\":[");
  for(int i=0;i<count;i++){
    struct btrfs_ioctl_get_dev_stats stats={0};
    stats.devid=ids[i];
    stats.nr_items=BTRFS_DEV_STAT_VALUES_MAX;
    stats.flags=BTRFS_DEV_STATS_RESET;
    printf("%s{\"devid\":\"%llu\",\"before\":",i?",":"",(unsigned long long)ids[i]);
    /* No failure here: what was already zeroed has to reach the job. */
    if(ioctl(r->fd,BTRFS_IOC_GET_DEV_STATS,&stats)<0||stats.nr_items!=BTRFS_DEV_STAT_VALUES_MAX)printf("null");
    else{
      for(unsigned n=0;n<BTRFS_DEV_STAT_VALUES_MAX;n++)printf("%s\"%llu\"",n?",":"[",(unsigned long long)stats.values[n]);
      putchar(']');
    }
    putchar('}');
  }
  printf("]}");
}
/* The space the files of one subvolume take: nbytes of every inode of its own tree, nested subvolumes and shared
   extents not considered. Read only, no program, no file is opened; SIGTERM of the supervisor ends it at any point. */
static void btrd_subvolume_size(Root*r){
  if(r->ino!=256||!r->has_uuid)fail("NOT_SUBVOLUME_ROOT","A size is counted from a subvolume root");
  const size_t room=262144;
  struct btrfs_ioctl_search_args_v2*args=calloc(1,sizeof*args+room);
  if(!args)syserr("NATIVE_FAILED");
  struct btrfs_ioctl_search_key*key=&args->key;
  /* tree_id 0: the tree of the open subvolume. Free space and orphan entries stand above the last free number. */
  key->min_objectid=BTRFS_FIRST_FREE_OBJECTID;
  key->max_objectid=BTRFS_LAST_FREE_OBJECTID;
  key->max_offset=UINT64_MAX;
  key->max_transid=UINT64_MAX;
  key->max_type=UINT8_MAX;
  uint64_t bytes=0,counted=0,left=0;
  for(;;){
    key->nr_items=UINT32_MAX;
    args->buf_size=room;
    if(ioctl(r->fd,BTRFS_IOC_TREE_SEARCH_V2,args)<0)syserr("IDENTITY_UNKNOWN");
    if(!key->nr_items)break;
    const char*at=(const char*)args->buf;
    struct btrfs_ioctl_search_header header;
    for(uint32_t i=0;i<key->nr_items;i++){
      memcpy(&header,at,sizeof header);
      at+=sizeof header;
      /* The key is compound, so the type limits filter nothing: every item between comes and is passed over. */
      if(header.type==BTRFS_INODE_ITEM_KEY&&header.len>=sizeof(struct btrfs_inode_item)){
        struct btrfs_inode_item inode;
        memcpy(&inode,at,sizeof inode);
        /* As du: regular files only, and not one that was deleted while it is open. */
        if(S_ISREG(le32toh(inode.mode))&&le32toh(inode.nlink)){counted=header.objectid;left=le64toh(inode.nbytes);bytes+=left;}
      }
      /* Data small enough to live in the tree itself is not counted by du. */
      else if(header.type==BTRFS_EXTENT_DATA_KEY&&header.objectid==counted&&header.len>offsetof(struct btrfs_file_extent_item,type)&&(uint8_t)at[offsetof(struct btrfs_file_extent_item,type)]==BTRFS_FILE_EXTENT_INLINE){
        uint64_t ram;
        memcpy(&ram,at+offsetof(struct btrfs_file_extent_item,ram_bytes),sizeof ram);
        ram=le64toh(ram);
        if(ram>left)ram=left;
        bytes-=ram;
        left-=ram;
      }
      at+=header.len;
    }
    /* On with the key after the last one. */
    key->min_objectid=header.objectid;
    key->min_type=header.type;
    key->min_offset=header.offset;
    if(key->min_offset<UINT64_MAX)key->min_offset++;
    else{
      key->min_offset=0;
      if(key->min_type<UINT8_MAX)key->min_type++;
      else{
        key->min_type=0;
        if(key->min_objectid>=BTRFS_LAST_FREE_OBJECTID)break;
        key->min_objectid++;
      }
    }
  }
  free(args);
  printf("{\"bytes\":\"%llu\"}",(unsigned long long)bytes);
}
static void primitive(int payload){
  char alias[128];
  getstr(payload,"alias",alias,sizeof alias);
  Root*r=findroot(alias);
  if(r->state)printf("{\"identity\":{\"mount_id\":\"%llu\"}}",(unsigned long long)r->mount_id);
  else if(!strcmp(operation,"identity")){
    // The generation of a subvolume follows its writes only once they are committed.
    if(istrue(field(payload,"sync"))&&ioctl(r->fd,BTRFS_IOC_SYNC)<0)syserr("IDENTITY_UNKNOWN");
    printf("{\"identity\":");
    identity_json(r->fd,"",r->mount_id);
    /* The change time moves with every write. It stands beside the identity, never in it or in a
     * listing: nothing that is compared, signed or stored may hold it. */
    struct btrfs_ioctl_fs_info_args fs;
    struct btrfs_ioctl_get_subvol_info_args sv;
    info(r->fd,&fs,&sv);
    printf(",\"ctime\":{\"sec\":%llu,\"nsec\":%u}}",(unsigned long long)sv.ctime.sec,(unsigned)sv.ctime.nsec);
  }
  else if(!strcmp(operation,"list")){
    printf("{\"identity\":");
    identity_json(r->fd,"",r->mount_id);
    printf(",\"subvolumes\":[");
    int count=0;
    bool first=true;
    bool complete=listing(r->fd,"",r->id,r->mount_id,0,&count,&first);
    printf("],\"complete\":%s,\"missed\":",complete?"true":"false");
    listing_miss_json();
    printf(",\"skipped\":");
    listing_skip_json();
    printf(",\"default_subvol_id\":");
    default_subvolume_json(r);
    putchar('}');
  }
  else if(!strcmp(operation,"compression-get")||!strcmp(operation,"compression-set"))btrd_compression(r,payload);
  else if(!strcmp(operation,"nocow-probe"))btrd_nocow_probe(r,payload);
  else if(!strcmp(operation,"space-du"))btrd_space_du(r->alias);
  else if(!strcmp(operation,"subvolume-size"))btrd_subvolume_size(r);
  else if(!strcmp(operation,"defrag"))btrd_defrag(r,payload);
  else if(!strcmp(operation,"rename")){default_subvolume_guard(r);btrd_rename(r,payload);}
  else if(!strcmp(operation,"device-stats-reset"))device_stats_reset(r,payload);
  else if(!strcmp(operation,"diagnostics")){
    btrd_diagnostics(r,payload);
  }
  else if(!strcmp(operation,"create")){
    char name[256];
    single_name(payload,"name",name,sizeof name);
    creation_parent(r->fd);
    struct btrfs_ioctl_vol_args args={
      0
    }
    ;
    snprintf(args.name,sizeof args.name,"%s",name);
    if(ioctl(r->fd,BTRFS_IOC_SUBVOL_CREATE,&args)<0)syserr(errno==EEXIST?"NAME_OCCUPIED":"NATIVE_FAILED");
    int fd=beneath(r->fd,name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    printf("{\"identity\":");
    identity_json(fd,name,r->mount_id);
    printf("}");
    close(fd);
  }
  else if(!strcmp(operation,"snapshot")){
    char dest[128],name[256];
    getstr(payload,"destination_alias",dest,sizeof dest);
    Root*d=findroot(dest);
    if(strcmp(r->fsid,d->fsid))fail("CROSS_FILESYSTEM","Snapshots require the same Btrfs filesystem");
    single_name(payload,"name",name,sizeof name);
    creation_parent(d->fd);
    struct btrfs_ioctl_vol_args_v2 args={
      0
    }
    ;
    args.fd=r->fd;
    args.flags=istrue(field(payload,"writable"))?0:BTRFS_SUBVOL_RDONLY;
    snprintf(args.name,sizeof args.name,"%s",name);
    if(ioctl(d->fd,BTRFS_IOC_SNAP_CREATE_V2,&args)<0)syserr(errno==EEXIST?"NAME_OCCUPIED":"NATIVE_FAILED");
    int fd=beneath(d->fd,name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    printf("{\"identity\":");
    identity_json(fd,name,d->mount_id);
    printf("}");
    close(fd);
  }
  else if(!strcmp(operation,"delete")){
    /* Delete by immutable tree ID, never by raced mutable basename. */if(r->id==5)fail("TOP_LEVEL_FORBIDDEN","Top-level deletion forbidden");
    default_subvolume_guard(r);
    struct btrfs_ioctl_vol_args_v2 args={
      0
    }
    ;
    args.flags=BTRFS_SUBVOL_SPEC_BY_ID;
    args.subvolid=r->id;
    if(ioctl(r->fd,BTRFS_IOC_SNAP_DESTROY_V2,&args)<0)syserr("NATIVE_FAILED");
    printf("{\"deleted_subvol_id\":\"%llu\",\"deleted_uuid\":\"%s\"}",(unsigned long long)r->id,r->uuid);
  }
  else if(!strcmp(operation,"readfile")){
    char path[PATH_MAX];
    decode(field(payload,"path_token"),path,sizeof path,false);
    int fd=beneath(r->fd,path,O_RDONLY|O_CLOEXEC|O_NONBLOCK);
    struct btrfs_ioctl_fs_info_args filefs;
    struct btrfs_ioctl_get_subvol_info_args filesv;
    info(fd,&filefs,&filesv);
    if(filesv.treeid!=r->id)fail("NESTED_SUBVOLUME","Nested subvolume boundary");
    if(!(filesv.flags&BTRFS_ROOT_SUBVOL_RDONLY))fail("SNAPSHOT_READONLY_REQUIRED","Stable download requires a read-only source");
    struct stat st;
    if(fstat(fd,&st)<0)syserr("NATIVE_FAILED");
    if(!S_ISREG(st.st_mode))fail("FILE_LIMIT","Only regular file download is available");
    uint64_t offset=uintfield(payload,"offset",0,INT64_MAX),length=uintfield(payload,"length",1048576,8*1024*1024);
    if(offset>(uint64_t)st.st_size)fail("INVALID_RANGE","Offset is past file end");
    int expected=field(payload,"ino");
    if(expected>=0){
      char inode[64],actual[64];
      strval(expected,inode,sizeof inode);
      snprintf(actual,sizeof actual,"%llu",(unsigned long long)st.st_ino);
      if(strcmp(inode,actual))fail("IDENTITY_CHANGED","Selected file inode changed");
    }
    size_t cap=(size_t)length;
    if(cap>(uint64_t)st.st_size-offset)cap=(size_t)((uint64_t)st.st_size-offset);
    size_t n=0;
    unsigned char*buf=malloc(cap+1);
    if(!buf)syserr("NATIVE_FAILED");
    while(n<cap){
      ssize_t got=pread(fd,buf+n,cap-n,(off_t)(offset+n));
      if(got<0){
        if(errno==EINTR)continue;
        syserr("NATIVE_FAILED");
      }
      if(!got)break;
      n+=(size_t)got;
    }
    struct stat after;
    if(fstat(fd,&after)<0)syserr("NATIVE_FAILED");
    if(st.st_ino!=after.st_ino||st.st_size!=after.st_size||st.st_mtim.tv_sec!=after.st_mtim.tv_sec||st.st_mtim.tv_nsec!=after.st_mtim.tv_nsec||st.st_ctim.tv_sec!=after.st_ctim.tv_sec||st.st_ctim.tv_nsec!=after.st_ctim.tv_nsec)fail("IDENTITY_CHANGED","File changed during read");
    info(fd,&filefs,&filesv);
    if(!(filesv.flags&BTRFS_ROOT_SUBVOL_RDONLY))fail("SNAPSHOT_READONLY_REQUIRED","Source ceased being read-only during download");
    printf("{\"base64\":");
    encode(buf,n,true);
    printf(",\"bytes\":%zu,\"total_size\":%llu,\"offset\":%llu,\"eof\":%s,\"ino\":\"%llu\",\"mtime\":%lld,\"mtime_ns\":\"%lld:%09ld\",\"ctime_ns\":\"%lld:%09ld\"}",n,(unsigned long long)st.st_size,(unsigned long long)offset,offset+n==(uint64_t)st.st_size?"true":"false",(unsigned long long)st.st_ino,(long long)st.st_mtime,(long long)st.st_mtim.tv_sec,st.st_mtim.tv_nsec,(long long)st.st_ctim.tv_sec,st.st_ctim.tv_nsec);
    free(buf);
    close(fd);
  }
  else if(!strcmp(operation,"browse")){
    char path[PATH_MAX]={
      0
    }
    ;
    if(field(payload,"path_token")>=0)decode(field(payload,"path_token"),path,sizeof path,false);
    int fd=beneath(r->fd,path,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    struct btrfs_ioctl_fs_info_args fs;
    struct btrfs_ioctl_get_subvol_info_args sv;
    info(fd,&fs,&sv);
    if(sv.treeid!=r->id)fail("NESTED_SUBVOLUME","Nested subvolume browse forbidden");
    DIR*dir=fdopendir(fd);
    if(!dir)syserr("NATIVE_FAILED");
    printf("{\"entries\":[");
    bool first=true;
    int count=0;
    struct dirent*entry;
    while((entry=readdir(dir))){
      if(!strcmp(entry->d_name,".")||!strcmp(entry->d_name,".."))continue;
      if(++count>20000)fail("INVENTORY_INCOMPLETE","Directory entry limit");
      struct stat st;
      if(fstatat(fd,entry->d_name,&st,AT_SYMLINK_NOFOLLOW)<0)syserr("IDENTITY_CHANGED");
      char token[PATH_MAX];
      if(snprintf(token,sizeof token,"%s%s%s",path,*path?"/":"",entry->d_name)>=(int)sizeof token)fail("FILE_LIMIT","Entry path limit");
      uint64_t subvol=r->id;
      bool boundary=false;
      if(S_ISDIR(st.st_mode)){
        int sub=beneath(fd,entry->d_name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
        struct btrfs_ioctl_fs_info_args cfs;
        struct btrfs_ioctl_get_subvol_info_args csv;
        info(sub,&cfs,&csv);
        subvol=csv.treeid;
        boundary=subvol!=r->id;
        close(sub);
      }
      if(!first)putchar(',');
      first=false;
      printf("{\"path_token\":");
      encode((unsigned char*)token,strlen(token),false);
      printf(",\"name_token\":");
      encode((unsigned char*)entry->d_name,strlen(entry->d_name),false);
      printf(",\"type\":\"%s\",\"size\":%llu,\"mode\":%u,\"uid\":%u,\"gid\":%u,\"mtime\":%lld,\"ino\":\"%llu\",\"subvol_id\":\"%llu\",\"boundary\":%s",S_ISLNK(st.st_mode)?"symlink":S_ISDIR(st.st_mode)?"directory":S_ISREG(st.st_mode)?"file":"special",(unsigned long long)st.st_size,(unsigned)st.st_mode,(unsigned)st.st_uid,(unsigned)st.st_gid,(long long)st.st_mtime,(unsigned long long)st.st_ino,(unsigned long long)subvol,boundary?"true":"false");
      if(S_ISLNK(st.st_mode)){
        /* The target is shown in the listing and stored in ZIP downloads; the link is never followed. */
        char link[PATH_MAX];
        ssize_t length=readlinkat(fd,entry->d_name,link,sizeof link);
        if(length<0||(size_t)length>=sizeof link)fail("IDENTITY_CHANGED","Symbolic link changed");
        printf(",\"link_token\":");
        encode((unsigned char*)link,(size_t)length,false);
      }
      putchar('}');
    }
    closedir(dir);
    printf("],\"complete\":true}");
  }
  else if(!strcmp(operation,"property-get")){
    uint64_t flags;
    if(ioctl(r->fd,BTRFS_IOC_SUBVOL_GETFLAGS,&flags)<0)syserr("NATIVE_FAILED");
    printf("{\"ro\":%s}",(flags&BTRFS_SUBVOL_RDONLY)?"true":"false");
  }
  else if(!strcmp(operation,"property-set")){
    char property[64];
    getstr(payload,"property",property,sizeof property);
    if(strcmp(property,"ro"))fail("CAPABILITY_UNAVAILABLE","Only verified ro ioctl is supported");
    struct btrfs_ioctl_fs_info_args fs;
    struct btrfs_ioctl_get_subvol_info_args sv;
    info(r->fd,&fs,&sv);
    char received[37];
    uuid(sv.received_uuid,received);
    if(strcmp(received,"00000000-0000-0000-0000-000000000000"))fail("RECEIVED_IMMUTABLE","Received backup cannot be made writable");
    uint64_t flags;
    if(ioctl(r->fd,BTRFS_IOC_SUBVOL_GETFLAGS,&flags)<0)syserr("NATIVE_FAILED");
    if(istrue(field(payload,"value")))flags|=BTRFS_SUBVOL_RDONLY;
    else flags&=~BTRFS_SUBVOL_RDONLY;
    if(ioctl(r->fd,BTRFS_IOC_SUBVOL_SETFLAGS,&flags)<0||ioctl(r->fd,BTRFS_IOC_SUBVOL_GETFLAGS,&flags)<0)syserr("NATIVE_FAILED");
    printf("{\"ro\":%s}",(flags&BTRFS_SUBVOL_RDONLY)?"true":"false");
  }
  else if(!strncmp(operation,"scrub-",6)){
    char path[256];
    snprintf(path,sizeof path,"/btrd/%s",alias);
    const char*action=operation+6;
    if(!strcmp(action,"start")){
      char*argv[]={
        "/tools/btrfs-real","scrub","start","-B",path,NULL
      }
      ;
      command_output(argv);
    }
    else if(!strcmp(action,"status")){
      char*argv[]={
        "/tools/btrfs-real","scrub","status",path,NULL
      }
      ;
      scrub_status_output(r,argv);
    }
    else if(!strcmp(action,"cancel"))scrub_cancel_owned(r);
    else if(!strcmp(action,"resume")){
      char*argv[]={
        "/tools/btrfs-real","scrub","resume","-B",path,NULL
      }
      ;
      command_output(argv);
    }
    else fail("OPERATION_FORBIDDEN","Unknown scrub action");
  }
  else if(!strncmp(operation,"balance-",8)){
    balance_run(r);
  }
  else fail("CAPABILITY_UNAVAILABLE","Native operation has not passed confinement verification");
}
static void btrbk_timezone(int payload,char out[256]){
  if(field(payload,"timezone")<0)strcpy(out,"UTC");
  else getstr(payload,"timezone",out,256);
  if(!*out||(*out=='/')||(!strchr(out,'/')&&strcmp(out,"UTC")))fail("INVALID_TIMEZONE","Expected UTC or a named IANA timezone");
  for(size_t i=0;out[i];i++){
    unsigned char c=(unsigned char)out[i];
    if(!((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9')||c=='_'||c=='-'||c=='+'||
         (c=='/'&&i&&out[i-1]!='/'&&out[i+1])))fail("INVALID_TIMEZONE","Unsafe timezone name");
  }
  int directory=open("/usr/share/zoneinfo",O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
  struct stat st;
  if(directory<0||fstat(directory,&st)<0||st.st_uid!=0||(st.st_mode&0022))fail("INVALID_TIMEZONE","Trusted timezone database unavailable");
  /* Allow distribution aliases such as UTC -> Etc/UTC, confined to zoneinfo. */
  struct open_how how={.flags=O_RDONLY|O_CLOEXEC,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS};
  int fd=(int)syscall(SYS_openat2,directory,out,&how,sizeof how);
  close(directory);
  char header[44];
  if(fd<0||fstat(fd,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0022)||st.st_size<(off_t)sizeof header||
     pread(fd,header,sizeof header,0)!=(ssize_t)sizeof header||memcmp(header,"TZif",4))fail("INVALID_TIMEZONE","Named timezone has no trusted TZif data");
  close(fd);
}
/* R-12: a rate limit is one number of bytes per second with an optional k, m or g, nothing else. */
static bool rate_limit_line(const char*line){
  if(strncmp(line,"rate_limit ",11)||line[11]<'1'||line[11]>'9')return false;
  const char*p=line+12;
  while(*p>='0'&&*p<='9')p++;
  if(p-(line+11)>10)return false;
  if(*p=='k'||*p=='m'||*p=='g')p++;
  return !*p;
}
static void btrbk_run(int payload){
  char config[32768],mode[64],timezone[256];
  btrbk_timezone(payload,timezone);
  getstr(payload,"config",config,sizeof config);
  getstr(payload,"mode",mode,sizeof mode);
  if(field(payload,"job_id")>=0){
    char job[97];
    getstr(payload,"job_id",job,sizeof job);
    snprintf(transfer_mark,sizeof transfer_mark,"BTRD_TRANSFER_JOB=%s",job);
  }
  if(strcmp(mode,"snapshot")&&strcmp(mode,"send")&&strcmp(mode,"plan-retention")&&strcmp(mode,"plan-schedule")&&strcmp(mode,"check-config")&&strcmp(mode,"dry-run"))fail("OPERATION_FORBIDDEN","Unsafe btrbk execution mode");
  /* Strict config allowlist; no includes, shell, hooks, overrides or raw names. */char copy[32768];
  snprintf(copy,sizeof copy,"%s",config);
  char*save=NULL;
  for(char*line=strtok_r(copy,"\n",&save);line;line=strtok_r(NULL,"\n",&save)){
    while(*line==' ')line++;
    const char*prefixes[]={
      "timestamp_format ","snapshot_preserve_min ","target_preserve_min ","snapshot_preserve ","target_preserve ","incremental ","incremental_clones ","snapshot_dir ","snapshot_name ","volume ","subvolume ","target send-receive ","ssh_identity ","ssh_user ","send_protocol ","send_compressed_data ",NULL
    }
    ;
    bool allowed=rate_limit_line(line);
    for(int i=0;prefixes[i];i++)if(!strncmp(line,prefixes[i],strlen(prefixes[i])))allowed=true;
    if(!allowed)fail("INVALID_CONFIG","Untrusted btrbk directive");
    for(char*p=line;*p;p++)if(!((*p>='a'&&*p<='z')||(*p>='A'&&*p<='Z')||(*p>='0'&&*p<='9')||*p=='_'||*p=='-'||*p=='/'||*p==' '||*p=='.'||*p==':'||*p=='['||*p==']'))fail("INVALID_CONFIG","Unsafe generated config bytes");
  }
  int fd=open("/tmp/btrbk.conf",O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
  if(fd<0)syserr("NATIVE_FAILED");
  if(write(fd,config,strlen(config))!=(ssize_t)strlen(config)||fsync(fd)<0)syserr("NATIVE_FAILED");
  close(fd);
  bool send=!strcmp(mode,"send");
  if(send&&mkdir("/tmp/btrd-sent",0700))syserr("NATIVE_FAILED");
  char*argv[]={
    "/usr/bin/perl","/tools/btrbk","--preserve","--config","/tmp/btrbk.conf","--format","raw",!strcmp(mode,"snapshot")?"snapshot":"resume",NULL
  }
  ;
  char*dry[]={
    "/usr/bin/perl","/tools/btrbk","--dry-run","--config","/tmp/btrbk.conf","--format","raw","prune",NULL
  }
  ;
  /* The same dry run as a table of btrbk's schedule; only these columns carry the reason. */
  char*schedule[]={
    "/usr/bin/perl","/tools/btrbk","--dry-run","--print-schedule","--config","/tmp/btrbk.conf","--format","col:h:topic,action,url,reason","prune",NULL
  }
  ;
  /* S12: btrbk's own configuration check, and its dry run of the whole job. */
  char*check[]={
    "/usr/bin/perl","/tools/btrbk","--config","/tmp/btrbk.conf","config","print",NULL
  }
  ;
  char*preview[]={
    "/usr/bin/perl","/tools/btrbk","--dry-run","--preserve","--config","/tmp/btrbk.conf","--format","raw","run",NULL
  }
  ;
  command_output_sent(!strcmp(mode,"plan-retention")?dry:!strcmp(mode,"plan-schedule")?schedule:!strcmp(mode,"check-config")?check:!strcmp(mode,"dry-run")?preview:argv,timezone,send);
}
static void ssh_query(int payload){
  char id[81],command[32],name[256],expected[37],remote[1024],key[128],destination[384],port[8];
  getstr(payload,"credential_id",id,sizeof id);
  getstr(payload,"command",command,sizeof command);
  int i;
  for(i=0;i<ssh_count;i++)if(!strcmp(ssh_ids[i],id))break;
  if(i==ssh_count)fail("INVALID_CREDENTIAL","Unknown pinned SSH credential");
  if(!strcmp(command,"delete-retained")){
    if(strcmp(operation,"ssh-retention-delete"))fail("OPERATION_FORBIDDEN","Retention deletion requires a mutation operation");
    single_name(payload,"name",name,sizeof name);
    for(char*p=name;*p;p++)if(!(isalnum((unsigned char)*p)||strchr("_.+-",*p)))fail("INVALID_INPUT","Unsafe service snapshot name");
    int expected_fields=field(payload,"expected");
    char fsid[37],receiver_uuid[37],receiver_id[21],candidate_uuid[37],candidate_id[21],received_uuid[37];
    getstr(expected_fields,"fsid",fsid,sizeof fsid);getstr(expected_fields,"receiver_uuid",receiver_uuid,sizeof receiver_uuid);getstr(expected_fields,"receiver_subvol_id",receiver_id,sizeof receiver_id);getstr(expected_fields,"uuid",candidate_uuid,sizeof candidate_uuid);getstr(expected_fields,"subvol_id",candidate_id,sizeof candidate_id);getstr(expected_fields,"received_uuid",received_uuid,sizeof received_uuid);
    if(!ascii_id(fsid)||!ascii_id(receiver_uuid)||!ascii_id(candidate_uuid)||!ascii_id(received_uuid))fail("INVALID_INPUT","Invalid remote identity");
    ssh_decimal(receiver_id);ssh_decimal(candidate_id);
    if(snprintf(remote,sizeof remote,"btrd-json delete-retained %s %s %s %s %s %s %s",name,fsid,receiver_uuid,receiver_id,candidate_uuid,candidate_id,received_uuid)>=(int)sizeof remote)fail("INVALID_INPUT","Remote identity limit");
  }
  else if(!strcmp(operation,"ssh-retention-delete"))fail("OPERATION_FORBIDDEN","Typed retention command required");
  else if(!strcmp(command,"list"))strcpy(remote,"btrd-json list");
  else if(!strcmp(command,"manifest")||!strcmp(command,"identity")){
    single_name(payload,"name",name,sizeof name);
    getstr(payload,"uuid",expected,sizeof expected);
    if(!ascii_id(expected))fail("INVALID_INPUT","Unsafe expected UUID");
    for(char*p=name;*p;p++)if(!(isalnum((unsigned char)*p)||strchr("_.+-",*p)))fail("INVALID_INPUT","Unsafe service snapshot name");
    snprintf(remote,sizeof remote,"btrd-json %s %s %s",command,name,expected);
  }
  else fail("OPERATION_FORBIDDEN","Unknown receiver query");
  snprintf(key,sizeof key,"/credentials/%.80s/key",id);
  snprintf(destination,sizeof destination,"%s@%s",ssh_users[i],ssh_hosts[i]);
  snprintf(port,sizeof port,"%u",ssh_ports[i]);
  char*argv[]={
    "/usr/bin/ssh","-F","/etc/ssh/ssh_config","-i",key,"-p",port,destination,remote,NULL
  }
  ;
  /* The answer is standard output alone: warnings of the client or of the receiver must not join it. */
  char*out=NULL,messages[2048];size_t length=0;
  int code=btrd_space_capture(argv,&out,&length,messages);
  printf("{\"exit\":%d,\"output_base64\":",code);
  encode((unsigned char*)out,length,true);
  if(code&&*messages){printf(",\"messages_base64\":");encode((unsigned char*)messages,strlen(messages),true);}
  puts("}");
  free(out);
}
static bool is_fileop(const char*op){
  const char*ops[]={
    "subvolume-create","subvolume-snapshot","file-plan","file-restore","file-manifest","file-diff","manifest","mkdir-private","namespace-create","directory-plan","directory-move","directory-delete","directory-copy","directory-publish","directory-state","directory-discard","directory-cleanup","rollback-check","rollback","acl-get","acl-set","quota-state","quota",NULL
  }
  ;
  for(int i=0;ops[i];i++)if(!strcmp(op,ops[i]))return true;
  return false;
}
static bool is_readoperation(const char*op){
  const char*ops[]={
    "identity","list","browse","readfile","property-get","compression-get","nocow-probe","space-du","subvolume-size","ssh-query","scrub-status","balance-status","diagnostics","file-plan","file-manifest","file-diff","manifest","directory-plan","directory-state","rollback-check","acl-get","quota-state","device-replace-status","device-blank-check",NULL
  }
  ;
  for(int i=0;ops[i];i++)if(!strcmp(op,ops[i]))return true;
  return false;
}
static void fileops_run(void){
  int fd=open("/tmp/file-ops.json",O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
  if(fd<0)syserr("NATIVE_FAILED");
  size_t n=strlen(input);
  if(write(fd,input,n)!=(ssize_t)n||fsync(fd)<0)syserr("NATIVE_FAILED");
  close(fd);
  char*argv[]={
    "/usr/bin/perl","/tools/btrd-file-ops.pl","/tmp/file-ops.json",NULL
  }
  ;
  char*out;
  size_t length;
  int code=run_capture(argv,&out,&length);
  if(!code){
    /* A success may hold far more than the parser of requests takes, and PHP parses it strictly: only its outline is checked here. */
    size_t first=0,last=length;
    while(first<last&&isspace((unsigned char)out[first]))first++;
    while(last>first&&isspace((unsigned char)out[last-1]))last--;
    if(last-first<2||out[first]!='{'||out[last-1]!='}')fail("NATIVE_PROTOCOL","File operation returned malformed data");
    if(fwrite(out,1,length,response)!=length)syserr("NATIVE_FAILED");
    free(out);
    return;
  }
  if(length>=BTRD_MAX_INPUT)fail("PROCESS_LIMIT","File operation response exceeds protocol limit");
  memcpy(input,out,length);
  input[length]=0;
  ntokens=0;
  int p=0,object=parse(&p,0);
  skipws(&p);
  if(input[p]||tokens[object].type!='{')fail("NATIVE_PROTOCOL","File operation returned malformed data");
  int error=field(object,"error");
  if(error>=0){
    response=stdout;
    printf("{\"schema\":1,\"ok\":false,\"error\":");
    if(fwrite(input+tokens[error].start,1,(size_t)(tokens[error].end-tokens[error].start),stdout)!=(size_t)(tokens[error].end-tokens[error].start))exit(1);
    printf("}\n");
    fflush(stdout);
    exit(1);
  }
  fail("NATIVE_FAILED","File operation exited without verified result");
}
static int cat_tool(int argc,char**argv){
  if(argc!=2||strcmp(argv[1],"/proc/self/mountinfo")){
    fputs("BTRD_TOOL_FORBIDDEN: only mount identity inspection is allowed\n",stderr);
    return 126;
  }
  FILE*map=fopen("/tmp/btrd-aliases","r");
  if(!map)return 126;
  Root aliases[MAX_ROOTS];
  int count=0;
  char alias[128];
  unsigned long long id;
  while(fscanf(map,"%127s %llu\n",alias,&id)==2){
    if(count>=MAX_ROOTS||!validalias(alias)||id<5){
      fclose(map);
      return 126;
    }
    snprintf(aliases[count].alias,sizeof aliases[count].alias,"%s",alias);
    aliases[count++].id=id;
  }
  fclose(map);
  FILE*mounts=fopen("/proc/self/mountinfo","r");
  if(!mounts)return 126;
  char line[16384];
  while(fgets(line,sizeof line,mounts)){
    char copy[16384];
    snprintf(copy,sizeof copy,"%s",line);
    char*save=NULL;
    char*part=strtok_r(copy," ",&save);
    int fieldno=0;
    char*mountpoint=NULL;
    while(part){
      if(fieldno++==4){
        mountpoint=part;
        break;
      }
      part=strtok_r(NULL," ",&save);
    }
    Root*match=NULL;
    if(mountpoint)for(int i=0;i<count;i++){
      char expected[160];
      snprintf(expected,sizeof expected,"/btrd/%.127s",aliases[i].alias);
      if(!strcmp(expected,mountpoint)){
        match=&aliases[i];
        break;
      }
    }
    if(match){
      char*option=strstr(line,"subvolid=");
      if(option){
        char*end=option+9;
        while(*end>='0'&&*end<='9')end++;
        *option=0;
        fputs(line,stdout);
        fprintf(stdout,"subvolid=%llu%s",(unsigned long long)match->id,end);
      }
      else{
        size_t length=strlen(line);
        if(length&&line[length-1]=='\n')line[--length]=0;
        fprintf(stdout,"%s,subvolid=%llu\n",line,(unsigned long long)match->id);
      }
    }
    else fputs(line,stdout);
  }
  int error=ferror(mounts);
  fclose(mounts);
  return error?126:0;
}
/* btrbk runs `send | receive` in a shell without pipefail: a send that dies on a command boundary leaves receive content.
 * Only this record, written after `btrfs send` itself ended with 0, proves that the whole stream was produced. */
#define SENT_DIR "/tmp/btrd-sent"
static volatile sig_atomic_t send_child=0;
static void send_forward(int number){ if(send_child>0)kill((pid_t)send_child,number); }
static int send_recorded(char**argv,const char*source){
  int dir=open(SENT_DIR,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
  DIR*records=dir<0?NULL:fdopendir(dir);
  if(!records){
    fprintf(stderr,"ERROR: the record of this send cannot be kept: %s\n",strerror(errno));
    return 1;
  }
  struct dirent*entry;
  while((entry=readdir(records))){
    struct stat st;
    if(entry->d_name[0]!='.'&&(fstatat(dir,entry->d_name,&st,AT_SYMLINK_NOFOLLOW)||!st.st_size)){
      /* Nothing may be built on the copy of a send that did not finish. */
      fputs("ERROR: an earlier send of this run did not finish\n",stderr);
      return 1;
    }
  }
  char name[32];
  snprintf(name,sizeof name,"%ld",(long)getpid());
  int record=openat(dir,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0600);
  if(record<0){
    fprintf(stderr,"ERROR: the record of this send cannot be kept: %s\n",strerror(errno));
    return 1;
  }
  struct sigaction forward={.sa_handler=send_forward,.sa_flags=SA_RESTART};
  int numbers[]={SIGTERM,SIGINT,SIGHUP,SIGQUIT};
  for(int i=0;i<4;i++)sigaction(numbers[i],&forward,NULL);
  pid_t parent=getpid(),child=fork();
  if(child<0){
    perror("ERROR: btrfs send was not started");
    return 1;
  }
  if(!child){
    prctl(PR_SET_PDEATHSIG,SIGKILL);
    if(getppid()!=parent)_exit(127);
    execv(argv[0],argv);
    perror("BTRD_TOOL_UNAVAILABLE");
    _exit(127);
  }
  send_child=child;
  int status;
  while(waitpid(child,&status,0)<0)if(errno!=EINTR){
    perror("ERROR: the end of btrfs send is unknown");
    return 1;
  }
  if(!WIFEXITED(status)||WEXITSTATUS(status)){
    int code=WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);
    fprintf(stderr,"ERROR: btrfs send ended with %s %d\n",WIFEXITED(status)?"exit status":"signal",WIFEXITED(status)?code:WTERMSIG(status));
    return code;
  }
  size_t length=strlen(source);
  if(write(record,source,length)!=(ssize_t)length){
    if(ftruncate(record,0))perror("ERROR: partial send record");
    fputs("ERROR: the record of this send was not written\n",stderr);
    return 1;
  }
  return 0;
}
static void sent_records(void){
  DIR*records=opendir(SENT_DIR);
  if(!records)syserr("NATIVE_FAILED");
  printf(",\"sent\":[");
  struct dirent*entry;
  bool first=true;
  while((entry=readdir(records))){
    if(entry->d_name[0]=='.')continue;
    char source[PATH_MAX];
    int fd=openat(dirfd(records),entry->d_name,O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
    ssize_t n=fd<0?-1:read(fd,source,sizeof source-1);
    if(fd>=0)close(fd);
    if(n<=0)continue;
    source[n]=0;
    if(!first)putchar(',');
    first=false;
    jsonstr(source);
  }
  putchar(']');
  closedir(records);
}
static int btrfs_tool(int argc,char**argv){
  bool allowed=false;
  if(argc==2&&(!strcmp(argv[1],"version")||!strcmp(argv[1],"--version")))allowed=true;
  if(argc>=3){
    if(!strcmp(argv[1],"subvolume")&&(!strcmp(argv[2],"list")||!strcmp(argv[2],"show")||!strcmp(argv[2],"find-new")||!strcmp(argv[2],"snapshot")))allowed=true;
    if(!strcmp(argv[1],"filesystem")&&(!strcmp(argv[2],"show")||!strcmp(argv[2],"df")||!strcmp(argv[2],"usage")))allowed=true;
    if(!strcmp(argv[1],"property")&&!strcmp(argv[2],"get"))allowed=true;
    if((!strcmp(argv[1],"device")&&!strcmp(argv[2],"stats"))||(!strcmp(argv[1],"balance")&&!strcmp(argv[2],"status"))||(!strcmp(argv[1],"replace")&&!strcmp(argv[2],"status"))||(!strcmp(argv[1],"scrub")&&!strcmp(argv[2],"status")))allowed=true;
  }
  if(argc>=2&&(!strcmp(argv[1],"send")||!strcmp(argv[1],"receive")))allowed=true;
  if(!allowed){
    fputs("BTRD_TOOL_FORBIDDEN: native btrbk may not delete or reconfigure filesystems\n",stderr);
    return 126;
  }
  for(int i=1;i<argc;i++)if(argv[i][0]=='/'){
    if(strncmp(argv[i],"/btrd/",6)||strstr(argv[i],"/../")||strstr(argv[i],"/./")||!strcmp(argv[i]+strlen(argv[i])-1,".")){
      fputs("BTRD_TOOL_FORBIDDEN: path outside private aliases\n",stderr);
      return 126;
    }
  }
  argv[0]="/tools/btrfs-real";
  if(argc>=3&&!strcmp(argv[1],"send"))return send_recorded(argv,argv[argc-1]);
  execv(argv[0],argv);
  perror("BTRD_TOOL_UNAVAILABLE");
  return 127;
}
static bool read_proc(const char*path,char*buffer,size_t capacity,size_t*length){
  int fd=open(path,O_RDONLY|O_CLOEXEC);
  if(fd<0)return false;
  size_t used=0;
  while(used+1<capacity){
    ssize_t n=read(fd,buffer+used,capacity-used-1);
    if(n<0){
      if(errno==EINTR)continue;
      close(fd);
      return false;
    }
    if(!n)break;
    used+=(size_t)n;
  }
  close(fd);
  buffer[used]=0;
  if(length)*length=used;
  return true;
}
static void cancel_owned(int payload){
  int owned=field(payload,"owned");
  int pid=(int)uintfield(owned,"pid",0,INT_MAX),pgid=(int)uintfield(owned,"pgid",0,INT_MAX);
  if(pid<2||pid==getpid()||pgid!=pid)fail("PROCESS_OWNERSHIP_UNPROVEN","Owned process session is invalid");
  char boot[80],wanted_boot[80],wanted_start[40],job[128];
  getstr(owned,"boot_id",wanted_boot,sizeof wanted_boot);
  getstr(owned,"start_time",wanted_start,sizeof wanted_start);
  getstr(owned,"job_id",job,sizeof job);
  if(!read_proc("/proc/sys/kernel/random/boot_id",boot,sizeof boot,NULL))fail("PROCESS_OWNERSHIP_UNPROVEN","Boot identity unavailable");
  boot[strcspn(boot,"\r\n")]=0;
  if(strcmp(boot,wanted_boot))fail("PROCESS_OWNERSHIP_UNPROVEN","Process belongs to another boot");
  int descriptor=(int)syscall(SYS_pidfd_open,pid,0);
  if(descriptor<0)syserr(errno==ENOSYS?"CAPABILITY_UNAVAILABLE":"PROCESS_GONE");
  char path[80],statbuf[4096];
  snprintf(path,sizeof path,"/proc/%d/stat",pid);
  if(!read_proc(path,statbuf,sizeof statbuf,NULL))fail("PROCESS_GONE","Owned process exited");
  char*end=strrchr(statbuf,')');
  if(!end)fail("PROCESS_OWNERSHIP_UNPROVEN","Malformed process identity");
  char*save=NULL,*value=strtok_r(end+1," ",&save);
  char start[40]={
    0
  }
  ;
  int actual_group=0;
  for(int i=0;value;i++,value=strtok_r(NULL," ",&save)){
    if(i==2)actual_group=atoi(value);
    if(i==19)snprintf(start,sizeof start,"%s",value);
  }
  if(actual_group!=pgid||strcmp(start,wanted_start))fail("PROCESS_OWNERSHIP_UNPROVEN","Process identity was reused or changed");
  char environment[65536];
  size_t size=0;
  snprintf(path,sizeof path,"/proc/%d/environ",pid);
  if(!read_proc(path,environment,sizeof environment,&size))fail("PROCESS_OWNERSHIP_UNPROVEN","Owned job marker unavailable");
  bool found=false;
  for(size_t p=0;p<size;){
    size_t n=strnlen(environment+p,size-p);
    if(n==strlen(job)+12&&!memcmp(environment+p,"BTRD_JOB_ID=",12)&&!strcmp(environment+p+12,job))found=true;
    p+=n+1;
  }
  if(!found)fail("PROCESS_OWNERSHIP_UNPROVEN","Process is not marked for this durable job");
  if(syscall(SYS_pidfd_send_signal,descriptor,SIGTERM,NULL,0)<0)syserr("PROCESS_GONE");
  struct pollfd poller={
    .fd=descriptor,.events=POLLIN
  }
  ;
  int result;
  do{
    result=poll(&poller,1,5000);
  }
  while(result<0&&errno==EINTR);
  close(descriptor);
  printf("{\"schema\":1,\"ok\":true,\"operation\":\"cancel-owned\",\"data\":{\"pid\":%d,\"signal\":\"SIGTERM\",\"supervisor_exited\":%s,\"pidfd\":true}}\n",pid,result>0?"true":"false");
  fflush(stdout);
}
static void native_timeout(int signal_number){
  (void)signal_number;
  _exit(124);
}
#include "btrd-device.c"
static void ssh_json(int argc,char**argv){
  if(nroots!=1||strncmp(roots[0].alias,"targets/",8))fail("INVALID_SCOPE","Receiver requires one pinned target");
  Root*r=&roots[0];
  response=open_memstream(&response_buf,&response_length);
  if(!response)syserr("NATIVE_FAILED");
  if(argc>=2&&!strcmp(argv[1],"delete-retained")){
    printf("{\"schema\":1,\"ok\":true,\"data\":");
    ssh_retained_delete(argc,argv);
    printf("}\n");
    fclose(response);
    if(fwrite(response_buf,1,response_length,stdout)!=response_length)_exit(1);
    fflush(stdout);_exit(0);
  }
  if(argc==2&&!strcmp(argv[1],"list")){
    printf("{\"schema\":1,\"ok\":true,\"data\":{\"alias\":");
    jsonstr(r->alias);
    printf(",\"identity\":");
    identity_json(r->fd,"",r->mount_id);
    printf(",\"subvolumes\":[");
    int count=0;
    bool first=true;
    bool complete=listing(r->fd,"",r->id,r->mount_id,0,&count,&first);
    /* This answer has no place for skipped subvolumes: a mount inside a receiver keeps its list incomplete. */
    printf("],\"complete\":%s,",complete&&!listing_skip_total?"true":"false");
    /* S13: the sender asks which send stream this receiver can read. */
    btrd_platform_json();
    printf("}}\n");
    fclose(response);
    if(fwrite(response_buf,1,response_length,stdout)!=response_length)_exit(1);
    fflush(stdout);
    _exit(0);
  }
  if(argc!=4||(strcmp(argv[1],"identity")&&strcmp(argv[1],"manifest"))||!ascii_id(argv[3])||strchr(argv[2],'/')||!strcmp(argv[2],".")||!strcmp(argv[2],".."))fail("SSH_COMMAND_FORBIDDEN","Invalid receiver JSON operation");
  int fd=beneath(r->fd,argv[2],O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  struct btrfs_ioctl_fs_info_args fs;
  struct btrfs_ioctl_get_subvol_info_args sv;
  info(fd,&fs,&sv);
  char actual[37];
  uuid(sv.uuid,actual);
  if(strcmp(actual,argv[3])||!(sv.flags&BTRFS_ROOT_SUBVOL_RDONLY))fail("RECEIVE_UNVERIFIED","Receiver UUID or readonly state differs");
  printf("{\"schema\":1,\"ok\":true,\"data\":{\"identity\":");
  identity_json(fd,argv[2],r->mount_id);
  if(!strcmp(argv[1],"manifest")){
    /* The comparison of an interrupted copy reads it whole: the receiver must not cut it at the limit of its queries. */
    alarm(2592000);
    mkdirs("/btrd/source/0");
    char from[64];
    snprintf(from,sizeof from,"/proc/self/fd/%d",fd);
    if(mount(from,"/btrd/source/0",NULL,MS_BIND,NULL)<0||mount(NULL,"/btrd/source/0",NULL,MS_BIND|MS_REMOUNT|MS_RDONLY|MS_NOSUID|MS_NODEV,NULL)<0)syserr("CAPABILITY_UNAVAILABLE");
    snprintf(input,sizeof input,"{\"schema\":1,\"operation\":\"manifest\",\"expected_scope\":{\"roots\":[{\"alias\":\"source/0\",\"uuid\":\"%s\",\"subvol_id\":\"%llu\"}]},\"payload\":{\"alias\":\"source/0\"}}",actual,(unsigned long long)sv.treeid);
    printf(",\"manifest\":");
    fileops_run();
  }
  close(fd);
  printf("}}\n");
  fclose(response);
  if(fwrite(response_buf,1,response_length,stdout)!=response_length)_exit(1);
  fflush(stdout);
  _exit(0);
}
int main(int argc,char**argv){
  const char*base=strrchr(argv[0],'/');
  base=base?base+1:argv[0];
  if(!strcmp(base,"btrfs"))return btrfs_tool(argc,argv);
  if(!strcmp(base,"cat"))return cat_tool(argc,argv);
  response=stdout;
  if(setsid()<0&&getpgrp()!=getpid())syserr("CAPABILITY_UNAVAILABLE");
  pid_t owner_parent=getppid();
  if(prctl(PR_SET_PDEATHSIG,SIGTERM)<0)syserr("CAPABILITY_UNAVAILABLE");
  if(getppid()!=owner_parent)fail("PROCESS_GONE","Worker exited before native startup");
  if(geteuid()!=0)fail("CAPABILITY_UNAVAILABLE","Native namespace helper requires root");
  size_t n;
  if(argc==3&&!strcmp(argv[1],"--ssh-receiver")){
    secure_text(argv[2],input,sizeof input);
    n=strlen(input);
    ssh_receiver=true;
    const char*command=getenv("SSH_ORIGINAL_COMMAND");
    if(!command||strlen(command)>=sizeof ssh_original)fail("SSH_COMMAND_FORBIDDEN","Remote command missing or oversized");
    snprintf(ssh_original,sizeof ssh_original,"%s",command);
  }
  else{
    if(argc!=1)fail("OPERATION_FORBIDDEN","Unsupported helper invocation");
    n=fread(input,1,BTRD_MAX_INPUT,stdin);
  }
  if(ferror(stdin)||n>=BTRD_MAX_INPUT)fail("NATIVE_PROTOCOL","Request limit");
  input[n]=0;
  int pos=0,request=parse(&pos,0);
  skipws(&pos);
  if(input[pos])fail("NATIVE_PROTOCOL","Trailing JSON bytes");
  int schema=field(request,"schema");
  if(schema<0||tokens[schema].end-tokens[schema].start!=1||input[tokens[schema].start]!='1')fail("NATIVE_PROTOCOL","Unsupported schema");
  char op[64];
  getstr(request,"operation",op,sizeof op);
  operation=op;
  const char*known[]={
    "identity","list","create","snapshot","delete","rename","compression-get","compression-set","nocow-probe","space-du","subvolume-size","ssh-query","ssh-retention-delete","readfile","property-get","property-set","browse","diagnostics","mkdir-private","scrub-status","scrub-start","scrub-resume","scrub-cancel","balance-status","balance-start","balance-pause","balance-resume","balance-cancel","btrbk","defrag","device-add","device-remove","device-replace","device-resize","device-replace-status","device-replace-cancel","device-remove-cancel","device-resize-cancel","device-blank-check","device-stats-reset",NULL
  }
  ;
  if(!strcmp(op,"cancel-owned")){
    cancel_owned(field(request,"payload"));
    return 0;
  }
  if(ssh_receiver&&strcmp(op,"ssh-command"))fail("INVALID_SCOPE","Receiver configuration has wrong role");
  bool allowed=is_fileop(op)||ssh_receiver;
  for(int i=0;known[i];i++)if(!strcmp(op,known[i]))allowed=true;
  if(!allowed)fail("OPERATION_FORBIDDEN","Unknown native operation");
  if(!strcmp(op,"diagnostics")&&istrue(field(field(request,"payload"),"health_only"))){
    btrd_health(request);
    return 0;
  }
  bool mutation=!is_readoperation(op);
  /* Clone pinned mounts before namespace transition; move_mount attaches detached roots without pathname lookup. */roots_load(request,mutation);
  int payload=field(request,"payload");
  if(payload<0)fail("NATIVE_PROTOCOL","Payload required");
  if(ssh_receiver){
    if(nroots!=1||strncmp(roots[0].alias,"targets/",8)||!roots[0].has_uuid||roots[0].id==5||roots[0].ino!=256)fail("INVALID_SCOPE","SSH receiver requires one exact private target subvolume");
    struct stat st;
    if(fstat(roots[0].fd,&st)<0||st.st_uid!=0||(st.st_mode&0777)!=0700)fail("INVALID_SCOPE","SSH receiver target must be root-owned0700");
  }
  /* A state folder is data for one job journal or the scrub statistics, never an object of an operation. */
  for(int i=0;i<nroots;i++)if(roots[i].state){
    bool scrub=!strcmp(op,"scrub-status")||!strcmp(op,"scrub-start")||!strcmp(op,"scrub-resume")||!strcmp(op,"scrub-cancel")||!strcmp(op,"balance-status")||!strcmp(op,"balance-start")||!strcmp(op,"balance-pause")||!strcmp(op,"balance-resume")||!strcmp(op,"balance-cancel");
    if(!strcmp(op,"identity"))continue;
    if(!(roots[i].state==1?is_fileop(op):scrub))fail("INVALID_SCOPE","State folder is not available to this operation");
    if(!nulltoken(field(payload,"alias"))){
      char alias[128];
      getstr(payload,"alias",alias,sizeof alias);
      if(!strcmp(alias,roots[i].alias))fail("INVALID_SCOPE","State folder is not an operation object");
    }
  }
  if(!strncmp(op,"scrub-",6))scrub_prepare(payload);
  if(!strncmp(op,"balance-",8))balance_prepare(payload);
  if(!strncmp(op,"device-",7)&&strcmp(op,"device-stats-reset")){
    device_run(op,payload);
    return 0;
  }
  if(!strcmp(op,"snapshot")||!strcmp(op,"delete")||!strcmp(op,"property-set")||!strcmp(op,"rename")||!strcmp(op,"compression-set")||!strcmp(op,"defrag")){
    char alias[128];
    getstr(payload,"alias",alias,sizeof alias);
    Root*r=findroot(alias);
    if(!r->has_uuid||r->id==5)fail("IDENTITY_REQUIRED","Exact non-top-level object UUID required");
    if(r->ino!=256)fail("NOT_SUBVOLUME_ROOT","Object operation requires a subvolume root");
  }
  if(!strcmp(op,"delete")||!strcmp(op,"rename")){
    char alias[128];
    getstr(payload,"alias",alias,sizeof alias);
    delete_parent_guard(findroot(alias));
  }
  char fileops[PATH_MAX]={
    0
  }
  ;
  if(is_fileop(op)||ssh_receiver){
    getstr(payload,"fileops_path",fileops,sizeof fileops);
    struct stat st;
    if(lstat(fileops,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0022))fail("DEPENDENCY_CHANGED","File operations script must be root-owned private source");
  }
  char btrbk[PATH_MAX]={
    0
  }
  ;
  bool tools=ssh_receiver||(!strcmp(op,"ssh-query")||!strcmp(op,"ssh-retention-delete"))||is_fileop(op)||!strcmp(op,"btrbk")||!strcmp(op,"diagnostics")||!strncmp(op,"scrub-",6)||!strcmp(op,"list")||!strcmp(op,"delete")||!strcmp(op,"rename")||!strcmp(op,"defrag")||!strcmp(op,"space-du");
  if(!strcmp(op,"btrbk")||!strcmp(op,"ssh-query")||!strcmp(op,"ssh-retention-delete"))ssh_load(payload);
  if(!strcmp(op,"btrbk")){
    getstr(payload,"btrbk_path",btrbk,sizeof btrbk);
    struct stat st;
    if(lstat(btrbk,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0022))fail("DEPENDENCY_CHANGED","btrbk must be private root-owned immutable source");
  }
  snprintf(jail,sizeof jail,"/run/btrd-native-XXXXXX");
  if(!mkdtemp(jail))syserr("CAPABILITY_UNAVAILABLE");
  /* A working folder on a disk of the host would hold it. */
  if(chdir("/")<0)syserr("CAPABILITY_UNAVAILABLE");
  stage="unshare namespaces";
  if(unshare(CLONE_NEWNS|CLONE_NEWPID)<0)syserr("CAPABILITY_UNAVAILABLE");
  stage="private propagation";
  if(mount(NULL,"/",NULL,MS_REC|MS_PRIVATE,NULL)<0)syserr("CAPABILITY_UNAVAILABLE");
  int supervisor_descriptor=(int)syscall(SYS_pidfd_open,getpid(),0);
  if(supervisor_descriptor<0)syserr("CAPABILITY_UNAVAILABLE");
  sigset_t end,before;
  sigemptyset(&end);
  sigaddset(&end,SIGTERM);
  if(sigprocmask(SIG_BLOCK,&end,&before)<0)syserr("NATIVE_FAILED");
  pid_t child=fork();
  if(child<0)syserr("NATIVE_FAILED");
  if(child){
    /* It returns only after its worker is dead and the run folder is gone: what waits for it can rely on both. */
    supervised_child=child;
    struct sigaction ending={.sa_handler=end_supervised};
    sigemptyset(&ending.sa_mask);
    if(sigaction(SIGTERM,&ending,NULL)<0||sigprocmask(SIG_SETMASK,&before,NULL)<0)syserr("NATIVE_FAILED");
    int status;
    pid_t w;
    do{
      w=waitpid(child,&status,0);
    }
    while(w<0&&errno==EINTR);
    if(w<0)syserr("NATIVE_FAILED");
    supervised_child=0;
    close(supervisor_descriptor);
    if(scrub_mount_fd>=0)close(scrub_mount_fd);
    if(balance_dir_fd>=0)close(balance_dir_fd);
    for(int i=0;i<nroots;i++){
      close(roots[i].fd);
      close(roots[i].mount_fd);
    }
    umount2(jail,MNT_DETACH);
    rmdir(jail);
    if(supervisor_ended){
      signal(SIGTERM,SIG_DFL);
      raise(SIGTERM);
    }
    return WIFEXITED(status)?WEXITSTATUS(status):1;
  }
  if(sigprocmask(SIG_SETMASK,&before,NULL)<0||prctl(PR_SET_PDEATHSIG,SIGKILL)<0)syserr("CAPABILITY_UNAVAILABLE");
  struct pollfd supervisor_poll={
    .fd=supervisor_descriptor,.events=POLLIN
  }
  ;
  if(poll(&supervisor_poll,1,0)!=0)_exit(1);
  close(supervisor_descriptor);
  signal(SIGALRM,native_timeout);
  /* Work as long as the data is large runs for weeks: balance, recompression, a transfer (btrfs send cannot resume), file copies and a scrub. */
  bool long_job=!strcmp(op,"balance-start")||!strcmp(op,"balance-resume")||!strcmp(op,"defrag")||!strcmp(op,"btrbk")||!strcmp(op,"directory-copy")||!strcmp(op,"file-restore")||!strcmp(op,"scrub-start")||!strcmp(op,"scrub-resume");
  alarm((unsigned)uintfield(payload,"timeout_seconds",long_job?2592000:is_fileop(op)?86400:300,long_job||!strcmp(op,"manifest")||!strcmp(op,"ssh-query")?2592000:172800));
  setup_jail(tools,*btrbk?btrbk:NULL,*fileops?fileops:NULL);
  if(ssh_receiver)ssh_execute();
  response=open_memstream(&response_buf,&response_length);
  if(!response)syserr("NATIVE_FAILED");
  printf("{\"schema\":1,\"ok\":true,\"operation\":");
  jsonstr(op);
  printf(",\"data\":");
  if(!strcmp(op,"ssh-query")||!strcmp(op,"ssh-retention-delete"))ssh_query(payload);
  else if(!strcmp(op,"btrbk"))btrbk_run(payload);
  else if(is_fileop(op))fileops_run();
  else primitive(payload);
  printf("}\n");
  fclose(response);
  response=stdout;
  if(fwrite(response_buf,1,response_length,stdout)!=response_length)return 1;
  free(response_buf);
  fflush(stdout);
  return 0;
}
