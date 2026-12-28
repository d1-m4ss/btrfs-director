/* Scrub exposes only a private per-filesystem statistics directory. */
static int scrub_private(int parent,const char*name,bool create){
  if(create&&mkdirat(parent,name,0700)<0&&errno!=EEXIST)syserr("STATE_UNAVAILABLE");
  struct stat presence;
  if(!create&&fstatat(parent,name,&presence,AT_SYMLINK_NOFOLLOW)<0&&errno==ENOENT)fail("SCRUB_STATE_MISSING","No recorded Director scrub statistics");
  int fd=beneath(parent,name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  struct stat st;
  if(fstat(fd,&st)<0||st.st_uid!=0||(st.st_mode&0777)!=0700)fail("STATE_NAMESPACE_FOREIGN","Scrub state directory is not private");
  if(fsync(parent)<0)syserr("STATE_UNAVAILABLE");
  return fd;
}
/* Refuse an already active kernel scrub before replacing any ownership marker.
 * SCRUB_PROGRESS returns ENOTCONN when this existing device has no active scrub.
 */
/* 0 on success; otherwise what failed, with errno kept for SCRUB_PROBE_IOCTL. */
enum { SCRUB_PROBE_OK, SCRUB_PROBE_DEVICES, SCRUB_PROBE_IOCTL, SCRUB_PROBE_INCOMPLETE };
#define SCRUB_DEVICES 128
typedef struct { uint64_t id[SCRUB_DEVICES]; int count; } ScrubDevices;
static void scrub_device_add(ScrubDevices*set,uint64_t id){
  for(int i=0;i<set->count;i++)if(set->id[i]==id)return;
  if(set->count<SCRUB_DEVICES)set->id[set->count++]=id;
}
static bool scrub_device_has(const ScrubDevices*set,uint64_t id){
  for(int i=0;i<set->count;i++)if(set->id[i]==id)return true;
  return false;
}
/* While a replace runs, FS_INFO counts its new disk too. That one has number 0 and no scrub of its own. */
static bool replace_target_present(int fd){
  struct btrfs_ioctl_dev_info_args dev={0};
  return ioctl(fd,BTRFS_IOC_DEV_INFO,&dev)==0;
}
static int scrub_kernel_devices(Root *source,bool *active_out,ScrubDevices*devices){
  struct btrfs_ioctl_fs_info_args fs={0};
  if(ioctl(source->fd,BTRFS_IOC_FS_INFO,&fs)<0||fs.max_id>4096)return SCRUB_PROBE_DEVICES;
  uint64_t found=0;bool active=false;
  for(uint64_t id=1;id<=fs.max_id;id++){
    struct btrfs_ioctl_dev_info_args dev={0};dev.devid=id;
    if(ioctl(source->fd,BTRFS_IOC_DEV_INFO,&dev)<0){if(errno==ENODEV||errno==ENOENT)continue;return SCRUB_PROBE_IOCTL;}
    found++;struct btrfs_ioctl_scrub_args progress={0};progress.devid=id;
    if(ioctl(source->fd,BTRFS_IOC_SCRUB_PROGRESS,&progress)==0){
      active=true;
      if(devices)scrub_device_add(devices,id);
    }
    else if(errno!=ENOTCONN)return SCRUB_PROBE_IOCTL;
  }
  if(found+1==fs.num_devices&&replace_target_present(source->fd))found++;
  if(found!=fs.num_devices)return SCRUB_PROBE_INCOMPLETE;
  *active_out=active;
  return SCRUB_PROBE_OK;
}
static int scrub_kernel_active_try(Root *source,bool *active_out){return scrub_kernel_devices(source,active_out,NULL);}
static void scrub_probe_failed(int failed){
  if(failed==SCRUB_PROBE_IOCTL)syserr("SCRUB_STATE_UNKNOWN");
  if(failed==SCRUB_PROBE_DEVICES)fail("SCRUB_STATE_UNKNOWN","Cannot enumerate scrub devices");
  if(failed==SCRUB_PROBE_INCOMPLETE)fail("SCRUB_STATE_UNKNOWN","Scrub device inventory is incomplete");
}
static bool scrub_kernel_active(Root *source){
  bool active=false;
  scrub_probe_failed(scrub_kernel_active_try(source,&active));
  return active;
}
static void scrub_require_idle(Root *source){if(scrub_kernel_active(source))fail("MAINTENANCE_BUSY","A kernel scrub already owns this filesystem");}
/* .director-live is locked by the helper that starts or resumes a scrub and, through the inherited descriptor, by its
 * btrfs: the lock is held exactly as long as that scrub can run, also when the worker or the helper was killed. */
static int scrub_live_fd=-1;
static bool scrub_director_runs(void){
  if(!flock(scrub_live_fd,LOCK_SH|LOCK_NB)){flock(scrub_live_fd,LOCK_UN);return false;}
  if(errno!=EWOULDBLOCK)syserr("STATE_UNAVAILABLE");
  return true;
}
/* The host /proc, opened before the helper moves into its own PID namespace. */
static int scrub_proc_fd=-1;
static bool scrub_holds_lock(int process,const struct stat*lock){
  int fd=openat(process,"fd",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  DIR*files=fd<0?NULL:fdopendir(fd);
  if(!files){
    if(fd>=0)close(fd);
    return false;
  }
  bool held=false;
  struct dirent*entry;
  struct stat st;
  /* Only a link that names our lock is looked up: stat on any other descriptor hangs on a dead NFS or FUSE server. */
  static const char name[]="/.director-live";
  while(!held&&(entry=readdir(files))){
    if(entry->d_name[0]=='.')continue;
    char link[PATH_MAX];
    ssize_t n=readlinkat(fd,entry->d_name,link,sizeof link);
    if(n<(ssize_t)(sizeof name-1)||n>=(ssize_t)sizeof link||memcmp(link+n-(sizeof name-1),name,sizeof name-1))continue;
    held=!fstatat(fd,entry->d_name,&st,0)&&st.st_dev==lock->st_dev&&st.st_ino==lock->st_ino;
  }
  closedir(files);
  return held;
}
/* The devices a thread of our own btrfs is inside the kernel's scrub for, right now: the argument of
 * BTRFS_IOC_SCRUB starts with the devid. The call of a thread that runs at this moment cannot be read, so a thread
 * seen in it before still counts for its device for as long as it lives and is not seen in another call. */
typedef struct { long tid[SCRUB_DEVICES]; uint64_t devid[SCRUB_DEVICES]; int count; } ScrubThreads;
static int scrub_thread(const ScrubThreads*seen,long tid){
  for(int i=0;i<seen->count;i++)if(seen->tid[i]==tid)return i;
  return -1;
}
static void scrub_own_devices(ScrubDevices*mine,ScrubThreads*seen){
  struct stat lock;
  int fd=openat(scrub_proc_fd,".",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  DIR*processes=fd<0?NULL:fdopendir(fd);
  if(!processes||fstat(scrub_live_fd,&lock))syserr("SCRUB_STATE_UNKNOWN");
  struct dirent*entry,*task;
  while((entry=readdir(processes))){
    if(!isdigit((unsigned char)entry->d_name[0]))continue;
    int process=openat(fd,entry->d_name,O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    if(process<0)continue;
    int list=scrub_holds_lock(process,&lock)?openat(process,"task",O_RDONLY|O_DIRECTORY|O_CLOEXEC):-1;
    DIR*tasks=list<0?NULL:fdopendir(list);
    while(tasks&&(task=readdir(tasks))){
      if(!isdigit((unsigned char)task->d_name[0]))continue;
      char path[300],line[256];
      snprintf(path,sizeof path,"%s/syscall",task->d_name);
      int call=openat(list,path,O_RDONLY|O_CLOEXEC);
      ssize_t n=call<0?-1:read(call,line,sizeof line-1);
      if(call>=0)close(call);
      if(n<=0)continue;
      line[n]=0;
      long tid=strtol(task->d_name,NULL,10);
      int known=scrub_thread(seen,tid);
      if(!strncmp(line,"running",7)){
        if(known>=0)scrub_device_add(mine,seen->devid[known]);
        continue;
      }
      long number;
      unsigned long descriptor,command,argument;
      if(sscanf(line,"%ld %lx %lx %lx",&number,&descriptor,&command,&argument)!=4||number!=SYS_ioctl||(uint32_t)command!=(uint32_t)BTRFS_IOC_SCRUB){
        if(known>=0)seen->tid[known]=0;
        continue;
      }
      snprintf(path,sizeof path,"%s/mem",task->d_name);
      int memory=openat(list,path,O_RDONLY|O_CLOEXEC);
      uint64_t devid;
      if(memory>=0&&pread(memory,&devid,sizeof devid,(off_t)argument)==(ssize_t)sizeof devid){
        scrub_device_add(mine,devid);
        if(known<0&&seen->count<SCRUB_DEVICES)known=seen->count++;
        if(known>=0){
          seen->tid[known]=tid;
          seen->devid[known]=devid;
        }
      }
      if(memory>=0)close(memory);
    }
    if(tasks)closedir(tasks);
    else if(list>=0)close(list);
    close(process);
  }
  closedir(processes);
}
static bool scrub_replace_runs(Root *source){
  struct btrfs_ioctl_dev_replace_args args={0};
  args.cmd=BTRFS_IOCTL_DEV_REPLACE_CMD_STATUS;
  if(ioctl(source->fd,BTRFS_IOC_DEV_REPLACE,&args)<0)syserr("SCRUB_STATE_UNKNOWN");
  return args.status.replace_state==BTRFS_IOCTL_DEV_REPLACE_STATE_STARTED;
}
/*
 * The kernel has one scrub per device and one cancel for the whole filesystem: every scrub and a running replace end
 * with it, and no signal stops a scrub before Linux 6.19. So it is asked only while every active device is one our own
 * btrfs is scrubbing and no replace runs. What remains: a foreign start or replace in the milliseconds between this
 * look and the ioctl.
 */
static void scrub_cancel_owned(Root *source){
  bool owned=scrub_director_runs(),cancelled=false,replace=false;
  ScrubDevices foreign={.count=0};
  ScrubThreads seen={.count=0};
  /* Asked again while our btrfs lives: it may not have reached the kernel yet. */
  for(int i=0,doubts=0;owned&&i<200&&scrub_director_runs();i++){
    ScrubDevices active={.count=0},mine={.count=0};
    bool any=false;
    /* The kernel first: ours ending in between then reads as foreign and is looked at again, never the other way round. */
    scrub_probe_failed(scrub_kernel_devices(source,&any,&active));
    scrub_own_devices(&mine,&seen);
    replace=scrub_replace_runs(source);
    foreign.count=0;
    for(int d=0;d<active.count;d++)if(!scrub_device_has(&mine,active.id[d]))scrub_device_add(&foreign,active.id[d]);
    if(replace||foreign.count){
      if(++doubts>=30)break;/* 3 s: a thread of ours seen running is not a foreign scrub */
    }
    else{
      doubts=0;
      if(any){
        if(!ioctl(source->fd,BTRFS_IOC_SCRUB_CANCEL))cancelled=true;
        else if(errno!=ENOTCONN)syserr("NATIVE_FAILED");
      }
    }
    usleep(100000);
  }
  bool ours=owned&&scrub_director_runs();
  bool active=scrub_kernel_active(source)||ours;
  /* Ours is over, by itself or by the cancel: what still runs is somebody else's. */
  if(active&&!ours&&!cancelled)owned=false;
  if(!active||!ours){
    replace=false;
    foreign.count=0;
  }
  printf("{\"exit\":0,\"owned\":%s,\"cancelled\":%s,\"kernel_active\":%s,\"replace\":%s,\"foreign\":[",owned?"true":"false",cancelled?"true":"false",active?"true":"false",replace?"true":"false");
  for(int d=0;d<foreign.count;d++)printf("%s%llu",d?",":"",(unsigned long long)foreign.id[d]);
  puts("]}");
}
static void scrub_status_output(Root *source,char*const argv[]){
  char*out;size_t length;int code=run_capture(argv,&out,&length);bool active=scrub_kernel_active(source);
  /* The kernel copies for a replace with the same scrub, so an active one may be just that. */
  printf("{\"exit\":%d,\"kernel_active\":%s,\"replace\":%s,\"director_process\":%s,\"output_base64\":",code,active?"true":"false",active&&scrub_replace_runs(source)?"true":"false",scrub_director_runs()?"true":"false");encode((unsigned char*)out,length,true);puts("}");free(out);
}
static void scrub_prepare(int payload){
  char alias[128],state_alias[128];
  getstr(payload,"alias",alias,sizeof alias);
  getstr(payload,"state_alias",state_alias,sizeof state_alias);
  if(nroots!=2||!strcmp(alias,state_alias))fail("INVALID_SCOPE","Scrub requires filesystem and protected state roots");
  Root*source=findroot(alias);
  Root*state=findroot(state_alias);
  if(state->state!=2||source->state)fail("STATE_SCOPE_REQUIRED","Scrub statistics stay in the runtime state folder");
  bool create=!strcmp(operation,"scrub-start");
  int fd;
  char content[128];
  struct stat st;
  ssize_t n;
  int parent=scrub_private(state->fd,"scrub",create),directory=scrub_private(parent,source->fsid,create);
  close(parent);
  if(!strcmp(operation,"scrub-cancel")){
    scrub_proc_fd=open("/proc",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    if(scrub_proc_fd<0)syserr("SCRUB_STATE_UNKNOWN");
  }
  /* No O_CLOEXEC: btrfs keeps the lock. */
  scrub_live_fd=openat(directory,".director-live",O_RDWR|O_CREAT|O_NOFOLLOW,0600);
  if(scrub_live_fd<0||fstat(scrub_live_fd,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0777)!=0600||st.st_nlink!=1)fail("STATE_NAMESPACE_FOREIGN","Scrub process lock is unsafe");
  if(!strcmp(operation,"scrub-start")||!strcmp(operation,"scrub-resume")){
    /* Taken before the marker is rewritten, which keeps naming the owner while an earlier scrub runs.
     * A status probe holds the lock for a moment only. */
    for(int i=0;flock(scrub_live_fd,LOCK_EX|LOCK_NB);i++){
      if(errno!=EWOULDBLOCK||i>=100)fail("MAINTENANCE_BUSY","An earlier scrub of this filesystem is still ending");
      usleep(10000);
    }
  }
  if(strcmp(operation,"scrub-status")){
    char job[97];
    getstr(payload,!strcmp(operation,"scrub-start")?"job_id":"owner_job_id",job,sizeof job);
    if(!ascii_id(job))fail("PROCESS_OWNERSHIP_UNPROVEN","Invalid scrub ownership marker");
    if(!strcmp(operation,"scrub-start")){
      scrub_require_idle(source);
      fd=openat(directory,".director-job",O_WRONLY|O_CREAT|O_NOFOLLOW|O_CLOEXEC,0600);
      if(fd<0||fstat(fd,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0777)!=0600||st.st_nlink!=1)fail("STATE_NAMESPACE_FOREIGN","Scrub owner marker is unsafe");
      if(ftruncate(fd,0)<0)syserr("STATE_UNAVAILABLE");
      if(write(fd,job,strlen(job))!=(ssize_t)strlen(job)||fsync(fd)<0||fsync(directory)<0)syserr("STATE_UNAVAILABLE");
      close(fd);
    }
    else{
      if(!strcmp(operation,"scrub-resume"))scrub_require_idle(source);
      fd=openat(directory,".director-job",O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
      n=fd<0?-1:read(fd,content,sizeof content);
      if(fd<0||fstat(fd,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=0||(st.st_mode&0777)!=0600||st.st_nlink!=1||n!=(ssize_t)strlen(job)||memcmp(content,job,strlen(job)))fail("PROCESS_OWNERSHIP_UNPROVEN","Scrub was not started by the recorded Director job");
      close(fd);
    }
  }
  scrub_mount_fd=(int)syscall(SYS_open_tree,directory,"",OPEN_TREE_CLONE|OPEN_TREE_CLOEXEC|AT_EMPTY_PATH);
  if(scrub_mount_fd<0)syserr("CAPABILITY_UNAVAILABLE");
  struct mount_attr attr={
    .propagation=MS_PRIVATE
  }
  ;
  if(syscall(SYS_mount_setattr,scrub_mount_fd,"",AT_EMPTY_PATH,&attr,sizeof attr)<0)syserr("CAPABILITY_UNAVAILABLE");
  close(directory);
  int remove=(int)(state-roots);
  close(state->fd);
  close(state->mount_fd);
  for(int i=remove;i<nroots-1;i++)roots[i]=roots[i+1];
  nroots--;
}
static void scrub_install(void){
  if(scrub_mount_fd<0)return;
  char target[PATH_MAX];
  snprintf(target,sizeof target,"%s/var/lib/btrfs",jail);
  mkdirs(target);
  if(syscall(SYS_move_mount,scrub_mount_fd,"",AT_FDCWD,target,MOVE_MOUNT_F_EMPTY_PATH)<0)syserr("CAPABILITY_UNAVAILABLE");
  close(scrub_mount_fd);
  scrub_mount_fd=-1;
}
