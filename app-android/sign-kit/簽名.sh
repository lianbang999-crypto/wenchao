#!/bin/bash
# 替文鈔 app 新版簽名：只用你已經有的那把密鑰，不會產生新的，也不會改動、複製或上傳它。
# 只在你自己的電腦上跑，不連網。密碼由你輸入，這個程式不顯示、不保存、也不寫進任何檔案。
# 用法：在「終端機」輸入 bash 加一個空格，把這個檔案拖進視窗，按 Enter。
set -u
cd "$(dirname "$0")" || exit 1
ALIAS="${ALIAS:-wenchao}"
umask 077
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
stop() { echo; echo "停下來了：$1"; echo "把上面這一段（不含密碼）告訴 Claude 就好。"; exit 1; }
# 讀一個密碼到 PW；畫面不出字
ask() { printf '    %s' "$1"; IFS= read -rs PW || stop "沒有讀到輸入。"; echo; }
# 讀一個拖進視窗的路徑到 DRAG：去掉尾巴的空格、引號與反斜線
drag() { IFS= read -r DRAG || stop "沒有讀到輸入。"; DRAG="${DRAG%"${DRAG##*[![:space:]]}"}"; DRAG="${DRAG#\'}"; DRAG="${DRAG%\'}"; DRAG="$(printf '%s' "$DRAG" | sed 's/\\\(.\)/\1/g')"; }
look() { WENCHAO_PW="$PW" "$KEYTOOL" -J-Duser.language=en -list -v -keystore "$TMP/sign.keystore" -storepass:env WENCHAO_PW "$@" 2>/dev/null; }

echo "1/4 檢查工具"
IN="$(ls ./*未簽名.apk 2>/dev/null | head -1)"
[ -n "$IN" ] || stop "資料夾裡沒有「未簽名.apk」，請把整個壓縮檔解開再跑一次。"
[ -f apksigner.jar ] || stop "資料夾裡沒有 apksigner.jar，請把整個壓縮檔解開再跑一次。"
JAVA=""
for j in "$(/usr/libexec/java_home 2>/dev/null)/bin/java" \
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java" \
  "$HOME/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java" \
  "$HOME"/.bubblewrap/jdk/*/Contents/Home/bin/java \
  "$HOME"/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/java \
  /opt/homebrew/opt/openjdk*/bin/java /usr/local/opt/openjdk*/bin/java \
  "$(command -v java 2>/dev/null)"; do
  if [ -x "$j" ] && [ -x "$(dirname "$j")/keytool" ] && "$j" -version >/dev/null 2>&1; then JAVA="$j"; break; fi
done
[ -n "$JAVA" ] || stop "這台電腦沒有 Java。請到 https://adoptium.net 下載安裝，再跑一次。"
KEYTOOL="$(dirname "$JAVA")/keytool"
KNOWN="$(cat release-cert.txt 2>/dev/null | tr -d ': \r\n' | tr 'A-F' 'a-f')"   # 已上線那一版的指紋；第一次還沒有
echo "    齊全"

echo "2/4 你的密鑰"
echo "    把你建好的密鑰檔（.p12 或 .keystore）拖進這個視窗，再按 Enter。"
drag; [ -f "$DRAG" ] || stop "那裡沒有檔案。這個程式不會另外產生密鑰，請找到你建好的那一把再跑一次。"
# 有的電腦上 Java 打不開中文路徑，所以先放一份到暫存資料夾，結束時自動刪掉
cp "$DRAG" "$TMP/sign.keystore" || stop "讀不到這個檔案。"
OK=""
for n in 1 2 3; do
  ask "請輸入密鑰的密碼，按 Enter（畫面不會出現任何字，這是正常的）："
  if look >/dev/null; then OK=1; break; fi
  echo "    打不開，可能是密碼不對，再試一次。"
done
[ -n "$OK" ] || stop "三次都打不開。請確認密碼，以及拖進來的是密鑰檔。"
FP="$(look -alias "$ALIAS" | sed -n 's/^.*SHA256: //p' | head -1 | tr -d ': \r' | tr 'A-F' 'a-f')"
[ -n "$FP" ] || stop "密碼對，但這個檔案裡沒有叫 $ALIAS 的密鑰，可能拖錯了檔案。"
[ -z "$KNOWN" ] || [ "$KNOWN" = "$FP" ] || stop "這不是上線那一版用的密鑰，簽出來的讀者裝不上。"
echo "    對了。公開指紋（可以給人看）：$FP"

echo "3/4 簽名"
cp apksigner.jar "$TMP/" && cp "$IN" "$TMP/in.apk" || stop "暫存資料夾寫不進去。"
WENCHAO_PW="$PW" "$JAVA" -jar "$TMP/apksigner.jar" sign --ks "$TMP/sign.keystore" --ks-key-alias "$ALIAS" --ks-pass env:WENCHAO_PW --out "$TMP/signed.apk" "$TMP/in.apk" \
  || stop "簽名沒有成功。"
GOT="$("$JAVA" -jar "$TMP/apksigner.jar" verify --print-certs "$TMP/signed.apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | sort -u)"
[ "$GOT" = "$FP" ] || stop "簽好的檔案核對不過。"
echo "    核對無誤，用的就是這把密鑰"

echo "4/4 包成一個檔案"
NAME="$(basename "$IN" 未簽名.apk)已簽名"
cp "$TMP/signed.apk" "./$NAME.apk" && rm -f "./$NAME.zip" && zip -q "./$NAME.zip" "./$NAME.apk" || stop "寫不進這個資料夾。"
echo
echo "全部完成：$(pwd)/$NAME.zip"
echo "等 Claude 說可以時，只傳這個 zip。密鑰檔和密碼不要傳給任何人，也不要貼進聊天。"
echo "還沒另存備份的話，請儘早把密鑰檔存到另外兩個地方；丟了就再也不能更新這個 app。"
