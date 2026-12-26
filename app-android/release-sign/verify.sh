#!/usr/bin/env bash
# 核对签好的安装包：签名有效、只有一把密钥且指纹对、包名版本对、内容与测过的那一包逐个文件一致。
# 用法：bash verify.sh 签好.apk 未签名.apk 指纹 版本。不用任何密钥。
set -euo pipefail
APK="$1"; RAW="$2"; FP="$3"; VER="$4"
stop() { echo "::error::$1"; exit 1; }
# 与打包测试同一版 Java
[ -z "${JAVA_HOME_17_X64:-}" ] || export JAVA_HOME="$JAVA_HOME_17_X64" PATH="$JAVA_HOME_17_X64/bin:$PATH"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
[[ "$FP" =~ ^[0-9a-f]{64}$ ]] || stop "指纹格式不对"
got="$("$BT/apksigner" verify --print-certs "$APK" | sed -n 's/^.*certificate SHA-256 digest: //p' | sort -u)"
[ "$got" = "$FP" ] || stop "安装包的签名对不上"
echo "通过  签名有效，指纹是 $FP"
name="$("$BT/aapt2" dump badging "$APK" | sed -n "s/^package: name='\([^']*\)'.*versionName='\([^']*\)'.*/\1 \2/p")"
[ "$name" = "org.foyue.wenchao.reader $VER" ] || stop "包里是「$name」，应该是 $VER"
echo "通过  $name"
! "$BT/aapt2" dump badging "$APK" | grep -q application-debuggable || stop "这是调试版"
"$BT/zipalign" -c 4 "$APK" || stop "没有对齐"
[ "$(stat -c %s "$APK")" -lt 26214400 ] || stop "超过 25 MiB，网站收不下"
python3 -I - "$APK" "$RAW" <<'PY'
import hashlib, re, sys, zipfile
def files(p):
    z = zipfile.ZipFile(p); n = z.namelist()
    if len(n) != len(set(n)): sys.exit('::error::有重名文件：' + p)
    return {i: hashlib.sha256(z.read(i)).hexdigest() for i in n}
a, b = files(sys.argv[1]), files(sys.argv[2])
extra = [i for i in a if i not in b and not re.fullmatch(r'META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|EC|DSA))', i)]
diff = [i for i in b if a.get(i) != b[i]]
if extra or diff: sys.exit('::error::内容和测过的那一包不一样：%s' % (extra + diff)[:5])
print('通过  内容与测过的那一包一致，%d 个文件' % len(b))
PY
