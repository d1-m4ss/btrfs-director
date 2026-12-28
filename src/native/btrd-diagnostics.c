/* Read-only Btrfs diagnostic ioctls. GPL-3.0-or-later.
 * Included after run_capture; never accepts a device path or resets counters.
 */
#include <sys/statvfs.h>
#include <sys/utsname.h>
static bool progs_version_ok(const char*text,size_t n){
 const char*prefix="btrfs-progs ";size_t pl=strlen(prefix);if(n<=pl||strncmp(text,prefix,pl))return false;
 size_t i=pl;if(i<n&&text[i]=='v')i++;int groups=0;
 while(groups<3){if(i>=n||!isdigit((unsigned char)text[i]))return false;while(i<n&&isdigit((unsigned char)text[i]))i++;groups++;if(groups<3&&i<n&&text[i]=='.'){i++;continue;}break;}
 if(i<n&&text[i]=='+')i++;
 return i==n&&groups>=2;
}
static void btrd_platform_json(void){
 struct utsname u;
 char kernel[256]="";
 if(uname(&u)==0&&u.release[0]){
  size_t n=strlen(u.release);if(n>=sizeof kernel)n=sizeof kernel-1;bool ok=true;
  for(size_t i=0;i<n;i++){unsigned char c=(unsigned char)u.release[i];if(!(isalnum(c)||c=='.'||c=='_'||c=='+'||c=='-')){ok=false;break;}}
  if(ok){memcpy(kernel,u.release,n);kernel[n]=0;}
 }
 char version[160]="";
 char*out=NULL;size_t length=0;
 char*argv[]={"/tools/btrfs-real","--version",NULL};
 if(run_capture(argv,&out,&length)==0&&out){
  char*end=memchr(out,'\n',length);size_t n=end?(size_t)(end-out):strlen(out);
  while(n&&(out[n-1]=='\r'||out[n-1]==' '))n--;
  if(n>0&&n<sizeof version&&progs_version_ok(out,n)){memcpy(version,out,n);version[n]=0;}
 }
 free(out);
 printf("\"platform\":{\"kernel\":");
 if(kernel[0])jsonstr(kernel);else printf("null");
 printf(",\"btrfs_progs\":");
 if(version[0])jsonstr(version);else printf("null");
 printf(",\"known\":%s}",(kernel[0]&&version[0])?"true":"false");
}
static void btrd_spaces_json(int fd){
 struct btrfs_ioctl_space_args first={0};
 if(ioctl(fd,BTRFS_IOC_SPACE_INFO,&first)<0||first.total_spaces>128)fail("DIAGNOSTICS_UNAVAILABLE","Space information is incomplete");
 size_t bytes=sizeof(struct btrfs_ioctl_space_args)+(size_t)first.total_spaces*sizeof(struct btrfs_ioctl_space_info);
 struct btrfs_ioctl_space_args *space=calloc(1,bytes);
 if(!space)syserr("NATIVE_FAILED");
 space->space_slots=first.total_spaces;
 if(ioctl(fd,BTRFS_IOC_SPACE_INFO,space)<0||space->total_spaces>space->space_slots)fail("DIAGNOSTICS_UNAVAILABLE","Space information changed while reading");
 printf("\"spaces\":[");
 for(uint64_t i=0;i<space->total_spaces;i++){
  if(i)putchar(',');
  printf("{\"flags\":\"%llu\",\"total_bytes\":\"%llu\",\"used_bytes\":\"%llu\"}",(unsigned long long)space->spaces[i].flags,(unsigned long long)space->spaces[i].total_bytes,(unsigned long long)space->spaces[i].used_bytes);
 }
 free(space);putchar(']');
}
/* False when a device or its counters could not be read. */
static bool btrd_devices_json(int fd,const struct btrfs_ioctl_fs_info_args*fs){
 bool complete=true;
 printf("\"devices\":[");
 bool comma=false;uint64_t found=0;
 if(fs->max_id>4096)complete=false;
 for(uint64_t id=1;id<=fs->max_id&&id<=4096;id++){
  struct btrfs_ioctl_dev_info_args dev={0};dev.devid=id;
  if(ioctl(fd,BTRFS_IOC_DEV_INFO,&dev)<0){if(errno!=ENODEV&&errno!=ENOENT)complete=false;continue;}
  found++;if(comma)putchar(',');comma=true;char u[37];uuid(dev.uuid,u);
  printf("{\"devid\":\"%llu\",\"uuid\":",(unsigned long long)dev.devid);jsonstr(u);
  printf(",\"path_token\":");size_t n=strnlen((const char*)dev.path,sizeof dev.path);if(n==sizeof dev.path)fail("DIAGNOSTICS_UNAVAILABLE","Device name limit");encode(dev.path,n,false);
  printf(",\"missing\":%s,\"total_bytes\":\"%llu\",\"used_bytes\":\"%llu\",\"errors\":",n?"false":"true",(unsigned long long)dev.total_bytes,(unsigned long long)dev.bytes_used);
  struct btrfs_ioctl_get_dev_stats stats={0};stats.devid=id;stats.nr_items=BTRFS_DEV_STAT_VALUES_MAX;
  if(ioctl(fd,BTRFS_IOC_GET_DEV_STATS,&stats)<0||stats.nr_items!=BTRFS_DEV_STAT_VALUES_MAX){printf("null");complete=false;}
  else{putchar('[');for(unsigned i=0;i<BTRFS_DEV_STAT_VALUES_MAX;i++){if(i)putchar(',');printf("\"%llu\"",(unsigned long long)stats.values[i]);}putchar(']');}
  putchar('}');
 }
 if(found+1==fs->num_devices&&replace_target_present(fd))found++;
 if(found!=fs->num_devices)complete=false;
 putchar(']');
 return complete;
}
static void btrd_diagnostics(Root *r,int payload){
 (void)payload;
 struct btrfs_ioctl_fs_info_args fs={0};
 if(ioctl(r->fd,BTRFS_IOC_FS_INFO,&fs)<0)syserr("DIAGNOSTICS_UNAVAILABLE");
 struct statvfs vfs;
 if(fstatvfs(r->fd,&vfs)<0)syserr("DIAGNOSTICS_UNAVAILABLE");
 bool complete=true;
 printf("{\"schema\":1,\"fsid\":");jsonstr(r->fsid);
 printf(",\"readonly\":%s,\"expected_devices\":\"%llu\",",(vfs.f_flag&ST_RDONLY)?"true":"false",(unsigned long long)fs.num_devices);
 btrd_platform_json();
 putchar(',');
 btrd_space_usage_json(r->alias);
 putchar(',');
 btrd_spaces_json(r->fd);
 putchar(',');
 if(!btrd_devices_json(r->fd,&fs))complete=false;
 printf(",\"maintenance\":{\"balance\":");
 struct btrfs_ioctl_balance_args balance={0};int br=ioctl(r->fd,BTRFS_IOC_BALANCE_PROGRESS,&balance);
 if(br==0){
  bool running=(balance.state&BTRFS_BALANCE_STATE_RUNNING)!=0;
  bool paused=!running;
  bool pause_requested=(balance.state&BTRFS_BALANCE_STATE_PAUSE_REQ)!=0;
  bool cancel_requested=(balance.state&BTRFS_BALANCE_STATE_CANCEL_REQ)!=0;
  printf("{\"known\":true,\"active\":true,\"state\":\"%llu\",\"running\":%s,\"paused\":%s,\"pause_requested\":%s,\"cancel_requested\":%s,\"expected\":\"%llu\",\"considered\":\"%llu\",\"completed\":\"%llu\"}",
   (unsigned long long)balance.state,
   running?"true":"false",
   paused?"true":"false",
   pause_requested?"true":"false",
   cancel_requested?"true":"false",
   (unsigned long long)balance.stat.expected,
   (unsigned long long)balance.stat.considered,
   (unsigned long long)balance.stat.completed);
 }
 else if(errno==ENOTCONN)printf("{\"known\":true,\"active\":false,\"running\":false,\"paused\":false,\"pause_requested\":false,\"cancel_requested\":false,\"expected\":\"0\",\"considered\":\"0\",\"completed\":\"0\"}");
 else{printf("{\"known\":false,\"active\":null}");complete=false;}
 printf(",\"scrub\":");bool scrub_active=false;
 if(scrub_kernel_active_try(r,&scrub_active)==SCRUB_PROBE_OK)printf("{\"known\":true,\"active\":%s}",scrub_active?"true":"false");
 else{printf("{\"known\":false,\"active\":null}");complete=false;}
 printf(",\"replace\":");struct btrfs_ioctl_dev_replace_args replace={0};replace.cmd=BTRFS_IOCTL_DEV_REPLACE_CMD_STATUS;
 if(ioctl(r->fd,BTRFS_IOC_DEV_REPLACE,&replace)==0&&replace.result==0){bool active=replace.status.replace_state==BTRFS_IOCTL_DEV_REPLACE_STATE_STARTED||replace.status.replace_state==BTRFS_IOCTL_DEV_REPLACE_STATE_SUSPENDED;printf("{\"known\":true,\"active\":%s,\"state\":\"%llu\"}",active?"true":"false",(unsigned long long)replace.status.replace_state);}
 else{printf("{\"known\":false,\"active\":null}");complete=false;}
 printf("},\"complete\":%s,\"counters_reset\":false}",complete?"true":"false");
}
/* R-03: health and space for the minute pass, which must leave sleeping disks alone. Only the mount root is opened and the
 * kernel is asked for what it holds in memory: no GET_SUBVOL_INFO (it searches the root tree), no balance or replace
 * status and no btrfs tools. Read only, so no namespace is built. */
static void btrd_health(int request){
 int list=field(field(request,"expected_scope"),"roots");
 if(list<0||tokens[list].type!='['||tokens[list].next<=list+1)fail("INVALID_SCOPE","Expected roots");
 char path[PATH_MAX],want[37],got[37];
 decode(field(list+1,"path_token"),path,sizeof path,true);
 getstr(list+1,"fsid",want,sizeof want);
 if(!strncmp(path,"/mnt/user/",10)||!strcmp(path,"/mnt/user")||!strncmp(path,"/mnt/user0",10))fail("PATH_OUTSIDE_ROOT","User shares are not native roots");
 alarm(30);
 int fd=absolute_open(path);
 struct statfs kind;
 if(fstatfs(fd,&kind)<0||kind.f_type!=BTRFS_SUPER_MAGIC)fail("NOT_BTRFS","Native root is not Btrfs");
 struct btrfs_ioctl_fs_info_args fs={0};
 if(ioctl(fd,BTRFS_IOC_FS_INFO,&fs)<0)syserr("DIAGNOSTICS_UNAVAILABLE");
 uuid(fs.fsid,got);
 if(strcmp(want,got))fail("IDENTITY_CHANGED","Pinned filesystem identity changed");
 struct statvfs vfs;
 if(fstatvfs(fd,&vfs)<0)syserr("DIAGNOSTICS_UNAVAILABLE");
 /* Buffered, so that a failure halfway leaves only its error envelope. */
 response=open_memstream(&response_buf,&response_length);
 if(!response)syserr("NATIVE_FAILED");
 printf("{\"schema\":1,\"ok\":true,\"operation\":\"diagnostics\",\"data\":{\"schema\":1,\"fsid\":");jsonstr(got);
 printf(",\"readonly\":%s,\"expected_devices\":\"%llu\",",(vfs.f_flag&ST_RDONLY)?"true":"false",(unsigned long long)fs.num_devices);
 btrd_spaces_json(fd);
 putchar(',');
 bool complete=btrd_devices_json(fd,&fs);
 /* SCRUB_PROGRESS answers from memory too; the schedules ask it each minute while a run waits. */
 Root mount={0};mount.fd=fd;bool scrubbing=false;
 if(scrub_kernel_active_try(&mount,&scrubbing)==SCRUB_PROBE_OK)printf(",\"scrub\":{\"known\":true,\"active\":%s}",scrubbing?"true":"false");
 else printf(",\"scrub\":{\"known\":false,\"active\":null}");
 printf(",\"complete\":%s}}\n",complete?"true":"false");
 close(fd);
 fclose(response);
 response=stdout;
 if(fwrite(response_buf,1,response_length,stdout)!=response_length||fflush(stdout))exit(1);
 free(response_buf);
}
