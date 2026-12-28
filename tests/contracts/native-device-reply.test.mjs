// The reply of a device operation is written only when it is whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build,cut} from '../c-harness.mjs';

const device=build(String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdbool.h>
#include <unistd.h>
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <sys/types.h>
#include <sys/wait.h>
typedef struct{int fd,state;}Root;
static FILE*response;
static char*response_buf;
static size_t response_length;
static const char*mode;
static Root root;
#define printf(...) fprintf(response,__VA_ARGS__)
static void jsonstr(const char*s){printf("\"%s\"",s);}
static void fail(const char*code,const char*message){(void)message;response=stdout;printf("{\"ok\":false,\"error\":{\"code\":\"%s\"}}\n",code);fflush(stdout);exit(1);}
static void syserr(const char*code){fail(code,"");}
static void getstr(int t,const char*key,char*out,size_t cap){(void)t;snprintf(out,cap,"%s",!strcmp(key,"size")?"max":!strcmp(key,"devid")?"1":"source/0");}
static Root*findroot(const char*alias){(void)alias;root.fd=open("/dev/null",O_RDONLY);return&root;}
static const char*fixed_tool(const char*const*tools){return tools[0];}
static dev_t device_target(int t,char*path,size_t size){(void)t;snprintf(path,size,"/dev/sdz");return 0;}
static bool device_number(const char*value){(void)value;return true;}
static void device_replace_status(const Root*r){(void)r;if(!strcmp(mode,"fail"))fail("NATIVE_FAILED","");printf("{\"state\":\"never\"}");}
static pid_t device_watch(const Root*r,dev_t rdev){(void)r;(void)rdev;return 0;}
static int run_capture(char*const argv[],char**out,size_t*length){(void)argv;if(!strcmp(mode,"fail"))fail("PROCESS_LIMIT","");*out=strdup("done");*length=4;return 0;}
static uint64_t uintfield(int t,const char*key,uint64_t fallback,uint64_t max){(void)t;(void)key;(void)max;return fallback;}
static void native_timeout(int number){(void)number;_exit(124);}
`+cut('src/native/btrd-device.c','static void device_run(')+String.raw`
int main(int argc,char**argv){(void)argc;mode=argv[2];response=stdout;device_run(argv[1],0);return 0;}
`);

test('a device reply that fails on the way is the error alone',()=>{
  for(const [op,code] of [['device-replace-status','NATIVE_FAILED'],['device-add','PROCESS_LIMIT']]){
    const out=device([op,'fail']);
    assert.equal(out.status,1);assert.equal(out.stdout,`{"ok":false,"error":{"code":"${code}"}}\n`,op);
  }
});

test('a device reply that succeeds is written whole',()=>{
  assert.deepEqual(JSON.parse(device(['device-replace-status','ok']).stdout),{schema:1,ok:true,operation:'device-replace-status',data:{state:'never'}});
  assert.deepEqual(JSON.parse(device(['device-add','ok']).stdout),{schema:1,ok:true,operation:'device-add',data:{exit:0,output:'done'}});
});
