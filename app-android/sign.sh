#!/usr/bin/env bash
# 给新版安装包签名。只在持有密钥的那台电脑上跑，密码由你在终端里输入，脚本不读也不存。
#
#   bash app-android/sign.sh ~/Downloads/wenchao-unsigned.apk
#
# 签完会核对证书与旧版是不是同一把——不是同一把的话，已装用户装不上，脚本会直说并停下。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
IN="${1:?用法：bash app-android/sign.sh 未签名的安装包.apk}"
KEYSTORE="${KEYSTORE:-$HERE/keystore/wenchao-upload.keystore}"
KEY_ALIAS="${KEY_ALIAS:-wenchao}"
CERT="${CERT:-e609860cae9835784eb493380015e85b1e90c4439ec23c2e2365372fc1af2a97}"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

[ -f "$KEYSTORE" ] || { echo "找不到密钥：$KEYSTORE"; exit 1; }
BT="$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)"
[ -x "$BT/apksigner" ] || { echo "找不到安卓打包工具，请先装 Android Studio（$SDK）"; exit 1; }

VER="$("$BT/aapt2" dump badging "$IN" | sed -n "s/^package:.*versionName='\([^']*\)'.*/\1/p")"
[ -n "$VER" ] || { echo "读不出版本号，这不像是安装包"; exit 1; }
OUT="${OUT:-$HERE/wenchao-$VER.apk}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

"$BT/zipalign" -f -p 4 "$IN" "$TMP/aligned.apk"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" ${SIGN_ARGS:-} --out "$TMP/signed.apk" "$TMP/aligned.apk"
GOT="$("$BT/apksigner" verify --print-certs "$TMP/signed.apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | head -1)"
if [ "$GOT" != "$CERT" ]; then
  echo "证书与旧版不同，不能用。旧版：$CERT"
  echo "                      这次：$GOT"
  exit 1
fi
mv "$TMP/signed.apk" "$OUT"
echo "签好了：$OUT"
echo "证书与旧版一致，已装的读者可以直接覆盖安装。"
