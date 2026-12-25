#!/bin/bash
# 文鈔 app 新版：產生密鑰（只有第一次）、備份兩份、簽名，一次做完。
# 只在你自己的電腦上跑，不連網。密碼由你輸入，這個程式不顯示、不保存、也不寫進任何檔案。
# 用法：在「終端機」輸入 bash 加一個空格，把這個檔案拖進視窗，按 Enter。中途停下再跑一次，會接著做。
set -u
cd "$(dirname "$0")" || exit 1
HOLD="$HOME/文鈔密鑰"                       # 密鑰放在「個人專屬」資料夾底下
KS="$HOLD/wenchao-reader.keystore"
ALIAS=wenchao
NOTE="$HOLD/備份在哪裡.txt"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
stop() { echo; echo "停下來了：$1"; echo "把上面這一段（不含密碼）告訴 Claude 就好。"; exit 1; }
# 讀一個密碼到 PW；畫面不出字
ask() { printf '    %s' "$1"; IFS= read -rs PW || stop "沒有讀到輸入。"; echo; }
# 讀一個拖進視窗的路徑到 DRAG：去掉尾巴的空格、引號與反斜線
drag() { IFS= read -r DRAG || stop "沒有讀到輸入。"; DRAG="${DRAG%"${DRAG##*[![:space:]]}"}"; DRAG="${DRAG#\'}"; DRAG="${DRAG%\'}"; DRAG="$(printf '%s' "$DRAG" | sed 's/\\\(.\)/\1/g')"; }
# 有的電腦上 Java 打不開中文路徑，所以交給它的檔案一律先複製到暫存資料夾
finger() { cp "$1" "$TMP/look.keystore" && WENCHAO_PW="$PW" "$KEYTOOL" -J-Duser.language=en -list -v -keystore "$TMP/look.keystore" -alias "$ALIAS" -storepass:env WENCHAO_PW 2>/dev/null \
  | sed -n 's/^.*SHA256: //p' | head -1 | tr -d ': \r' | tr 'A-F' 'a-f'; }

echo "1/5 檢查工具"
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

echo "2/5 密鑰"
if [ ! -f "$KS" ] && [ -n "$KNOWN" ]; then
  echo "    這台電腦上找不到密鑰。請把備份的 wenchao-reader.keystore 拖進這個視窗，再按 Enter。"
  drag; [ -f "$DRAG" ] || stop "沒有密鑰就簽不了。已經上線之後不能換新密鑰，讀者會裝不上。"
  mkdir -p "$HOLD" && chmod 700 "$HOLD" && cp "$DRAG" "$KS" || stop "密鑰放不進 $HOLD。"
fi
if [ -f "$KS" ]; then
  echo "    用已有的這一把：$KS"
  for n in 1 2 3; do
    ask "請輸入密鑰的密碼，按 Enter（畫面不會出現任何字，這是正常的）："
    FP="$(finger "$KS")"; [ -n "$FP" ] && break
    echo "    密碼不對，再試一次。"
  done
  [ -n "$FP" ] || stop "密碼三次都不對。請找出當時抄下的那一份。"
else
  echo "    還沒有密鑰，現在產生一把。先想好一個密碼，至少 10 個字母或數字，抄在紙上收好。"
  echo "    密碼忘了，和密鑰丟了是一樣的：以後再也不能更新這個 app。"
  while :; do
    ask "輸入密碼，按 Enter（畫面不會出現任何字，這是正常的）："; A="$PW"
    if [ "${#A}" -lt 10 ]; then echo "    太短了，至少 10 個。"; continue; fi
    if printf '%s' "$A" | LC_ALL=C grep -q '[^ -~]'; then echo "    只能用英文字母、數字和符號，請先切到英文輸入法。"; continue; fi
    ask "看著紙上抄的，再輸入一次，按 Enter："
    [ "$A" = "$PW" ] && break
    echo "    兩次不一樣，重來。"
  done
  mkdir -p "$HOLD" && chmod 700 "$HOLD" || stop "開不了資料夾 $HOLD。"
  WENCHAO_PW="$PW" "$KEYTOOL" -genkeypair -keystore "$TMP/new.keystore" -storetype PKCS12 -alias "$ALIAS" \
    -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=Foyue Wenchao Reader, O=Foyue" -storepass:env WENCHAO_PW >/dev/null 2>&1 \
    || stop "密鑰沒有產生成功。"
  FP="$(finger "$TMP/new.keystore")"; [ -n "$FP" ] || stop "密鑰產生了卻打不開。"
  cp "$TMP/new.keystore" "$KS" && chmod 600 "$KS" || stop "密鑰寫不進 $HOLD。"
  echo "    做好了：$KS"
fi
[ -z "$KNOWN" ] || [ "$KNOWN" = "$FP" ] || stop "這不是上線那一版用的密鑰，簽出來的讀者裝不上。"

echo "3/5 備份兩份"
COUNT=0; HAVE=""
while IFS= read -r f; do
  if [ -f "$f" ] && cmp -s "$f" "$KS"; then COUNT=$((COUNT+1)); HAVE="$HAVE$f"$'\n'; echo "    已有：$f"; fi
done < <(cat "$NOTE" 2>/dev/null)
CLOUD="$HOME/Library/Mobile Documents/com~apple~CloudDocs"
while [ "$COUNT" -lt 2 ]; do
  DIR=""
  case "$HAVE" in *"$CLOUD"*) ;; *)
    if [ -d "$CLOUD" ]; then
      echo "    第 $((COUNT+1)) 份：放進你的 iCloud 雲碟，直接按 Enter。想放別處，就把那個資料夾拖進來再按 Enter。"
      drag; DIR="${DRAG:-$CLOUD}"
    fi ;; esac
  if [ -z "$DIR" ]; then
    echo "    第 $((COUNT+1)) 份：插上隨身碟，把它（或另一個不在這台電腦上的資料夾）拖進這個視窗，再按 Enter。"
    drag; DIR="$DRAG"
  fi
  [ -d "$DIR" ] || { echo "    這不是資料夾，再來一次。"; continue; }
  DIR="$(cd "$DIR" && pwd)"; TO="$DIR/文鈔密鑰備份/wenchao-reader.keystore"
  case "$HAVE" in *"$TO"*) echo "    這裡已經有一份了，請換一個地方。"; continue ;; esac
  case "$DIR/" in "$HOLD/"*) echo "    這就是原來的地方，請換一個。"; continue ;; esac
  if [ -f "$TO" ] && ! cmp -s "$TO" "$KS"; then echo "    那裡有另一把密鑰，沒有動它。請換一個地方。"; continue; fi
  if mkdir -p "$(dirname "$TO")" && cp "$KS" "$TO" && cmp -s "$TO" "$KS" && [ "$(finger "$TO")" = "$FP" ]; then
    COUNT=$((COUNT+1)); HAVE="$HAVE$TO"$'\n'; printf '%s' "$HAVE" > "$NOTE"
    echo "    備份好了，也打得開：$TO"
  else echo "    寫不進去，請換一個地方。"; fi
done

echo "4/5 簽名"
cp apksigner.jar "$KS" "$TMP/" && mv "$TMP/wenchao-reader.keystore" "$TMP/sign.keystore" && cp "$IN" "$TMP/in.apk" || stop "暫存資料夾寫不進去。"
WENCHAO_PW="$PW" "$JAVA" -jar "$TMP/apksigner.jar" sign --ks "$TMP/sign.keystore" --ks-key-alias "$ALIAS" --ks-pass env:WENCHAO_PW --out "$TMP/signed.apk" "$TMP/in.apk" \
  || stop "簽名沒有成功。"
GOT="$("$JAVA" -jar "$TMP/apksigner.jar" verify --print-certs "$TMP/signed.apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | sort -u)"
[ "$GOT" = "$FP" ] || stop "簽好的檔案核對不過。"
echo "    核對無誤"

echo "5/5 包成要傳給 Claude 的檔案"
NAME="$(basename "$IN" 未簽名.apk)已簽名"
cp "$TMP/signed.apk" "./$NAME.apk" && rm -f "./$NAME.zip" && zip -q "./$NAME.zip" "./$NAME.apk" || stop "寫不進這個資料夾。"
echo
echo "全部完成。"
echo "請把這個檔案傳給 Claude：$(pwd)/$NAME.zip"
echo "只傳這個 zip。密鑰檔和密碼請留著，不要傳給任何人，也不要貼進聊天。"
