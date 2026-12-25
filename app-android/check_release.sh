#!/usr/bin/env bash
# 部署网站前核对要给读者下载的安装包：文件在、版本号对得上、是用原来那把密钥签的。
# 有一项不对就让部署停下——未签名或换了钥匙的包放上去，已装的读者装不上。
set -euo pipefail
cd "$(dirname "$0")/.."
CERT=e609860cae9835784eb493380015e85b1e90c4439ec23c2e2365372fc1af2a97
url="$(sed -n "s/.*apkUrl: *'\([^']*\)'.*/\1/p" site/config.js)"
ver="$(sed -n "s/.*apkVersion: *'\([^']*\)'.*/\1/p" site/config.js)"
apk="site$url"
[ -f "$apk" ] || { echo "::error::config.js 写的安装包不在：$apk"; exit 1; }
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
got="$("$BT/apksigner" verify --print-certs "$apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | sort -u)"
[ "$got" = "$CERT" ] || { echo "::error::安装包不是原来那把密钥签的：$got"; exit 1; }
name="$("$BT/aapt2" dump badging "$apk" | sed -n "s/^package: name='\([^']*\)'.*versionName='\([^']*\)'.*/\1 \2/p")"
[ "$name" = "org.foyue.wenchao $ver" ] || { echo "::error::包里是「$name」，config.js 写的是 $ver"; exit 1; }
# Cloudflare Pages 单个文件上限 25 MiB
[ "$(stat -c %s "$apk")" -lt 26214400 ] || { echo "::error::安装包超过 25 MiB，Cloudflare Pages 收不下"; exit 1; }
echo "安装包无误：$apk（$name）"
