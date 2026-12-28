/* Read-only space accounting from btrfs-progs. GPL-3.0-or-later.
 * Included before btrd-diagnostics.c; the raw text is parsed by BTRDSpace.php.
 */
#include <sys/mman.h>
/* btrfs-progs 6.16 and later warn on standard error in the confined namespace ("failed to get device
 * size"), so only standard output is parsed; the newest messages are kept beside it. */
static int btrd_space_capture(char*const argv[],char**out,size_t*length,char messages[2048]){
 int fd=memfd_create("btrd-messages",MFD_CLOEXEC);
 if(fd<0)syserr("NATIVE_FAILED");
 capture_messages=fd;
 int code=run_capture(argv,out,length);
 capture_messages=-1;
 off_t end=lseek(fd,0,SEEK_END);
 ssize_t got=pread(fd,messages,2047,end>2047?end-2047:0);
 messages[got>0?got:0]=0;
 close(fd);
 return code;
}
static void btrd_space_tool_json(const char*key,char*const argv[]){
 char*out=NULL,messages[2048];size_t length=0;
 int code=btrd_space_capture(argv,&out,&length,messages);
 printf("\"%s\":",key);
 if(code==0&&out&&length<262144)jsonstr(out);
 else printf("null");
 if(*messages){printf(",\"%s_messages\":",key);encode((const unsigned char*)messages,strlen(messages),false);}
 free(out);
}
static void btrd_space_usage_json(const char*alias){
 char path[256];
 snprintf(path,sizeof path,"/btrd/%s",alias);
 char*filesystem[]={"/tools/btrfs-real","filesystem","usage","-b",path,NULL};
 char*devices[]={"/tools/btrfs-real","device","usage","-b",path,NULL};
 char*deleted[]={"/tools/btrfs-real","subvolume","list","-d",path,NULL};
 printf("\"usage\":{");
 btrd_space_tool_json("filesystem",filesystem);
 putchar(',');
 btrd_space_tool_json("devices",devices);
 putchar(',');
 btrd_space_tool_json("deleted",deleted);
 putchar('}');
}
static void btrd_space_du(const char*alias){
 char path[256];
 snprintf(path,sizeof path,"/btrd/%.127s",alias);
 char*argv[]={"/tools/btrfs-real","filesystem","du","-s","--raw",path,NULL};
 char*out=NULL,messages[2048];size_t length=0;
 int code=btrd_space_capture(argv,&out,&length,messages);
 printf("{\"exit\":%d,\"output\":",code);
 jsonstr(out&&length<262144?out:"");
 printf(",\"messages\":");
 encode((const unsigned char*)messages,strlen(messages),false);
 putchar('}');
 free(out);
}
