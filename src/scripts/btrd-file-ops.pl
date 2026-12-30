#!/usr/bin/perl
# SPDX-License-Identifier: GPL-2.0-or-later
# BTRFS Director fixed native file operations. Derived FD, FAN_CREATE and
# metadata-copy routines from ZFS Director zfsm-directory.pl, zfsm-files.pl,
# zfsm-copy-confined.pl, baseline 576b9f4a059554bce8f005a5246519c313886281.
# Runs only inside btrd-fs's pinned mount/PID namespace, never as a host path tool.
use strict;
use warnings;
use JSON::PP;
use Fcntl qw(:DEFAULT :mode);
use POSIX qw(uname _exit);
use Digest::SHA ();
use MIME::Base64 ();
use IO::Handle;
use Errno qw(ENODATA ENOENT ENXIO EAGAIN EWOULDBLOCK EEXIST EXDEV ENOSPC EDQUOT);
use constant O_CLOEXEC_LINUX => 0x80000;
my $json=JSON::PP->new->canonical->utf8;
my (%nr,$request,$journal,$recovery,$state_journal,$native_job_id);
sub fail {my($code,$message)=@_;if(!defined $message){$message=$code;$code='CAPABILITY_UNAVAILABLE';}die $json->encode({code=>$code,message=>$message})."\n";}
sub raw {$_[0]}
sub token {my($bytes)=@_;my $s=MIME::Base64::encode_base64($bytes,'');$s=~tr{+/}{-_};$s=~s/=+$//;return $s;}
sub path_bytes {my($t)=@_;fail('INVALID_PATH_TOKEN','Malformed path token') if !defined($t)||ref($t)||$t!~/\A[A-Za-z0-9_-]*\z/;my $s=$t;$s=~tr{-_}{+/};$s=MIME::Base64::decode_base64($s);fail('INVALID_PATH_TOKEN','Noncanonical path token') unless token($s) eq $t;fail('PATH_OUTSIDE_ROOT','Path escapes selected root') if $s=~m{^/|\0}||grep {$_ eq '.'||$_ eq '..'}split(m{/},$s,-1);return $s;}
sub call {my$name=shift;my $r=syscall($nr{$name},@_);fail('CAPABILITY_UNAVAILABLE',"Required $name failed: $!") if $r<0;return $r;}
sub anchor {'/proc/self/fd/'.fileno($_[0])}
sub mount_id {my($fh)=@_;open(my $f,'<','/proc/self/fdinfo/'.fileno($fh))or fail('Mount identity unavailable');local $/;my $s=<$f>;fail('Mount identity unavailable')unless $s=~/^mnt_id:\s*(\d+)\s*$/m;return "$1";}
sub btrfs_info {my($fh)=@_;my $v="\0"x504;ioctl($fh,0x81f8943c,$v) or fail('IDENTITY_CHANGED','Btrfs object information unavailable');my $id=unpack('Q<',substr($v,0,8));my $uuid=substr($v,296,16);my $hex=unpack('H*',$uuid);$hex=~s/\A(.{8})(.{4})(.{4})(.{4})(.{12})\z/$1-$2-$3-$4-$5/;return {subvol_id=>"$id",uuid=>$hex,ro=>(unpack('Q<',substr($v,288,8))&1)?JSON::PP::true:JSON::PP::false};}
sub open_beneath {my($base,$path,$flags,$allow_nested)=@_;my $name=$path eq ''?'.':$path;my $how=pack('Q<Q<Q<',$flags,0,4|8|1);my $fd=syscall($nr{openat2},fileno($base),$name,$how,length($how));fail('PATH_OUTSIDE_ROOT','Path unavailable, symbolic link or mount boundary')if $fd<0;open(my $fh,'<&=',$fd)or fail('Cannot retain pinned descriptor');if(!$allow_nested&&btrfs_info($base)->{subvol_id} ne btrfs_info($fh)->{subvol_id}){close($fh);fail('NESTED_SUBVOLUME','Nested subvolume is outside selected root');}return $fh;}
sub alias_root {my($alias)=@_;fail('INVALID_SCOPE','Invalid native alias')unless defined($alias)&&$alias=~m{\A(?:source/[0-9]+|targets/[A-Za-z0-9_-]+|snapshots/[A-Za-z0-9_-]+)\z};my($approved)=grep {($_->{alias}//'')eq$alias}@{$request->{expected_scope}{roots}//[]};fail('INVALID_SCOPE','Alias not approved')unless$approved;sysopen(my $fh,'/btrd/'.$alias,O_RDONLY|O_DIRECTORY|O_NOFOLLOW)or fail('Pinned alias unavailable');my $i=btrfs_info($fh);for(qw(uuid subvol_id)){fail('IDENTITY_CHANGED','Native alias identity changed')if defined($approved->{$_})&&$approved->{$_} ne $i->{$_};}return $fh;}
sub statx {my($dir,$name,$flags)=@_;my $v="\0"x256;call('statx',fileno($dir),$name,$flags,0x7ff,$v);my($mode)=unpack('S<',substr($v,28,2));my($mtime,$mtimens)=unpack('q<L<',substr($v,112,12));my($ctime,$ctimens)=unpack('q<L<',substr($v,96,12));return {ino=>''.unpack('Q<',substr($v,32,8)),mode=>$mode,uid=>unpack('L<',substr($v,20,4)),gid=>unpack('L<',substr($v,24,4)),size=>unpack('Q<',substr($v,40,8)),mtime=>"$mtime:$mtimens",ctime=>"$ctime:$ctimens",type=>S_ISDIR($mode)?'directory':S_ISREG($mode)?'file':S_ISLNK($mode)?'symlink':'special'};}
sub sig {statx($_[0],'',0x1000|0x100)}
sub child_sig {my($dir,$name)=@_;my $v="\0"x256;my $r=syscall($nr{statx},fileno($dir),$name,0x100,0x7ff,$v);return undef if $r<0&&$!==ENOENT;fail('IDENTITY_CHANGED','Cannot inspect selected entry')if$r<0;return statx($dir,$name,0x100);}
sub xattrs {my($fh,$link)=@_;my($list,$get,$id)=$link?('llistxattr','lgetxattr',$link):('flistxattr','fgetxattr',fileno($fh));my $size=call($list,$id,0,0);fail('FILE_LIMIT','Oversized xattr listing')if$size>1048576;my $names="\0"x$size;call($list,$id,$names,$size)if$size;my%out;for my$n(sort split(/\0/,$names)){my$s=call($get,$id,$n,0,0);fail('FILE_LIMIT','Oversized xattr')if$s>1048576;my$v="\0"x$s;call($get,$id,$n,$v,$s)if$s;$out{token($n)}=MIME::Base64::encode_base64($v,'');}return\%out;}
sub parent_of {my($root,$path,$create)=@_;my@p=split(m{/},$path);my$name=pop@p;my$dir=$root;for my$part(@p){my$s=child_sig($dir,$part);if(!$s&&$create){mkdirat($dir,$part,0700);$s=child_sig($dir,$part);}fail('IDENTITY_CHANGED','Parent is missing or not a directory')unless$s&&$s->{type}eq'directory';$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,0);}return($dir,$name);}
sub path_sig {my($root,$path)=@_;return sig($root)if$path eq'';my($p,$n)=parent_of($root,$path,0);return child_sig($p,$n);}
sub internal_root_guard {
 my($root,$path)=@_;my($name)=split(m{/},$path,2);return unless defined($name)&&($name eq'.btrfs-director'||$name=~/\A\.btrd-(?:restore|acl|create|mutation)-[A-Za-z0-9_-]{1,96}\z/);my$s=child_sig($root,$name);return unless$s&&$s->{type}eq'directory'&&$s->{uid}==0&&($s->{mode}&07777)==0700;my$dir=open_beneath($root,$name,O_RDONLY|O_DIRECTORY,0);my$marker=$name eq'.btrfs-director'?'.owner':'journal.jsonl';my$m=child_sig($dir,$marker);return unless$m&&$m->{type}eq'file'&&$m->{uid}==0&&($m->{mode}&07777)==0600;my$fh=open_beneath($dir,$marker,O_RDONLY,0);my$line=<$fh>;return unless defined($line)&&length($line)<=262144;
 if($name eq'.btrfs-director'){my$f="\0"x1024;ioctl($root,0x8400941f,$f)or fail('IDENTITY_CHANGED','Cannot validate internal namespace filesystem');my$uuid=unpack('H*',substr($f,16,16));$uuid=~s/\A(.{8})(.{4})(.{4})(.{4})(.{12})\z/$1-$2-$3-$4-$5/;fail('INTERNAL_NAMESPACE','Authenticated Director namespace is outside user file scope')if$line eq"btrfs.director:1:$uuid\n";}
 else{my$record=eval{$json->decode($line)};return unless ref($record)eq'HASH';my($kind,$id)=$name=~/\A\.btrd-(restore|acl|create|mutation)-(.+)\z/;my$valid=$kind eq'mutation'?($record->{event}//'')eq'created'&&($record->{name}//'')eq$name:$kind eq'create'?($record->{event}//'')eq'creation-intent'&&($record->{recovery}{container_token}//'')eq token($name):$kind eq'restore'?($record->{event}//'')eq'intent'&&($record->{job_id}//'')eq$id:($record->{event}//'')eq'acl-intent'&&($record->{recovery}{container_token}//'')eq token($name);fail('INTERNAL_NAMESPACE','Authenticated Director transaction is outside user file scope')if$valid;}
}
sub entry {my($root,$path,$links,$content)=@_;my$hash=$content//1;internal_root_guard($root,$path);my($parent,$name)=$path eq''?($root,''):parent_of($root,$path,0);my$s=$path eq''?sig($root):child_sig($parent,$name);return undef unless$s;my$m={map{$_=>$s->{$_}}qw(type mode uid gid mtime)};if($s->{type}eq'file'||$s->{type}eq'directory'){my$fh=open_beneath($root,$path,O_RDONLY|($s->{type}eq'directory'?O_DIRECTORY:O_NONBLOCK),0);my$before=sig($fh);fail('IDENTITY_CHANGED','Object replaced while pinning')unless$before->{ino}eq$s->{ino};$m->{xattrs}=xattrs($fh);if($s->{type}eq'file'){if($hash){my$digest=Digest::SHA->new(256);$digest->addfile($fh);$m->{sha256}=$digest->hexdigest;}$m->{size}=$s->{size};$m->{hardlink}=$links->{$s->{ino}}//=token($path);}fail('IDENTITY_CHANGED','Object changed during hashing')unless$json->encode(sig($fh))eq$json->encode($before);}
 elsif($s->{type}eq'symlink'){my$full=anchor($parent).'/'.$name;my$link=readlink($full);fail('IDENTITY_CHANGED','Symlink changed')unless defined$link;$m->{link}=MIME::Base64::encode_base64($link,'');$m->{xattrs}=xattrs(undef,$full);fail('IDENTITY_CHANGED','Symlink changed')unless$json->encode(child_sig($parent,$name))eq$json->encode($s);}
 else{fail('UNSUPPORTED_FILE_TYPE','Device, socket and FIFO restore are unavailable');}return{identity=>stable_identity($s),metadata=>$m};}
# A list that a read error cuts short looks like the end of the folder: without $! its files would be left out unsaid.
sub entries {my($d)=@_;my@all;while(1){$!=0;my$name=readdir($d);last unless defined$name;push@all,$name if$name ne'.'&&$name ne'..';}fail('WORKFLOW_FAILED','A folder could not be read to the end: '.$!)if$!;return sort@all;}
sub names {my($dir,$max)=@_;$max//=100000;opendir(my$d,anchor($dir))or fail('Read directory');my@names=entries($d);closedir($d);fail('FILE_LIMIT','Directory exceeds entry limit')if$max&&@names>$max;return@names;}
sub selection {my($tokens)=@_;fail('INVALID_INPUT','Select between1 and1000 paths')unless ref($tokens)eq'ARRAY'&&@$tokens&&@$tokens<=1000;my(%seen,@out);for my$p(sort map{path_bytes($_)}@$tokens){fail('INVALID_INPUT','Select paths inside snapshot, not its root')if$p eq'';next if$seen{$p}++||grep{index($p,$_.'/')==0}@out;push@out,$p;}return\@out;}
sub copy_beside_name {
 my($path,$is_dir)=@_;my@parts=split(m{/},$path);my$leaf=pop@parts;
 my$renamed=$leaf.'.restore';
 if(!$is_dir&&$leaf=~/\A(.+?)(\.[^.\/]{1,24})\z/s&&substr($1,0,1)ne'.'){
  $renamed=$1.'.restore'.$2;
 }
 fail('INVALID_INPUT','Derived copy-beside name exceeds path component limit')if length($renamed)>255;
 return @parts?join('/',@parts,$renamed):$renamed;
}
sub copy_beside_target {
 my($path,$top_map)=@_;
 return $top_map->{$path}if exists$top_map->{$path};
 for my$root(sort{length($b)<=>length($a)}keys%$top_map){
  if(index($path,$root.'/')==0){return $top_map->{$root}.substr($path,length($root));}
 }
 return $path;
}
sub build_plan {my($src,$dst,$p)=@_;my$selected=selection($p->{selection});my$target=path_bytes($p->{target_token}//'');my$mode=$p->{mode}//'';fail('INVALID_INPUT','Unknown restore mode')unless$mode eq'new-only'||$mode eq'copy-beside'||$mode eq'overwrite';fail('INVALID_INPUT','New-only restore requires a new direct folder name')if$mode eq'new-only'&&($target eq''||index($target,'/')>=0);fail('INVALID_INPUT','Copy-beside restore uses original parent paths')if$mode eq'copy-beside'&&$target ne'';my$target_sig=path_sig($dst,$target);$target_sig=stable_identity($target_sig)if$target_sig;fail('NAME_OCCUPIED','New restore folder exists')if$mode eq'new-only'&&$target_sig;fail('INVALID_INPUT','Target must be an existing directory')if($mode eq'overwrite'||$mode eq'copy-beside')&&(!$target_sig||$target_sig->{type}ne'directory');my%top_beside;if($mode eq'copy-beside'){my@sorted_sel=sort{length($a)<=>length($b)}@$selected;for my$sp(@sorted_sel){next if grep{index($sp,$_.'/')==0}keys%top_beside;my$se=entry($src,$sp,{},0);fail('IDENTITY_CHANGED','Selected source entry disappeared')unless$se;$top_beside{$sp}=copy_beside_name($sp,$se->{identity}{type}eq'directory');}}my(%entries,%links,%dstlinks,@conflicts,@exclude);my$total=0;my$walk;$walk=sub{my($path,$recursive)=@_;return if exists$entries{token($path)};fail('FILE_LIMIT','Selection exceeds100000 entries')if keys(%entries)>=100000;my$e=entry($src,$path,\%links,0);fail('IDENTITY_CHANGED','Selected source entry disappeared')unless$e;my$to=$mode eq'copy-beside'?copy_beside_target($path,\%top_beside):($target eq''?$path:$target.'/'.$path);my$d;eval{$d=entry($dst,$to,\%dstlinks,0);1}or do{my$err=$@;if($err=~/Parent is missing/){$d=undef;}else{die$err;}};fail('NAME_OCCUPIED','Copy-beside target already exists: '.$to)if$mode eq'copy-beside'&&$d&&(exists$top_beside{$path}||$e->{identity}{type}ne'directory');fail('DESTINATION_TYPE_CONFLICT','Destination type differs from source')if$d&&$d->{identity}{type}ne$e->{identity}{type};$entries{token($path)}={path_token=>token($path),dest_path_token=>token($to),source=>$e,destination=>$d};$total+=$e->{metadata}{size}//0;push@conflicts,token($to)if$d&&$e->{identity}{type}ne'directory';if($recursive&&$e->{identity}{type}eq'directory'){my$dir=open_beneath($src,$path,O_RDONLY|O_DIRECTORY,0);for my$name(names($dir)){$walk->($path.'/'.$name,1);}}};for my$path(@$selected){my@parts=split(m{/},$path);pop@parts;my$parent='';for my$part(@parts){$parent.=($parent eq''?'':'/').$part;$walk->($parent,0);}$walk->($path,1);}my@rows=sort{path_bytes($a->{path_token})cmp path_bytes($b->{path_token})}values%entries;my(%sg,%dg);for my$row(@rows){for my$side(qw(source destination)){next unless$row->{$side}&&$row->{$side}{identity}{type}eq'file';my$groups=$side eq'source'?\%sg:\%dg;$row->{$side}{metadata}{hardlink}=$groups->{$row->{$side}{identity}{ino}}//=($side eq'source'?$row->{path_token}:$row->{dest_path_token});}}my$plan={schema=>1,selection=>[map{token($_)}@$selected],mode=>$mode,target_token=>token($target),entries=>\@rows,bytes=>$total,conflicts=>\@conflicts,target_identity=>$target_sig,exclusions=>\@exclude};$plan->{hash}=Digest::SHA::sha256_hex($json->encode($plan));$plan->{metadata}=metadata_summary($src,\@rows);return$plan;}
# Read from the text alone, as the review shows it: after a name, `..` leads wherever that name points.
sub link_leaves {
 my($path,$target)=@_;return 1 if$target=~m{\A/};my$depth=()=$path=~m{/}g;my$named=0;
 for my$part(split m{/},$target){next if$part eq''||$part eq'.';if($part ne'..'){$depth++;$named=1}elsif($named||--$depth<0){return 1}}
 return 0;
}
# What the restore keeps, counted from the reviewed source entries. It is not part of the plan hash.
# A folder that already exists at the destination keeps its own metadata, so it is not counted.
sub metadata_summary {
 my($src,$rows)=@_;my%out=map{$_=>0}qw(files directories symlinks hardlinks sparse acl xattrs capabilities);my(%inodes,%owners,@links,@outside);
 for my$row(@$rows){my$m=$row->{source}{metadata};my$type=$m->{type};next if$type eq'directory'&&$row->{destination};$out{$type eq'file'?'files':$type eq'directory'?'directories':'symlinks'}++;$owners{"$m->{uid}:$m->{gid}"}=1;
  my@names=map{path_bytes($_)}keys%{$m->{xattrs}//{}};$out{acl}++if grep{/\Asystem\.posix_acl_/}@names;$out{capabilities}++if grep{$_ eq'security.capability'}@names;$out{xattrs}++if grep{!/\Asystem\.posix_acl_|\Asecurity\.capability\z|\Abtrfs\./}@names;
  if($type eq'symlink'){my$to=MIME::Base64::decode_base64($m->{link});my$leaves=link_leaves(path_bytes($row->{path_token}),$to);
   push@{$leaves?\@outside:\@links},{path_token=>$row->{path_token},target_token=>token($to)}if$leaves||@links<100;}
  elsif($type eq'file'){$inodes{$row->{source}{identity}{ino}}++;my@st=stat(open_beneath($src,path_bytes($row->{path_token}),O_RDONLY|O_NONBLOCK,0))or fail('IDENTITY_CHANGED','Selected source entry disappeared');$out{sparse}++if$st[12]*512<$st[7];}
 }
 # Links that lead outside are listed first, at most 1000 and all of them counted; those that stay inside fill the rest of the first hundred.
 $out{external_links}=@outside;splice@outside,1000 if@outside>1000;
 my$room=@outside<100?100-@outside:0;splice@links,$room if@links>$room;unshift@links,@outside;
 $out{hardlinks}+=$_ for grep{$_>1}values%inodes;my@owners=sort keys%owners;splice@owners,10 if@owners>10;return{counts=>{%out},owners=>\@owners,links=>\@links};
}
sub mkdirat {my($dir,$name,$mode)=@_;call('mkdirat',fileno($dir),$name,$mode);$dir->sync or unsynced('Directory sync failed');return open_beneath($dir,$name,O_RDONLY|O_DIRECTORY,0);}
sub move_noreplace {my($from,$old,$to,$new)=@_;my$r=syscall($nr{renameat2},fileno($from),$old,fileno($to),$new,1);fail('IDENTITY_CHANGED','Destination changed while publishing; all versions retained')if$r<0;$from->sync&&$to->sync or unsynced('Publication sync failed');}
# A full filesystem is named as such; errno is that of the call that just failed.
sub unsynced {my($message)=@_;fail($!==ENOSPC||$!==EDQUOT?'NO_SPACE':'STATE_UNAVAILABLE',$message);}
sub record {my($event)=@_;$event->{job_id}=$native_job_id if defined$native_job_id;my$line=$json->encode($event)."\n";for my$fh($state_journal,$journal){next unless$fh;next if$state_journal&&fileno($fh)==fileno($state_journal)&&!exists$event->{recovery};print $fh $line or unsynced('Journal write failed');$fh->flush&&$fh->sync or unsynced('Journal sync failed');}}
# The durable state on the boot device is not Btrfs; the helper accepts it only at this exact path.
# Returns the journal folder, which PHP creates before this step starts.
sub state_journals {
 my($alias)=@_;my($approved)=grep{($_->{alias}//'')eq$alias}@{$request->{expected_scope}{roots}//[]};
 unless($approved&&($approved->{path_token}//'')eq token('/boot/config/plugins/btrfs.director/state')){my$root=alias_root($alias);my@s=stat($root);fail('STATE_UNAVAILABLE','Native journal root must be root-owned0700')unless$s[4]==0&&($s[2]&07777)==0700;return private_child($root,'native_journals',1);}
 sysopen(my$fh,'/btrd/'.$alias,O_RDONLY|O_DIRECTORY|O_NOFOLLOW)or fail('STATE_UNAVAILABLE','Pinned state folder unavailable');
 my$value="\0"x128;my$type=syscall($nr{fstatfs},fileno($fh),$value)==0?unpack('Q<',substr($value,0,8)):0;fail('STATE_UNAVAILABLE','State folder is not on the boot device')unless$type==0x4d44||$type==0x2fc12fc1;
 my$dir=open_beneath($fh,'native_journals',O_RDONLY|O_DIRECTORY,1);for my$folder($fh,$dir){my@s=stat($folder);fail('STATE_UNAVAILABLE','Native journal root must be root-owned0700')unless$s[4]==0&&($s[2]&07777)==0700;}return$dir;
}
sub open_state_journal {
 my($p)=@_;return unless defined$p->{job_state_alias};fail('INVALID_SCOPE','Fixed protected state alias required')unless$p->{job_state_alias}eq'snapshots/jobstate';fail('INVALID_INPUT','Durable native job ID required')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;my$dir=state_journals($p->{job_state_alias});my$file=anchor($dir).'/'.$p->{job_id}.'.jsonl';sysopen($state_journal,$file,O_RDWR|O_APPEND|O_CREAT|O_NOFOLLOW,0600)or unsynced('Cannot open protected native journal');my@st=stat($state_journal);fail('STATE_UNAVAILABLE','Protected native journal identity changed')unless S_ISREG($st[2])&&$st[4]==0&&($st[2]&07777)==0600&&$st[3]==1;$native_job_id=$p->{job_id};
 # A line that a power cut left unfinished is ended first: otherwise it takes the next record with it.
 if($st[7]){my$last='';sysseek($state_journal,-1,2)and sysread($state_journal,$last,1)==1 or unsynced('Cannot read native journal');if($last ne"\n"){print {$state_journal} "\n" or unsynced('Journal write failed');$state_journal->flush&&$state_journal->sync or unsynced('Journal sync failed');}}
 $dir->sync or unsynced('Cannot sync native journal directory');
}
sub file_handle {
    my ($dir)=@_; my $handle=pack('L<l<',128,0).("\0"x128); my $mount=pack('l<',0); my $empty='';
    fail('Filesystem object handles are required') if syscall($nr{name_to_handle_at},fileno($dir),$empty,$handle,$mount,0x1000)!=0;
    my ($length,$type)=unpack('L<l<',$handle); fail('Invalid filesystem object handle') if !$length||$length>128;
    return pack('l<',$type).substr($handle,8,$length);
}
sub filesystem_id {
    my ($dir)=@_; my $value="\0"x128;
    fail('Unable to inspect owning filesystem identity') if syscall($nr{fstatfs},fileno($dir),$value)!=0;
    return substr($value,56,8);
}
sub fanotify {
    # Directory entry notifications must include both the parent and target FID.
    my $fd=syscall($nr{fanotify_init},0x1e03,O_RDONLY|O_CLOEXEC_LINUX);
    fail('Safe directory mutations require fanotify target object handles') if $fd<0;
    open(my $fan,'<&=',$fd) or fail('Unable to retain creation notification handle'); return $fan;
}
sub prepare_boundary {
    my ($dir)=@_; my $id=mount_id($dir); my $handle=file_handle($dir); my $fsid=filesystem_id($dir); my $fan=fanotify(); my $dot='.';
    fail('Filesystem creation notifications are required') if syscall($nr{fanotify_mark},fileno($fan),1|8,0x48000100,fileno($dir),$dot)!=0;
    return {mount_id=>$id,handle=>$handle,fsid=>$fsid,fan=>$fan};
}
sub creation_handle {
    my ($policy,$name)=@_; my $ready=''; vec($ready,fileno($policy->{fan}),1)=1;
    fail('Private directory creation notification unavailable') unless select($ready,undef,undef,2)>0;
    my $bytes=''; my $length=sysread($policy->{fan},$bytes,65536);
    fail('Unable to read private directory creation notification') unless defined($length)&&$length>0;
    my ($offset,$target)=(0,undef);
    while($offset<$length) {
        fail('Malformed private directory creation notification') if $length-$offset<24;
        my ($event_length,$version,$reserved,$metadata_length,$mask,$fd,$pid)=unpack('L<CCS<Q<l<l<',substr($bytes,$offset,24));
        fail('Invalid private directory creation notification') if $version!=3||$reserved||$metadata_length!=24||$event_length<$metadata_length||$offset+$event_length>$length||($mask&0x4000)||$fd!=-1;
        my (%records,$position); $position=$offset+$metadata_length;
        while($position<$offset+$event_length) {
            fail('Malformed creation identity record') if $offset+$event_length-$position<20;
            my ($kind,$pad,$size)=unpack('CCS<',substr($bytes,$position,4));
            fail('Unexpected creation identity record') if $pad||($kind!=1&&$kind!=2)||$size<20||$position+$size>$offset+$event_length||exists($records{$kind});
            my $fsid=substr($bytes,$position+4,8); my ($handle_length,$type)=unpack('L<l<',substr($bytes,$position+12,8));
            fail('Invalid creation filesystem identity') if $fsid ne $policy->{fsid}||!$handle_length||$handle_length>128||20+$handle_length>$size;
            my $tail=substr($bytes,$position+20+$handle_length,$size-20-$handle_length);
            fail('Malformed target creation identity') if $kind==1&&$tail=~/[^\0]/;
            $records{$kind}={handle=>pack('l<',$type).substr($bytes,$position+20,$handle_length),tail=>$tail};
            $position+=$size;
        }
        fail('Missing creation identity records') unless $position==$offset+$event_length&&keys(%records)==2&&$records{1}&&$records{2};
        my $tail=$records{2}{tail}; fail('Malformed created directory name') unless $tail=~/\A([^\0]*)\0\0*\z/s;
        my $event_name=$1;
        if ($pid==$$ && $mask==0x40000100 && $event_name eq raw($name)) {
            fail('Private directory creation parent changed') unless $records{2}{handle} eq $policy->{handle};
            fail('Ambiguous private directory creation identity') if defined($target); $target=$records{1}{handle};
        }
        $offset+=$event_length;
    }
    fail('Private directory creation identity unavailable') unless defined($target); return $target;
}
sub stable_identity {my($s)=@_;my%out=%$s;if($out{type}eq'directory'){$out{size}=0;$out{mtime}='0:0';$out{ctime}='0:0';}return\%out;}
sub reviewed_parent {my($root,$path,$dirs)=@_;my@parts=split(m{/},$path);my$leaf=pop@parts;my$dir=$root;my$prefix='';for my$part(@parts){$prefix.=($prefix eq''?'':'/').$part;$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,0);my$expected=$dirs->{$prefix};fail('REVIEW_SCOPE_CHANGED','Parent directory was replaced after preview')unless$expected&&same_metadata(stable_identity(sig($dir)),$expected->{identity});}return($dir,$leaf);}
sub private_child {
 my($parent,$name,$existing)=@_;my$s=child_sig($parent,$name);if($s){fail('RECOVERY_REQUIRED','Private transaction already exists')unless$existing;my$fh=open_beneath($parent,$name,O_RDONLY|O_DIRECTORY,0);my@st=stat($fh);fail('FOREIGN_NAMESPACE','Private namespace is not root owned0700')unless$st[4]==0&&($st[2]&07777)==0700;return$fh;}
 my$policy=prepare_boundary($parent);call('mkdirat',fileno($parent),$name,0700);my$created=creation_handle($policy,$name);my$fh=open_beneath($parent,$name,O_RDONLY|O_DIRECTORY,0);fail('IDENTITY_CHANGED','Private directory was substituted during creation')unless file_handle($fh)eq$created;my@st=stat($fh);fail('IDENTITY_CHANGED','New private directory owner changed')unless$st[4]==0;chmod(0700,$fh)==1 or fail('STATE_UNAVAILABLE','Cannot protect authenticated private directory');$parent->sync&&$fh->sync or unsynced('Cannot sync private namespace');return$fh;
}
sub creation_journal {my($stage)=@_;sysopen($journal,anchor($stage).'/journal.jsonl',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or unsynced('Cannot create staged object journal');}
sub create_subvolume_fd {
 my($stage,$source,$writable)=@_;my$name='object';if($source){my$source_info=btrfs_info($source);fail('TOP_LEVEL_FORBIDDEN','Snapshot requires an exact non-top-level subvolume')if$source_info->{subvol_id}eq'5'||sig($source)->{ino}ne'256';my$args=pack('q<Q<Q<',fileno($source),0,$writable?0:2).("\0"x32).$name.("\0"x(4040-length$name));ioctl($stage,0x50009417,$args)or fail('NAMESPACE_CREATE_FAILED','Cannot create staged snapshot');}
 else{my$args=pack('q<',0).$name.("\0"x(4088-length$name));ioctl($stage,0x5000940e,$args)or fail('NAMESPACE_CREATE_FAILED','Cannot create staged subvolume');}return open_beneath($stage,$name,O_RDONLY|O_DIRECTORY,1);
}
# Looked at before anything is staged: a taken name must not leave a staged subvolume and a job to recover.
sub name_taken {my($directory,$name)=@_;my$how=pack('Q<Q<Q<',0x200000|O_NOFOLLOW,0,8);my$fd=syscall($nr{openat2},fileno($directory),$name,$how,length($how));if($fd>=0){POSIX::close($fd);return 1;}return$!==ENOENT?0:1;}
sub publish_subvolume {my($stage,$destination,$name)=@_;my$object='object';my$r=syscall($nr{renameat2},fileno($stage),$object,fileno($destination),$name,1);if($r<0){my$errno=0+$!;my$error="$!";fail($errno==EEXIST?'NAME_OCCUPIED':'PUBLISH_FAILED','Publication refused; pinned staged object and journal retained; errno='.$errno.' ('.$error.')');}}
# The staging folder and the umask here are private; what the user gets is not: a new subvolume is as open as the folder it is made in.
sub set_owner {my($fh,$uid,$gid)=@_;return chown($uid,$gid,$fh)==1;}
sub like_its_folder {my($object,$folder)=@_;my@s=stat($folder)or fail('METADATA_FAILED','Cannot read the owner and mode of the folder');set_owner($object,$s[4],$s[5])&&chmod($s[2]&02777,$object)==1 or fail('METADATA_FAILED','Cannot set the owner and mode of the new subvolume');copy_acl($object,$folder);}
# With an access ACL the group bits of the mode are its mask, so the mode alone would let the group in.
sub copy_acl {my($object,$folder)=@_;my$has=xattrs($folder);for my$name(qw(system.posix_acl_access system.posix_acl_default)){my$value=$has->{token($name)};next unless defined$value;$value=~tr{-_}{+/};$value=MIME::Base64::decode_base64($value);my$attr=$name;call('fsetxattr',fileno($object),$attr,$value,length($value),0);}}
sub copy_all_xattrs {my($object,$folder)=@_;my$has=xattrs($folder);for my$tk(sort keys%$has){my$k=$tk;$k=~tr{-_}{+/};my$attr=MIME::Base64::decode_base64($k);my$val=MIME::Base64::decode_base64($has->{$tk});call('fsetxattr',fileno($object),$attr,$val,length($val),0);}}
sub copy_dir_metadata {my($object,$folder)=@_;my@s=stat($folder)or fail('METADATA_FAILED','Cannot read the owner and mode of the folder');set_owner($object,$s[4],$s[5])&&chmod($s[2]&02777,$object)==1 or fail('METADATA_FAILED','Cannot set the owner and mode of the restored folder');copy_all_xattrs($object,$folder);}
sub copy_mtime {my($object,$folder)=@_;my$s=sig($folder);my($sec,$nsec)=split(/:/,$s->{mtime},2);my$ts=pack('q<q<q<q<',0,0x3ffffffe,int($sec),int($nsec));call('utimensat',fileno($object),0,$ts,0);}
sub sync_created {my($stage,$destination)=@_;$stage->sync&&$destination->sync or unsynced('Staged publication sync failed');}
sub staged_view_parent {
 my($filesystem,$token,$approved)=@_;my$path=path_bytes($token);my$parent=open_beneath($filesystem,$path,O_RDONLY|O_DIRECTORY,1);fail('IDENTITY_CHANGED','Publication parents are not in one filesystem mount')unless mount_id($parent)eq mount_id($filesystem);my$actual=root_identity($parent,$approved,'');for my$key(qw(fsid subvol_id ino)){fail('IDENTITY_CHANGED','Common mount parent identity changed')unless defined($approved->{$key})&&defined($actual->{$key})&&$actual->{$key}eq$approved->{$key};}if(defined$approved->{uuid}){fail('IDENTITY_CHANGED','Common mount parent UUID changed')unless($actual->{uuid}//'')eq$approved->{uuid};}return$parent;
}
sub private_readonly_destination {
 my($destination)=@_;my@st=stat($destination);fail('PARENT_NOT_PRIVATE','Readonly publication requires a root-owned0700 destination')unless$st[4]==0&&($st[2]&07777)==0700;my$attrs=xattrs($destination);fail('PARENT_NOT_PRIVATE','Readonly publication requires a destination without an access ACL')if exists$attrs->{token('system.posix_acl_access')};
}
sub set_subvolume_readonly {
 my($object)=@_;my$flags=pack('Q<',0);ioctl($object,0x80089419,$flags)or fail('READBACK_UNVERIFIED','Cannot read pinned subvolume flags');$flags=pack('Q<',unpack('Q<',$flags)|2);ioctl($object,0x4008941a,$flags)or fail('READBACK_UNVERIFIED','Cannot seal pinned subvolume readonly');fail('READBACK_UNVERIFIED','Pinned subvolume readonly seal did not read back')unless btrfs_info($object)->{ro};
}
sub staged_subvolume {
 my($p,$op,$approved)=@_;fail('INVALID_INPUT','Durable job ID required')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;my$id=$p->{stage_id}//$p->{job_id};fail('INVALID_INPUT','Bounded stage ID required')unless$id=~/\Aj[a-f0-9]{40}\z/;fail('INVALID_SCOPE','Fixed source alias required')unless($p->{alias}//'')eq'source/0';my$name=$p->{name};fail('INVALID_INPUT','One UTF8 object name required')unless defined$name&&!ref$name;utf8::encode($name)if utf8::is_utf8($name);fail('INVALID_INPUT','One nonreserved object name required')if$name eq''||length($name)>255||$name=~m{[\0/]}||$name eq'.'||$name eq'..'||$name eq'.btrfs-director';
 my$alias=$op eq'subvolume-create'?'source/0':$p->{destination_alias};my$destination=alias_root($alias);if(!$approved){($approved)=grep{$_->{alias}eq$alias}@{$request->{expected_scope}{roots}};}fail('INVALID_SCOPE','Destination authority required')unless$approved;my$source=$op eq'subvolume-snapshot'?alias_root('source/0'):undef;if($source){my$source_identity=root_identity($source,$approved,'');fail('CROSS_FILESYSTEM','Snapshot requires the same filesystem')unless$source_identity->{fsid}eq$approved->{fsid};}
 my$stage_parent=$destination;my$stage_approved=$approved;if(defined$p->{staging_alias}){fail('INVALID_SCOPE','Fixed private staging alias required')unless$p->{staging_alias}eq'snapshots/staging';$stage_parent=alias_root($p->{staging_alias});($stage_approved)=grep{$_->{alias}eq$p->{staging_alias}}@{$request->{expected_scope}{roots}};fail('CROSS_FILESYSTEM','Private staging requires the same filesystem')unless$stage_approved&&$stage_approved->{fsid}eq$approved->{fsid};my@st=stat($stage_parent);fail('FOREIGN_NAMESPACE','Staging must be a private root-owned subvolume')unless$st[4]==0&&($st[2]&07777)==0700&&$st[1]==256&&btrfs_info($stage_parent)->{subvol_id}ne'5';}
 if(defined$p->{filesystem_alias}){fail('INVALID_SCOPE','Fixed common filesystem alias required')unless$p->{filesystem_alias}eq'targets/create-fs'&&defined$p->{staging_alias};my$filesystem=alias_root($p->{filesystem_alias});my($filesystem_approved)=grep{$_->{alias}eq$p->{filesystem_alias}}@{$request->{expected_scope}{roots}};fail('CROSS_FILESYSTEM','Common publication mount requires the approved filesystem')unless$filesystem_approved&&$filesystem_approved->{fsid}eq$approved->{fsid}&&$filesystem_approved->{fsid}eq$stage_approved->{fsid};$destination=staged_view_parent($filesystem,$p->{destination_token},$approved);$stage_parent=staged_view_parent($filesystem,$p->{staging_token},$stage_approved);}
 my$readonly=$op eq'subvolume-snapshot'&&!$p->{writable};private_readonly_destination($destination)if$readonly;
 fail('NAME_TAKEN','Nothing was created: a file or folder with this name is already there.')if name_taken($destination,$name);
 my$stage_name='.btrd-create-'.$id;my$stage=private_child($stage_parent,$stage_name,0);$recovery={container_token=>token($stage_name),container_ino=>sig($stage)->{ino},retained=>JSON::PP::true,stage_id=>$id,stage_root=>$stage_approved,requested_readonly=>$readonly?JSON::PP::true:JSON::PP::false};creation_journal($stage);record({event=>'creation-intent',operation=>$op,recovery=>$recovery});sync_created($stage,$destination);
 my$object=create_subvolume_fd($stage,$source,1);like_its_folder($object,$destination)unless$source;my$base=$approved->{path_token};$base=~tr{-_}{+/};$base=MIME::Base64::decode_base64($base);$base=~s{/$}{};my$stage_base=$stage_approved->{path_token};$stage_base=~tr{-_}{+/};$stage_base=MIME::Base64::decode_base64($stage_base);$stage_base=~s{/$}{};$recovery->{created_snapshot}=root_identity($object,$stage_approved,$stage_base.'/'.$stage_name.'/object');$recovery->{intended_path_token}=token($base.'/'.$name);record({event=>'created-pinned',identity=>$recovery->{created_snapshot},recovery=>$recovery});fail('READBACK_UNVERIFIED','Staged snapshot must remain writable until publication')if$op eq'subvolume-snapshot'&&$recovery->{created_snapshot}{ro};sync_created($stage,$destination);record({event=>'publish-intent',recovery=>$recovery});publish_subvolume($stage,$destination,$name);$recovery->{created_snapshot}{path_token}=token($base.'/'.$name);record({event=>'published',identity=>$recovery->{created_snapshot},recovery=>$recovery});sync_created($stage,$destination);if($readonly){record({event=>'readonly-intent',recovery=>$recovery});set_subvolume_readonly($object);$recovery->{created_snapshot}=root_identity($object,$approved,$base.'/'.$name);record({event=>'readonly-verified',identity=>$recovery->{created_snapshot},recovery=>$recovery});}my$identity=root_identity($object,$approved,$base.'/'.$name);fail('READBACK_UNVERIFIED','Published descriptor identity changed')unless$identity->{uuid}eq$recovery->{created_snapshot}{uuid}&&$identity->{subvol_id}eq$recovery->{created_snapshot}{subvol_id}&&($identity->{ro}?1:0)==($readonly?1:0);record({event=>'completed',identity=>$identity,recovery=>$recovery});
 if($p->{cleanup_stage}){if(defined$journal){close$journal;$journal=undef;}unlinkat_checked($stage,'journal.jsonl');unlinkat_dir($stage_parent,$stage_name);$stage_parent->sync;}
 return{verified=>JSON::PP::true,identity=>$identity,retained=>$p->{cleanup_stage}?undef:$recovery};
}
sub unlinkat_checked {my($dir,$name)=@_;syscall($nr{unlinkat},fileno($dir),$name,0);}
sub unlinkat_dir {my($dir,$name)=@_;syscall($nr{unlinkat},fileno($dir),$name,0x200);}
sub root_identity {
 my($fh,$approved,$path)=@_;my$i=btrfs_info($fh);my$f="\0"x1024;ioctl($fh,0x8400941f,$f)or fail('IDENTITY_CHANGED','Filesystem identity unavailable');my$fs=unpack('H*',substr($f,16,16));$fs=~s/\A(.{8})(.{4})(.{4})(.{4})(.{12})\z/$1-$2-$3-$4-$5/;return{%$i,fsid=>$fs,ino=>sig($fh)->{ino},mount_id=>''.$approved->{mount_id},path_token=>token($path),confined=>JSON::PP::true};
}
# An own snapshot folder below the filesystem root: no links, no other mounts. What exists is used as it is.
sub own_folder {
 my($filesystem,$token)=@_;my$dir=$filesystem;my@parts=split(m{/},path_bytes($token),-1);fail('INVALID_INPUT','Invalid snapshot folder')unless@parts&&@parts<=4;
 for my$part(@parts){fail('INVALID_INPUT','Invalid snapshot folder')if$part eq''||$part eq'.'||$part eq'..'||$part eq'.btrfs-director'||index($part,'.btrd-')==0;my$s=child_sig($dir,$part);
  if($s){fail('SNAPSHOT_FOLDER_UNUSABLE','The snapshot folder path holds a link or a file where a folder is needed')unless$s->{type}eq'directory';$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,1);}
  else{fail('SNAPSHOT_FOLDER_UNUSABLE','The snapshot folder is read-only')if btrfs_info($dir)->{ro};my$fh=private_child($dir,$part,0);chmod(0755,$fh)==1 or fail('STATE_UNAVAILABLE','Cannot open the new snapshot folder for reading');$fh->sync or unsynced('Snapshot folder sync failed');$dir=$fh;}
 }
 return$dir;
}
# Read only from the start: the folder may be open to others, so there is no writable moment to guard.
sub folder_snapshot {
 my($p)=@_;fail('INVALID_INPUT','Durable job ID required')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;fail('INVALID_SCOPE','Fixed source and filesystem aliases required')unless($p->{alias}//'')eq'source/0'&&($p->{filesystem_alias}//'')eq'targets/create-fs'&&!$p->{writable};
 my$name=$p->{name};fail('INVALID_INPUT','One UTF8 object name required')unless defined$name&&!ref$name;utf8::encode($name)if utf8::is_utf8($name);fail('INVALID_INPUT','One nonreserved object name required')if$name eq''||length($name)>255||$name=~m{[\0/]}||$name eq'.'||$name eq'..'||$name eq'.btrfs-director';
 my$source=alias_root('source/0');my$filesystem=alias_root('targets/create-fs');my($approved)=grep{$_->{alias}eq'targets/create-fs'}@{$request->{expected_scope}{roots}};my($origin)=grep{$_->{alias}eq'source/0'}@{$request->{expected_scope}{roots}};
 fail('CROSS_FILESYSTEM','Snapshot requires the same filesystem')unless$approved&&$origin&&root_identity($source,$origin,'')->{fsid}eq$approved->{fsid};my$info=btrfs_info($source);fail('TOP_LEVEL_FORBIDDEN','Snapshot requires an exact non-top-level subvolume')if$info->{subvol_id}eq'5'||sig($source)->{ino}ne'256';
 my$folder=own_folder($filesystem,$p->{folder_token});fail('SNAPSHOT_FOLDER_UNUSABLE','The snapshot folder is read-only')if btrfs_info($folder)->{ro};fail('NAME_OCCUPIED','The name is already used in the snapshot folder')if child_sig($folder,$name);
 my$base=$approved->{path_token};$base=~tr{-_}{+/};$base=MIME::Base64::decode_base64($base);$base=~s{/$}{};my$path=$base.'/'.path_bytes($p->{folder_token}).'/'.$name;
 $recovery={requested_readonly=>JSON::PP::true,intended_path_token=>token($path)};record({event=>'creation-intent',operation=>'subvolume-snapshot',recovery=>$recovery});
 my$args=pack('q<Q<Q<',fileno($source),0,2).("\0"x32).$name.("\0"x(4040-length$name));ioctl($folder,0x50009417,$args)or fail($!==EEXIST?'NAME_OCCUPIED':'NAMESPACE_CREATE_FAILED','Cannot create the snapshot in the snapshot folder');
 my$object=open_beneath($folder,$name,O_RDONLY|O_DIRECTORY,1);my$v="\0"x504;ioctl($object,0x81f8943c,$v)or fail('READBACK_UNVERIFIED','Cannot read the new snapshot');my$parent=unpack('H*',substr($v,312,16));(my$wanted=$info->{uuid})=~tr/-//d;
 fail('READBACK_UNVERIFIED','The new name does not hold a read-only snapshot of the source')unless$parent eq$wanted&&btrfs_info($object)->{ro};
 $folder->sync or unsynced('Snapshot folder sync failed');my$identity=root_identity($object,$approved,$path);$recovery->{created_snapshot}=$identity;record({event=>'completed',identity=>$identity,recovery=>$recovery});return{verified=>JSON::PP::true,identity=>$identity,retained=>$recovery};
}
sub private_subvolume {
 my($parent,$name,$shared)=@_;my$s=child_sig($parent,$name);if(!$s){fail('SNAPSHOT_FOLDER_UNUSABLE','The snapshot folder is read-only')if$shared&&btrfs_info($parent)->{ro};my$args=pack('q<',0).$name.("\0"x(4088-length$name));ioctl($parent,0x5000940e,$args)or fail('NAMESPACE_CREATE_FAILED','Cannot create private Btrfs namespace subvolume');$parent->sync or unsynced('Namespace subvolume sync failed');}
 my$fh=open_beneath($parent,$name,O_RDONLY|O_DIRECTORY,1);my@st=stat($fh);fail('NAMESPACE_LAYOUT_UNSUPPORTED','Existing namespace must be an exact private Btrfs subvolume')unless$st[1]==256&&$st[4]==0&&btrfs_info($fh)->{uuid}ne'00000000-0000-0000-0000-000000000000';if($s){fail('FOREIGN_NAMESPACE','Namespace permissions are not private')unless$shared?!($st[2]&0022):($st[2]&07777)==0700;}else{chmod($shared?0755:0700,$fh)==1 or fail('STATE_UNAVAILABLE','Cannot protect namespace subvolume');}$fh->sync or unsynced('Namespace sync failed');return$fh;
}
sub namespace_create {
 my($p)=@_;my$root=alias_root($p->{alias}//'source/0');fail('INVALID_INPUT','Invalid namespace kind')unless($p->{kind}//'')=~/\A(?:snapshots|receives)\z/;fail('INVALID_INPUT','Invalid namespace ID')unless($p->{id}//'')=~/\A[A-Za-z0-9_-]{1,64}\z/;my($approved)=grep{$_->{alias}eq($p->{alias}//'source/0')}@{$request->{expected_scope}{roots}};
 if(defined$p->{folder_token}){fail('INVALID_INPUT','Invalid namespace kind')unless$p->{kind}eq'snapshots';my$leaf='btrd_'.$p->{id};my$destination=private_subvolume(own_folder($root,$p->{folder_token}),$leaf,1);my$path=$approved->{path_token};$path=~tr{-_}{+/};$path=MIME::Base64::decode_base64($path);$path=~s{/$}{};$path.='/'.path_bytes($p->{folder_token}).'/'.$leaf;return{alias=>'snapshots/'.$p->{id},identity=>root_identity($destination,$approved,$path)};}
 my$base_existed=defined(child_sig($root,'.btrfs-director'));my$base=private_child($root,'.btrfs-director',$base_existed);my$marker=anchor($base).'/.owner';my$expected="btrfs.director:1:".$approved->{fsid}."\n";
 if(-e$marker){sysopen(my$f,$marker,O_RDONLY|O_NOFOLLOW)or fail('FOREIGN_NAMESPACE','Cannot open namespace owner');my@s=stat($f);my$raw=do{local$/;<$f>};fail('FOREIGN_NAMESPACE','Wrong namespace owner')unless$s[4]==0&&($s[2]&07777)==0600&&$raw eq$expected;}
 else{fail('FOREIGN_NAMESPACE','Existing namespace has no owner')if$base_existed;opendir(my$d,anchor($base))or fail('Read new namespace');my@e=grep{$_ ne'.'&&$_ ne'..'}readdir($d);closedir($d);fail('FOREIGN_NAMESPACE','Existing namespace has no owner')if@e;sysopen(my$f,$marker,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('Create namespace owner');print $f $expected or fail('Write namespace owner');$f->flush&&$f->sync&&$base->sync or unsynced('Namespace owner sync failed');}
 my$group=private_child($base,$p->{kind},1);my$destination_existed=defined(child_sig($group,$p->{id}));my$destination=private_subvolume($group,$p->{id});my$path=$approved->{path_token};$path=~tr{-_}{+/};$path=MIME::Base64::decode_base64($path);$path=~s{/$}{};$path.='/.btrfs-director/'.$p->{kind}.'/'.$p->{id};return{alias=>($p->{kind}eq'snapshots'?'snapshots/':'targets/').$p->{id},identity=>root_identity($destination,$approved,$path)};
}
sub bind_stage {
 my($stage)=@_;mkdir('/tmp/btrd-stage',0700)or fail('Create isolated stage mount');my$empty='';my$tree=call('open_tree',fileno($stage),$empty,0x1000|1|0x80000);my$to='/tmp/btrd-stage';call('move_mount',$tree,$empty,-100,$to,4);POSIX::close($tree);
}
sub command {
 my(@cmd)=@_;pipe(my$read,my$write)or fail('Create command pipe');my$pid=fork();fail('Fork command')unless defined$pid;if(!$pid){close$read;open(STDOUT,'>&',$write)or _exit(125);open(STDERR,'>&',$write)or _exit(125);close$write;opendir(my$d,'/proc/self/fd')or _exit(125);my@fds=grep{/\A\d+\z/&&$_>2&&$_!=fileno($d)}readdir($d);closedir$d;POSIX::close($_)for@fds;exec{$cmd[0]}@cmd or _exit(127);}close$write;my$out='';while(1){my$n=sysread($read,my$part,65536);fail('Read command output')unless defined$n;last unless$n;$out.=$part;fail('PROCESS_LIMIT','Command output exceeded bound')if length$out>1048576;}close$read;waitpid($pid,0);fail('COPY_FAILED','Confined tool failed; retained versions were not removed')if$?;return$out;
}
sub recovery_original_identity {
 my($original,$approved,$container_token)=@_;fail('INVALID_SCOPE','Recovery destination identity unavailable')unless$approved;my$base=$approved->{path_token};$base=~tr{-_}{+/};$base=MIME::Base64::decode_base64($base);$base=~s{/$}{};return root_identity($original,$approved,$base.'/'.path_bytes($container_token).'/original');
}
sub snapshot_original {
 my($dst,$container)=@_;my$info=btrfs_info($dst);fail('TOP_LEVEL_FORBIDDEN','Cannot snapshot filesystem top level')if$info->{subvol_id}eq'5';my$args=pack('q<Q<Q<',fileno($dst),0,2).("\0"x32).'original'.("\0"x(4040-length'original'));ioctl($container,0x50009417,$args)or fail('COPY_FAILED','Cannot retain read-only original snapshot');my$original=open_beneath($container,'original',O_RDONLY|O_DIRECTORY,1);my($approved)=grep{$_->{alias}eq($request->{payload}{destination_alias}//'targets/restore')}@{$request->{expected_scope}{roots}};$recovery->{original_snapshot}=recovery_original_identity($original,$approved,$recovery->{container_token});record({event=>'original-retained',identity=>$recovery->{original_snapshot},recovery=>$recovery});fail('READBACK_UNVERIFIED','Retained original snapshot is writable')unless$recovery->{original_snapshot}{ro};$container->sync or unsynced('Cannot sync original snapshot');return$original;
}
sub same_metadata {my($a,$b)=@_;return$json->encode($a)eq$json->encode($b);}
sub verify_rows {
 my($source,$target,$plan,$target_prefix)=@_;my(%source_links,%target_links);my@proof;for my$row(@{$plan->{entries}}){my$path=path_bytes($row->{path_token});my$to=$target_prefix eq''?$path:$target_prefix.'/'.$path;my$a=entry($source,$path,\%source_links);my$b=entry($target,$to,\%target_links);fail('READBACK_UNVERIFIED','Copied content, metadata, ACL, xattr or hardlink differ')unless$a&&$b&&same_metadata($a->{metadata},$b->{metadata});push@proof,{path_token=>$row->{path_token},metadata=>$a->{metadata}};}return Digest::SHA::sha256_hex($json->encode(\@proof));
}
sub restore_files {
 my($src,$dst,$p)=@_;fail('INVALID_INPUT','Invalid durable job ID')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;my$plan=build_plan($src,$dst,$p);fail('REVIEW_SCOPE_CHANGED','Restore preview changed')unless($p->{expected_plan_hash}//'')eq$plan->{hash};my$name='.btrd-restore-'.$p->{job_id};my$container=private_child($dst,$name,0);$recovery={container_token=>token($name),container_ino=>sig($container)->{ino},retained=>JSON::PP::true};sysopen($journal,anchor($container).'/journal.jsonl',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('Create durable transaction journal');record({event=>'intent',job_id=>$p->{job_id},plan_hash=>$plan->{hash},recovery=>$recovery});$container->sync&&$dst->sync or unsynced('Transaction sync failed');my$original;
 if($plan->{mode}eq'overwrite'){$original=snapshot_original($dst,$container);my%links;for my$row(@{$plan->{entries}}){next unless$row->{destination};my$path=path_bytes($row->{path_token});my$t=path_bytes($plan->{target_token});my$to=$t eq''?$path:$t.'/'.$path;my$old=entry($original,$to,\%links,0);fail('REVIEW_SCOPE_CHANGED','Original snapshot does not match reviewed conflict')unless$old&&same_metadata($old->{metadata},$row->{destination}{metadata});}}
 # rsync copies everything directly inside "." once it is in the list, so the root metadata gets a step of its own.
 my$data=mkdirat($container,'data',0700);my$backup=mkdirat($container,'replaced',0700);bind_stage($container);sysopen(my$list,anchor($container).'/selection.list',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('Create copy selection');for my$row(@{$plan->{entries}}){print $list './'.path_bytes($row->{path_token})."\0"or fail('Write copy selection');}$list->flush&&$list->sync or unsynced('Selection sync failed');close$list;record({event=>'copy-intent'});my$source='/btrd/'.$p->{source_alias};command('/usr/bin/rsync','--modify-window=-1','--archive','--hard-links','--acls','--xattrs','--sparse','--numeric-ids','--fsync','--no-recursive','--dirs','--relative','--no-implied-dirs','--one-file-system','--from0','--files-from=/tmp/btrd-stage/selection.list','--',$source.'/','/tmp/btrd-stage/data/');command('/usr/bin/rsync','--modify-window=-1','--archive','--acls','--xattrs','--numeric-ids','--no-recursive','--dirs','--one-file-system','--exclude=*','--',$source.'/','/tmp/btrd-stage/data/');my$manifest=verify_rows($src,$data,$plan,'');record({event=>'stage-verified',manifest_sha256=>$manifest});my$fresh=build_plan($src,$dst,$p);fail('REVIEW_SCOPE_CHANGED','Destination changed during staging')unless$fresh->{hash}eq$plan->{hash};my$target=path_bytes($plan->{target_token});
 if($plan->{mode}eq'new-only'){record({event=>'publish-intent',target_token=>$plan->{target_token}});move_noreplace($container,'data',$dst,$target);my$published=open_beneath($dst,$target,O_RDONLY|O_DIRECTORY,0);$manifest=verify_rows($src,$published,$plan,'');record({event=>'published',target_token=>$plan->{target_token},manifest_sha256=>$manifest});}
 elsif($plan->{mode}eq'copy-beside'){
  fail('REVIEW_SCOPE_CHANGED','Target directory identity changed')unless same_metadata(stable_identity(sig($dst)),$plan->{target_identity});
  my@published;my%created_ancestors;
  for my$row(@{$plan->{entries}}){
   my$src_path=path_bytes($row->{path_token});my$dst_path=path_bytes($row->{dest_path_token});
   next if grep{index($src_path,$_.'/')==0}@published;
   # Ancestor parent directories that were NOT renamed: create dir in $dst without moving $data/$src_path so renamed children stay staged
   if($src_path eq$dst_path&&$row->{source}{identity}{type}eq'directory'){
    my$cur;eval{$cur=entry($dst,$dst_path,{},0);1};
    next if$cur;
    my($dp,$dn)=parent_of($dst,$dst_path,1);
    record({event=>'publish-intent',path_token=>$row->{dest_path_token}});
    my$nd=mkdirat($dp,$dn,0700);
    # Pin the immutable read-only snapshot directory (never staging $data, whose mtime changes as children move out).
    my$sd=open_beneath($src,$src_path,O_RDONLY|O_DIRECTORY,0);
    $created_ancestors{$dst_path}=[$nd,$sd];
    record({event=>'published',path_token=>$row->{dest_path_token}});
    next;
   }
   my($dp,$dn)=parent_of($dst,$dst_path,1);my($sp,$sn)=parent_of($data,$src_path,0);
   record({event=>'publish-intent',path_token=>$row->{dest_path_token}});move_noreplace($sp,$sn,$dp,$dn);record({event=>'published',path_token=>$row->{dest_path_token}});
   push@published,$src_path if$row->{source}{identity}{type}eq'directory';
  }
  # Apply full owner/mode/ACLs/xattrs and mtime deepest-first AFTER children move so mtime is preserved cleanly
  for my$anc(sort{length($b)<=>length($a)}keys%created_ancestors){
   my($nd,$sd)=@{$created_ancestors{$anc}};
   copy_dir_metadata($nd,$sd);copy_mtime($nd,$sd);$nd->sync or unsynced('Restored ancestor sync failed');
  }
  my%src_to_dst=map{$_->{path_token}=>$_->{dest_path_token}}@{$plan->{entries}};
  my(%sl,%dl,@proof);for my$row(@{$plan->{entries}}){my$sp=path_bytes($row->{path_token});my$dp=path_bytes($row->{dest_path_token});my$a=entry($src,$sp,\%sl);my$b=entry($dst,$dp,\%dl);fail('READBACK_UNVERIFIED','Published copy-beside entry unavailable')unless$a&&$b;if($a->{identity}{type}ne'directory'||$sp ne$dp||exists$created_ancestors{$dp}){my%am=%{$a->{metadata}};if(defined$am{hardlink}&&exists$src_to_dst{$am{hardlink}}){$am{hardlink}=$src_to_dst{$am{hardlink}};}fail('READBACK_UNVERIFIED','Published copy-beside content or metadata differ')unless same_metadata(\%am,$b->{metadata});}push@proof,{path_token=>$row->{dest_path_token},metadata=>$b->{metadata}};}$manifest=Digest::SHA::sha256_hex($json->encode(\@proof));
 }
 else{my$dest=$target eq''?$dst:open_beneath($dst,$target,O_RDONLY|O_DIRECTORY,0);fail('REVIEW_SCOPE_CHANGED','Target directory identity changed')unless same_metadata(stable_identity(sig($dest)),$plan->{target_identity});my@published;my%dirs=map{my$path=path_bytes($_->{path_token});$_->{source}{identity}{type}eq'directory'?($path=>$_->{destination}):()}@{$plan->{entries}};
  for my$row(@{$plan->{entries}}){my$path=path_bytes($row->{path_token});next if grep{index($path,$_.'/')==0}@published;my($parent,$leaf)=reviewed_parent($dest,$path,\%dirs);my%links;my$current=entry($parent,$leaf,\%links,0);my$expected=$row->{destination};if($expected){fail('REVIEW_SCOPE_CHANGED','Destination disappeared')unless$current;my$a=$current;my$b=$expected;my$am=$a->{metadata};my$bm=$b->{metadata};delete$am->{hardlink};delete$bm->{hardlink};fail('REVIEW_SCOPE_CHANGED','Destination changed before publication')unless$a&&$a->{identity}{ino}eq$b->{identity}{ino}&&same_metadata($am,$bm);}else{fail('REVIEW_SCOPE_CHANGED','Destination appeared before publication')if$current;}
   if($row->{source}{identity}{type}eq'directory'){if(!$current){my($sp,$sn)=parent_of($data,$path,0);record({event=>'publish-intent',path_token=>$row->{path_token}});move_noreplace($sp,$sn,$parent,$leaf);push@published,$path;}next;}
   if($current){my($bp,$bn)=parent_of($backup,$path,1);record({event=>'retain-intent',path_token=>$row->{path_token},identity=>$current->{identity}});move_noreplace($parent,$leaf,$bp,$bn);my%l;my$moved=entry($bp,$bn,\%l,0);my$a=$moved->{metadata};my$b=$current->{metadata};delete$a->{hardlink};delete$b->{hardlink};fail('REVIEW_SCOPE_CHANGED','Captured original changed; read-only original snapshot retained')unless same_metadata($a,$b);record({event=>'original-captured',path_token=>$row->{path_token}});}
   my($sp,$sn)=parent_of($data,$path,0);record({event=>'publish-intent',path_token=>$row->{path_token}});move_noreplace($sp,$sn,$parent,$leaf);record({event=>'published',path_token=>$row->{path_token}});
  }
  # Existing live directory metadata is intentionally retained; file and new-dir
  # readback is checked below without claiming replacement of unrelated entries.
  my(%sl,%dl,@proof);for my$row(@{$plan->{entries}}){my$path=path_bytes($row->{path_token});my$a=entry($src,$path,\%sl);my$b=entry($dest,$path,\%dl);fail('READBACK_UNVERIFIED','Published entry unavailable')unless$a&&$b;if($a->{identity}{type}ne'directory'||!$row->{destination}){fail('READBACK_UNVERIFIED','Published content or metadata differ')unless same_metadata($a->{metadata},$b->{metadata});}push@proof,{path_token=>$row->{path_token},metadata=>$b->{metadata}};}$manifest=Digest::SHA::sha256_hex($json->encode(\@proof));
 }
 record({event=>'completed',manifest_sha256=>$manifest});return{verified=>JSON::PP::true,manifest_sha256=>$manifest,files=>scalar(grep{$_->{source}{identity}{type}eq'file'}@{$plan->{entries}}),bytes=>$plan->{bytes},retained=>$recovery,original_snapshot=>$recovery->{original_snapshot}};
}
sub plan_summary {my($plan)=@_;my@conflicts=@{$plan->{conflicts}};fail('CONFLICT_LIMIT','More than 1000 conflicts; restore smaller batches so every replacement can be reviewed')if@conflicts>1000;return{plan_hash=>$plan->{hash},mode=>$plan->{mode},selection=>$plan->{selection},target_token=>$plan->{target_token},bytes=>$plan->{bytes},files=>scalar(grep{$_->{source}{identity}{type}eq'file'}@{$plan->{entries}}),conflicts=>\@conflicts,conflict_count=>scalar@{$plan->{conflicts}},exclusions=>$plan->{exclusions},metadata=>{%{$plan->{metadata}{counts}},owners=>$plan->{metadata}{owners}},links=>$plan->{metadata}{links},metadata_verified=>JSON::PP::true};}
# Btrfs snapshots retain inode-2 empty subvolume stubs; send omits them.
# Prove that exact reserved directory by FD without GET_SUBVOL_INFO on the stub.
sub manifest_placeholder {
 my($root,$path)=@_;return 0 if$path eq'';my$expected=path_sig($root,$path);return 0 unless$expected&&$expected->{type}eq'directory'&&$expected->{ino}eq'2';fail('SNAPSHOT_READONLY_REQUIRED','Placeholder proof requires a readonly Btrfs source')unless btrfs_info($root)->{ro};my$stub=open_beneath($root,$path,O_RDONLY|O_DIRECTORY,1);fail('IDENTITY_CHANGED','Placeholder crosses a mount boundary')unless mount_id($stub)eq mount_id($root);my$before=sig($stub);for my$key(qw(ino type mode uid gid)){fail('IDENTITY_CHANGED','Placeholder changed while pinning')unless defined($before->{$key})&&defined($expected->{$key})&&$before->{$key}eq$expected->{$key};}fail('IDENTITY_CHANGED','Reserved placeholder is not empty')if($before->{size}//0)!=0||names($stub);my$after=sig($stub);for my$key(qw(ino type mode uid gid)){fail('IDENTITY_CHANGED','Placeholder changed during empty proof')unless($after->{$key}//'')eq$before->{$key};}fail('SNAPSHOT_READONLY_REQUIRED','Placeholder source is no longer readonly')unless btrfs_info($root)->{ro};return 1;
}
# Two whole snapshots are compared by their manifest, so it has no entry limit and keeps nothing per entry:
# entries are digested in the byte order of their full paths, as an older receiver does. Only hardlinked files are remembered.
sub source_manifest {
 my($root)=@_;my(%groups,@exclusions);my$digest=Digest::SHA->new(256);$digest->add('[');my$count=0;
 my$add=sub{my($path,$dir,$name)=@_;if(manifest_placeholder($root,$path)){push@exclusions,{path_token=>token($path),code=>'NESTED_SUBVOLUME_PLACEHOLDER'};return 0;}my$e=entry($root,$path,{});fail('IDENTITY_CHANGED','Manifest entry disappeared')unless$e;my$t=token($path);$e->{metadata}{hardlink}=$groups{$e->{identity}{ino}}//=$t if$e->{identity}{type}eq'file'&&link_count($dir,$name)>1;$digest->add(($count++?',':'').$json->encode({path_token=>$t,metadata=>$e->{metadata}}));return$e->{identity}{type}eq'directory';};
 my$walk;$walk=sub{my($path)=@_;my$dir=open_beneath($root,$path,O_RDONLY|O_DIRECTORY,0);my@later;
  my$descend=sub{my$name=pop@later;$walk->($path eq''?$name:$path.'/'.$name);};
  # "a.c" sorts before "a/b": a directory is entered only after the names that sort before "a/".
  for my$name(names($dir,0)){$descend->()while@later&&"$later[-1]/"lt$name;my$child=$path eq''?$name:$path.'/'.$name;push@later,$name if$add->($child,$dir,$name);}
  $descend->()while@later;};
 $walk->('')if$add->('');$digest->add(']');return{manifest_sha256=>$digest->hexdigest,entries=>$count,exclusions=>\@exclusions,verified=>JSON::PP::true};
}
sub command_fd {
 my($fh,@cmd)=@_;my$keep=fileno($fh);pipe(my$read,my$write)or fail('Create metadata tool pipe');my$pid=fork();fail('Fork metadata tool')unless defined$pid;if(!$pid){close$read;open(STDOUT,'>&',$write)or _exit(125);open(STDERR,'>&',$write)or _exit(125);close$write;fcntl($fh,F_SETFD,0)or _exit(125);opendir(my$d,'/proc/self/fd')or _exit(125);my@fds=grep{/\A\d+\z/&&$_>2&&$_!=fileno($d)&&$_!=$keep}readdir($d);closedir$d;POSIX::close($_)for@fds;push@cmd,'/proc/self/fd/'.$keep;exec{$cmd[0]}@cmd or _exit(127);}close$write;my$out='';while(1){my$n=sysread($read,my$part,65536);fail('Read metadata tool output')unless defined$n;last unless$n;$out.=$part;fail('PROCESS_LIMIT','Metadata output exceeds limit')if length$out>1048576;}close$read;waitpid($pid,0);fail('METADATA_FAILED','Confined metadata tool failed')if$?;return$out;
}
# The reply names the first 1000; the plan hash covers the whole list.
sub listed_exclusions {my($all)=@_;return(exclusions=>[@$all>1000?@$all[0..999]:@$all],exclusion_count=>scalar@$all);}
sub acl_rules {
 my($entries,$directory)=@_;fail('INVALID_ACL','Bounded typed ACL entries required')unless ref($entries)eq'ARRAY'&&@$entries&&@$entries<=256;my(%seen,@rules);for my$e(@$entries){my$tag=$e->{tag}//'';my$q=$e->{qualifier}//'';my$perm=$e->{permissions}//'';my$default=$e->{default}?1:0;fail('INVALID_ACL','Invalid ACL entry')unless$tag=~/\A(?:user|group|mask|other)\z/&&$q=~/\A(?:0|[1-9][0-9]{0,9})?\z/&&($q eq''||$tag eq'user'||$tag eq'group')&&$perm=~/\A[r-][w-][x-]\z/;next if$default&&!$directory;my$key=($default?'default:':'').$tag.':'.$q;fail('INVALID_ACL','Duplicate ACL entry')if$seen{$key}++;push@rules,$key.':'.$perm;}return\@rules;
}
sub acl_value {my($fh)=@_;return command_fd($fh,'/usr/bin/getfacl','--absolute-names','--numeric','--omit-header','--');}
sub acl_targets {
 my($root,$recursive,$max)=@_;$max//=100000;my(@targets,@exclusions);my$walk;$walk=sub{my($fh,$path)=@_;fail('FILE_LIMIT','ACL preview exceeds the bounded object limit; select fewer paths')if@targets>=$max;internal_root_guard($root,$path);my$s=stable_identity(sig($fh));push@targets,{path_token=>token($path),identity=>$s,acl_base64=>MIME::Base64::encode_base64(acl_value($fh),'')};if($recursive&&$s->{type}eq'directory'){for my$name(names($fh)){my$child=child_sig($fh,$name);next unless$child;my$p=$path eq''?$name:$path.'/'.$name;if($child->{type}eq'symlink'||$child->{type}eq'special'){push@exclusions,{path_token=>token($p),code=>'UNSUPPORTED_ACL_TYPE'};next;}if($path eq''&&!eval{internal_root_guard($root,$p);1}){die$@ unless$@=~/INTERNAL_NAMESPACE/;push@exclusions,{path_token=>token($p),code=>'INTERNAL_NAMESPACE'};next;}my$c;eval{$c=open_beneath($fh,$name,O_RDONLY|($child->{type}eq'directory'?O_DIRECTORY:O_NONBLOCK),0);1}or do{my$err=$@;if($err=~/NESTED_SUBVOLUME/){push@exclusions,{path_token=>token($p),code=>'NESTED_SUBVOLUME'};next;}die$err;};$walk->($c,$p);}}};$walk->($root,'');return(\@targets,\@exclusions);
}
sub acl_plan {
 my($root,$p)=@_;my$rules=acl_rules($p->{entries},1);my($targets,$excluded)=acl_targets($root,$p->{recursive}?1:0,$p->{max_targets}//100000);my$hash=Digest::SHA::sha256_hex($json->encode({entries=>$p->{entries},recursive=>$p->{recursive}?JSON::PP::true:JSON::PP::false,targets=>$targets,exclusions=>$excluded}));return{plan_hash=>$hash,targets=>$targets,exclusions=>$excluded,rules=>$rules};
}
sub acl_apply {
 my($root,$p)=@_;my$plan=acl_plan($root,$p);fail('REVIEW_SCOPE_CHANGED','ACL objects or permissions changed after review')unless($p->{expected_plan_hash}//'')eq$plan->{plan_hash};fail('INVALID_INPUT','Job ID required')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;my$name='.btrd-acl-'.$p->{job_id};my$container=private_child($root,$name,0);$recovery={container_token=>token($name),container_ino=>sig($container)->{ino},retained=>JSON::PP::true};sysopen($journal,anchor($container).'/journal.jsonl',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('Create ACL journal');record({event=>'acl-intent',plan_hash=>$plan->{plan_hash},recovery=>$recovery});my$count=0;
 for my$row(@{$plan->{targets}}){my$path=path_bytes($row->{path_token});my$fh=open_beneath($root,$path,O_RDONLY|($row->{identity}{type}eq'directory'?O_DIRECTORY:O_NONBLOCK),0);fail('REVIEW_SCOPE_CHANGED','ACL object replaced')unless same_metadata(stable_identity(sig($fh)),$row->{identity})&&MIME::Base64::encode_base64(acl_value($fh),'')eq$row->{acl_base64};my$rules=acl_rules($p->{entries},$row->{identity}{type}eq'directory');next unless@$rules;my$file='/tmp/btrd-acl.rules';sysopen(my$f,$file,O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW,0600)or fail('Write native ACL rules');print $f join("\n",@$rules)."\n"or fail('Write ACL rules');$f->flush&&$f->sync or unsynced('ACL rules sync failed');close$f;record({event=>'acl-change-intent',path_token=>$row->{path_token},identity=>$row->{identity},original_acl_base64=>$row->{acl_base64}});command_fd($fh,'/usr/bin/setfacl','--no-mask','--modify-file='.$file,'--');my$actual=acl_value($fh);my%actual;for(split(/\n/,$actual)){s/\s*#.*$//;next unless length;my($key,$perm)=/\A(.+):([r-][w-][x-])\z/;$actual{$key}=$perm if defined$key;}for(@$rules){my($key,$perm)=/\A(.+):([r-][w-][x-])\z/;fail('READBACK_UNVERIFIED','Applied ACL did not read back')unless defined($actual{$key})&&$actual{$key}eq$perm;}record({event=>'acl-verified',path_token=>$row->{path_token},acl_base64=>MIME::Base64::encode_base64($actual,'')});$count++;
 }
 record({event=>'completed',entries=>$count});return{verified=>JSON::PP::true,entries_applied=>$count,listed_exclusions($plan->{exclusions}),retained=>$recovery};
}
sub quota_status {
 my($root)=@_;my$key=pack('Q<7L<4Q<4',8,0,0,0,0,0,unpack('Q<',"\xff"x8),240,240,1,0,0,0,0,0);fail('WORKFLOW_FAILED','Bad qgroup search ABI')unless length($key)==104;my$args=$key.("\0"x3992);my$r=ioctl($root,0xd0009411,$args);return{enabled=>JSON::PP::false,consistent=>JSON::PP::true,rescan_running=>JSON::PP::false,groups=>[]}if!$r&&$!==ENOENT;fail('QUOTA_STATE_UNKNOWN','Cannot read quota status item')unless$r;my$n=unpack('L<',substr($args,64,4));return{enabled=>JSON::PP::false,consistent=>JSON::PP::true,rescan_running=>JSON::PP::false,groups=>[]}unless$n;my($type,$len)=unpack('L<L<',substr($args,128,8));fail('QUOTA_STATE_UNKNOWN','Invalid quota status item')unless$type==240&&$len>=32;my($version,$generation,$flags,$rescan)=unpack('Q<4',substr($args,136,32));fail('QUOTA_STATE_UNKNOWN','Unsupported quota status version')unless$version==1;return{mode=>($flags&8)?'squota':'qgroup',enabled=>($flags&1)?JSON::PP::true:JSON::PP::false,consistent=>($flags&4)?JSON::PP::false:JSON::PP::true,rescan_running=>($flags&2)?JSON::PP::true:JSON::PP::false,status_flags=>"$flags",rescan_progress=>"$rescan"};
}
sub qgroup_items {
 my($root,$type)=@_;my%items;my$minimum=0;my$maximum=unpack('Q<',"\xff"x8);
 while(1){my$key=pack('Q<7L<4Q<4',8,0,0,$minimum,$maximum,0,$maximum,$type,$type,128,0,0,0,0,0);my$args=$key.("\0"x3992);ioctl($root,0xd0009411,$args)or fail('QGROUPS_INCOMPLETE','Cannot read native qgroup records');my$n=unpack('L<',substr($args,64,4));last unless$n;my$position=104;my$last;
  for(1..$n){fail('QGROUPS_INCOMPLETE','Truncated native qgroup header')if$position+32>4096;my($generation,$objectid,$offset,$kind,$length)=unpack('Q<3L<2',substr($args,$position,32));$position+=32;fail('QGROUPS_INCOMPLETE','Malformed native qgroup record')unless$objectid==0&&$kind==$type&&$length==40&&$position+$length<=4096&&$offset>=$minimum;fail('QGROUPS_INCOMPLETE','Duplicate native qgroup record')if exists$items{"$offset"};$items{"$offset"}=[unpack('Q<5',substr($args,$position,$length))];$position+=$length;$last=$offset;fail('QGROUPS_INCOMPLETE','Native qgroup count exceeds bound')if keys(%items)>100000;}
  last if$last==$maximum;$minimum=$last+1;
 }return\%items;
}
sub quota_groups {
 my($root,$alias)=@_;my$state=quota_status($root);return$state unless$state->{enabled};return{%$state,groups=>[],usage=>undef}if$state->{rescan_running}||!$state->{consistent};my$info=qgroup_items($root,242);my$limits=qgroup_items($root,244);my@groups;for my$id(sort{$a<=>$b}keys%$info){my$r=$info->{$id};my$l=$limits->{$id}//[0,0,0,0,0];push@groups,{id=>($id>>48).'/'.($id&281474976710655),referenced=>"$r->[1]",exclusive=>"$r->[3]",max_referenced=>($l->[0]&1)?"$l->[1]":undef,max_exclusive=>($l->[0]&2)?"$l->[2]":undef};}my$after=quota_status($root);return{%$after,groups=>[],usage=>undef}if$after->{rescan_running}||!$after->{consistent};$after->{groups}=\@groups;return$after;
}
sub quota_apply {
 my($root,$p)=@_;my$alias=$p->{alias}//'source/0';my$action=$p->{action}//'';fail('INVALID_INPUT','Unknown quota action')unless$action=~/\A(?:limit|enable|disable|rescan)\z/;my$before=quota_status($root);fail('QUOTA_INCONSISTENT','Quota rescan or inconsistent state blocks changes')if$before->{rescan_running}||($action!~/\A(?:rescan|disable)\z/&&!$before->{consistent});my$path='/btrd/'.$alias;
 if($action eq'limit'){fail('INVALID_INPUT','Invalid qgroup limit')unless($p->{qgroup}//'')=~/\A\d+\/\d+\z/&&($p->{bytes}//'')=~/\A(?:none|0|[1-9][0-9]{0,19})\z/&&($p->{bytes}eq'none'||length($p->{bytes})<20||$p->{bytes}le'18446744073709551615');fail('QUOTA_DISABLED','Quota accounting disabled')unless$before->{enabled};command('/tools/btrfs-real','qgroup','limit',$p->{bytes},$p->{qgroup},$path);my$after=quota_groups($root,$alias);my($group)=grep{$_->{id}eq$p->{qgroup}}@{$after->{groups}};fail('READBACK_UNVERIFIED','Quota limit readback differs')unless$group&&(($p->{bytes}eq'none'&&!defined($group->{max_referenced}))||(defined($group->{max_referenced})&&$group->{max_referenced}eq$p->{bytes}));return{verified=>JSON::PP::true,state=>$after};}
 if($action eq'enable'){command('/tools/btrfs-real','quota','enable',$path);my$after=quota_status($root);fail('READBACK_UNVERIFIED','Quota enable did not read back')unless$after->{enabled};return{verified=>JSON::PP::true,state=>$after};}
 if($action eq'disable'){fail('QUOTA_DISABLED','Quota accounting disabled')unless$before->{enabled};command('/tools/btrfs-real','quota','disable',$path);my$after=quota_status($root);fail('READBACK_UNVERIFIED','Quota disable did not read back')if$after->{enabled};return{verified=>JSON::PP::true,state=>$after};}
 fail('QUOTA_DISABLED','Quota accounting disabled')unless$before->{enabled};fail('QUOTA_RESCAN_UNSUPPORTED','Simple quotas (squota) have no rescan')if($before->{mode}//'')eq'squota';
 # The kernel rescans in the background; the job does not wait for it and Refresh status follows it.
 command('/tools/btrfs-real','quota','rescan',$path);my$after=quota_groups($root,$alias);fail('READBACK_UNVERIFIED','Quota rescan did not start')unless$after->{rescan_running}||$after->{consistent};return{verified=>JSON::PP::true,state=>$after};
}
# Directory actions, translated from ZFS Director zfsm-directory.pl and zfsm-copy-confined.pl.
# Every change is one rename inside one subvolume; what is in between lives in a private folder
# .btrd-mutation-<48 hex> at the root of that subvolume, with its own journal.
use constant {FS_GETFLAGS=>0x80086601,FS_SETFLAGS=>0x40086602,FS_NOCOW=>0x00800000,BTRFS_SYNC=>0x9408};
sub shown {my($bytes)=@_;utf8::decode($bytes);return$bytes;}
sub mutation_name {return'.btrd-mutation-'.substr(Digest::SHA::sha256_hex($_[0]),0,48);}
sub reserved_name {return$_[0]eq'.btrfs-director'||index($_[0],'.btrd-')==0;}
sub dir_names {my($dir)=@_;opendir(my$d,anchor($dir))or fail('WORKFLOW_FAILED','Cannot read directory');my@names=entries($d);closedir($d);return@names;}
# Never follows a link and never crosses a mount.
sub open_in {
 my($dir,$name,$flags,$label)=@_;my$how=pack('Q<Q<Q<',$flags|O_CLOEXEC_LINUX,0,4|8|1);my$fd=syscall($nr{openat2},fileno($dir),$name,$how,length($how));
 if($fd<0){fail('NESTED_MOUNT','Mount inside the directory: '.shown($label))if$!==EXDEV;fail('IDENTITY_CHANGED','Entry changed: '.shown($label));}
 open(my$fh,'<&=',$fd)or fail('WORKFLOW_FAILED','Cannot retain pinned descriptor');return$fh;
}
# A directory of the same subvolume. Inode 2 is the empty stub a snapshot keeps in place of a nested subvolume.
sub inner_dir {
 my($dir,$name,$label,$tree)=@_;my$s=child_sig($dir,$name);
 fail('DIRECTORY_MISSING','No such directory: '.shown($label))unless$s;fail('DIRECTORY_SYMLINK','Symbolic links are refused: '.shown($label))if$s->{type}eq'symlink';fail('DIRECTORY_MISSING','Not a directory: '.shown($label))unless$s->{type}eq'directory';
 my$fh=open_in($dir,$name,O_RDONLY|O_DIRECTORY,$label);fail('NESTED_SUBVOLUME','Nested subvolume: '.shown($label))if$s->{ino}ne'2'&&btrfs_info($fh)->{subvol_id}ne$tree;return$fh;
}
sub directory_parent {
 my($root,$path)=@_;my@parts=split(m{/},$path);my$name=pop@parts;my$tree=btrfs_info($root)->{subvol_id};my$dir=$root;my$seen='';
 for my$part(@parts){$seen.=($seen eq''?'':'/').$part;$dir=inner_dir($dir,$part,$seen,$tree);}return($dir,$name,$tree);
}
sub selected_directory {
 my($root,$p)=@_;my$path=path_bytes($p->{path_token});fail('DIRECTORY_ROOT_FORBIDDEN','The root of a subvolume cannot be changed')if$path eq'';
 my($parent,$name,$tree)=directory_parent($root,$path);my$s=child_sig($parent,$name);
 if($s&&$s->{type}eq'directory'&&$s->{ino}eq'256'){fail('DIRECTORY_IS_SUBVOLUME','This is a subvolume, not an ordinary directory')if btrfs_info(open_in($parent,$name,O_RDONLY|O_DIRECTORY,$path))->{subvol_id}ne$tree;}
 my$fh=inner_dir($parent,$name,$path,$tree);my$identity={ino=>sig($fh)->{ino},subvol_id=>$tree};
 if($p->{expected}){fail('IDENTITY_CHANGED','The directory was replaced')unless($p->{expected}{ino}//'')eq$identity->{ino}&&($p->{expected}{subvol_id}//'')eq$tree;}
 return{parent=>$parent,name=>$name,fh=>$fh,tree=>$tree,path=>$path,identity=>$identity};
}
# Calls $visit for every entry below; refuses anything an action must never touch or lose.
sub walk_tree {
 my($dir,$label,$tree,$visit,$below)=@_;$below//='';
 for my$name(dir_names($dir)){my$path=$below eq''?$name:$below.'/'.$name;my$full=$label.'/'.$path;
  fail('SERVICE_DIRECTORY','Protected service directory: '.shown($full))if reserved_name($name);my$s=child_sig($dir,$name);fail('SOURCE_CHANGED','Entry disappeared: '.shown($full))unless$s;
  if($s->{type}eq'directory'){my$child=inner_dir($dir,$name,$full,$tree);$visit->($dir,$name,$path,$s);walk_tree($child,$label,$tree,$visit,$path);}else{$visit->($dir,$name,$path,$s);}
 }
}
sub link_count {my($dir,$name)=@_;my@st=lstat(anchor($dir).'/'.$name);fail('SOURCE_CHANGED','Entry disappeared')unless@st;return$st[3];}
sub tree_facts {
 my($fh,$label,$tree,$devices,$budget)=@_;my$began=time;my%seen;my$f={complete=>JSON::PP::true,entries=>0,bytes=>0,fifos=>0,sockets=>0,hardlinks_outside=>0};
 eval{walk_tree($fh,$label,$tree,sub{my($dir,$name,$path,$s)=@_;die"BUDGET\n"if defined$budget&&time-$began>=$budget;++$f->{entries};
  if($s->{type}eq'file'){$f->{bytes}+=$s->{size};my$links=link_count($dir,$name);$seen{$s->{ino}}//=$links;--$seen{$s->{ino}};}
  elsif($s->{type}eq'special'){if(S_ISFIFO($s->{mode})){++$f->{fifos}}elsif(S_ISSOCK($s->{mode})){++$f->{sockets}}else{fail('UNSUPPORTED_FILE_TYPE','Device files cannot be converted: '.shown($label.'/'.$path))if$devices;}}
 });1}or do{die$@unless$@ eq"BUDGET\n";$f->{complete}=JSON::PP::false;};
 $f->{hardlinks_outside}=scalar grep{$_>0}values%seen;return$f;
}
# Cheap proof that nothing was written: every entry with inode, size and both times. The ctime of the
# selected directory itself changes when it is renamed and is left out.
sub tree_signature {
 my($fh,$label,$tree)=@_;my$digest=Digest::SHA->new(256);my$add=sub{my($path,$s,$top)=@_;$digest->add($json->encode([token($path),$s->{ino},$s->{mode},$s->{uid},$s->{gid},$s->{type}eq'directory'?0:$s->{size},$s->{mtime},$top?'':$s->{ctime}]));};
 $add->('',sig($fh),1);walk_tree($fh,$label,$tree,sub{my($dir,$name,$path,$s)=@_;$add->($path,$s,0);});return$digest->hexdigest;
}
sub inode_flags {my($fh)=@_;my$v=pack('Q<',0);return 0 unless ioctl($fh,FS_GETFLAGS,$v);return unpack('L<',$v);}
sub set_nocow {my($fh)=@_;my$v=pack('Q<',inode_flags($fh)|FS_NOCOW);ioctl($fh,FS_SETFLAGS,$v)or fail('COPY_FAILED','Cannot keep the NOCOW attribute');}
# NOCOW cannot be added to a file with data, so folders and such files are created with it before the copy.
sub skeleton {
 my($source,$target)=@_;my$nocow=inode_flags($source)&FS_NOCOW;set_nocow($target)if$nocow&&!(inode_flags($target)&FS_NOCOW);
 for my$name(dir_names($source)){my$s=child_sig($source,$name);fail('SOURCE_CHANGED','Entry disappeared')unless$s;
  if($s->{type}eq'directory'){call('mkdirat',fileno($target),$name,0700);skeleton(open_beneath($source,$name,O_RDONLY|O_DIRECTORY,1),open_beneath($target,$name,O_RDONLY|O_DIRECTORY,1));}
  elsif($s->{type}eq'file'&&!$nocow){my$in=open_in($source,$name,O_RDONLY|O_NONBLOCK,$name);next unless inode_flags($in)&FS_NOCOW;sysopen(my$out,anchor($target).'/'.$name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('COPY_FAILED','Cannot create a NOCOW file');set_nocow($out);}
 }
}
sub copy_tree {
 my($source,$target)=@_;pipe(my$read,my$write)or fail('COPY_FAILED','Create copy pipe');my$pid=fork();fail('COPY_FAILED','Fork copy')unless defined$pid;
 if(!$pid){close$read;open(STDOUT,'>&',$write)or _exit(125);open(STDERR,'>&',$write)or _exit(125);close$write;fcntl($source,F_SETFD,0)or _exit(125);fcntl($target,F_SETFD,0)or _exit(125);exec{'/bin/cp'}'cp','-a','--reflink=auto','--sparse=auto','--',anchor($source).'/.',anchor($target) or _exit(127);}
 close$write;my$out='';while(1){my$n=sysread($read,my$part,65536);last unless$n;$out.=$part if length($out)<65536;}close$read;waitpid($pid,0);
 if($?){fail('NO_SPACE','Not enough space to copy the directory')if$out=~/No space left on device|Disk quota exceeded/;my($line)=split(/\n/,$out);fail('COPY_FAILED','Copy failed; the original is untouched: '.shown($line//''));}
}
sub copied_entry {
 my($dir,$name,$s,$label)=@_;my$m={map{$_=>$s->{$_}}qw(type mode uid gid mtime)};
 if($s->{type}eq'file'||$s->{type}eq'directory'){my$fh=$name eq''?$dir:open_in($dir,$name,O_RDONLY|($s->{type}eq'directory'?O_DIRECTORY:O_NONBLOCK),$label);$m->{xattrs}=xattrs($fh);$m->{nocow}=(inode_flags($fh)&FS_NOCOW)?1:0;
  if($s->{type}eq'file'){$m->{size}=$s->{size};my$digest=Digest::SHA->new(256);$digest->addfile($fh);$m->{sha256}=$digest->hexdigest;}}
 elsif($s->{type}eq'symlink'){my$full=anchor($dir).'/'.$name;$m->{link}=token(readlink($full)//fail('SOURCE_CHANGED','Symbolic link changed'));$m->{xattrs}=xattrs(undef,$full);}
 # Properties Btrfs inherits from the parent folder are not user attributes.
 delete$m->{xattrs}{token('btrfs.compression')}if$m->{xattrs};return$m;
}
sub same_entry {
 my($a,$b,$label)=@_;return if same_metadata($a,$b);my($field)=grep{$json->encode([$a->{$_}])ne$json->encode([$b->{$_}])}qw(type mode uid gid mtime size sha256 link xattrs nocow);
 fail('READBACK_UNVERIFIED','Copy differs from the original: '.shown($label).' ('.($field//'metadata').')');
}
# Both trees are read side by side, so memory does not grow with the number of files.
sub compare_trees {
 my($source,$target,$label,$digest,$groups)=@_;my@names=dir_names($source);fail('READBACK_UNVERIFIED','Copy differs from the original: '.shown($label).' (entries)')unless$json->encode([map{token($_)}@names])eq$json->encode([map{token($_)}dir_names($target)]);
 for my$name(@names){my$path=$label.'/'.$name;my$a=child_sig($source,$name);my$b=child_sig($target,$name);fail('SOURCE_CHANGED','Entry disappeared: '.shown($path))unless$a&&$b;
  my$ma=copied_entry($source,$name,$a,$path);my$mb=copied_entry($target,$name,$b,$path);
  if($a->{type}ne'directory'){$ma->{hardlink}=$groups->[0]{$a->{ino}}//=token($path);$mb->{hardlink}=$groups->[1]{$b->{ino}}//=token($path);fail('READBACK_UNVERIFIED','Copy differs from the original: '.shown($path).' (hardlink)')unless$ma->{hardlink}eq$mb->{hardlink};}
  same_entry($ma,$mb,$path);$digest->add($json->encode([token($path),$ma]));
  compare_trees(open_beneath($source,$name,O_RDONLY|O_DIRECTORY,1),open_beneath($target,$name,O_RDONLY|O_DIRECTORY,1),$path,$digest,$groups)if$a->{type}eq'directory';
 }
}
sub empty_private {
 my($root,$name)=@_;my$s=child_sig($root,$name);return 0 unless$s&&$s->{type}eq'directory'&&$s->{ino}ne'256'&&$s->{uid}==0&&($s->{mode}&07777)==0700;return!dir_names(open_in($root,$name,O_RDONLY|O_DIRECTORY,$name));
}
sub mutation_journal {
 my($dir)=@_;sysopen($journal,anchor($dir).'/journal.jsonl',O_WRONLY|O_APPEND|O_CREAT|O_NOFOLLOW,0600)or unsynced('Cannot open the transaction journal');my@st=stat($journal);fail('STATE_UNAVAILABLE','Transaction journal is not private')unless S_ISREG($st[2])&&$st[4]==0&&($st[2]&07777)==0600&&$st[3]==1;
 # A line cut by a crash must not swallow the next one.
 if($st[7]){sysopen(my$tail,anchor($dir).'/journal.jsonl',O_RDONLY|O_NOFOLLOW)or fail('STATE_UNAVAILABLE','Cannot read the transaction journal');sysseek($tail,-1,2);sysread($tail,my$last,1);print $journal "\n" if$last ne"\n";}
}
sub mutation_open {
 my($root,$job)=@_;my$name=mutation_name($job);my$existed=defined(child_sig($root,$name));my$dir=private_child($root,$name,1);mutation_journal($dir);
 if(!$existed||!(stat($journal))[7]){record({event=>'created',job_id=>$job,name=>$name});$dir->sync&&$root->sync or unsynced('Cannot sync the private folder');}return$dir;
}
# The journal of an existing private folder, proven root-owned and private before a line is believed.
sub private_journal {
 my($root,$name)=@_;my$s=child_sig($root,$name);return undef unless$s&&$s->{type}eq'directory'&&$s->{uid}==0&&($s->{mode}&07777)==0700;my$dir=open_in($root,$name,O_RDONLY|O_DIRECTORY,$name);
 my$m=child_sig($dir,'journal.jsonl');return undef unless$m&&$m->{type}eq'file'&&$m->{uid}==0&&($m->{mode}&07777)==0600&&$m->{size}<=4194304&&link_count($dir,'journal.jsonl')==1;
 my$fh=open_in($dir,'journal.jsonl',O_RDONLY,$name);binmode$fh;my$raw=do{local$/;<$fh>}//'';my@records=map{my$r=eval{$json->decode($_)};ref($r)eq'HASH'?$r:()}split(/\n/,$raw);return{dir=>$dir,raw=>$raw,records=>\@records};
}
sub journal_event {my($found,$event)=@_;my($r)=reverse grep{($_->{event}//'')eq$event}@{$found->{records}};return$r;}
# A line cut by a full disk or a power loss stays in the journal; only whole records prove anything.
sub completed_folder {
 my($root,$path)=@_;
 # Stopped between removing the journal and the folder: nothing is left to prove or to lose.
 return{dir=>open_in($root,$path,O_RDONLY|O_DIRECTORY,$path),raw=>'',records=>[],empty=>1}if$path=~/\A\.btrd-mutation-[a-f0-9]{48}\z/&&empty_private($root,$path);
 my$found=$path=~/\A\.btrd-mutation-[a-f0-9]{48}\z/?private_journal($root,$path):undef;my@lines=$found?split(/\n/,$found->{raw}):();
 my$ok=$found&&length($found->{raw})<=262144&&@lines<=4096&&!(grep{!/\A\{/}@lines)&&@{$found->{records}}&&($found->{records}[-1]{event}//'')eq'completed'&&!(grep{mutation_name($_->{job_id}//'')ne$path}@{$found->{records}})&&join("\0",dir_names($found->{dir}))eq'journal.jsonl';
 fail('CLEANUP_NOT_ELIGIBLE','Only a completed journal-only recovery folder can be cleaned')unless$ok;return$found;
}
# A private folder whose files may be deleted on request. The only subvolume it may hold is the partial
# copy recorded in its own journal; a retained original snapshot is never removed here.
sub retained_folder {
 my($root,$name,$quick)=@_;my$found=private_journal($root,$name);
 # Stopped between creating the folder and its first line.
 return({dir=>open_in($root,$name,O_RDONLY|O_DIRECTORY,$name),raw=>'',records=>[]},undef,btrfs_info($root)->{subvol_id})if empty_private($root,$name);
 my$first=$found?$found->{records}[0]:undef;
 my$mine=$first&&($name=~/\A\.btrd-mutation-[a-f0-9]{48}\z/?($first->{event}//'')eq'created'&&mutation_name($first->{job_id}//'')eq$name:$name=~/\A\.btrd-restore-(j[a-f0-9]{40})\z/&&($first->{event}//'')eq'intent'&&($first->{job_id}//'')eq$1);
 fail('SERVICE_DIRECTORY','Protected service directory: '.shown($name))unless$mine;my$tree=btrfs_info($root)->{subvol_id};
 my$object=child_sig($found->{dir},'object');my$staged;
 if($object&&$object->{type}eq'directory'&&$object->{ino}eq'256'){$staged=open_beneath($found->{dir},'object',O_RDONLY|O_DIRECTORY,1);fail('NESTED_SUBVOLUME','Unrecorded subvolume: '.shown($name.'/object'))unless recorded_copy($found,$staged);}
 for my$entry(dir_names($found->{dir})){next if$staged&&$entry eq'object';my$s=child_sig($found->{dir},$entry);next unless$s&&$s->{type}eq'directory';
  # A subvolume here is refused even by a preview; only the deeper walk is left to the worker.
  my$inner=inner_dir($found->{dir},$entry,$name.'/'.$entry,$tree);walk_tree($inner,$name.'/'.$entry,$tree,sub{})unless$quick;}
 return($found,$staged,$tree);
}
sub recorded_copy {
 my($found,$staged)=@_;my$info=btrfs_info($staged);my$r=journal_event($found,'staged');return 1 if$r&&($r->{uuid}//'')eq$info->{uuid};
 # Stopped between creating the subvolume and recording it: it is ours only while still empty.
 return journal_event($found,'staging-intent')&&!dir_names($staged);
}
sub unlink_at {my($dir,$name,$flags,$label)=@_;syscall($nr{unlinkat},fileno($dir),$name,$flags)==0 or fail('DELETE_INCOMPLETE','Directory contents changed; remaining objects retained: '.shown($label).' ('."$!".')');}
# rmdir would delete an empty subvolume, so every directory is proven to be one of ours first.
sub remove_tree {
 my($dir,$tree,$label)=@_;
 for my$name(dir_names($dir)){my$path=$label.'/'.$name;my$s=child_sig($dir,$name);next unless$s;
  if($s->{type}eq'directory'){remove_tree(inner_dir($dir,$name,$path,$tree),$tree,$path);unlink_at($dir,$name,0x200,$path);}else{unlink_at($dir,$name,0,$path);}}
}
sub rename_at {
 my($from,$old,$to,$new,$flags)=@_;my$r=syscall($nr{renameat2},fileno($from),$old,fileno($to),$new,$flags);
 if($r<0){fail('NAME_OCCUPIED','Destination exists')if$!==EEXIST;fail('NO_SPACE','Not enough space for the rename')if$!==ENOSPC;fail('PUBLISH_FAILED','Rename refused: '."$!");}
 $from->sync&&$to->sync or unsynced('Directory sync failed');
}
sub free_name {
 my($parent,$name,$stamp,$job,$kind)=@_;$kind//='_archived_';
 for my$extra('',map{'_'.substr($job,1,8).($_?"_$_":'')}0..9){my$suffix=$kind.$stamp.$extra;my$stem=$name;while(length($stem)+length($suffix)>255){$stem=substr($stem,0,length($stem)-1);$stem=substr($stem,0,length($stem)-1)while length($stem)&&(ord(substr($stem,-1))&0xC0)==0x80;$stem=~s/[\xC0-\xFF]\z//;}return$stem.$suffix unless child_sig($parent,$stem.$suffix);}
 fail('NAME_OCCUPIED','No free name for the retained original');
}
# A copy that was exchanged into place may have been written to: it goes only while it still holds what was verified.
sub copy_as_verified {
 my($found,$staged,$label)=@_;my$live=0;
 for my$r(@{$found->{records}}){my$event=$r->{event}//'';$live=0 if$event eq'staged';$live=1 if$event eq'exchange-intent';}
 return 1 unless$live;my$verified=journal_event($found,'copy-verified');return 0 unless$verified;
 return eval{my$digest=Digest::SHA->new(256);compare_trees($staged,$staged,$label,$digest,[{},{}]);$digest->hexdigest eq($verified->{manifest_sha256}//'')};
}
sub conversion_state {
 my($root,$p)=@_;my$path=path_bytes($p->{path_token});my$expected=$p->{expected}//{};my$r={state=>'unknown',staged=>JSON::PP::false};
 my($parent,$name,$tree)=directory_parent($root,$path);return$r unless($expected->{subvol_id}//'')eq$tree;my$live=child_sig($parent,$name);return$r unless$live&&$live->{type}eq'directory';
 my$folder=mutation_name($p->{job_id});my$found=private_journal($root,$folder);fail('RECOVERY_REQUIRED','The private folder of this job cannot be authenticated')if!$found&&child_sig($root,$folder)&&!empty_private($root,$folder);
 # Every copy an earlier run set aside, so that a run which stopped before it named one does not lose its name.
 if($found){my$up=$path;$up=~s{[^/]*\z}{};my@kept=map{my$n=path_bytes($_->{name_token});journal_event($found,'copy-kept')||child_sig($parent,$n)?token($up.$n):()}grep{($_->{event}//'')eq'copy-keep-intent'}@{$found->{records}};$r->{kept_copy_tokens}=\@kept if@kept;}
 my$object=$found?child_sig($found->{dir},'object'):undef;my$fh=open_in($parent,$name,O_RDONLY|O_DIRECTORY,$path);my$info=btrfs_info($fh);
 if($info->{subvol_id}eq$tree&&$live->{ino}eq($expected->{ino}//'')){$r->{state}='original';$r->{staged}=$object?JSON::PP::true:JSON::PP::false;return$r;}
 my$copy=$found?journal_event($found,'staged'):undef;return$r unless$copy&&$live->{ino}eq'256'&&$info->{uuid}eq($copy->{uuid}//'');
 if($object&&$object->{ino}eq$expected->{ino}){$r->{state}='swapped';return$r;}
 for my$entry(dir_names($parent)){my$s=child_sig($parent,$entry);next unless$s&&$s->{type}eq'directory'&&$s->{ino}eq$expected->{ino};$r->{state}='published';my$up=$path;$up=~s{[^/]*\z}{};$r->{archived_token}=token($up.$entry);return$r;}
 $r->{state}='published'if journal_event($found,'completed');return$r;
}
sub directory_operation {
 my($p,$op)=@_;fail('INVALID_SCOPE','Fixed source alias required')unless($p->{alias}//'')eq'source/0';my$root=alias_root('source/0');my$action=substr($op,10);
 if($action eq'plan'){
  my$kind=$p->{action}//'';
  if($kind eq'cleanup'){my$path=path_bytes($p->{path_token});my$found=completed_folder($root,$path);return{identity=>{ino=>sig($found->{dir})->{ino},subvol_id=>btrfs_info($root)->{subvol_id}},entries=>1,journal_sha256=>Digest::SHA::sha256_hex($found->{raw}),journal_base64=>MIME::Base64::encode_base64($found->{raw},'')};}
  if($kind eq'retained'){my$name=path_bytes($p->{path_token});my($found,$staged,$tree)=retained_folder($root,$name,defined$p->{budget});return{identity=>{ino=>sig($found->{dir})->{ino},subvol_id=>$tree},empty=>JSON::PP::false};}
  my$d=selected_directory($root,$p);my$facts=tree_facts($d->{fh},$d->{path},$d->{tree},$kind eq'convert',$p->{budget});
  if($kind eq'move'){my$to=path_bytes($p->{destination_token});my($parent,$name,$tree)=directory_parent($root,$to);fail('NESTED_SUBVOLUME','The destination is in another subvolume')unless btrfs_info($parent)->{subvol_id}eq$d->{tree};fail('DESTINATION_EXISTS','Destination already exists: '.shown($to))if child_sig($parent,$name);}
  return{%$facts,identity=>$d->{identity},empty=>dir_names($d->{fh})?JSON::PP::false:JSON::PP::true};
 }
 fail('INVALID_INPUT','Durable job ID required')unless($p->{job_id}//'')=~/\Aj[a-f0-9]{40}\z/;my$job=$p->{job_id};
 return conversion_state($root,$p)if$action eq'state';
 if($action eq'cleanup'){my$path=path_bytes($p->{path_token});my$found=completed_folder($root,$path);fail('REVIEW_SCOPE_CHANGED','The recovery journal changed after the preview')unless Digest::SHA::sha256_hex($found->{raw})eq($p->{expected_journal_sha256}//'');unlink_at($found->{dir},'journal.jsonl',0,$path)unless$found->{empty};unlink_at($root,$path,0x200,$path);$root->sync or unsynced('Directory sync failed');return{verified=>JSON::PP::true};}
 if($action eq'move'){
  my$d=selected_directory($root,$p);walk_tree($d->{fh},$d->{path},$d->{tree},sub{});my$to=path_bytes($p->{destination_token});my($target,$leaf,$tree)=directory_parent($root,$to);fail('NESTED_SUBVOLUME','The destination is in another subvolume')unless btrfs_info($target)->{subvol_id}eq$d->{tree};fail('DESTINATION_EXISTS','Destination already exists: '.shown($to))if child_sig($target,$leaf);
  my$folder=mutation_open($root,$job);record({event=>'move-intent',job_id=>$job,path_token=>$p->{path_token},destination_token=>$p->{destination_token},identity=>$d->{identity}});
  rename_at($d->{parent},$d->{name},$target,$leaf,1);my$moved=child_sig($target,$leaf);
  if(!$moved||$moved->{ino}ne$d->{identity}{ino}){rename_at($target,$leaf,$d->{parent},$d->{name},1);fail('IDENTITY_CHANGED','The directory was replaced during the move; it was put back');}
  record({event=>'moved',job_id=>$job});record({event=>'completed',job_id=>$job});return{verified=>JSON::PP::true};
 }
 if($action eq'delete'){
  if($p->{retained}){
   my$name=path_bytes($p->{path_token});my($found,$staged,$tree)=retained_folder($root,$name);fail('IDENTITY_CHANGED','The folder was replaced')unless sig($found->{dir})->{ino}eq($p->{expected}{ino}//'');
   my$saved=length($found->{raw})&&length($found->{raw})<=65536?MIME::Base64::encode_base64($found->{raw},''):undef;
   if($staged){remove_tree($staged,btrfs_info($staged)->{subvol_id},$name.'/object');unlink_at($found->{dir},'object',0x200,$name.'/object');}
   remove_tree($found->{dir},$tree,$name);unlink_at($root,$name,0x200,$name);$root->sync or unsynced('Directory sync failed');return{verified=>JSON::PP::true,($saved?(journal_base64=>$saved):())};
  }
  my$d=selected_directory($root,$p);walk_tree($d->{fh},$d->{path},$d->{tree},sub{});fail('DIRECTORY_NOT_EMPTY','Directory is not empty; recursive deletion is required')if!$p->{recursive}&&dir_names($d->{fh});
  my$folder=mutation_open($root,$job);record({event=>'delete-intent',job_id=>$job,path_token=>$p->{path_token},identity=>$d->{identity}});
  rename_at($d->{parent},$d->{name},$folder,'slot',1);my$captured=child_sig($folder,'slot');
  if(!$captured||$captured->{ino}ne$d->{identity}{ino}){rename_at($folder,'slot',$d->{parent},$d->{name},1);fail('IDENTITY_CHANGED','The directory was replaced; it was put back');}
  record({event=>'captured',job_id=>$job});
  if(!$p->{recursive}&&dir_names($d->{fh})){rename_at($folder,'slot',$d->{parent},$d->{name},1);fail('DIRECTORY_NOT_EMPTY','Directory is not empty; recursive deletion is required');}
  remove_tree($d->{fh},$d->{tree},$d->{path});unlink_at($folder,'slot',0x200,$d->{path});$folder->sync or unsynced('Directory sync failed');record({event=>'deleted',job_id=>$job});record({event=>'completed',job_id=>$job});return{verified=>JSON::PP::true};
 }
 if($action eq'copy'){
  my$d=selected_directory($root,$p);tree_facts($d->{fh},$d->{path},$d->{tree},1);my$before=tree_signature($d->{fh},$d->{path},$d->{tree});
  my$folder=mutation_open($root,$job);fail('RECOVERY_REQUIRED','A partial copy already exists')if child_sig($folder,'object');
  record({event=>'staging-intent',job_id=>$job,path_token=>$p->{path_token},identity=>$d->{identity}});my$staged=create_subvolume_fd($folder,undef,1);my$info=btrfs_info($staged);record({event=>'staged',job_id=>$job,uuid=>$info->{uuid},subvol_id=>$info->{subvol_id}});
  skeleton($d->{fh},$staged);copy_tree($d->{fh},$staged);record({event=>'copied',job_id=>$job});
  my$digest=Digest::SHA->new(256);my$top=copied_entry($d->{fh},'',sig($d->{fh}),$d->{path});same_entry($top,copied_entry($staged,'',sig($staged),$d->{path}),$d->{path});compare_trees($d->{fh},$staged,$d->{path},$digest,[{},{}]);
  fail('SOURCE_CHANGED','Source changed during copy or verification; nothing was replaced')unless tree_signature($d->{fh},$d->{path},$d->{tree})eq$before;
  ioctl($staged,BTRFS_SYNC,0)or unsynced('Cannot sync the copy');my$manifest=$digest->hexdigest;record({event=>'copy-verified',job_id=>$job,signature=>$before,manifest_sha256=>$manifest});
  return{verified=>JSON::PP::true,manifest_sha256=>$manifest,uuid=>$info->{uuid}};
 }
 if($action eq'discard'){
  my$state=conversion_state($root,$p);fail('CONVERSION_STATE_UNKNOWN','Only the partial copy of an untouched original can be removed')unless$state->{state}eq'original';
  my$folder=mutation_name($job);
  # Cancel with nothing copied: the journal is finished so that the folder can be removed like any completed one.
  return{verified=>JSON::PP::true}if$p->{close}&&(!child_sig($root,$folder)||empty_private($root,$folder));
  my$found=private_journal($root,$folder);fail('RECOVERY_REQUIRED','The private folder of this job cannot be authenticated')unless$found;
  if($p->{close}){fail('RECOVERY_REQUIRED','The private folder holds more than its journal')unless join("\0",dir_names($found->{dir}))eq'journal.jsonl';mutation_journal($found->{dir});record({event=>'cancelled',job_id=>$job});record({event=>'completed',job_id=>$job});return{verified=>JSON::PP::true};}
  my$staged=open_beneath($found->{dir},'object',O_RDONLY|O_DIRECTORY,1);fail('NESTED_SUBVOLUME','Unrecorded object in the private folder')unless sig($staged)->{ino}eq'256'&&recorded_copy($found,$staged);
  mutation_journal($found->{dir});
  unless(copy_as_verified($found,$staged,path_bytes($p->{path_token}))){
   fail('INVALID_INPUT','Archive time required')unless($p->{archive_stamp}//'')=~/\A[0-9]{8}-[0-9]{6}\z/;my$path=path_bytes($p->{path_token});my($parent,$name)=directory_parent($root,$path);
   my$kept=free_name($parent,$name,$p->{archive_stamp},$job,'_copy_');record({event=>'copy-keep-intent',job_id=>$job,name_token=>token($kept)});rename_at($found->{dir},'object',$parent,$kept,1);record({event=>'copy-kept',job_id=>$job});
   my$up=$path;$up=~s{[^/]*\z}{};return{verified=>JSON::PP::true,kept_copy_token=>token($up.$kept)};
  }
  record({event=>'discard-intent',job_id=>$job});remove_tree($staged,btrfs_info($staged)->{subvol_id},$folder.'/object');unlink_at($found->{dir},'object',0x200,$folder);$found->{dir}->sync or unsynced('Directory sync failed');record({event=>'discarded',job_id=>$job});return{verified=>JSON::PP::true};
 }
 fail('CAPABILITY_UNAVAILABLE','Unknown directory operation')unless$action eq'publish';
 fail('INVALID_INPUT','Archive time required')unless($p->{archive_stamp}//'')=~/\A[0-9]{8}-[0-9]{6}\z/;
 my$state=conversion_state($root,$p)->{state};fail('CONVERSION_STATE_UNKNOWN','The directory is neither the original nor the copy of this job; nothing is changed')unless$state=~/\A(?:original|swapped|published)\z/;
 if($state eq'published'){
  my$seen=conversion_state($root,$p);my$found=private_journal($root,mutation_name($job));
  if($found&&!journal_event($found,'completed')){mutation_journal($found->{dir});record({event=>'completed',job_id=>$job});}
  return{verified=>JSON::PP::true,archived_token=>$seen->{archived_token},$found&&journal_event($found,'original-changed')?(original_changed=>JSON::PP::true):()};
 }
 my$path=path_bytes($p->{path_token});my($parent,$name,$tree)=directory_parent($root,$path);my$folder=mutation_name($job);my$found=private_journal($root,$folder);fail('RECOVERY_REQUIRED','The private folder of this job cannot be authenticated')unless$found;
 my$verified=journal_event($found,'copy-verified');fail('RECOVERY_REQUIRED','No verified copy is recorded')unless$verified;mutation_journal($found->{dir});
 if($state eq'original'){
  my$d=selected_directory($root,$p);fail('SOURCE_CHANGED','Source changed after verification; nothing was replaced')unless tree_signature($d->{fh},$path,$tree)eq$verified->{signature};
  my$staged=open_beneath($found->{dir},'object',O_RDONLY|O_DIRECTORY,1);fail('RECOVERY_REQUIRED','The verified copy is not in place')unless sig($staged)->{ino}eq'256'&&recorded_copy($found,$staged);
  record({event=>'exchange-intent',job_id=>$job});my$object='object';rename_at($parent,$name,$found->{dir},$object,2);
  # The original is now private: prove it is the reviewed one and still unwritten, or swap back.
  my$old=child_sig($found->{dir},'object');my$proven=$old&&$old->{ino}eq$d->{identity}{ino}&&eval{tree_signature($d->{fh},$path,$tree)eq$verified->{signature}};
  if(!$proven){rename_at($parent,$name,$found->{dir},$object,2);fail('SOURCE_CHANGED','Source changed during the swap; it was swapped back');}
  record({event=>'exchanged',job_id=>$job});
 }
 else{
  # Stopped right after the exchange: the original is checked again. A difference does not undo the publication.
  my$old=open_beneath($found->{dir},'object',O_RDONLY|O_DIRECTORY,1);
  record({event=>'original-changed',job_id=>$job})unless eval{tree_signature($old,$path,$tree)eq$verified->{signature}};
 }
 my$archived=free_name($parent,$name,$p->{archive_stamp},$job);my$object='object';record({event=>'archive-intent',job_id=>$job,name_token=>token($archived)});rename_at($found->{dir},$object,$parent,$archived,1);record({event=>'archived',job_id=>$job});record({event=>'completed',job_id=>$job});
 my$changed=journal_event(private_journal($root,$folder),'original-changed');
 my$up=$path;$up=~s{[^/]*\z}{};return{verified=>JSON::PP::true,archived_token=>token($up.$archived),$changed?(original_changed=>JSON::PP::true):()};
}

# Rollback (design notes A, G). Every name is reached from the pinned filesystem root and
# compared by subvolume UUID; a missing or non-subvolume name has no UUID.
sub subvolume_at {my($dir,$name)=@_;my$s=child_sig($dir,$name);return''unless$s&&$s->{type}eq'directory'&&$s->{ino}eq'256';return btrfs_info(open_beneath($dir,$name,O_RDONLY|O_DIRECTORY,1))->{uuid};}
sub nested_parts {my($token)=@_;my@parts=split(m{/},path_bytes($token));fail('INVALID_INPUT','Nested path required')unless@parts;return@parts;}
sub nested_at {my($root,$token)=@_;my@parts=nested_parts($token);my$leaf=pop@parts;my$dir=$root;for my$part(@parts){my$s=child_sig($dir,$part);return''unless$s&&$s->{type}eq'directory'&&$s->{ino}ne'2';$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,1);}return subvolume_at($dir,$leaf);}
sub rollback_rename {my($from,$old,$to,$new,$flags,$code)=@_;my$r=syscall($nr{renameat2},fileno($from),$old,fileno($to),$new,$flags);fail($!==ENOSPC||$!==EDQUOT?'NO_SPACE':$code,"Rename refused: $!")if$r<0;$from->sync&&$to->sync or unsynced('Directory sync failed');}
# A folder the snapshot lacks gets the owner, mode, ACLs and xattrs it has in the other version.
sub clone_directory {
 my($from,$parent,$name)=@_;my$to=mkdirat($parent,$name,0700);my@s=stat($from)or fail('METADATA_FAILED','Cannot read directory metadata');chown($s[4],$s[5],$to)==1&&chmod($s[2]&07777,$to)==1 or fail('METADATA_FAILED','Cannot set directory owner or mode');
 my$wanted=xattrs($from);for my$n(keys%{xattrs($to)}){next if exists$wanted->{$n};my$s=$n;$s=~tr{-_}{+/};my$attr=MIME::Base64::decode_base64($s);call('fremovexattr',fileno($to),$attr);}
 for my$n(sort keys%$wanted){my$s=$n;$s=~tr{-_}{+/};my$attr=MIME::Base64::decode_base64($s);my$value=MIME::Base64::decode_base64($wanted->{$n});call('fsetxattr',fileno($to),$attr,$value,length($value),0);}
 $to->sync&&$parent->sync or unsynced('Directory sync failed');return$to;
}
# Move each listed nested subvolume into $to_root, one journal record per move. One already there is left alone.
sub carry_nested {
 my($from_root,$to_root,$nested)=@_;
 for my$row(@$nested){
  my$uuid=$row->{uuid}//'';next if nested_at($to_root,$row->{path})eq$uuid;fail('ROLLBACK_STATE_UNKNOWN','A nested subvolume is in neither version')unless nested_at($from_root,$row->{path})eq$uuid;
  my@parts=nested_parts($row->{path});my$leaf=pop@parts;my($from,$to)=($from_root,$to_root);
  for my$part(@parts){$from=open_beneath($from,$part,O_RDONLY|O_DIRECTORY,0);my$s=child_sig($to,$part);if(!$s){$to=clone_directory($from,$to,$part);next;}fail('ROLLBACK_MOVE_REFUSED','A file or a subvolume is on the way to a nested subvolume')unless$s->{type}eq'directory'&&$s->{ino}ne'2';$to=open_beneath($to,$part,O_RDONLY|O_DIRECTORY,0);}
  my$move={uuid=>$uuid,path=>$row->{path}};record({event=>'rollback-move-intent',recovery=>{rollback=>$move}});
  # Replaces the empty placeholder a snapshot holds, or an empty folder; the kernel refuses anything else.
  rollback_rename($from,$leaf,$to,$leaf,0,'ROLLBACK_MOVE_REFUSED');fail('ROLLBACK_STATE_UNKNOWN','The moved nested subvolume did not read back')unless subvolume_at($to,$leaf)eq$uuid;record({event=>'rollback-moved',recovery=>{rollback=>$move}});
 }
}
# What stands where a nested subvolume is to go.
sub nested_place {
 my($root,$token)=@_;my@parts=nested_parts($token);my$leaf=pop@parts;my$dir=$root;
 for my$part(@parts){my$s=child_sig($dir,$part);return'free'unless$s;return$s->{type}eq'directory'?'placeholder parent':$s->{type}.' on the way'if$s->{type}ne'directory'||$s->{ino}eq'2';$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,1);}
 my$s=child_sig($dir,$leaf);return!$s?'free':$s->{type}ne'directory'?$s->{type}:$s->{ino}eq'2'?'empty':$s->{ino}eq'256'?'subvolume':names(open_beneath($dir,$leaf,O_RDONLY|O_DIRECTORY,0))?'folder that is not empty':'empty';
}
# Move what can be moved; returns a row for each nested subvolume that stays behind. One that is no longer at its
# place in the other version was renamed or deleted by the user: the caller finds it by UUID.
sub carry_each {
 my($from_root,$to_root,$nested)=@_;my@unmoved;
 for my$row(@$nested){
  next unless nested_at($from_root,$row->{path})eq$row->{uuid};
  next if eval{carry_nested($from_root,$to_root,[$row]);1};my$error=$@;my$why=eval{$json->decode($error)};
  die$error unless ref($why)eq'HASH'&&$why->{code}ne'ROLLBACK_STATE_UNKNOWN';next if nested_at($to_root,$row->{path})eq$row->{uuid};
  my$place=$why->{code}eq'NO_SPACE'?'no space':nested_place($to_root,$row->{path});push@unmoved,{path=>$row->{path},reason=>$place eq'free'||$place eq'empty'?$why->{message}:$place};
 }
 return\@unmoved;
}
# What the journal of this job on the boot device says. An unreadable line proves nothing.
sub rollback_journal {
 my($p)=@_;my%event;my$damaged=1;my$preserving='';
 eval{my$dir=state_journals($p->{job_state_alias}//'');sysopen(my$fh,anchor($dir).'/'.$native_job_id.'.jsonl',O_RDONLY|O_NOFOLLOW)or die"journal\n";$damaged=0;
  while(my$line=<$fh>){my$row=eval{$json->decode($line)};if(ref($row)ne'HASH'){$damaged=1;next;}$event{$row->{event}//''}=1;$preserving=$row->{recovery}{rollback}{new_uuid}//''if($row->{event}//'')eq'rollback-preserve-intent';}1}or$damaged=1;
 return($damaged||($event{'rollback-swap-intent'}&&!$event{'rollback-swap-refused'}),$preserving);
}
sub rollback_check {
 my($p)=@_;my$root=alias_root($p->{alias}//'');fail('SNAPSHOT_READONLY_REQUIRED','Rollback requires a read-only snapshot')unless btrfs_info($root)->{ro};fail('INVALID_INPUT','Nested list required')unless ref($p->{nested})eq'ARRAY';my%states;
 $states{$_}=nested_place($root,$_)for@{$p->{nested}};
 return{states=>\%states};
}
sub rollback_default_guard {
 my($live_fh)=@_;
 my$out=eval{command('/tools/btrfs-real','subvolume','get-default','/btrd/targets/create-fs')};
 fail('DEFAULT_SUBVOLUME_UNKNOWN','The filesystem default subvolume could not be verified')unless defined$out&&$out=~/^ID ([1-9][0-9]{0,19})(?:\s|\(|$)/m;
 my$default=$1;
 fail('DEFAULT_SUBVOLUME_UNKNOWN','The filesystem default subvolume could not be verified')if(length($default)==20&&$default gt'18446744073709551615')||(length($default)==1&&$default lt'5');
 fail('DEFAULT_SUBVOLUME_FORBIDDEN','The filesystem default subvolume cannot be rolled back')if btrfs_info($live_fh)->{subvol_id}eq$default;
}
sub rollback {
 my($p)=@_;my$step=$p->{step}//'';my$stage=$p->{stage_name}//'';my$kept=$p->{kept_name}//'';utf8::encode($kept)if utf8::is_utf8($kept);
 fail('INVALID_INPUT','Unknown rollback step')unless$step=~/\A(?:stage|swap|settle|abandon)\z/;fail('INVALID_INPUT','Invalid rollback names')unless$stage=~/\Arollback-[A-Za-z0-9_-]{1,96}\z/&&length($kept)<=255&&$kept=~/\A[^\0\/]*_[0-9]{8}-[0-9]{6}\z/;
 fail('INVALID_SCOPE','Fixed rollback aliases required')unless($p->{filesystem_alias}//'')eq'targets/create-fs'&&($p->{staging_alias}//'')eq'snapshots/staging';
 my($old,$new)=($p->{old_uuid}//'',$p->{new_uuid}//'');fail('INVALID_INPUT','Old subvolume UUID required')unless$old;my$nested=$p->{nested}//[];fail('INVALID_INPUT','Nested list required')unless ref($nested)eq'ARRAY';
 my$filesystem=alias_root($p->{filesystem_alias});my($approved)=grep{$_->{alias}eq$p->{staging_alias}}@{$request->{expected_scope}{roots}};fail('INVALID_SCOPE','Staging authority required')unless$approved;my$staging=staged_view_parent($filesystem,$p->{staging_token},$approved);
 my@st=stat($staging);fail('FOREIGN_NAMESPACE','Staging must be private')unless$st[4]==0&&($st[2]&07777)==0700;
 my$base=private_child($filesystem,'.btrfs-director',1);my$replaced=private_child($base,'replaced',1);
 my$facts=sub{return{old_uuid=>$old,new_uuid=>$new,source=>$p->{source_token},stage_name=>$stage,kept_name=>token($kept)};};
 my$subvolume=sub{my($dir,$name)=@_;return open_beneath($dir,$name,O_RDONLY|O_DIRECTORY,1);};
 if($step eq'abandon'){
  # Acknowledged: a version still in staging becomes a replaced one. It is found by UUID; the live path is not needed.
  my$name=path_bytes($p->{found_token});fail('INVALID_INPUT','A name in staging is required')unless$name=~m{\A[^/\0]+\z}&&$name ne'.'&&$name ne'..';
  # A repeat after an interrupted one finds it moved already: it only has to be sealed.
  my$uuid=subvolume_at($replaced,$kept);
  unless($uuid ne''&&($uuid eq$old||$uuid eq$new)){
   $uuid=subvolume_at($staging,$name);fail('ROLLBACK_STATE_UNKNOWN','Staging does not hold a version of this rollback')unless$uuid ne''&&($uuid eq$old||$uuid eq$new);
   record({event=>'rollback-abandon-intent',recovery=>{rollback=>$facts->()}});rollback_rename($staging,$name,$replaced,$kept,1,'NAME_OCCUPIED');
  }
  my$fh=$subvolume->($replaced,$kept);if(!btrfs_info($fh)->{ro}){record({event=>'rollback-seal-intent',recovery=>{rollback=>$facts->()}});set_subvolume_readonly($fh);}record({event=>'rollback-abandoned',recovery=>{rollback=>$facts->()}});return{verified=>JSON::PP::true,uuid=>$uuid};
 }
 my@parts=split(m{/},path_bytes($p->{source_token}));my$leaf=pop@parts;fail('TOP_LEVEL_FORBIDDEN','Rollback needs a subvolume below the mount')unless defined$leaf;
 # A renamed parent folder leaves settle nothing to compare with: that state is unknown, not a passing failure.
 my$parent=eval{open_beneath($filesystem,join('/',@parts),O_RDONLY|O_DIRECTORY,1)};unless($parent){my$error=$@;fail('ROLLBACK_STATE_UNKNOWN','The folder of the subvolume is not where it was')if$step eq'settle';die$error;}
 my$live=sub{subvolume_at($parent,$leaf)};my$staged=sub{subvolume_at($staging,$stage)};
 my$exchange=sub{rollback_rename($parent,$leaf,$staging,$stage,2,'ROLLBACK_SWAP_REFUSED');ioctl($filesystem,0x9408,0)or unsynced('Filesystem sync failed');};
 if($step eq'stage'){
  fail('IDENTITY_CHANGED','The subvolume changed')unless$live->()eq$old;fail('NAME_OCCUPIED','Rollback name is taken')if child_sig($staging,$stage)||child_sig($replaced,$kept);
  my$snapshot=alias_root('snapshots/rollback');fail('SNAPSHOT_READONLY_REQUIRED','Rollback requires a read-only snapshot')unless btrfs_info($snapshot)->{ro};
  record({event=>'rollback-stage-intent',recovery=>{rollback=>$facts->()}});my$args=pack('q<Q<Q<',fileno($snapshot),0,0).("\0"x32).$stage.("\0"x(4040-length$stage));ioctl($staging,0x50009417,$args)or fail('NAMESPACE_CREATE_FAILED',"Cannot create the staged snapshot: $!");
  $staging->sync or unsynced('Staging sync failed');my$info=btrfs_info($subvolume->($staging,$stage));$new=$info->{uuid};record({event=>'rollback-staged',recovery=>{rollback=>$facts->()}});return{verified=>JSON::PP::true,uuid=>$info->{uuid},subvol_id=>$info->{subvol_id}};
 }
 if($step eq'swap'){
  my$live_fh=eval{$subvolume->($parent,$leaf)};
  fail('IDENTITY_CHANGED','The subvolume or its staged copy changed')unless$live_fh&&sig($live_fh)->{ino}eq'256'&&btrfs_info($live_fh)->{uuid}eq$old&&$new&&$staged->()eq$new;
  rollback_default_guard($live_fh);
  close($live_fh);
  record({event=>'rollback-swap-intent',recovery=>{rollback=>$facts->()}});
  # A refused exchange is recorded: only then is it known that the new version was never at the live path.
  if(!eval{$exchange->();1}){my$error=$@;record({event=>'rollback-swap-refused',recovery=>{rollback=>$facts->()}})if$live->()eq$old&&$staged->()eq$new;die$error;}
  if($live->()ne$new||$staged->()ne$old){$exchange->();record({event=>'rollback-exchanged-back',recovery=>{rollback=>$facts->()}});fail('ROLLBACK_SWAP_REFUSED','The names did not hold the reviewed versions');}
  record({event=>'rollback-swapped',recovery=>{rollback=>$facts->()}});my$before=$subvolume->($staging,$stage);my$after=$subvolume->($parent,$leaf);
  if(!eval{carry_nested($before,$after,$nested);1}){my$error=$@;
   # Undone in reverse order, then exchanged back: the user keeps the old state. A failure here is left to settle.
   carry_nested($after,$before,[reverse@$nested]);$exchange->();record({event=>'rollback-exchanged-back',recovery=>{rollback=>$facts->()}});die$error;}
  return{verified=>JSON::PP::true};
 }
 # settle: never exchanges, never deletes the old version, and never deletes a version that was at the live path.
 my($was_live,$preserving)=rollback_journal($p);
 # A version the worker never recorded, moved by a settle that was interrupted before it was sealed or named.
 $new=$preserving if!$new&&$preserving&&subvolume_at($replaced,$kept)eq$preserving;
 if($new&&$live->()eq$new){
  if(subvolume_at($replaced,$kept)ne$old){
   fail('ROLLBACK_STATE_UNKNOWN','The old version is not where the rollback left it')unless$staged->()eq$old;
   my$unmoved=carry_each($subvolume->($staging,$stage),$subvolume->($parent,$leaf),$nested);
   # Both versions stay where they are; a later recovery continues from here.
   return{verified=>JSON::PP::true,state=>'unfinished',unmoved=>$unmoved}if@$unmoved;
   record({event=>'rollback-keep-intent',recovery=>{rollback=>$facts->()}});rollback_rename($staging,$stage,$replaced,$kept,1,'ROLLBACK_STATE_UNKNOWN');
  }
  my$old_fh=$subvolume->($replaced,$kept);
  # Only an interrupted Acknowledge puts it there with a nested subvolume inside: Acknowledge has to end it, it names them.
  for my$row(@$nested){fail('ROLLBACK_STATE_UNKNOWN','A nested subvolume is still in the replaced version')if nested_at($old_fh,$row->{path})eq$row->{uuid};}
  if(!btrfs_info($old_fh)->{ro}){record({event=>'rollback-seal-intent',recovery=>{rollback=>$facts->()}});set_subvolume_readonly($old_fh);}record({event=>'rollback-kept',recovery=>{rollback=>$facts->()}});return{verified=>JSON::PP::true,state=>'swapped'};
 }
 my$found=$staged->();
 if($found ne''&&($new?$found eq$new:$live->()eq$old)){
  my$unmoved=carry_each($subvolume->($staging,$stage),$subvolume->($parent,$leaf),$nested);
  return{verified=>JSON::PP::true,state=>'unfinished',unmoved=>$unmoved,reversed=>JSON::PP::true}if@$unmoved;
  if($was_live){
   # It may hold writes made while it was at the live path: kept like a replaced version, removed only by the user.
   $new||=$found;# Never recorded by the worker: it is sealed and named all the same.
   record({event=>'rollback-preserve-intent',recovery=>{rollback=>$facts->()}});rollback_rename($staging,$stage,$replaced,$kept,1,'ROLLBACK_STATE_UNKNOWN');
  }else{
   record({event=>'rollback-discard-intent',recovery=>{rollback=>$facts->()}});ioctl($staging,0x5000940f,pack('q<',0).$stage.("\0"x(4088-length$stage)))or fail('NAMESPACE_DELETE_FAILED',"Cannot remove the staged snapshot: $!");$staging->sync or unsynced('Staging sync failed');
  }
 }
 elsif(child_sig($staging,$stage)||$live->()ne$old){fail('ROLLBACK_STATE_UNKNOWN','The names do not hold the expected versions');}
 if($new&&subvolume_at($replaced,$kept)eq$new){
  my$fh=$subvolume->($replaced,$kept);if(!btrfs_info($fh)->{ro}){record({event=>'rollback-seal-intent',recovery=>{rollback=>$facts->()}});set_subvolume_readonly($fh);}record({event=>'rollback-preserved',recovery=>{rollback=>$facts->()}});
  return{verified=>JSON::PP::true,state=>'not-swapped',preserved=>JSON::PP::true,uuid=>$new};
 }
 return{verified=>JSON::PP::true,state=>'not-swapped'};
}

sub diff_unescape {
 my($s)=@_;
 $s=~s/\\(?:([0-7]{3})|x([0-9a-fA-F]{2})|(.))/defined$1?chr(oct($1)):defined$2?chr(hex($2)):$3 eq'a'?"\x07":$3 eq'b'?"\x08":$3 eq'e'?"\x1b":$3 eq'f'?"\x0c":$3 eq'n'?"\n":$3 eq'r'?"\r":$3 eq't'?"\t":$3 eq'v'?"\x0b":$3/ge;
 return$s;
}
sub diff_norm_path {
 my($raw,$root_prefix)=@_;my$p=diff_unescape($raw);$p=~s{\A(?:\./)+}{};
 if($root_prefix ne''&&($p eq$root_prefix||index($p,$root_prefix.'/')==0)){$p=$p eq$root_prefix?'':substr($p,length($root_prefix)+1);}
 $p=~s{\A/+}{};$p=~s{/+\z}{};return undef if$p eq''||$p eq'.'||index($p,"\0")>=0;
 my@parts=split(m{/},$p);for my$seg(@parts){return undef if$seg eq''||$seg eq'.'||$seg eq'..';}
 return undef if$parts[0]eq'.btrfs-director'||index($parts[0],'.btrd-')==0;
 return$p;
}
sub diff_tokens {
 my($line)=@_;my(@tok,$cur,$in);$cur='';$in=0;my$len=length($line);
 for(my$i=0;$i<$len;$i++){my$c=substr($line,$i,1);if($c eq'\\'&&$i+1<$len){$cur.=$c.substr($line,$i+1,1);$i++;$in=1;next;}if($c eq' '||$c eq"\t"){if($in){push@tok,$cur;$cur='';$in=0;}next;}$cur.=$c;$in=1;}
 push@tok,$cur if$in;return\@tok;
}
sub diff_parse_stream {
 my($rr,$prefix_bytes,$prefix,$limit)=@_;
 $limit=100000 if!defined($limit)||$limit<1||$limit>100000;
 my(%objs,%kids,%del,%ofolders,%orig_map,%temp_new);my($root_prefix,$overflow)=('',0);
 my%ocounts=(total=>0,added=>0,modified=>0,deleted=>0,renamed=>0,attributes=>0,changed_bytes=>0);
 my$match_pref=sub{my($path)=@_;return 1 if$prefix_bytes eq'';return$path eq$prefix_bytes||index($path,$prefix_bytes.'/')==0;};
 my$top_of=sub{my($path)=@_;my$rest=$prefix_bytes eq''?$path:substr($path,length($prefix_bytes));$rest=~s{\A/+}{};my$s=index($rest,'/');return$s<0?'(root)':substr($rest,0,$s);};
 my$is_temp=sub{my($p)=@_;return defined($p)&&$p=~m{(?:\A|/)o\d+-\d+-\d+\z};};
 my$put_obj=sub{
  my($p,$o)=@_;
  $objs{$p}=$o;
  my$cur=$p;
  while(1){
   my$sl=rindex($cur,'/');
   my$par=$sl>0?substr($cur,0,$sl):'';
   last if exists$kids{$par}{$cur};
   $kids{$par}{$cur}=1;
   last if$par eq'';
   $cur=$par;
  }
 };
 my$del_obj=sub{
  my($p)=@_;
  return undef unless exists$objs{$p};
  my$o=delete$objs{$p};
  my$cur=$p;
  while(!exists$objs{$cur}&&!exists$kids{$cur}){
   my$sl=rindex($cur,'/');
   my$par=$sl>0?substr($cur,0,$sl):'';
   if(exists$kids{$par}){
    delete$kids{$par}{$cur};
    delete$kids{$par}unless keys%{$kids{$par}};
   }
   last if$par eq'';
   $cur=$par;
  }
  return$o;
 };
 my$utf8=sub{my($b)=@_;my$bad=0;my$disp=$b;if(!utf8::decode($disp)){$bad=1;$disp=unpack('H*',$b);}return($disp,$bad);};
 my$resolve_orig=sub{
  my($p)=@_;
  return $orig_map{$p}if exists$orig_map{$p};
  my$cur=$p;
  while((my$sl=rindex($cur,'/'))>0){
   my$par=substr($cur,0,$sl);
   if(exists$orig_map{$par}){return $orig_map{$par}.substr($p,$sl);}
   $cur=$par;
  }
  return $p;
 };
 while(my$line=<$rr>){
  $line=~s/[\r\n]+\z//;next if$line eq''||index($line,'At subvol')==0;
  my$tok=diff_tokens($line);next if@$tok<2;
  my($op,$raw)=($tok->[0],$tok->[1]);my%kv;for(my$i=2;$i<@$tok;$i++){my$eq=index($tok->[$i],'=');$kv{substr($tok->[$i],0,$eq)}=substr($tok->[$i],$eq+1)if$eq>0;}
  if($op eq'subvol'||$op eq'snapshot'){my$r=diff_unescape($raw);$r=~s{\A(?:\./)+}{};$r=~s{\A/+}{};$r=~s{/+\z}{};$root_prefix=$r if$r ne''&&index($r,'/')<0;next;}
  my$path=diff_norm_path($raw,$root_prefix);next unless defined$path;
  if($overflow){
   if($op=~/\A(?:mkfile|mkdir|mknod|mkfifo|mksock|symlink)\z/&&$is_temp->($path)){$temp_new{$path}=1;next;}
   if($op eq'rename'){
    my$dest=defined$kv{dest}?diff_norm_path($kv{dest},$root_prefix):undef;next unless defined$dest;
    if(delete$temp_new{$path}){
     if($is_temp->($dest)){$temp_new{$dest}=1;}
     elsif($match_pref->($dest)){$ocounts{added}++;$ocounts{total}++;$ofolders{$top_of->($dest)}++;}
    }elsif($is_temp->($dest)){
     $orig_map{$dest}=$resolve_orig->($path);
    }else{
     $orig_map{$dest}=$resolve_orig->($path)if keys(%orig_map)<200000;
     if($match_pref->($dest)){$ocounts{renamed}++;$ocounts{total}++;$ofolders{$top_of->($dest)}++;}
    }
    next;
   }
   if($op eq'unlink'||$op eq'rmdir'){
    next if delete$temp_new{$path};
    my$orig=$resolve_orig->($path);
    delete$orig_map{$path}if$op eq'rmdir';
    next if$is_temp->($orig);
    if($match_pref->($orig)){$ocounts{deleted}++;$ocounts{total}++;$ofolders{$top_of->($orig)}++;}
    next;
   }
   next if$is_temp->($path);
   next unless$match_pref->($path);my$f=$top_of->($path);
   if($op=~/\A(?:mkfile|mkdir|mknod|mkfifo|mksock|symlink|link)\z/){$ocounts{added}++;$ocounts{total}++;$ofolders{$f}++;}
   elsif($op=~/\A(?:write|update_extent|clone|truncate)\z/){$ocounts{changed_bytes}+=($kv{len}//'')=~/\A\d+\z/?int($kv{len}):0;$ocounts{modified}++;$ocounts{total}++;$ofolders{$f}++;}
   elsif($op=~/\A(?:chmod|chown|set_xattr|remove_xattr|chattr)\z/){$ocounts{attributes}++;$ocounts{total}++;$ofolders{$f}++;}
   next;
  }
  if($op=~/\A(?:mkfile|mkdir|mknod|mkfifo|mksock|symlink|link)\z/){
   my$t=$op eq'mkdir'?'directory':$op eq'symlink'?'symlink':($op eq'mknod'||$op eq'mkfifo'||$op eq'mksock')?'special':'file';
   my$rep=exists$del{$path}?1:0;delete$del{$path}if$rep;
   $put_obj->($path,{state=>$rep?'modified':'created',entry_type=>$t,orig_path=>$rep?$path:undef,data_changed=>$rep,attr_changed=>0,replaced=>$rep,changed_bytes=>0});
  }elsif($op eq'rename'){
   my$dest=defined$kv{dest}?diff_norm_path($kv{dest},$root_prefix):undef;next if!defined$dest||$dest eq$path;
   my$orig_src=$resolve_orig->($path);
   if(exists$objs{$path}){
    my$o=$del_obj->($path);
    if($o->{state}ne'created'){$orig_map{$dest}=$o->{orig_path}//$orig_src;}
    if(exists$del{$dest}){delete$del{$dest};if($o->{state}eq'created'){$o->{state}='modified';$o->{orig_path}=$dest;$o->{replaced}=1;$o->{data_changed}=1;}}
    if($o->{state}eq'renamed'&&defined$o->{orig_path}&&$o->{orig_path}eq$dest){if($o->{data_changed}){$o->{state}='modified';$o->{orig_path}=$dest;}elsif($o->{attr_changed}){$o->{state}='attributes';$o->{orig_path}=$dest;}else{$o=undef;}}
    $put_obj->($dest,$o)if$o;
   }else{delete$del{$dest};$orig_map{$dest}=$orig_src;$put_obj->($dest,{state=>'renamed',entry_type=>'unknown',orig_path=>$orig_src,data_changed=>0,attr_changed=>0,replaced=>0,changed_bytes=>0});}
   if(exists$kids{$path}){
    my$opref=$path.'/';my$npref=$dest.'/';my@queue=keys%{$kids{$path}};my@mv;
    while(@queue){
     my$k=pop@queue;
     push@queue,keys%{$kids{$k}}if exists$kids{$k};
     push@mv,$k if exists$objs{$k};
    }
    $objs{$dest}{entry_type}='directory'if@mv&&exists$objs{$dest}&&$objs{$dest}{entry_type}eq'unknown';
    my@pairs;
    for my$k(@mv){my$c=$del_obj->($k);push@pairs,[$npref.substr($k,length($opref)),$c]if$c;}
    for my$pair(@pairs){$put_obj->($pair->[0],$pair->[1]);}
   }
  }elsif($op eq'unlink'||$op eq'rmdir'){
   my$t=$op eq'rmdir'?'directory':'file';
   if(exists$objs{$path}){my$o=$del_obj->($path);next if$o->{state}eq'created';$del{$o->{orig_path}//$resolve_orig->($path)}={entry_type=>$t eq'directory'?'directory':$o->{entry_type}};}
   else{$del{$resolve_orig->($path)}={entry_type=>$t};}
  }elsif($op=~/\A(?:write|update_extent|clone|truncate)\z/){
   my$b=($kv{len}//'')=~/\A\d+\z/?int($kv{len}):0;
   if(!exists$objs{$path}){$put_obj->($path,{state=>'modified',entry_type=>'file',orig_path=>$resolve_orig->($path),data_changed=>1,attr_changed=>0,replaced=>0,changed_bytes=>$b});}
   else{$objs{$path}{data_changed}=1;$objs{$path}{changed_bytes}+=$b;$objs{$path}{entry_type}='file'if$objs{$path}{entry_type}eq'unknown';$objs{$path}{state}='modified'if$objs{$path}{state}eq'attributes';}
  }elsif($op=~/\A(?:chmod|chown|set_xattr|remove_xattr|chattr)\z/){
   if(!exists$objs{$path}){$put_obj->($path,{state=>'attributes',entry_type=>'unknown',orig_path=>$resolve_orig->($path),data_changed=>0,attr_changed=>1,replaced=>0,changed_bytes=>0});}
   else{$objs{$path}{attr_changed}=1;}
  }elsif($op eq'utimes'){$objs{$path}{attr_changed}=1 if exists$objs{$path};}
  my$cap=$prefix eq''?$limit*2:($limit*2>200000?$limit*2:200000);
  if(scalar(keys%objs)+scalar(keys%del)>$cap){
   my$matched=0;for my$k(keys%del){$matched++ if$match_pref->($k);}for my$k(keys%objs){$matched++ if$match_pref->($k);}
   if($matched>$limit){
    $overflow=1;
    for my$k(keys%del){next unless$match_pref->($k);$ocounts{deleted}++;$ocounts{total}++;$ofolders{$top_of->($k)}++;}
    for my$k(keys%objs){
     if($is_temp->($k)){$temp_new{$k}=1 if$objs{$k}{state}eq'created';next;}
     next unless$match_pref->($k);
     my$st=$objs{$k}{state};my$kd=$st eq'created'?'added':$st eq'renamed'?'renamed':$st eq'attributes'?'attributes':'modified';
     $ocounts{$kd}++;$ocounts{total}++;$ocounts{changed_bytes}+=$objs{$k}{changed_bytes}||0;$ofolders{$top_of->($k)}++;
    }
    %objs=();%del=();%kids=();
   }
  }
 }
 if($overflow){
  my@tf=map{my($fn,$bad)=$utf8->($_);{name=>$fn,count=>$ofolders{$_},non_utf8=>$bad?JSON::PP::true:JSON::PP::false}}(sort{$ofolders{$b}<=>$ofolders{$a}||$a cmp$b}keys%ofolders);
  splice(@tf,200)if@tf>200;
  return{prefix=>$prefix,truncated=>JSON::PP::true,truncated_reason=>'count',limit=>$limit,counts=>\%ocounts,top_folders=>\@tf,entries=>[]};
 }
 my%counts=(total=>0,added=>0,modified=>0,deleted=>0,renamed=>0,attributes=>0,changed_bytes=>0);my(%folders,@entries,%top_del);
 for my$d(sort{length($a)<=>length($b)}grep{$del{$_}{entry_type}eq'directory'}keys%del){
  my$nest=0;for my$par(keys%top_del){if(index($d,$par.'/')==0){$top_del{$par}++;$nest=1;last;}}$top_del{$d}=0 unless$nest;
 }
 my($est_bytes,$size_trunc,$max_json_bytes)=(0,0,36*1024*1024);
 my$push_entry=sub{
  my($e)=@_;return if$size_trunc;
  my$sz=120+length($e->{path})*2+length($e->{path_token})+(defined($e->{old_path})?length($e->{old_path})*2+length($e->{old_path_token}//''):0);
  $est_bytes+=$sz;
  if($est_bytes>$max_json_bytes){$size_trunc=1;@entries=();return;}
  push@entries,$e;
 };
 for my$k(keys%del){
  next if$del{$k}{entry_type}eq'directory';
  my$cov=0;for my$par(keys%top_del){if(index($k,$par.'/')==0){$top_del{$par}++;$cov=1;last;}}next if$cov;next unless$match_pref->($k);
  my($disp,$bad)=$utf8->($k);$counts{deleted}++;$counts{total}++;$folders{$top_of->($k)}++;
  my$e={kind=>'deleted',entry_type=>$del{$k}{entry_type},path=>$disp,path_token=>token($k)};
  $e->{non_utf8}=JSON::PP::true if$bad;
  $e->{available}=JSON::PP::false if$bad||$del{$k}{entry_type}eq'special';
  $push_entry->($e);
 }
 for my$d(keys%top_del){
  next unless$match_pref->($d);my($disp,$bad)=$utf8->($d);$counts{deleted}++;$counts{total}++;$folders{$top_of->($d)}++;
  my$e={kind=>'deleted',entry_type=>'directory',path=>$disp,path_token=>token($d)};
  $e->{deleted_items}=$top_del{$d}if$top_del{$d}>0;
  $e->{non_utf8}=JSON::PP::true if$bad;
  $e->{available}=JSON::PP::false if$bad;
  $push_entry->($e);
 }
 for my$k(keys%objs){
  next unless$match_pref->($k);next if$is_temp->($k);
  my$o=$objs{$k};my$kd=$o->{state}eq'created'?'added':$o->{state}eq'renamed'?'renamed':$o->{state}eq'attributes'?'attributes':'modified';
  my($disp,$bad)=$utf8->($k);my($odisp,$otok,$obad)=(undef,undef,0);
  if(defined$o->{orig_path}&&$o->{orig_path}ne''&&$o->{orig_path}ne$k){($odisp,$obad)=$utf8->($o->{orig_path});$otok=token($o->{orig_path});}
  my$non=$bad||$obad;$counts{$kd}++;$counts{total}++;$counts{changed_bytes}+=$o->{changed_bytes}||0;$folders{$top_of->($k)}++;
  my$e={kind=>$kd,entry_type=>$o->{entry_type},path=>$disp,path_token=>token($k)};
  if(defined$odisp){$e->{old_path}=$odisp;$e->{old_path_token}=$otok;}
  $e->{replaced}=JSON::PP::true if$o->{replaced};
  $e->{renamed_modified}=JSON::PP::true if$kd eq'renamed'&&$o->{data_changed};
  $e->{changed_bytes}=$o->{changed_bytes}if($o->{changed_bytes}//0)>0;
  $e->{non_utf8}=JSON::PP::true if$non;
  $e->{available}=JSON::PP::false if$non||$o->{entry_type}eq'special';
  $push_entry->($e);
 }
 my@tf=map{my($fn,$bad)=$utf8->($_);{name=>$fn,count=>$folders{$_},non_utf8=>$bad?JSON::PP::true:JSON::PP::false}}(sort{$folders{$b}<=>$folders{$a}||$a cmp$b}keys%folders);splice(@tf,200)if@tf>200;
 my$trunc=($counts{total}>$limit||$size_trunc)?1:0;@entries=$trunc?():sort{$a->{path}cmp$b->{path}}@entries;
 my$trunc_reason=$counts{total}>$limit?'count':($size_trunc?'size':undef);
 return{prefix=>$prefix,truncated=>$trunc?JSON::PP::true:JSON::PP::false,truncated_reason=>$trunc_reason,limit=>$limit,counts=>\%counts,top_folders=>\@tf,entries=>\@entries};
}
sub cmd_file_diff {
 my($fs_fh,$p)=@_;
 my$fs_alias=$p->{filesystem_alias}//'source/0';
 my($approved)=grep{$_->{alias}eq$fs_alias}@{$request->{expected_scope}{roots}};
 fail('INVALID_SCOPE','Approved common filesystem root required')unless$approved;
 my$from_rel=path_bytes($p->{from_path_token}//'');my$to_rel=path_bytes($p->{to_path_token}//'');
 fail('INVALID_INPUT','Snapshot relative paths required')if$from_rel eq''||$to_rel eq'';
 my$from_fh=open_beneath($fs_fh,$from_rel,O_RDONLY|O_DIRECTORY,1);
 my$to_fh=open_beneath($fs_fh,$to_rel,O_RDONLY|O_DIRECTORY,1);
 fail('IDENTITY_CHANGED','Snapshots must lie on the same filesystem mount')unless mount_id($from_fh)eq mount_id($fs_fh)&&mount_id($to_fh)eq mount_id($fs_fh);
 my$fi=root_identity($from_fh,$approved,'');my$ti=root_identity($to_fh,$approved,'');
 fail('SNAPSHOT_READONLY_REQUIRED','Both diff snapshots must be read-only')unless$fi->{ro}&&$ti->{ro};
 fail('TOP_LEVEL_FORBIDDEN','Filesystem top level cannot be diffed')if$fi->{subvol_id}eq'5'||$ti->{subvol_id}eq'5';
 fail('NOT_SUBVOLUME_ROOT','Diff requires exact subvolume roots')unless$fi->{ino}eq'256'&&$ti->{ino}eq'256';
 fail('CROSS_FILESYSTEM','Diff snapshots must belong to the same filesystem')unless$fi->{fsid}eq$ti->{fsid}&&$fi->{fsid}eq$approved->{fsid};
 fail('IDENTITY_CHANGED','Older snapshot identity changed')if defined($p->{from_uuid})&&$fi->{uuid}ne$p->{from_uuid};
 fail('IDENTITY_CHANGED','Newer snapshot identity changed')if defined($p->{to_uuid})&&$ti->{uuid}ne$p->{to_uuid};
 fail('INVALID_INPUT','Choose two different snapshots to compare')if$fi->{uuid}eq$ti->{uuid};
 my$from_dir='/btrd/'.$fs_alias.'/'.$from_rel;my$to_dir='/btrd/'.$fs_alias.'/'.$to_rel;
 my$prefix=$p->{prefix}//'';$prefix=~s{\A/+}{};$prefix=~s{/+\z}{};
 my$prefix_bytes=$prefix;utf8::encode($prefix_bytes)if utf8::is_utf8($prefix_bytes);
 my$limit=int($p->{limit}//100000);$limit=100000 if$limit<1||$limit>100000;
 pipe(my$sr,my$sw)or fail('NATIVE_FAILED','Cannot create send pipe');
 pipe(my$rr,my$rw)or fail('NATIVE_FAILED','Cannot create dump pipe');
 # Use an unlinked private temp file for child stderr so children can never deadlock on a full 64 KiB pipe.
 my$err_path='/tmp/btrd-diff-err.'.$$;
 sysopen(my$ew,$err_path,O_RDWR|O_CREAT|O_EXCL|O_NOFOLLOW,0600)or fail('NATIVE_FAILED','Cannot create stderr log');
 unlink($err_path);
 my$send_pid=fork();fail('NATIVE_FAILED','Cannot fork btrfs send')unless defined$send_pid;
 if(!$send_pid){close$sr;close$rr;close$rw;open(STDOUT,'>&',$sw)or _exit(125);open(STDERR,'>&',$ew)or _exit(125);close$sw;close$ew;exec('/tools/btrfs-real','send','-q','--no-data','-p',$from_dir,$to_dir)or _exit(127);}
 my$recv_pid=fork();fail('NATIVE_FAILED','Cannot fork btrfs receive')unless defined$recv_pid;
 if(!$recv_pid){close$sw;close$rr;open(STDIN,'<&',$sr)or _exit(125);open(STDOUT,'>&',$rw)or _exit(125);open(STDERR,'>&',$ew)or _exit(125);close$sr;close$rw;close$ew;exec('/tools/btrfs-real','receive','--dump')or _exit(127);}
 close$sr;close$sw;close$rw;
 my$res=diff_parse_stream($rr,$prefix_bytes,$prefix,$limit);
 close$rr;
 waitpid($recv_pid,0);my$rc=$?;waitpid($send_pid,0);my$sc=$?;
 my$err_msg='';seek($ew,0,0);sysread($ew,$err_msg,4096);close$ew;$err_msg=~s/\s+/ /g;$err_msg=~s/\A | \z//g;
 fail('NATIVE_FAILED','btrfs send/receive diff failed'.($err_msg ne''?': '.$err_msg:''))if$sc||$rc;
 return$res;
}
sub cleanup_diff_stage {
 my($p)=@_;
 fail('INVALID_SCOPE','Private staging alias required')unless($p->{alias}//'')eq'snapshots/staging';
 fail('INVALID_INPUT','Durable job ID required')unless($p->{job_id}//'')=~/\A[A-Za-z0-9_-]{1,96}\z/;
 my$sid=$p->{diff_stage_id}//'';fail('INVALID_INPUT','Bounded stage ID required')unless$sid=~/\Aj[a-f0-9]{40}\z/;
 my$stage_parent=alias_root('snapshots/staging');
 my@st=stat($stage_parent);fail('FOREIGN_NAMESPACE','Staging must be a private root-owned subvolume')unless$st[4]==0&&($st[2]&07777)==0700&&$st[1]==256&&btrfs_info($stage_parent)->{subvol_id}ne'5';
 my$stage_name='.btrd-create-'.$sid;
 my$s=child_sig($stage_parent,$stage_name);
 return{verified=>JSON::PP::true,removed=>JSON::PP::false}unless$s;
 fail('FOREIGN_NAMESPACE','Staging container permissions invalid')unless$s->{type}eq'directory'&&$s->{uid}==0&&($s->{mode}&07777)==0700;
 my$stage=open_beneath($stage_parent,$stage_name,O_RDONLY|O_DIRECTORY,0);
 my@kids=names($stage,16);
 for my$k(@kids){fail('STAGING_NOT_EMPTY','Staging container still holds unexpected entry: '.$k)unless$k eq'journal.jsonl';}
 my$js=child_sig($stage,'journal.jsonl');
 if($js){
  fail('FOREIGN_NAMESPACE','Staging journal permissions invalid')unless$js->{type}eq'file'&&$js->{uid}==0&&($js->{mode}&07777)==0600;
  my$jfh=open_beneath($stage,'journal.jsonl',O_RDONLY,0);my$line=<$jfh>;close$jfh;
  my$rec=defined$line?eval{$json->decode($line)}:undef;
  fail('FOREIGN_NAMESPACE','Staging journal does not belong to this job')unless ref($rec)eq'HASH'&&($rec->{event}//'')eq'creation-intent'&&($rec->{job_id}//'')eq$p->{job_id}&&($rec->{recovery}{container_token}//'')eq token($stage_name);
  unlinkat_checked($stage,'journal.jsonl')==0 or fail('DELETE_FAILED','Cannot remove staging journal');
 }
 close$stage;
 unlinkat_dir($stage_parent,$stage_name)==0 or fail('DELETE_FAILED','Cannot remove staging container');
 $stage_parent->sync or unsynced('Staging cleanup sync failed');
 fail('READBACK_UNVERIFIED','Staging container still exists after cleanup')if child_sig($stage_parent,$stage_name);
 return{verified=>JSON::PP::true,removed=>JSON::PP::true};
}

sub main {
 my@u=uname();fail('CAPABILITY_UNAVAILABLE','Linux x86_64 or aarch64 required')unless$^O eq'linux'&&($u[4]eq'x86_64'||$u[4]eq'aarch64');fail('AUTH_REQUIRED','Privileged native worker required')unless$>==0;fail('INVALID_INPUT','Fixed request file required')unless@ARGV==1&&$ARGV[0]eq'/tmp/file-ops.json';umask(0077);local%ENV=(PATH=>'/usr/bin:/bin:/usr/sbin:/sbin',LC_ALL=>'C');
 @nr{qw(openat2 open_tree move_mount mount_setattr)}=(437,428,429,442);@nr{qw(mkdirat renameat2 unlinkat statx fanotify_init fanotify_mark name_to_handle_at fstatfs flistxattr fgetxattr llistxattr lgetxattr fsetxattr fremovexattr utimensat)}=$u[4]eq'x86_64'?(258,316,263,332,300,301,303,138,196,193,195,192,190,199,280):(34,276,35,291,262,263,264,44,13,10,12,9,7,16,88);
 sysopen(my$input,'/tmp/file-ops.json',O_RDONLY|O_NOFOLLOW)or fail('Request unavailable');my@s=stat($input);fail('INVALID_INPUT','Unsafe private request')unless S_ISREG($s[2])&&$s[4]==0&&($s[2]&07777)==0600&&$s[7]<=262144;my$raw=do{local$/;<$input>};$request=$json->decode($raw);fail('INVALID_INPUT','Unsupported file helper schema')unless ref($request)eq'HASH'&&($request->{schema}//0)==1&&ref($request->{payload})eq'HASH';my$p=$request->{payload};my$op=$request->{operation}//'';open_state_journal($p);return folder_snapshot($p)if$op eq'subvolume-snapshot'&&defined$p->{folder_token};return staged_subvolume($p,$op)if$op eq'subvolume-create'||$op eq'subvolume-snapshot';
 return namespace_create($p)if$op eq'mkdir-private'||$op eq'namespace-create';
 if($op eq'file-manifest'||$op eq'manifest'){my$root=alias_root($p->{alias}//'source/0');fail('SNAPSHOT_READONLY_REQUIRED','Stable manifest requires read-only source')unless btrfs_info($root)->{ro};return source_manifest($root);}
 if($op eq'file-diff'){my$fs_fh=alias_root($p->{filesystem_alias}//'source/0');return cmd_file_diff($fs_fh,$p);}
 if($op eq'file-plan'||$op eq'file-restore'){my$src=alias_root($p->{source_alias}//'source/0');my$dst=alias_root($p->{destination_alias}//'targets/restore');fail('SNAPSHOT_READONLY_REQUIRED','Restore source is not read-only')unless btrfs_info($src)->{ro};fail('READONLY_DESTINATION','Restore destination is read-only')if btrfs_info($dst)->{ro};fail('TOP_LEVEL_FORBIDDEN','Restore destination must be an exact subvolume')if btrfs_info($dst)->{subvol_id}eq'5';return$op eq'file-plan'?plan_summary(build_plan($src,$dst,$p)):restore_files($src,$dst,$p);}
 return cleanup_diff_stage($p)if$op eq'directory-cleanup'&&defined$p->{diff_stage_id};
 return directory_operation($p,$op)if$op=~/\Adirectory-(?:plan|move|delete|copy|publish|state|discard|cleanup)\z/;
 return rollback_check($p)if$op eq'rollback-check';
 return rollback($p)if$op eq'rollback';
 fail('QUIESCENCE_UNPROVEN','Existing writers are not excluded by a client token or process scan')if$op eq'directory-convert';
 if($op eq'acl-get'||$op eq'acl-set'){my$root=alias_root($p->{alias}//'source/0');fail('READONLY_OBJECT','Cannot change read-only ACL')if$op eq'acl-set'&&btrfs_info($root)->{ro};if($op eq'acl-set'){return acl_apply($root,$p);}my$plan=acl_plan($root,$p);return{plan_hash=>$plan->{plan_hash},entries=>scalar@{$plan->{targets}},listed_exclusions($plan->{exclusions}),current_acl_base64=>$plan->{targets}[0]{acl_base64}};}
 if($op eq'quota-state'||$op eq'quota'){my$alias=$p->{alias}//'source/0';my$root=alias_root($alias);return quota_apply($root,$p)if$op eq'quota';return$p->{status_only}?quota_status($root):quota_groups($root,$alias);}
 fail('CAPABILITY_UNAVAILABLE','Requested metadata operation is not implemented');
}
unless(caller){my$result;eval{$result=main();1}or do{my$error=$@;my$detail=eval{$json->decode($error)};if(!$detail||ref($detail)ne'HASH'){$detail={code=>'WORKFLOW_FAILED',message=>'Native file operation failed; inspect retained journal'};}$detail->{recovery}=$recovery if$recovery;$result={ok=>JSON::PP::false,error=>$detail};};
 # A journal that could not be written would otherwise warn into the reply when Perl closes it.
 close$_ for grep{defined}$journal,$state_journal;print$json->encode($result)."\n";exit(exists($result->{ok})&&!$result->{ok}?1:0);}
1;
