#!/usr/bin/env bash
# 用上线密钥给安装包签名。只在 GitHub Actions 的签名那一步跑。
# 用法：KEY_B64=… KEY_PASSWORD=… bash sign.sh 未签名.apk 签好.apk
# 密钥和密码只从环境变量来；不打印、不写进产物，暂存文件离开时删掉。只会用别名 wenchao 的那一把。
set -euo pipefail
set +x
IN="$1"; OUT="$2"; ALIAS=wenchao
stop() { echo "::error::$1"; exit 1; }
[ -n "${KEY_B64:-}" ] || stop "还没有 WENCHAO_KEY_B64，请先在 GitHub 存好密钥"
[ -n "${KEY_PASSWORD:-}" ] || stop "还没有 WENCHAO_KEY_PASSWORD，请先在 GitHub 存好密码"
# 与打包测试同一版 Java
[ -z "${JAVA_HOME_17_X64:-}" ] || export JAVA_HOME="$JAVA_HOME_17_X64" PATH="$JAVA_HOME_17_X64/bin:$PATH"
umask 077
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
KS="$TMP/key"
printf '%s' "$KEY_B64" | tr -d ' \r\n' | base64 -d > "$KS" 2>/dev/null || stop "WENCHAO_KEY_B64 不是完整的密钥文字，请重新复制一次"
unset KEY_B64
# 从网页贴上的密码，尾巴常多一个换行
KEY_PASSWORD="${KEY_PASSWORD%$'\n'}"; export KEY_PASSWORD="${KEY_PASSWORD%$'\r'}"
look() { keytool -J-Duser.language=en -list -v -keystore "$KS" -storepass:env KEY_PASSWORD "$@" 2>/dev/null; }
look > /dev/null || stop "密码打不开这把密钥，请核对 WENCHAO_KEY_PASSWORD，也看看贴的是不是密钥文件"
INFO="$(look -alias "$ALIAS")" || stop "这个文件里没有叫 $ALIAS 的密钥"
grep -q '^Entry type: PrivateKeyEntry' <<<"$INFO" || stop "这个文件里只有公开的部分，没有密钥"
if grep -q 'TEST-ONLY' <<<"$INFO" && [ "${ALLOW_TEST_KEY:-}" != 1 ]; then stop "这是试跑用的临时密钥，不能用来发布"; fi
FP="$(sed -n 's/^.*SHA256: //p' <<<"$INFO" | head -1 | tr -d ': \r' | tr 'A-F' 'a-f')"
KNOWN="$(tr -d ': \r\n' < "${CERT_FILE:-/dev/null}" 2>/dev/null | tr 'A-F' 'a-f' || true)"
[ -z "$KNOWN" ] || [ "$KNOWN" = "$FP" ] || stop "这不是上线那一版用的密钥，签出来的读者装不上"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
"$BT/apksigner" sign --ks "$KS" --ks-key-alias "$ALIAS" --ks-pass env:KEY_PASSWORD --out "$OUT" "$IN" 2>/dev/null || stop "签名没有成功"
rm -f "$OUT.idsig"
echo "签好了。公开指纹：$FP"
[ -z "${GITHUB_OUTPUT:-}" ] || echo "fingerprint=$FP" >> "$GITHUB_OUTPUT"
