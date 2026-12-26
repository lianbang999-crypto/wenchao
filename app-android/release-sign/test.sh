#!/usr/bin/env bash
# 用当场造的临时密钥把签名流程走一遍，也试各种该停下的情形。造出来的东西不会发布。
# 用法：bash test.sh 未签名.apk 版本
set -euo pipefail
RAW="$(realpath "$1")"; VER="$2"
cd "$(dirname "$0")"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
unset GITHUB_OUTPUT
export PW="t$RANDOM -'$RANDOM\$x\"%"   # keytool 本来就只收英文、数字和符号
mk() { keytool -genkeypair -storetype PKCS12 -keystore "$T/$1" -storepass:env PW -alias "$2" -keyalg RSA -keysize 2048 -validity 2 -dname "CN=${3:-TEST-ONLY}" 2>/dev/null; }
mk a.p12 wenchao; mk b.p12 wenchao; mk c.p12 other
bad=0
ok() { echo "通过  $1"; }
no() { echo "没通过  $1"; bad=1; }
# run 说明 要出现的字 环境…：应该停下并说出原因，不漏密码
halt() { local what="$1" want="$2"; shift 2; local out; rm -f "$T/x.apk"
  if out="$(env "$@" bash sign.sh "$RAW" "$T/x.apk" 2>&1)"; then no "$what：没有停下"
  elif [ -e "$T/x.apk" ] || ! grep -q "$want" <<<"$out" || grep -qF "$PW" <<<"$out"; then no "$what：$out"; else ok "$what：停下"; fi; }
A="$(base64 -w0 "$T/a.p12")"; B="$(base64 -w0 "$T/b.p12")"; C="$(base64 -w0 "$T/c.p12")"
halt 没存密钥 WENCHAO_KEY_B64 KEY_PASSWORD="$PW"
halt 没存密码 WENCHAO_KEY_PASSWORD KEY_B64="$A"
halt 密钥没贴完整 '密码打不开\|不是完整' KEY_B64="${A:0:700}" KEY_PASSWORD="$PW" ALLOW_TEST_KEY=1
halt 密码不对 密码打不开 KEY_B64="$A" KEY_PASSWORD=wrong-one ALLOW_TEST_KEY=1
halt 别名不对 没有叫 KEY_B64="$C" KEY_PASSWORD="$PW" ALLOW_TEST_KEY=1
halt 临时密钥拿去发布 不能用来发布 KEY_B64="$A" KEY_PASSWORD="$PW"
# 换行折开的文字、密码多带一个换行，都要能用
out="$(env KEY_B64="$(base64 "$T/a.p12")" KEY_PASSWORD="$PW"$'\n' ALLOW_TEST_KEY=1 bash sign.sh "$RAW" "$T/s.apk" 2>&1)" || { echo "$out"; no 正常签名; exit 1; }
grep -qF "$PW" <<<"$out" && no "记录里出现了密码"
fp="$(sed -n 's/.*公开指纹：//p' <<<"$out")"
echo "$fp" > "$T/cert.txt"
bash verify.sh "$T/s.apk" "$RAW" "$fp" "$VER" && ok "正常签名并核对" || no "正常签名并核对"
env KEY_B64="$A" KEY_PASSWORD="$PW" ALLOW_TEST_KEY=1 CERT_FILE="$T/cert.txt" bash sign.sh "$RAW" "$T/s2.apk" >/dev/null 2>&1 && ok "同一把密钥签下一版" || no "同一把密钥签下一版"
halt 换了另一把密钥 不是上线那一版 KEY_B64="$B" KEY_PASSWORD="$PW" ALLOW_TEST_KEY=1 CERT_FILE="$T/cert.txt"
refuse() { local what="$1"; shift; if bash verify.sh "$@" >/dev/null 2>&1; then no "$what：没有拦下"; else ok "$what：拦下"; fi; }
refuse 未签名的包 "$RAW" "$RAW" "$fp" "$VER"
refuse 版本不对 "$T/s.apk" "$RAW" "$fp" 9.9.9
refuse 指纹不对 "$T/s.apk" "$RAW" "${fp//[0-9]/0}" "$VER"
cp "$RAW" "$T/changed.apk"; (cd "$T" && mkdir -p assets && echo x > assets/extra.txt && zip -q0 changed.apk assets/extra.txt)
env KEY_B64="$A" KEY_PASSWORD="$PW" ALLOW_TEST_KEY=1 bash sign.sh "$T/changed.apk" "$T/c.apk" >/dev/null 2>&1 || no "签改过的包"
refuse 内容被改过 "$T/c.apk" "$RAW" "$fp" "$VER"
left="$(find "${TMPDIR:-/tmp}" -maxdepth 2 -name key -newer "$T/a.p12" 2>/dev/null || true)"
[ -z "$left" ] && ok "暂存的密钥都删掉了" || no "留下了暂存文件"
[ $bad = 0 ] && echo 全部通过; exit $bad
