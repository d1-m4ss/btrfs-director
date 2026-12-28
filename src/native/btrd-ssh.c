/* Fixed SSH transport. Secrets are opened and copied before namespace entry;
 * remote commands are parsed into argv, never evaluated by a shell. */
static char ssh_known[65536],ssh_keys[16][32768],ssh_ids[16][81];
static int ssh_count;
static char ssh_hosts[16][256],ssh_users[16][64];
static unsigned ssh_ports[16];
static char ssh_original[4096];
static bool ssh_receiver;
static int btrfs_tool(int,char**);
static int cat_tool(int,char**);
static void ssh_json(int,char**);
static void creation_parent(int);
static void secure_text(const char*path,char*out,size_t cap){
  if(path[0]!='/'||strstr(path,"/../")||strstr(path,"/./"))fail("INVALID_CREDENTIAL","Absolute protected file required");
  char copy[PATH_MAX];
  if(snprintf(copy,sizeof copy,"%s",path)>=(int)sizeof copy)fail("INVALID_CREDENTIAL","Protected file path limit");
  int parent=open("/",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  if(parent<0)syserr("DEPENDENCY_CHANGED");
  char*save=NULL;
  char*part=strtok_r(copy+1,"/",&save);
  int fd=-1;
  while(part){
    char*next=strtok_r(NULL,"/",&save);
    int child=openat(parent,part,O_RDONLY|O_NOFOLLOW|O_CLOEXEC|(next?O_DIRECTORY:0));
    if(child<0)syserr("DEPENDENCY_CHANGED");
    struct stat st;
    if(fstat(child,&st)<0)syserr("DEPENDENCY_CHANGED");
    if(st.st_uid!=0||(st.st_mode&(next?0022:0077))||(next?!S_ISDIR(st.st_mode):!S_ISREG(st.st_mode)))fail("DEPENDENCY_CHANGED","SSH material must have protected root-owned ancestry");
    close(parent);
    parent=child;
    if(!next)fd=child;
    part=next;
  }
  if(fd<0)fail("INVALID_CREDENTIAL","No protected file");
  size_t used=0;
  for(;;){
    ssize_t n=read(fd,out+used,cap-used-1);
    if(n<0){
      if(errno==EINTR)continue;
      syserr("DEPENDENCY_CHANGED");
    }
    if(!n)break;
    used+=(size_t)n;
    if(used+1>=cap)fail("INVALID_CREDENTIAL","Protected file exceeds bound");
  }
  out[used]=0;
  close(fd);
  if(memchr(out,0,used))fail("INVALID_CREDENTIAL","NUL in SSH material");
}
static bool ascii_id(const char*s){
  if(!*s)return false;
  for(;*s;s++)if(!(isalnum((unsigned char)*s)||*s=='_'||*s=='-'))return false;
  return true;
}
static void ssh_load(int payload){
  int a=field(payload,"ssh_credentials");
  if(a<0)return;
  if(tokens[a].type!='[')fail("INVALID_CREDENTIAL","Credential array required");
  for(int t=a+1;t<ntokens&&tokens[t].start<tokens[a].end;t=tokens[t].next){
    if(ssh_count>=16)fail("INVALID_CREDENTIAL","Credential count bound");
    int i=ssh_count++;
    char path[PATH_MAX],known[16384],host[256],user[64];
    getstr(t,"id",ssh_ids[i],sizeof ssh_ids[i]);
    getstr(t,"host",host,sizeof host);
    getstr(t,"user",user,sizeof user);
    if(!ascii_id(ssh_ids[i])||!ascii_id(user))fail("INVALID_CREDENTIAL","Unsafe credential alias");
    for(char*p=host;*p;p++)if(!(isalnum((unsigned char)*p)||*p=='.'||*p=='-'||*p==':'))fail("INVALID_CREDENTIAL","Unsafe credential endpoint");
    ssh_ports[i]=(unsigned)uintfield(t,"port",0,65535);
    if(!ssh_ports[i])fail("INVALID_CREDENTIAL","Port is required");
    snprintf(ssh_hosts[i],sizeof ssh_hosts[i],"%s",host);
    snprintf(ssh_users[i],sizeof ssh_users[i],"%s",user);
    getstr(t,"private_key_path",path,sizeof path);
    secure_text(path,ssh_keys[i],sizeof ssh_keys[i]);
    getstr(t,"known_hosts_path",path,sizeof path);
    secure_text(path,known,sizeof known);
    if(strlen(ssh_known)+strlen(known)+2>=sizeof ssh_known)fail("INVALID_CREDENTIAL","Host pin bound");
    strcat(ssh_known,known);
    strcat(ssh_known,"\n");
  }
}
static void jail_text(const char*relative,const char*content){
  char path[PATH_MAX];
  if(snprintf(path,sizeof path,"%s%s",jail,relative)>=(int)sizeof path)fail("NATIVE_PROTOCOL","Runtime file bound");
  int fd=open(path,O_CREAT|O_EXCL|O_WRONLY|O_CLOEXEC,0600);
  if(fd<0)syserr("DEPENDENCY_CHANGED");
  size_t n=strlen(content);
  if(write(fd,content,n)!=(ssize_t)n||fsync(fd)<0)syserr("DEPENDENCY_CHANGED");
  close(fd);
}
static void ssh_install(void){
  if(!ssh_count)return;
  char path[PATH_MAX];
  snprintf(path,sizeof path,"%s/credentials",jail);
  mkdirs(path);
  jail_text("/credentials/known_hosts",ssh_known);
  for(int i=0;i<ssh_count;i++){
    snprintf(path,sizeof path,"%s/credentials/%.80s",jail,ssh_ids[i]);
    mkdirs(path);
    char relative[128];
    snprintf(relative,sizeof relative,"/credentials/%.80s/key",ssh_ids[i]);
    jail_text(relative,ssh_keys[i]);
    explicit_bzero(ssh_keys[i],sizeof ssh_keys[i]);
  }
  const char*network_files[]={
    "/etc/resolv.conf","/etc/hosts","/etc/nsswitch.conf","/etc/gai.conf",NULL
  }
  ;
  for(int i=0;network_files[i];i++){
    struct stat st;
    if(stat(network_files[i],&st)<0){
      if(errno==ENOENT)continue;
      syserr("DEPENDENCY_CHANGED");
    }
    snprintf(path,sizeof path,"%s%s",jail,network_files[i]);
    bindpath(network_files[i],path,true);
  }
  snprintf(path,sizeof path,"%s/etc/ssh",jail);
  mkdirs(path);
  jail_text("/etc/ssh/ssh_config","Host *\n LogLevel ERROR\n StrictHostKeyChecking yes\n UserKnownHostsFile /credentials/known_hosts\n GlobalKnownHostsFile /dev/null\n IdentitiesOnly yes\n BatchMode yes\n PasswordAuthentication no\n KbdInteractiveAuthentication no\n ForwardAgent no\n ClearAllForwardings yes\n RequestTTY no\n HostKeyAlgorithms ssh-ed25519\n ConnectTimeout 15\n ServerAliveInterval 15\n ServerAliveCountMax 3\n");
}
static bool remote_path(const char*path){
  if(strstr(path,"/../")||strstr(path,"/./")||strstr(path,"//")||!strcmp(path,"..")||!strcmp(path+strlen(path)-(strlen(path)>=3?3:0),"/.."))return false;
  for(int i=0;i<nroots;i++){
    char prefix[160];
    snprintf(prefix,sizeof prefix,"/btrd/%.127s",roots[i].alias);
    size_t n=strlen(prefix);
    if(!strncmp(path,prefix,n)&&(!path[n]||path[n]=='/'))return true;
  }
  return false;
}
static void ssh_execute(void){
  char*argv[32];
  int argc=0;
  char*p=ssh_original;
  while(*p){
    while(*p==' ')p++;
    if(!*p)break;
    if(argc>=31)fail("SSH_COMMAND_FORBIDDEN","Remote argument count bound");
    argv[argc++]=p;
    char*write=p;
    bool quote=false;
    while(*p&&(*p!=' '||quote)){
      char c=*p++;
      if(c=='\''){
        quote=!quote;
        continue;
      }
      if(!(isalnum((unsigned char)c)||c=='/'||c=='_'||c=='-'||c=='.'||c=='='||c==':'||c=='+'||c==' '))fail("SSH_COMMAND_FORBIDDEN","Remote shell expression forbidden");
      *write++=c;
    }
    if(quote)fail("SSH_COMMAND_FORBIDDEN","Unterminated remote quote");
    if(*p)p++;
    *write=0;
  }
  argv[argc]=NULL;
  if(argc&&!strcmp(argv[0],"btrd-json"))ssh_json(argc,argv);
  if(!argc)fail("SSH_COMMAND_FORBIDDEN","No remote command");
  if(!strcmp(argv[0],"cat")&&argc==2&&!strcmp(argv[1],"/proc/self/mountinfo")){
    int status=cat_tool(argc,argv);
    fflush(stdout);
    _exit(status);
  }
  for(int i=1;i<argc;i++)if(argv[i][0]=='/'&&!remote_path(argv[i]))fail("SSH_COMMAND_FORBIDDEN","Remote path outside pinned receiver");
  if(!strcmp(argv[0],"btrfs")){
    bool allow=argc>=3&&((!strcmp(argv[1],"subvolume")&&(!strcmp(argv[2],"show")||!strcmp(argv[2],"list")))||(!strcmp(argv[1],"filesystem")&&(!strcmp(argv[2],"show")||!strcmp(argv[2],"df")||!strcmp(argv[2],"usage"))));
    if(argc>=2&&!strcmp(argv[1],"receive"))allow=true;
    if(argc==2&&!strcmp(argv[1],"version"))allow=true;
    if(!allow){
      fputs("BTRD_TOOL_FORBIDDEN: remote deletion or reconfiguration forbidden\n",stderr);
      _exit(126);
    }
    _exit(btrfs_tool(argc,argv));
  }
  if(!strcmp(argv[0],"readlink")&&argc==4&&!strcmp(argv[1],"-v")&&!strcmp(argv[2],"-e")&&remote_path(argv[3])){
    argv[0]="/usr/bin/readlink";
    execv(argv[0],argv);
  }
  if(!strcmp(argv[0],"test")&&argc==3&&!strcmp(argv[1],"-d")&&remote_path(argv[2])){
    argv[0]="/usr/bin/test";
    execv(argv[0],argv);
  }
  fail("SSH_COMMAND_FORBIDDEN","Remote command is outside fixed receiver protocol");
}

/* Fixed typed retention operation; the ordinary remote btrfs command remains
 * unable to delete. Every identity is supplied separately and checked by FD. */
static uint64_t ssh_decimal(const char*value){
  if(!*value||*value=='0')fail("INVALID_INPUT","Positive canonical identity required");
  uint64_t n=0;
  for(const char*p=value;*p;p++){
    if(*p<'0'||*p>'9'||n>(UINT64_MAX-(unsigned)(*p-'0'))/10)fail("INVALID_INPUT","Invalid remote identity");
    n=n*10+(unsigned)(*p-'0');
  }
  return n;
}
static void ssh_retained_delete(int argc,char**argv){
  if(argc!=9)fail("SSH_COMMAND_FORBIDDEN","Typed retention identity fields required");
  Root*r=&roots[0];
  if(strchr(argv[2],'/')||!strcmp(argv[2],".")||!strcmp(argv[2],"..")||!argv[2][0]||strlen(argv[2])>255)fail("INVALID_INPUT","Direct receiver child required");
  for(const char*p=argv[2];*p;p++)if(!(isalnum((unsigned char)*p)||strchr("_.+-",*p)))fail("INVALID_INPUT","Unsafe service snapshot name");
  uint64_t receiver_id=ssh_decimal(argv[5]),candidate_id=ssh_decimal(argv[7]);
  if(strcmp(argv[3],r->fsid)||strcmp(argv[4],r->uuid)||receiver_id!=r->id||candidate_id==r->id||candidate_id==5)fail("REMOTE_SCOPE_CHANGED","Receiver authority changed");
  creation_parent(r->fd);
  int child=beneath(r->fd,argv[2],O_RDONLY|O_DIRECTORY|O_CLOEXEC);
  struct btrfs_ioctl_fs_info_args fs;
  struct btrfs_ioctl_get_subvol_info_args sv;
  info(child,&fs,&sv);
  char fsid[37],actual[37],received[37];uuid(fs.fsid,fsid);uuid(sv.uuid,actual);uuid(sv.received_uuid,received);
  struct stat st;
  if(fstat(child,&st)<0)syserr("IDENTITY_CHANGED");
  if(strcmp(fsid,r->fsid)||strcmp(actual,argv[6])||strcmp(received,argv[8])||!strcmp(received,"00000000-0000-0000-0000-000000000000")||sv.treeid!=candidate_id||sv.parent_id!=r->id||sv.dirid!=r->ino||st.st_ino!=256||!(sv.flags&BTRFS_ROOT_SUBVOL_RDONLY))fail("REMOTE_SCOPE_CHANGED","Exact readonly received candidate changed");
  struct btrfs_ioctl_vol_args_v2 args={.flags=BTRFS_SUBVOL_SPEC_BY_ID,.subvolid=candidate_id};
  if(ioctl(r->fd,BTRFS_IOC_SNAP_DESTROY_V2,&args)<0)syserr("REMOTE_DELETE_FAILED");
  close(child);
  if(fsync(r->fd)<0)syserr("READBACK_UNVERIFIED");
  if(fstatat(r->fd,argv[2],&st,AT_SYMLINK_NOFOLLOW)==0||errno!=ENOENT)fail("READBACK_UNVERIFIED","Deleted candidate path remains occupied");
  struct btrfs_ioctl_get_subvol_rootref_args refs={0};unsigned count=0;
  for(;;){
    uint64_t minimum=refs.min_treeid;
    int result=ioctl(r->fd,BTRFS_IOC_GET_SUBVOL_ROOTREF,&refs);
    if(result<0&&errno!=EOVERFLOW)syserr("READBACK_UNVERIFIED");
    if(!refs.num_items)break;
    if(refs.min_treeid<=minimum)fail("READBACK_UNVERIFIED","Remote absence inventory did not advance");
    for(unsigned i=0;i<refs.num_items;i++){
      if(++count>20000)fail("READBACK_UNVERIFIED","Remote absence inventory limit");
      if(refs.rootref[i].treeid==candidate_id)fail("READBACK_UNVERIFIED","Deleted candidate ID remains referenced");
    }
  }
  printf("{\"verified\":true,\"deleted_uuid\":\"%s\",\"deleted_subvol_id\":\"%llu\",\"received_uuid\":\"%s\"}",actual,(unsigned long long)candidate_id,received);
}
