/* Recompress or defragment the files of one subvolume with the pinned btrfs tool, in steps of bounded
 * size, so that free space never falls under the reviewed limit. The tool only queues the new data, so
 * watching free space while it runs would see the use too late: each step is allowed only when even
 * an incompressible, snapshot-shared copy of it still fits, and is written out before the next one.
 * Files are opened by the walk and handed to the tool as /proc/self/fd/N, so a name that vanishes or
 * turns into a link or a pipe afterwards cannot stop the run or lead the tool elsewhere.
 * Included into btrd-fs.c after its payload and output helpers. */
#define BTRD_DEFRAG_STEP (256ULL<<20)
/* One call takes many small files; each argument is a short descriptor path, so the list stays small. */
#define BTRD_DEFRAG_FILES 1000
typedef struct {
 int fd;
 dev_t dev;
 uint64_t reserve,bytes,room;
 char flag[16];
 bool stopped,metadata,unknown;
 int code,count,most,high;
 unsigned long long steps;
 unsigned long long nocow,swap,vanished,changed,compressed;
 unsigned want;
 char display[PATH_MAX];
 int fds[BTRD_DEFRAG_FILES];
 char*names[BTRD_DEFRAG_FILES];
 char tail[4096];
 size_t used;
} Defrag;
static uint64_t btrd_defrag_free(int fd){
 struct statvfs v;
 if(fstatvfs(fd,&v)<0)syserr("NATIVE_FAILED");
 return (uint64_t)v.f_bavail*(uint64_t)v.f_frsize;
}
/* A rewrite needs metadata too, and statvfs does not show how much is left of it: either the metadata
 * chunks still have room beside the global reserve, or the devices can take a new one. 1 yes, 0 no,
 * -1 when the filesystem does not say; the step is not run then either. */
static int btrd_defrag_metadata_room(int fd){
 struct btrfs_ioctl_space_args count={0};
 if(ioctl(fd,BTRFS_IOC_SPACE_INFO,&count)<0||count.total_spaces>128)return -1;
 struct btrfs_ioctl_space_args*spaces=calloc(1,sizeof*spaces+(size_t)count.total_spaces*sizeof spaces->spaces[0]);
 if(!spaces)syserr("NATIVE_FAILED");
 spaces->space_slots=count.total_spaces;
 if(ioctl(fd,BTRFS_IOC_SPACE_INFO,spaces)<0){free(spaces);return -1;}
 uint64_t room=0,reserved=0,profile=0;
 for(uint64_t i=0;i<spaces->total_spaces&&i<spaces->space_slots;i++){
  const struct btrfs_ioctl_space_info*s=&spaces->spaces[i];
  if(s->flags&BTRFS_SPACE_INFO_GLOBAL_RSV)reserved+=s->total_bytes;
  else if(s->flags&BTRFS_BLOCK_GROUP_METADATA){
   room+=s->total_bytes>s->used_bytes?s->total_bytes-s->used_bytes:0;
   profile=s->flags;
  }
 }
 free(spaces);
 if(room>=reserved+(32ULL<<20))return 1;
 /* Devices a new metadata chunk needs, and the space it takes on each. */
 unsigned need=profile&BTRFS_BLOCK_GROUP_RAID1C4?4:profile&(BTRFS_BLOCK_GROUP_RAID1C3|BTRFS_BLOCK_GROUP_RAID6)?3:profile&(BTRFS_BLOCK_GROUP_RAID1|BTRFS_BLOCK_GROUP_RAID10|BTRFS_BLOCK_GROUP_RAID5)?2:1;
 uint64_t each=(profile&BTRFS_BLOCK_GROUP_DUP)?128ULL<<20:64ULL<<20;
 struct btrfs_ioctl_fs_info_args fs={0};
 if(ioctl(fd,BTRFS_IOC_FS_INFO,&fs)<0)return -1;
 unsigned able=0;
 for(uint64_t id=1;id<=fs.max_id&&id<=4096;id++){
  struct btrfs_ioctl_dev_info_args dev={0};
  dev.devid=id;
  /* A number without a device is a gap; any other failure leaves the answer unknown. */
  if(ioctl(fd,BTRFS_IOC_DEV_INFO,&dev)<0){if(errno!=ENODEV&&errno!=ENOENT)return -1;continue;}
  /* A missing device has no path and takes no new chunk. */
  if(dev.path[0]&&dev.total_bytes>=dev.bytes_used&&dev.total_bytes-dev.bytes_used>=each)able++;
 }
 return able>=need?1:0;
}
/* What the extent records say about [from,from+length) of a file; no data is read. STORED: at least
 * half of its data bytes are in extents of the chosen algorithm, so the rest is what the kernel could
 * not compress or a small addition. EMPTY: only holes and preallocated space, nothing to rewrite. */
enum{BTRD_DEFRAG_REWRITE,BTRD_DEFRAG_STORED,BTRD_DEFRAG_EMPTY};
static int btrd_defrag_part(int fd,uint64_t inode,unsigned want,uint64_t from,uint64_t length){
 static struct btrfs_ioctl_search_args args;
 memset(&args.key,0,sizeof args.key);
 args.key.min_objectid=args.key.max_objectid=inode;
 args.key.min_type=args.key.max_type=BTRFS_EXTENT_DATA_KEY;
 /* No extent is longer than a step: one that reaches into the range starts no further back. */
 args.key.min_offset=from>BTRD_DEFRAG_STEP?from-BTRD_DEFRAG_STEP:0;
 args.key.max_offset=from+length-1;
 args.key.max_transid=UINT64_MAX;
 uint64_t data=0,stored=0;
 for(;;){
  args.key.nr_items=4096;
  if(ioctl(fd,BTRFS_IOC_TREE_SEARCH,&args)<0)return BTRD_DEFRAG_REWRITE;
  if(!args.key.nr_items)break;
  size_t at=0;
  uint64_t last=0;
  for(uint32_t i=0;i<args.key.nr_items;i++){
   struct btrfs_ioctl_search_header header;
   memcpy(&header,args.buf+at,sizeof header);
   const unsigned char*item=(const unsigned char*)args.buf+at+sizeof header;
   at+=sizeof header+header.len;
   last=header.offset;
   if(header.len<offsetof(struct btrfs_file_extent_item,disk_bytenr))return BTRD_DEFRAG_REWRITE;
   unsigned type=item[offsetof(struct btrfs_file_extent_item,type)];
   uint64_t bytes;
   if(type==BTRFS_FILE_EXTENT_INLINE)memcpy(&bytes,item+offsetof(struct btrfs_file_extent_item,ram_bytes),sizeof bytes);
   else{
    uint64_t place;
    if(header.len<offsetof(struct btrfs_file_extent_item,num_bytes)+sizeof bytes)return BTRD_DEFRAG_REWRITE;
    memcpy(&place,item+offsetof(struct btrfs_file_extent_item,disk_bytenr),sizeof place);
    if(!place||type==BTRFS_FILE_EXTENT_PREALLOC)continue;
    memcpy(&bytes,item+offsetof(struct btrfs_file_extent_item,num_bytes),sizeof bytes);
   }
   uint64_t first=header.offset>from?header.offset:from;
   uint64_t end=header.offset+bytes<from+length?header.offset+bytes:from+length;
   if(end<=first)continue;
   data+=end-first;
   if(item[offsetof(struct btrfs_file_extent_item,compression)]==want)stored+=end-first;
  }
  if(last>=args.key.max_offset)break;
  args.key.min_offset=last+1;
 }
 return !data?BTRD_DEFRAG_EMPTY:stored>=data-stored?BTRD_DEFRAG_STORED:BTRD_DEFRAG_REWRITE;
}
/* Keep the newest messages of the tool; they name the files that failed. */
static void btrd_defrag_note(Defrag*d,const char*text,size_t length){
 if(length>sizeof d->tail){text+=length-sizeof d->tail;length=sizeof d->tail;}
 if(d->used+length>sizeof d->tail){
  size_t drop=d->used+length-sizeof d->tail;
  memmove(d->tail,d->tail+drop,d->used-drop);
  d->used-=drop;
 }
 memcpy(d->tail+d->used,text,length);
 d->used+=length;
}
/* Messages show the path the user knows; a long one is cut, its start says where it is. */
static void btrd_defrag_path(Defrag*d,const char*name){
 btrd_defrag_note(d,d->display,strlen(d->display));
 size_t length=strlen(name);
 btrd_defrag_note(d,name,length>300?300:length);
 if(length>300)btrd_defrag_note(d,"...",3);
}
/* The tool knows its files by descriptor only; its messages get the names back. */
static void btrd_defrag_output(Defrag*d,const char*text,int*fds,char**names,int count){
 static const char mark[]="/proc/self/fd/";
 const char*found;
 while((found=strstr(text,mark))){
  btrd_defrag_note(d,text,(size_t)(found-text));
  char*end=NULL;
  long number=strtol(found+sizeof mark-1,&end,10);
  int i=0;
  while(i<count&&fds[i]!=number)i++;
  if(i<count)btrd_defrag_path(d,names[i]);
  else btrd_defrag_note(d,found,(size_t)(end-found));
  text=end;
 }
 btrd_defrag_note(d,text,strlen(text));
}
/* One call of the tool for [start,start+length) of each file; the range also bounds a file that grows
 * while the step runs. Returns the exit code of the tool. */
static int btrd_defrag_step(Defrag*d,int*fds,char**names,int count,uint64_t start,uint64_t length,uint64_t bytes){
 if(d->stopped)return 0;
 int room=btrd_defrag_metadata_room(d->fd);
 if(room!=1){d->stopped=true;d->metadata=!room;d->unknown=room<0;return 0;}
 if(btrd_defrag_free(d->fd)<d->reserve+bytes){d->stopped=true;return 0;}
 static char paths[BTRD_DEFRAG_FILES][32];
 char from[32],size[32];
 char*argv[BTRD_DEFRAG_FILES+16];
 int n=0;
 argv[n++]="/tools/btrfs-real";argv[n++]="filesystem";argv[n++]="defragment";argv[n++]="-f";
 if(d->flag[2]){argv[n++]=d->flag;argv[n++]="-t";argv[n++]="256M";}
 snprintf(from,sizeof from,"%llu",(unsigned long long)start);
 snprintf(size,sizeof size,"%llu",(unsigned long long)length);
 argv[n++]="-s";argv[n++]=from;argv[n++]="-l";argv[n++]=size;
 for(int i=0;i<count;i++){
  snprintf(paths[i],sizeof paths[i],"/proc/self/fd/%d",fds[i]);
  argv[n++]=paths[i];
 }
 argv[n]=NULL;
 int pipefd[2];
 if(pipe2(pipefd,O_CLOEXEC)<0)syserr("NATIVE_FAILED");
 pid_t pid=fork();
 if(pid<0)syserr("NATIVE_FAILED");
 if(!pid){
  if(dup2(pipefd[1],1)<0||dup2(pipefd[1],2)<0)_exit(127);
  for(int i=0;i<nroots;i++)close(roots[i].fd);
  for(int i=0;i<count;i++)if(fcntl(fds[i],F_SETFD,0)<0)_exit(127);
  char*env[]={"PATH=/usr/sbin:/usr/bin:/sbin:/bin","LC_ALL=C",NULL};
  execve(argv[0],argv,env);
  _exit(127);
 }
 close(pipefd[1]);
 d->steps++;
 /* Only the newest messages matter; they are read to the end so the tool never blocks. */
 static char output[16384];
 size_t used=0;
 char chunk[1024];
 for(;;){
  ssize_t got=read(pipefd[0],chunk,sizeof chunk);
  if(got<0&&errno==EINTR)continue;
  if(got<=0)break;
  if(used+(size_t)got>=sizeof output){
   size_t drop=used+(size_t)got-(sizeof output-1);
   memmove(output,output+drop,used-drop);
   used-=drop;
  }
  memcpy(output+used,chunk,(size_t)got);
  used+=(size_t)got;
 }
 close(pipefd[0]);
 output[used]=0;
 btrd_defrag_output(d,output,fds,names,count);
 int status;
 if(waitpid(pid,&status,0)<0)syserr("NATIVE_FAILED");
 int code=WIFEXITED(status)?WEXITSTATUS(status):128+(WIFSIGNALED(status)?WTERMSIG(status):0);
 /* Written out now, so that the next step is judged by what is really free. */
 if(syncfs(d->fd)<0)syserr("NATIVE_FAILED");
 return code;
}
static void btrd_defrag_failed(Defrag*d,const char*name){
 const char*reason=strerror(errno);
 btrd_defrag_note(d,"ERROR: cannot read ",19);
 btrd_defrag_path(d,name);
 btrd_defrag_note(d,": ",2);
 btrd_defrag_note(d,reason,strlen(reason));
 btrd_defrag_note(d,"\n",1);
 d->code=1;
}
/* Data is rewritten in whole pages. */
static uint64_t btrd_defrag_pages(uint64_t size){return (size+4095)&~4095ULL;}
/* One large file, range by range; each range is judged by itself, so a new run goes on where an earlier
 * one stopped. The size is read again before each one. */
static void btrd_defrag_ranges(Defrag*d,int fd,uint64_t inode,char*name){
 /* Data still in memory has no extent record yet. */
 if(d->want&&fdatasync(fd)<0){btrd_defrag_failed(d,name);return;}
 bool rewritten=false,stored=false;
 for(uint64_t at=0;!d->stopped;at+=BTRD_DEFRAG_STEP){
  struct stat st;
  if(fstat(fd,&st)<0){btrd_defrag_failed(d,name);return;}
  if(at>=(uint64_t)st.st_size)break;
  uint64_t left=(uint64_t)st.st_size-at,part=left<BTRD_DEFRAG_STEP?left:BTRD_DEFRAG_STEP;
  /* Holes hold nothing to rewrite; a large sparse file is mostly holes. */
  off_t next=lseek(fd,(off_t)at,SEEK_DATA);
  if(next<0&&errno==ENXIO)break;
  if(next>=0&&(uint64_t)next>=at+BTRD_DEFRAG_STEP){at=((uint64_t)next/BTRD_DEFRAG_STEP-1)*BTRD_DEFRAG_STEP;continue;}
  if(d->want){
   int found=btrd_defrag_part(fd,inode,d->want,at,part);
   if(found==BTRD_DEFRAG_STORED)stored=true;
   if(found!=BTRD_DEFRAG_REWRITE)continue;
  }
  rewritten=true;
  int code=btrd_defrag_step(d,&fd,&name,1,at,part,btrd_defrag_pages(part));
  /* A file shortened under the tool makes it refuse a range that no longer exists. */
  if(code&&(fstat(fd,&st)<0||(uint64_t)st.st_size>at))d->code=code;
 }
 if(stored&&!rewritten&&!d->stopped)d->compressed++;
}
/* Waiting files are rewritten together, each from its start and no further than a step. */
static void btrd_defrag_batch(Defrag*d,int first,int count,uint64_t bytes){
 int code=btrd_defrag_step(d,d->fds+first,d->names+first,count,0,BTRD_DEFRAG_STEP,bytes);
 if(code)d->code=code;
}
/* The waiting files are measured again: any of them can have grown or shrunk since the walk saw it. */
static void btrd_defrag_flush(Defrag*d){
 int first=0;
 uint64_t bytes=0;
 for(int i=0;i<d->count;i++){
  struct stat st;
  if(fstat(d->fds[i],&st)<0)syserr("NATIVE_FAILED");
  uint64_t size=btrd_defrag_pages((uint64_t)st.st_size);
  bool large=size>BTRD_DEFRAG_STEP;
  if(i>first&&(large||bytes+size>d->room)){btrd_defrag_batch(d,first,i-first,bytes);first=i;bytes=0;}
  if(large){btrd_defrag_ranges(d,d->fds[i],(uint64_t)st.st_ino,d->names[i]);first=i+1;}
  else bytes+=size;
 }
 if(d->count>first)btrd_defrag_batch(d,first,d->count-first,bytes);
 for(int i=0;i<d->count;i++){close(d->fds[i]);free(d->names[i]);}
 d->count=0;
 d->bytes=0;
}
/* One name of the folder that may still be a regular file of this subvolume. */
static void btrd_defrag_file(Defrag*d,int dirfd,const char*entry,const char*name){
 int fd=openat(dirfd,entry,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC);
 if(fd<0){
  if(errno==ENOENT)d->vanished++;
  else if(errno==ELOOP||errno==ENXIO)d->changed++;
  else btrd_defrag_failed(d,name);
  return;
 }
 struct stat st;
 int flags=0;
 if(fstat(fd,&st)<0){btrd_defrag_failed(d,name);close(fd);return;}
 if(!S_ISREG(st.st_mode)||st.st_dev!=d->dev){d->changed++;close(fd);return;}
 if(!st.st_size){close(fd);return;}
 if(ioctl(fd,FS_IOC_GETFLAGS,&flags)<0){btrd_defrag_failed(d,name);close(fd);return;}
 if(flags&FS_NOCOW_FL){
  /* A swap file has to be NOCOW. An active one refuses the rewrite, and none gains from it. */
  char signature[10];
  if(pread(fd,signature,sizeof signature,4096-10)==10&&!memcmp(signature,"SWAPSPACE2",10)){d->swap++;close(fd);return;}
  /* The kernel cannot compress NOCOW data; rewriting it would only end its sharing. */
  if(d->flag[2]){d->nocow++;close(fd);return;}
 }
 uint64_t size=btrd_defrag_pages((uint64_t)st.st_size);
 if(d->want&&size<=BTRD_DEFRAG_STEP&&btrd_defrag_part(fd,(uint64_t)st.st_ino,d->want,0,size)==BTRD_DEFRAG_STORED){d->compressed++;close(fd);return;}
 char*own=strdup(name);
 if(!own)syserr("NATIVE_FAILED");
 if(size>BTRD_DEFRAG_STEP){
  btrd_defrag_ranges(d,fd,(uint64_t)st.st_ino,own);
  free(own);
  close(fd);
  return;
 }
 if(d->count==d->most||(d->count&&d->bytes+size>d->room))btrd_defrag_flush(d);
 /* Near the limit a step is only as large as what still fits above it. */
 if(!d->count){
  uint64_t free_now=btrd_defrag_free(d->fd);
  uint64_t above=free_now>d->reserve?free_now-d->reserve:0;
  d->room=above<BTRD_DEFRAG_STEP?above:BTRD_DEFRAG_STEP;
 }
 d->fds[d->count]=fd;
 d->names[d->count++]=own;
 d->bytes+=size;
 /* A deep tree beside a full batch can use up the descriptors: writing the batch gives them back. */
 if(fd>=d->high)btrd_defrag_flush(d);
}
/* Nested subvolumes have their own device number and are left alone, as the tool itself does.
 * The name buffer serves messages only and all levels: files are reached through their folder. */
static void btrd_defrag_walk(Defrag*d,int dirfd,char name[PATH_MAX]){
 size_t base=strlen(name);
 int copy=dup(dirfd);
 DIR*dir=copy<0?NULL:fdopendir(copy);
 if(!dir){if(copy>=0)close(copy);btrd_defrag_failed(d,name);return;}
 struct dirent*e;
 while(!d->stopped){
  errno=0;
  /* NULL is also how readdir reports a folder it could not read to the end. */
  if(!(e=readdir(dir))){if(errno){name[base]=0;btrd_defrag_failed(d,name);}break;}
  if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;
  name[base]=0;
  if(base+1+strlen(e->d_name)<PATH_MAX)snprintf(name+base,PATH_MAX-base,"/%s",e->d_name);
  struct stat st;
  if(fstatat(dirfd,e->d_name,&st,AT_SYMLINK_NOFOLLOW)<0){
   if(errno==ENOENT)d->vanished++;else btrd_defrag_failed(d,name);
   continue;
  }
  if(st.st_dev!=d->dev)continue;
  if(S_ISDIR(st.st_mode)){
   int next=openat(dirfd,e->d_name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
   if(next<0){
    if(errno==ENOENT)d->vanished++;
    else if(errno==ENOTDIR||errno==ELOOP)d->changed++;
    else btrd_defrag_failed(d,name);
    continue;
   }
   if(next>=d->high)btrd_defrag_flush(d);
   btrd_defrag_walk(d,next,name);
   close(next);
  }else if(S_ISREG(st.st_mode))btrd_defrag_file(d,dirfd,e->d_name,name);
 }
 name[base]=0;
 closedir(dir);
}
static void btrd_defrag(Root*r,int payload){
 static Defrag d;
 char compression[8],path[PATH_MAX];
 d.reserve=uintfield(payload,"reserve_bytes",0,INT64_MAX);
 getstr(payload,"compression",compression,sizeof compression);
 if(*compression&&strcmp(compression,"zlib")&&strcmp(compression,"lzo")&&strcmp(compression,"zstd"))fail("INVALID_INPUT","Unsupported compression");
 if(!d.reserve)fail("INVALID_INPUT","A free space limit is required");
 if(snprintf(path,sizeof path,"/btrd/%.127s",r->alias)>=(int)sizeof path)fail("INVALID_INPUT","Alias too long");
 snprintf(d.flag,sizeof d.flag,"-c%.7s",compression);
 /* The algorithm numbers of the on-disk format. */
 d.want=!strcmp(compression,"zlib")?1:!strcmp(compression,"lzo")?2:!strcmp(compression,"zstd")?3:0;
 getstr(payload,"display",d.display,sizeof d.display);
 struct stat st;
 if(fstat(r->fd,&st)<0)syserr("IDENTITY_CHANGED");
 d.fd=r->fd;
 d.dev=st.st_dev;
 uint64_t before=btrd_defrag_free(r->fd);
 if(before<=d.reserve)fail("DEFRAG_NO_SPACE","Free space is already at the limit");
 int top=open(path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
 if(top<0)syserr("IDENTITY_CHANGED");
 /* The files of a step stay open until it ends; the walk needs descriptors too. */
 struct rlimit open_files;
 if(getrlimit(RLIMIT_NOFILE,&open_files)<0)syserr("NATIVE_FAILED");
 rlim_t wanted=BTRD_DEFRAG_FILES+256;
 if(open_files.rlim_cur<wanted&&open_files.rlim_cur<open_files.rlim_max){
  open_files.rlim_cur=open_files.rlim_max<wanted?open_files.rlim_max:wanted;
  if(setrlimit(RLIMIT_NOFILE,&open_files)<0)syserr("NATIVE_FAILED");
 }
 d.most=open_files.rlim_cur>=wanted?BTRD_DEFRAG_FILES:open_files.rlim_cur>512?(int)(open_files.rlim_cur-256):64;
 /* Some descriptors stay free for the tool and its pipe. */
 d.high=open_files.rlim_cur>INT_MAX?INT_MAX:(int)open_files.rlim_cur-32;
 /* Data still in memory has no extent record yet. */
 if(syncfs(r->fd)<0)syserr("NATIVE_FAILED");
 char name[PATH_MAX]="";
 btrd_defrag_walk(&d,top,name);
 btrd_defrag_flush(&d);
 close(top);
 if(syncfs(r->fd)<0)syserr("NATIVE_FAILED");
 printf("{\"metadata\":%s,\"metadata_unknown\":%s,\"stopped\":%s,\"exit\":%d,\"free_before\":\"%llu\",\"free_after\":\"%llu\",\"skipped\":{\"nocow\":%llu,\"swap\":%llu,\"vanished\":%llu,\"changed\":%llu,\"compressed\":%llu},\"steps\":%llu,\"messages\":",d.metadata?"true":"false",d.unknown?"true":"false",d.stopped?"true":"false",d.code,(unsigned long long)before,(unsigned long long)btrd_defrag_free(r->fd),d.nocow,d.swap,d.vanished,d.changed,d.compressed,d.steps);
 encode((const unsigned char*)d.tail,d.used,false);
 putchar('}');
}
