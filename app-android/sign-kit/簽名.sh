#!/bin/bash
# 替文鈔 app 新版簽名。只在你自己的電腦上跑，不連網；密碼由你在視窗裡輸入，這個程式不顯示也不保存。
# 用法：在「終端機」輸入 bash 加一個空格，把這個檔案拖進視窗，按 Enter。
set -u
cd "$(dirname "$0")" || exit 1
CERT="${CERT:-e609860cae9835784eb493380015e85b1e90c4439ec23c2e2365372fc1af2a97}"   # 線上 1.1.5 的簽名指紋
ALIAS="${ALIAS:-wenchao}"
stop() { echo; echo "停下來了：$1"; echo "沒有產生任何檔案。把上面這一段（不含密碼）告訴 Claude 就好。"; exit 1; }

echo "1/4 找新版安裝包"
IN="$(ls ./*未簽名.apk 2>/dev/null | head -1)"
[ -n "$IN" ] || stop "資料夾裡沒有「未簽名.apk」，請把整個壓縮檔解開再跑一次。"
[ -f apksigner.jar ] || stop "資料夾裡沒有 apksigner.jar，請把整個壓縮檔解開再跑一次。"
echo "    $IN"

echo "2/4 找簽名工具要用的 Java"
JAVA=""
for j in "$(/usr/libexec/java_home 2>/dev/null)/bin/java" \
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java" \
  "$HOME/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java" \
  "$HOME"/.bubblewrap/jdk/*/Contents/Home/bin/java \
  "$HOME"/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/java \
  /opt/homebrew/opt/openjdk*/bin/java /usr/local/opt/openjdk*/bin/java \
  "$(command -v java 2>/dev/null)"; do
  if [ -x "$j" ] && "$j" -version >/dev/null 2>&1; then JAVA="$j"; break; fi
done
[ -n "$JAVA" ] || stop "這台電腦沒有 Java。請到 https://adoptium.net 下載安裝，再跑一次。"
echo "    有"

echo "3/4 找密鑰 wenchao-upload.keystore（可能要一兩分鐘）"
KS="${KEYSTORE:-}"
if [ -z "$KS" ]; then
  KS="$(mdfind -name wenchao-upload.keystore 2>/dev/null | head -1)"
  [ -n "$KS" ] || KS="$(find "$HOME" -name wenchao-upload.keystore -type f 2>/dev/null | head -1)"
fi
if [ -z "$KS" ] || [ ! -f "$KS" ]; then
  echo "    沒找到。如果你知道它在哪裡，把那個檔案拖進這個視窗再按 Enter；不知道就直接按 Enter。"
  read -r KS
  KS="${KS%"${KS##*[![:space:]]}"}"; KS="${KS#\'}"; KS="${KS%\'}"; KS="$(printf '%s' "$KS" | sed 's/\\\(.\)/\1/g')"
fi
[ -n "$KS" ] && [ -f "$KS" ] || stop "沒有密鑰就簽不了。請不要用別的密鑰代替，讀者會裝不上。"
echo "    $KS"

echo "4/4 簽名。請輸入密碼再按 Enter（畫面不會出現任何字，這是正常的）"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
"$JAVA" -jar apksigner.jar sign --ks "$KS" --ks-key-alias "$ALIAS" ${SIGN_ARGS:-} --out "$TMP/signed.apk" "$IN" \
  || stop "簽名沒有成功，多半是密碼不對。密碼在密鑰旁邊的 KEYSTORE-INFO.txt。"
GOT="$("$JAVA" -jar apksigner.jar verify --print-certs "$TMP/signed.apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | sort -u)"
if [ "$GOT" != "$CERT" ]; then
  echo "    線上舊版：$CERT"; echo "    這一把：  $GOT"
  stop "這不是當初那把密鑰，簽出來的讀者裝不上。"
fi
NAME="$(basename "$IN" 未簽名.apk)已簽名"
cp "$TMP/signed.apk" "./$NAME.apk" && rm -f "./$NAME.zip" && zip -q "./$NAME.zip" "./$NAME.apk" || stop "寫不進這個資料夾。"
echo
echo "成功：指紋與線上舊版一致，讀者可以直接更新。"
echo "請把這個檔案傳給 Claude：$(pwd)/$NAME.zip"
echo "（只傳這個 zip。密鑰檔和密碼請留在自己電腦上，並各備份一份。）"
