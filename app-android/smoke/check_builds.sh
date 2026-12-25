#!/usr/bin/env bash
# 核对正式包：权限、JS 接口没被 R8 裁掉、经文篇数对得上、脚本在 Chrome 61 的 WebView 里能解析。
set -euo pipefail
cd "$(dirname "$0")/../app"
BT=$(ls -d "$ANDROID_HOME"/build-tools/3[56].* | sort -V | tail -1)
apk=build/outputs/apk/release/app-release-unsigned.apk
bad=0
fail() { echo "::error::$1"; bad=1; }

"$BT/aapt2" dump badging "$apk" | grep -E "^package|targetSdk|uses-permission"
"$BT/aapt2" dump permissions "$apk" | grep -q REQUEST_INSTALL_PACKAGES || fail "缺少安装权限，应用内更新会失灵"

"$BT/zipalign" -c 4 "$apk" || fail "安装包没有对齐，签名后装不上新系统"
[ "$(stat -c %s "$apk")" -lt 26000000 ] || fail "安装包太大，Cloudflare Pages 单个文件上限 25 MiB"

d=$(mktemp -d)
unzip -qo "$apk" 'classes*.dex' -d "$d"
"$BT/dexdump" "$d"/classes*.dex > "$d/all.txt"
for m in checkUpdate applyUpdate installApk contentVersion ttsSpeak saveImage shareImage setBarColor isOnline incoming clearIncoming oldAppVersion openOldApp; do
  grep -q "'$m'" "$d/all.txt" || fail "页面要用的 $m 被裁掉了"
done

"$BT/aapt2" dump badging "$apk" | grep -q "^package: name='org.foyue.wenchao.reader'" || fail "包名不对，读者会装不上或搬不过来"
unzip -l "$apk" | grep -q old-app-move.js && fail "给旧应用的脚本不该进新应用"

n=$(unzip -l "$apk" 'assets/data/articles/*' | grep -c '\.json$')
echo "随包经文 $n 篇"
[ "$n" = "$(ls ../../site/data/articles/*.json | wc -l)" ] || fail "随包篇数与站点不符"

# 旧 WebView 遇到不认得的写法，整份脚本都不执行，表现就是白屏。
# acorn 按 ES2018 解析，再单独拦下 Chrome 61 之后才有的正则写法与方法。
for f in src/main/assets/js/*.js src/main/assets/app-only.js src/main/assets/move-in.js ../../site/js/old-app-move.js; do
  npx --yes acorn@8.15.0 --ecma2018 --module --silent "$f" || fail "$f 有旧 WebView 不认的语法"
  if grep -nE '\(\?<[=!]|\\p\{|\.(replaceAll|matchAll|flat|flatMap|fromEntries|allSettled)\(|globalThis|structuredClone' "$f" \
      | grep -v '不用\|不能用\|typeof globalThis' | cut -c1-160 | grep .; then
    fail "$f 用了旧 WebView 没有的功能"
  fi
done
exit $bad
