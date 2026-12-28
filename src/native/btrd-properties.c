/* Typed inode compression, bounded NOCOW probe and parent-confined rename. GPL-3.0-or-later. */
#include <sys/xattr.h>
#include <linux/fs.h>
#include <linux/fiemap.h>
#ifndef FS_NOCOW_FL
#define FS_NOCOW_FL 0x00800000
#endif
#ifndef AT_NO_AUTOMOUNT
#define AT_NO_AUTOMOUNT 0x800
#endif
typedef struct {
 uint64_t visited;
 int scanned;
 int nocow_files;
 int nocow_dirs;
 int skipped_nested;
 int unreadable;
 bool truncated;
 int sample_count;
 char *samples[20];
 bool measure;
 int measured_files;
 uint64_t extents,data_bytes,encoded_bytes,shared_bytes;
} NocowState;
/* How the existing data of one file is stored, from FIEMAP; nothing is read or flushed.
 * The extent bound keeps a heavily fragmented file from running without end. */
static void btrd_measure_file(int fd,NocowState*st){
 union{struct fiemap map;char room[sizeof(struct fiemap)+128*sizeof(struct fiemap_extent)];}u;
 uint64_t start=0;
 st->measured_files++;
 while(st->extents<65536){
  memset(&u,0,sizeof u);
  u.map.fm_start=start;
  u.map.fm_length=~0ULL-start;
  u.map.fm_extent_count=128;
  if(ioctl(fd,FS_IOC_FIEMAP,&u.map)<0){st->unreadable++;return;}
  if(!u.map.fm_mapped_extents)return;
  for(uint32_t i=0;i<u.map.fm_mapped_extents;i++){
   const struct fiemap_extent*e=&u.map.fm_extents[i];
   st->extents++;
   /* Data still in memory is not stored yet, so how it will be stored is unknown. */
   if(!(e->fe_flags&FIEMAP_EXTENT_DELALLOC)){
    st->data_bytes+=e->fe_length;
    if(e->fe_flags&FIEMAP_EXTENT_ENCODED)st->encoded_bytes+=e->fe_length;
    if(e->fe_flags&FIEMAP_EXTENT_SHARED)st->shared_bytes+=e->fe_length;
   }
   if(e->fe_flags&FIEMAP_EXTENT_LAST)return;
   start=e->fe_logical+e->fe_length;
  }
 }
 st->truncated=true;
}
/* Returns true if dirfd contains at least one entry other than "." and "..".
 * Stops at the first non-dot entry so checking depth==max_depth stays O(1). */
static bool btrd_dir_has_child(int dirfd,NocowState*st){
 int dupfd=fcntl(dirfd,F_DUPFD_CLOEXEC,0);
 if(dupfd<0){st->unreadable++;return false;}
 DIR*d=fdopendir(dupfd);
 if(!d){close(dupfd);st->unreadable++;return false;}
 bool found=false;
 for(;;){
  errno=0;
  struct dirent*ent=readdir(d);
  if(!ent){if(errno!=0)st->unreadable++;break;}
  if(!strcmp(ent->d_name,".")||!strcmp(ent->d_name,".."))continue;
  found=true;
  break;
 }
 closedir(d);
 return found;
}
/* Depth 0 scans direct children of the probed root. A directory at
 * depth==max_depth is itself inspected for FS_NOCOW_FL; truncated is set only
 * when that directory is non-empty (descendants at depth+1 remain unscanned).
 * visited bounds total non-dot entries inspected (incl. symlinks, FIFOs,
 * nested subvolumes, oversized paths and unreadable entries). */
static void btrd_nocow_walk(int dirfd,const char*prefix,dev_t root_dev,int depth,int max_depth,int max_entries,NocowState*st){
 int dupfd=fcntl(dirfd,F_DUPFD_CLOEXEC,0);
 if(dupfd<0){st->unreadable++;return;}
 DIR*d=fdopendir(dupfd);
 if(!d){close(dupfd);st->unreadable++;return;}
 for(;;){
  errno=0;
  struct dirent*ent=readdir(d);
  if(!ent){if(errno!=0)st->unreadable++;break;}
  const char*name=ent->d_name;
  if(!strcmp(name,".")||!strcmp(name,".."))continue;
  if(depth==0&&!strcmp(name,".btrfs-director"))continue;
  if(st->visited>=(uint64_t)max_entries||st->scanned>=max_entries){st->truncated=true;break;}
  st->visited++;
  char rel[PATH_MAX];
  if(snprintf(rel,sizeof rel,"%s%s%s",prefix,*prefix?"/":"",name)>=(int)sizeof rel){st->unreadable++;continue;}
  struct stat lst;
  if(fstatat(dirfd,name,&lst,AT_SYMLINK_NOFOLLOW|AT_NO_AUTOMOUNT)<0){st->unreadable++;continue;}
  if(!S_ISREG(lst.st_mode)&&!S_ISDIR(lst.st_mode))continue;
  if(S_ISDIR(lst.st_mode)&&(lst.st_dev!=root_dev||lst.st_ino==256)){st->skipped_nested++;continue;}
  struct open_how how={.flags=(uint64_t)(O_RDONLY|O_CLOEXEC|O_NOFOLLOW|(S_ISDIR(lst.st_mode)?O_DIRECTORY:O_NONBLOCK)),.resolve=RESOLVE_BENEATH|RESOLVE_NO_SYMLINKS|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_XDEV};
  int cfd=(int)syscall(SYS_openat2,dirfd,name,&how,sizeof how);
  if(cfd<0){st->unreadable++;continue;}
  struct stat cst;
  if(fstat(cfd,&cst)<0){close(cfd);st->unreadable++;continue;}
  if(cst.st_dev!=root_dev||(S_ISDIR(cst.st_mode)&&cst.st_ino==256)){close(cfd);st->skipped_nested++;continue;}
  if(!S_ISREG(cst.st_mode)&&!S_ISDIR(cst.st_mode)){close(cfd);continue;}
  int flags=0;
  if(st->measure&&S_ISREG(cst.st_mode))btrd_measure_file(cfd,st);
  if(ioctl(cfd,FS_IOC_GETFLAGS,&flags)<0){st->unreadable++;}
  else{
   st->scanned++;
   if(flags&FS_NOCOW_FL){
    if(S_ISDIR(cst.st_mode))st->nocow_dirs++;else st->nocow_files++;
    if(st->sample_count<20){char*copy=strdup(rel);if(copy)st->samples[st->sample_count++]=copy;}
   }
  }
  if(S_ISDIR(cst.st_mode)){
   if(depth>=max_depth){if(btrd_dir_has_child(cfd,st))st->truncated=true;}
   else btrd_nocow_walk(cfd,rel,root_dev,depth+1,max_depth,max_entries,st);
  }
  close(cfd);
 }
 closedir(d);
}
static void btrd_nocow_probe(Root*r,int payload){
 uint64_t me=uintfield(payload,"max_entries",1000,2000);
 uint64_t md=uintfield(payload,"max_depth",8,16);
 if(me<1)fail("INVALID_INPUT","max_entries must be between 1 and 2000");
 struct stat rst;
 if(fstat(r->fd,&rst)<0)syserr("IDENTITY_CHANGED");
 int rflags=0;
 if(ioctl(r->fd,FS_IOC_GETFLAGS,&rflags)<0)syserr(errno==EOPNOTSUPP||errno==ENOTTY?"CAPABILITY_UNAVAILABLE":"PROPERTY_UNAVAILABLE");
 NocowState st={0};
 st.measure=field(payload,"extents")>=0&&istrue(field(payload,"extents"));
 btrd_nocow_walk(r->fd,"",rst.st_dev,0,(int)md,(int)me,&st);
 printf("{\"root_nocow\":%s,\"scanned_entries\":%d,\"nocow_files\":%d,\"nocow_dirs\":%d,\"skipped_nested\":%d,\"unreadable_entries\":%d,\"truncated\":%s,\"max_entries\":%llu,\"max_depth\":%llu,\"sample_tokens\":[",
  (rflags&FS_NOCOW_FL)?"true":"false",st.scanned,st.nocow_files,st.nocow_dirs,st.skipped_nested,st.unreadable,st.truncated?"true":"false",(unsigned long long)me,(unsigned long long)md);
 for(int i=0;i<st.sample_count;i++){if(i)putchar(',');encode((const unsigned char*)st.samples[i],strlen(st.samples[i]),false);free(st.samples[i]);}
 printf("]");
 if(st.measure)printf(",\"files\":%d,\"data_bytes\":\"%llu\",\"compressed_bytes\":\"%llu\",\"shared_bytes\":\"%llu\"",st.measured_files,(unsigned long long)st.data_bytes,(unsigned long long)st.encoded_bytes,(unsigned long long)st.shared_bytes);
 putchar('}');
}
static void btrd_compression(Root*r,int payload){
 char value[32]={0};
 if(!strcmp(operation,"compression-set")){
  getstr(payload,"value",value,sizeof value);
  if(strcmp(value,"")&&strcmp(value,"none")&&strcmp(value,"no")&&strcmp(value,"lzo")&&strcmp(value,"zlib")&&strcmp(value,"zstd"))fail("INVALID_INPUT","Compression property accepts an algorithm, not a level");
  struct btrfs_ioctl_fs_info_args fs;struct btrfs_ioctl_get_subvol_info_args sv;info(r->fd,&fs,&sv);
  if(sv.flags&BTRFS_ROOT_SUBVOL_RDONLY)fail("READONLY_OBJECT","Cannot edit compression on a read-only subvolume");
  if(!strcmp(value,"no"))strcpy(value,"none");
  int rc=*value?fsetxattr(r->fd,"btrfs.compression",value,strlen(value),0):fremovexattr(r->fd,"btrfs.compression");
  if(rc<0&&(!*value&&errno==ENODATA))rc=0;
  if(rc<0)syserr(errno==EOPNOTSUPP?"CAPABILITY_UNAVAILABLE":"PROPERTY_FAILED");
 }
 char actual[32]={0};ssize_t n=fgetxattr(r->fd,"btrfs.compression",actual,sizeof actual-1);
 if(n<0&&errno==ENODATA)n=0;else if(n<0)syserr("PROPERTY_UNAVAILABLE");
 if(n>=(ssize_t)sizeof actual-1)fail("PROPERTY_UNAVAILABLE","Unsupported compression property value");
 actual[n]=0;
 if(!strcmp(actual,"no"))strcpy(actual,"none");
 if(strcmp(actual,"")&&strcmp(actual,"none")&&strcmp(actual,"lzo")&&strcmp(actual,"zlib")&&strcmp(actual,"zstd"))fail("PROPERTY_UNAVAILABLE","Unknown compression algorithm");
 if(!strcmp(operation,"compression-set")&&strcmp(actual,value))fail("READBACK_UNVERIFIED","Compression property did not match");
 /* chattr +C and +m decide over the property and the mount option; new files inherit them. */
 int flags=0;
 if(ioctl(r->fd,FS_IOC_GETFLAGS,&flags)<0)syserr("PROPERTY_UNAVAILABLE");
 printf("{\"compression\":");jsonstr(actual);printf(",\"nocow\":%s,\"nocompress\":%s,\"verified\":true,\"rewrites_extents\":false}",(flags&FS_NOCOW_FL)?"true":"false",(flags&FS_NOCOMP_FL)?"true":"false");
}
static void btrd_rename(Root*r,int payload){
 char parent_alias[128],old_name[256],new_name[256];getstr(payload,"parent_alias",parent_alias,sizeof parent_alias);if(field(payload,"old_name_token")>=0){if(field(payload,"old_name")>=0)fail("INVALID_INPUT","Choose one existing-name encoding");decode(field(payload,"old_name_token"),old_name,sizeof old_name,false);if(!*old_name||strchr(old_name,'/'))fail("INVALID_INPUT","Existing name must be one byte component");}else single_name(payload,"old_name",old_name,sizeof old_name);single_name(payload,"name",new_name,sizeof new_name);Root*parent=findroot(parent_alias);
 if(strcmp(r->fsid,parent->fsid)||r->id==5)fail("CROSS_FILESYSTEM","Rename requires one filesystem and an exact subvolume");
 int current=beneath(parent->fd,old_name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);struct btrfs_ioctl_fs_info_args fs;struct btrfs_ioctl_get_subvol_info_args sv;info(current,&fs,&sv);char u[37],f[37];uuid(fs.fsid,f);uuid(sv.uuid,u);close(current);
 if(strcmp(u,r->uuid)||strcmp(f,r->fsid)||sv.treeid!=r->id)fail("IDENTITY_CHANGED","Rename source no longer matches its reviewed identity");
 if(syscall(SYS_renameat2,parent->fd,old_name,parent->fd,new_name,1)<0)syserr(errno==EEXIST?"NAME_OCCUPIED":"RENAME_FAILED");
 /* Who may write the parent can take the name between the check and the call: verify what moved and
  * put anything else back. Nothing is ever removed. */
 struct open_how how={.flags=O_RDONLY|O_DIRECTORY|O_CLOEXEC,.resolve=RESOLVE_BENEATH|RESOLVE_NO_MAGICLINKS|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV};
 current=(int)syscall(SYS_openat2,parent->fd,new_name,&how,sizeof how);
 bool same=current>=0;
 if(same){info(current,&fs,&sv);uuid(fs.fsid,f);uuid(sv.uuid,u);same=!strcmp(u,r->uuid)&&!strcmp(f,r->fsid)&&sv.treeid==r->id;}
 if(!same){
  if(syscall(SYS_renameat2,parent->fd,new_name,parent->fd,old_name,1)<0)fail("RENAME_NOT_REVERTED","The name was taken over during the rename and could not be put back");
  if(fsync(parent->fd)<0)syserr("STATE_UNAVAILABLE");
  fail("IDENTITY_CHANGED","The name was taken over during the rename; it was put back");
 }
 if(fsync(parent->fd)<0)syserr("STATE_UNAVAILABLE");
 printf("{\"identity\":");identity_json(current,new_name,r->mount_id);printf(",\"verified\":true}");close(current);
}
