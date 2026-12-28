/*
 * Reviewed device operations. Stock btrfs-progs runs on the pinned filesystem root; -f and discard are never passed,
 * so btrfs itself keeps refusing a target that already holds a filesystem.
 */
#include <sys/sysmacros.h>
#ifndef BLKGETSIZE64
#define BLKGETSIZE64 _IOR(0x12,114,size_t)
#endif

/*
 * No process may have the target open: a disk handed to a virtual machine that has not written yet, or one that is
 * being precleared, looks blank. A list that cannot be read completely is a refusal.
 */
/* The SCSI generic node of the same disk: what is written through it reaches the disk too. 0 when there is none. */
static dev_t device_generic(dev_t rdev){
  char path[96];
  unsigned int high,low;
  snprintf(path,sizeof path,"/sys/dev/block/%u:%u/device/generic/dev",major(rdev),minor(rdev));
  FILE*file=fopen(path,"re");
  if(!file){
    if(errno!=ENOENT)fail("DEVICE_CHECK_FAILED","The generic node of the disk cannot be read");
    return 0;
  }
  int found=fscanf(file,"%u:%u",&high,&low);
  fclose(file);
  if(found!=2)fail("DEVICE_CHECK_FAILED","The generic node of the disk cannot be read");
  return makedev(high,low);
}
static void device_unused(dev_t rdev){
  dev_t generic=device_generic(rdev);
  DIR*proc=opendir("/proc");
  if(!proc)fail("DEVICE_CHECK_FAILED","The process list cannot be read");
  struct dirent*entry;
  while((errno=0,entry=readdir(proc))){
    if(!isdigit((unsigned char)entry->d_name[0])||atoi(entry->d_name)==getpid())continue;
    char path[300];
    snprintf(path,sizeof path,"/proc/%s/fd",entry->d_name);
    DIR*fds=opendir(path);
    if(!fds){
      if(errno==ENOENT||errno==ESRCH)continue;
      fail("DEVICE_CHECK_FAILED","A process cannot be inspected");
    }
    struct dirent*link;
    while((errno=0,link=readdir(fds))){
      if(link->d_name[0]=='.')continue;
      struct statx st;
      if(syscall(SYS_statx,dirfd(fds),link->d_name,AT_STATX_DONT_SYNC,STATX_TYPE,&st)<0){
        if(errno==ENOENT||errno==ESRCH||errno==ENOTCONN||errno==ESTALE)continue;
        fail("DEVICE_CHECK_FAILED","An open file cannot be inspected");
      }
      dev_t open_rdev=makedev(st.stx_rdev_major,st.stx_rdev_minor);
      if((S_ISBLK(st.stx_mode)&&open_rdev==rdev)||(S_ISCHR(st.stx_mode)&&generic&&open_rdev==generic))fail("DEVICE_BUSY","Another process has the device open");
    }
    if(errno&&errno!=ENOENT&&errno!=ESRCH)fail("DEVICE_CHECK_FAILED","A process cannot be inspected");
    closedir(fds);
  }
  if(errno)fail("DEVICE_CHECK_FAILED","The process list cannot be read completely");
  closedir(proc);
}
static void device_zero(int fd,uint64_t offset,uint64_t length){
  static char data[1<<20];
  while(length){
    ssize_t got=pread(fd,data,length<sizeof data?length:sizeof data,(off_t)offset);
    if(got<0&&errno==EINTR)continue;
    if(got<=0)fail("DEVICE_READ_FAILED","The disk cannot be read, so it cannot be checked. Nothing was written.");
    if(data[0]||memcmp(data,data+1,(size_t)got-1))fail("DEVICE_NOT_BLANK","This disk is not blank. A new disk, or one filled with zeros completely, is needed. Preclear leaves its signature and Clear of Unassigned Devices removes only signatures. Zeroing a disk destroys everything on it.");
    offset+=(uint64_t)got; length-=(uint64_t)got;
  }
}
/*
 * Encrypted volumes and wiped superblocks carry no signature. Read the first and last 16 MiB and 1024 blocks spread
 * evenly between them: every byte must be zero.
 */
static void device_blank(int fd,uint64_t bytes){
  const uint64_t edge=16u<<20,block=4096,samples=1024;
  posix_fadvise(fd,0,0,POSIX_FADV_DONTNEED);
  if(bytes<=2*edge){device_zero(fd,0,bytes);return;}
  device_zero(fd,0,edge);
  uint64_t middle=bytes-2*edge;
  for(uint64_t i=0;i<samples;i++){
    uint64_t at=(edge+middle*i/samples)&~(block-1);
    device_zero(fd,at,bytes-edge-at<block?bytes-edge-at:block);
  }
  device_zero(fd,bytes-edge,edge);
}
/* The stable name and the serial the Review showed must still lead to this block device. */
static void device_identity(int payload,dev_t rdev){
  char want[PATH_MAX],got[256];
  getstr(payload,"by_id",want,sizeof want);
  struct stat st;
  if(*want&&(stat(want,&st)<0||!S_ISBLK(st.st_mode)||st.st_rdev!=rdev))fail("IDENTITY_CHANGED","The stable name leads to another device");
  bool named=*want;
  getstr(payload,"serial",want,sizeof want);
  if(!*want){
    if(!named)fail("INVALID_INPUT","A device without a serial number and a stable name cannot be told apart");
    return;
  }
  char file[96];
  bool page=false;
  snprintf(file,sizeof file,"/sys/dev/block/%u:%u/device/serial",major(rdev),minor(rdev));
  int fd=open(file,O_RDONLY|O_CLOEXEC);
  if(fd<0){
    page=true;
    snprintf(file,sizeof file,"/sys/dev/block/%u:%u/device/vpd_pg80",major(rdev),minor(rdev));
    fd=open(file,O_RDONLY|O_CLOEXEC);
  }
  ssize_t n=fd<0?-1:read(fd,got,sizeof got-1);
  if(fd>=0)close(fd);
  size_t from=0,to=n<0?0:(size_t)n;
  if(page){
    from=4;
    size_t length=to>=4?((size_t)(unsigned char)got[2]<<8|(unsigned char)got[3]):0;
    if(to>from+length)to=from+length;
  }
  while(from<to&&(!got[from]||isspace((unsigned char)got[from])))from++;
  while(to>from&&(!got[to-1]||isspace((unsigned char)got[to-1])))to--;
  if(to<=from||strlen(want)!=to-from||memcmp(want,got+from,to-from))fail("IDENTITY_CHANGED","The serial number of the device differs from the reviewed one");
}
/*
 * The reviewed target must still be the same blank block device and nothing may hold it. The returned read-only
 * descriptor keeps the device name from passing to another disk while btrfs works on it.
 */
static dev_t device_target(int payload,char*path,size_t size){
  getstr(payload,"device",path,size);
  if(strncmp(path,"/dev/",5))fail("INVALID_INPUT","Block device path required");
  int fd=open(path,O_RDONLY|O_EXCL|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK);
  if(fd<0){
    if(errno==EBUSY)fail("DEVICE_BUSY","The device is in use");
    syserr("IDENTITY_CHANGED");
  }
  struct stat st;
  if(fstat(fd,&st)<0||!S_ISBLK(st.st_mode))fail("IDENTITY_CHANGED","Target is not a block device");
  uint64_t bytes=0;
  if(ioctl(fd,BLKGETSIZE64,&bytes)<0)syserr("IDENTITY_CHANGED");
  char want[64],got[64];
  getstr(payload,"rdev",want,sizeof want);
  snprintf(got,sizeof got,"%u:%u",major(st.st_rdev),minor(st.st_rdev));
  if(strcmp(want,got))fail("IDENTITY_CHANGED","Target device changed");
  getstr(payload,"bytes",want,sizeof want);
  snprintf(got,sizeof got,"%llu",(unsigned long long)bytes);
  if(strcmp(want,got))fail("IDENTITY_CHANGED","Target device size changed");
  device_unused(st.st_rdev);
  device_blank(fd,bytes);
  int pin=open(path,O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK);
  struct stat held;
  if(pin<0||fstat(pin,&held)<0||held.st_rdev!=st.st_rdev)fail("IDENTITY_CHANGED","Target device changed");
  close(fd);
  device_identity(payload,st.st_rdev);
  return st.st_rdev;
}
static bool device_number(const char*value){
  if(!*value||strlen(value)>20)return false;
  for(;*value;value++)if(!isdigit((unsigned char)*value))return false;
  return true;
}
static void device_replace_status(const Root*r){
  struct btrfs_ioctl_dev_replace_args args;
  memset(&args,0,sizeof args);
  args.cmd=BTRFS_IOCTL_DEV_REPLACE_CMD_STATUS;
  if(ioctl(r->fd,BTRFS_IOC_DEV_REPLACE,&args)<0)syserr("NATIVE_FAILED");
  if(args.result!=BTRFS_IOCTL_DEV_REPLACE_RESULT_NO_ERROR)fail("NATIVE_FAILED","Replace status is unavailable");
  const char*states[]={"never","running","finished","canceled","suspended"};
  if(args.status.replace_state>4)fail("NATIVE_FAILED","Unknown replace state");
  printf("{\"state\":\"%s\",\"progress_1000\":%llu,\"write_errors\":\"%llu\",\"read_errors\":\"%llu\",\"target\":",
    states[args.status.replace_state],(unsigned long long)args.status.progress_1000,
    (unsigned long long)args.status.num_write_errors,(unsigned long long)args.status.num_uncorrectable_read_errors);
  /* While a replace is active the disk it writes to is listed as devid 0. */
  struct btrfs_ioctl_dev_info_args info;
  memset(&info,0,sizeof info);
  if(!ioctl(r->fd,BTRFS_IOC_DEV_INFO,&info))jsonstr((const char*)info.path);
  else printf("null");
  printf("}");
}
/* Right after the start the kernel names the disk it writes to. Any other than the reviewed one stops the replace. */
static pid_t device_watch(const Root*r,dev_t rdev){
  pid_t pid=fork();
  if(pid<0)syserr("NATIVE_FAILED");
  if(pid)return pid;
  for(int i=0;i<600;i++){
    struct btrfs_ioctl_dev_replace_args status;
    memset(&status,0,sizeof status);
    status.cmd=BTRFS_IOCTL_DEV_REPLACE_CMD_STATUS;
    if(!ioctl(r->fd,BTRFS_IOC_DEV_REPLACE,&status)&&status.status.replace_state==BTRFS_IOCTL_DEV_REPLACE_STATE_STARTED){
      struct btrfs_ioctl_dev_info_args info;
      memset(&info,0,sizeof info);
      struct stat st;
      /* devid 0 is the target while a replace runs. */
      if(!ioctl(r->fd,BTRFS_IOC_DEV_INFO,&info)){
        if(!stat((const char*)info.path,&st)&&st.st_rdev==rdev)_exit(0);
        status.cmd=BTRFS_IOCTL_DEV_REPLACE_CMD_CANCEL;
        ioctl(r->fd,BTRFS_IOC_DEV_REPLACE,&status);
        _exit(3);
      }
    }
    usleep(100000);
  }
  _exit(0);
}
static void device_run(const char*op,int payload){
  char alias[128];
  getstr(payload,"alias",alias,sizeof alias);
  Root*r=findroot(alias);
  if(r->state)fail("INVALID_SCOPE","State folder is not an operation object");
  bool query=!strcmp(op,"device-replace-status"),check=!strcmp(op,"device-blank-check");
  dev_t replacement=0;
  char target[PATH_MAX],devid[32],amount[32],spec[72],mount[64];
  const char*const tools[]={"/usr/sbin/btrfs","/usr/bin/btrfs","/sbin/btrfs",NULL};
  char*argv[10];
  int n=0;
  if(check)device_target(payload,target,sizeof target);
  else if(!query){
    argv[n++]=(char*)fixed_tool(tools);
    /* btrfs works through this descriptor, not through a pathname that may move. run_capture closes the originals. */
    int pinned=fcntl(r->fd,F_DUPFD,64);
    if(pinned<0)syserr("NATIVE_FAILED");
    snprintf(mount,sizeof mount,"/proc/self/fd/%d",pinned);
    if(!strcmp(op,"device-add")){
      device_target(payload,target,sizeof target);
      argv[n++]="device"; argv[n++]="add"; argv[n++]="--nodiscard"; argv[n++]=target;
    }
    else if(!strcmp(op,"device-remove")){
      getstr(payload,"devid",devid,sizeof devid);
      if(strcmp(devid,"missing")&&!device_number(devid))fail("INVALID_INPUT","Device id required");
      argv[n++]="device"; argv[n++]="remove"; argv[n++]=devid;
    }
    else if(!strcmp(op,"device-replace")){
      getstr(payload,"devid",devid,sizeof devid);
      if(!device_number(devid))fail("INVALID_INPUT","Device id required");
      replacement=device_target(payload,target,sizeof target);
      argv[n++]="replace"; argv[n++]="start"; argv[n++]="-B"; argv[n++]="--nodiscard"; argv[n++]=devid; argv[n++]=target;
    }
    else if(!strcmp(op,"device-resize")){
      getstr(payload,"devid",devid,sizeof devid);
      getstr(payload,"size",amount,sizeof amount);
      if(!device_number(devid)||(strcmp(amount,"max")&&!device_number(amount)))fail("INVALID_INPUT","Device id and size required");
      snprintf(spec,sizeof spec,"%s:%s",devid,amount);
      argv[n++]="filesystem"; argv[n++]="resize"; argv[n++]=spec;
    }
    else if(!strcmp(op,"device-replace-cancel")){
      argv[n++]="replace"; argv[n++]="cancel";
    }
    else if(!strcmp(op,"device-remove-cancel")){
      argv[n++]="device"; argv[n++]="remove"; argv[n++]="cancel";
    }
    else if(!strcmp(op,"device-resize-cancel")){
      argv[n++]="filesystem"; argv[n++]="resize"; argv[n++]="cancel";
    }
    else fail("OPERATION_FORBIDDEN","Unknown device operation");
    argv[n++]=mount;
    argv[n]=NULL;
  }
  /* Removing, replacing or shrinking moves data and can take weeks on a large HDD. */
  signal(SIGALRM,native_timeout);
  alarm((unsigned)uintfield(payload,"timeout_seconds",query?300:2592000,2592000));
  /* Written only when whole: a failure on the way answers with its error alone. */
  response=open_memstream(&response_buf,&response_length);
  if(!response)syserr("NATIVE_FAILED");
  printf("{\"schema\":1,\"ok\":true,\"operation\":");
  jsonstr(op);
  printf(",\"data\":");
  if(query)device_replace_status(r);
  else if(check)printf("{\"blank\":true}");
  else{
    char*out=NULL;
    size_t length=0;
    pid_t watcher=replacement?device_watch(r,replacement):0;
    int status=run_capture(argv,&out,&length);
    if(length>4000)out[4000]=0;
    int watched=0;
    if(watcher&&!waitpid(watcher,&watched,WNOHANG)){kill(watcher,SIGKILL);waitpid(watcher,&watched,0);}
    if(watcher&&WIFEXITED(watched)&&WEXITSTATUS(watched)==3){
      status=1;
      free(out);
      out=strdup("The target was not the reviewed disk; the replace was cancelled");
      if(!out)syserr("NATIVE_FAILED");
    }
    printf("{\"exit\":%d,\"output\":",status);
    jsonstr(out);
    printf("}");
    free(out);
  }
  printf("}\n");
  fclose(response);
  response=stdout;
  if(fwrite(response_buf,1,response_length,stdout)!=response_length)exit(1);
  free(response_buf);
  fflush(stdout);
}
