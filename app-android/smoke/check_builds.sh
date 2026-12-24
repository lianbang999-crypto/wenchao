#!/usr/bin/env bash
# 核对两个渠道的正式包：Play 版不得带安装权限和下载安装包的代码；两版的 JS 接口不得被 R8 裁掉。
set -euo pipefail
cd "$(dirname "$0")/../app/build/outputs/apk"
BT=$(ls -d "$ANDROID_HOME"/build-tools/3[56].* | sort -V | tail -1)
play=play/release/app-play-release-unsigned.apk
web=web/release/app-web-release-unsigned.apk
bad=0
say() { echo "$1"; }
fail() { echo "::error::$1"; bad=1; }

for f in "$play" "$web"; do
  say "== $f  $(stat -c %s "$f") 字节"
  "$BT/aapt2" dump badging "$f" | grep -E "^package|targetSdk|uses-permission"
done

"$BT/aapt2" dump permissions "$play" | grep -q REQUEST_INSTALL_PACKAGES && fail "Play 版不该有安装权限"
"$BT/aapt2" dump permissions "$web"  | grep -q REQUEST_INSTALL_PACKAGES || fail "官网版缺少安装权限"

dump() { local d; d=$(mktemp -d); unzip -qo "$1" 'classes*.dex' -d "$d"; "$BT/dexdump" "$d"/classes*.dex > "$d/all.txt"; echo "$d/all.txt"; }
pd=$(dump "$play"); wd=$(dump "$web")
grep -q "'installApk'" "$pd" && fail "Play 版不该有 installApk"
grep -q "package-archive" "$pd" && fail "Play 版不该有唤起安装器的代码"
grep -q "'installApk'" "$wd" || fail "官网版缺少 installApk"
for m in checkUpdate applyUpdate contentVersion ttsSpeak saveImage shareImage setBarColor channel isOnline; do
  grep -q "'$m'" "$pd" || fail "Play 版的 $m 被裁掉了"
  grep -q "'$m'" "$wd" || fail "官网版的 $m 被裁掉了"
done
n=$(unzip -l "$play" 'assets/data/articles/*' | grep -c '\.json$')
say "随包经文 $n 篇"
[ "$n" = "$(ls ../../../../../site/data/articles/*.json | wc -l)" ] || fail "随包篇数与站点不符"
exit $bad
