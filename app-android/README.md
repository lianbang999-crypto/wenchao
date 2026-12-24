# 印光文钞 · Android APP（离线阅读应用）

自建 WebView 应用：**全部经文随安装包装进手机，断网也能读**。
正文阅读全程不联网；问文钞、正文搜索、高清朗读、翻译、检查更新才要网络。

## 为什么不再是 TWA

1.0.4 及之前是 bubblewrap 生成的 TWA 外壳，本质是「委托 Chrome 打开
`wenchao.foyue.org`」。包里一篇经文都没有（2.5MB），每次打开都要联网现取 81MB 的站点。
站点在 Cloudflare 上，国内网络一波动就打不开；而 TWA 全屏无地址栏，用户连刷新都点不着，
看到的就是「装了却打不开」。

TWA 架构上没法带本地内容，所以 1.1.0 换成自建 WebView：

| | 1.0.4（TWA） | 1.1.0（离线） |
|---|---|---|
| 包体 | 2.5 MB | 20 MB |
| 经文 | 0 篇，全靠联网 | 全部篇目随包出厂 |
| 断网 | 打不开 | 照常读 |
| 渲染 | Chrome / 系统 WebView | 系统 WebView |
| 内容更新 | 站点改了即最新 | APP 内增量下载 |

包名 `org.foyue.wenchao`（**发布后永不可改**）· minSdk 21 · 签名与 1.0.4 一致，老用户可直接覆盖安装。

## 两个渠道

包名、版本号、签名都相同，差别只在「怎么更新自己」：

| 渠道 | 发到哪里 | 产物 | 更新方式 |
|---|---|---|---|
| `play` | Google Play | AAB | 由 Play 更新。不含下载安装包的代码，也不申请安装权限（Play 不允许应用自行更新） |
| `web` | 官网下载 | APK | 应用内下载新版安装包 |

渠道专属的代码在 `src/play/` 与 `src/web/`，其余都在 `src/main/`。
两版若用同一把签名密钥，用户可以互相覆盖安装、收藏不丢；密钥不同则必须先卸载。

## 构建

推到任何分支（main 除外）都会触发 `.github/workflows/android-app.yml`：打包、单元测试、
核对两个包的内容，再在 Android 16 模拟器上走一遍。未签名的包在运行页面的 Artifacts 里。
它不签名、不发布，也不部署网站。

在自己电脑上打包：

```bash
# 1. 先把站点内容同步进 assets —— 漏了这步，装出来是个没有经文的空壳
python3 scripts/build_app_assets.py

# 2. 打包
cd app-android
./gradlew :app:testPlayDebugUnitTest :app:bundlePlayRelease :app:assembleWebRelease

# 3. 签名（会在终端里问密码，不要把密码写进命令，命令会留在历史记录里）
export PATH="$PATH:$ANDROID_HOME/build-tools/36.0.0"
#    官网版 APK：先对齐再签名
zipalign -p 4 app/build/outputs/apk/web/release/app-web-release-unsigned.apk aligned.apk
apksigner sign --ks keystore/wenchao-upload.keystore --ks-key-alias wenchao \
  --out wenchao-<版本>.apk aligned.apk
#    Play 版 AAB
jarsigner -keystore keystore/wenchao-upload.keystore \
  -signedjar wenchao-<版本>.aab app/build/outputs/bundle/playRelease/app-play-release.aab wenchao
```

发新版：改 `app/build.gradle` 的 `versionCode`（+1）与 `versionName`，重走以上各步。
官网版还要把 APK 拷进 `site/app/`，同步改 `site/config.js` 的 `apkUrl` 与 `apkVersion`。

## 代码结构

| 文件 | 职责 |
|---|---|
| `MainActivity.java` | WebView 配置、AssetLoader 挂载、外链外跳、返回键、内核过旧的提示页 |
| `AppContentHandler.java` | 内容取件：覆盖层 → 出厂内容 → SPA 回退三级查找，MIME 判定 |
| `ContentUpdater.java` | 经文增量更新：比对清单、下载变动篇目、核对摘要、全部到齐才生效；装新版后清旧覆盖层 |
| `NativeBridge.java` | 暴露给页面的 `window.__wcNative`：查更新、朗读、存图、网络状态 |
| `src/web/…/ChannelBridge.java` | 官网版多出来的一件事：下载并安装新包 |
| `web/` | 只在 APP 里用的页面与脚本：隐私政策、举报按钮、状态栏颜色 |
| `smoke/` | 包内容核对与模拟器试跑，由 GitHub 执行 |
| `scripts/build_app_assets.py` | 从 `site/` 挑出 APP 要用的部分同步进 assets，生成内容清单 |

内容挂在 `https://appassets.androidplatform.net` 这个本地域下（不走网络），
而非 `file://`——后者受同源策略限制，localStorage 与 fetch 都会失效，
挂在 https 域下则与线上环境一致，站点代码不必为 APP 改写。

`assets/` 是构建产物（27MB、2700+ 文件），已 gitignore，源头在 `site/`。

## 两条更新线

**内容线（增量，不必重装）**
经文勘误、白话修订这类改动，只涉及个别篇目。APP 拉
`https://wenchao.foyue.org/app/content-manifest-v2.json` 比对每篇摘要，
只下有变动的（一篇约 8KB），写进 `filesDir/content/` 作为覆盖层，
下次取数自动优先用新版。出厂内容始终留底，覆盖层删掉即复原。

新增篇目与改过的篇目都会下。**只更新经文，不更新 js/css**：1.1.5 及之前连 js 也下发，
但 index.html 不在其列，新脚本配旧页面可能对不上；Play 对应用自行换代码也管得很严。

清单在每次部署网站时自动生成（见 `deploy-cloudflare-pages.yml`），不必手动跑，也不进仓库。
以前要人记得生成，2026-08-31 之后就没跟上。

`content-manifest.json`（没有 v2）留给 1.1.5 及之前的 APP：它们的阅读器认不得经文里新增的
「小标题」一栏，更新了会丢标题，所以篇目停在 2026-08-31，只用来提示换新版。

**外壳线（换包）**
阅读器本身改版才需要。官网版：站点 `config.js` 的 `apkVersion` 一改并重新生成清单，
APP 在「我的」页检查更新时就会提示下载安装。Play 版由商店更新。

## ⚠️ 签名密钥（keystore/ 目录，已 gitignore）

`keystore/wenchao-upload.keystore` + `KEYSTORE-INFO.txt`（含密码）。

**丢失 = 这个 APP 永远无法再更新**，只能换包名重新上架、已装用户全部流失。
立即备份到至少两处（密码管理器 + 加密网盘）。密码与文件分开存。

指纹：`E6:09:86:0C:AE:98:35:78:4E:B4:93:38:00:15:E8:5B:1E:90:C4:43:9E:C2:3C:2E:23:65:37:2F:C1:AF:2A:97`

## WebView 缺失的 Web 能力（踩过的坑，别再当浏览器写）

自建 WebView 与 Chrome 不是一回事，下面这些在 TWA 时代能用、换过来就断了。
新增功能前先对照一遍，别等用户报上来：

| 能力 | WebView 里的实情 | 本项目的做法 |
|---|---|---|
| `speechSynthesis` | **API 在但是空壳**：`in window` 为真，getVoices() 空、speak() 无声、onend 不回调 | 走原生 `TextToSpeech`（NativeBridge.ttsSpeak） |
| `<a download>` | 不触发下载（除非另装 DownloadListener） | 走原生存相册（NativeBridge.saveImage） |
| `navigator.share` | 不存在 | 走原生 `ACTION_SEND`（NativeBridge.shareImage） |
| 长按图片菜单 | 没有「保存/分享」上下文菜单 | 同上，界面上补显式按钮 |
| `alert/confirm` | **不装 WebChromeClient 就静默丢弃**，不报错也不显示 | MainActivity 已装默认 WebChromeClient |
| 跨域请求 | 页面 origin 是 `appassets.androidplatform.net`，打后端即跨域 | Worker 的 ALLOW_ORIGINS 已加该域 |

判断「我在 APP 里吗」统一用 `window.__wcNative` 是否存在，不要靠 UA 或 display-mode
（WebView 的 `display-mode: standalone` 并不成立）。

## 关于旧 WebView

阅读器入口是 `<script type="module">`，要 Chrome 61 起才认。
国产手机没有 Google Play，系统 WebView 可能停在很旧的版本，届时脚本整份解析失败、
页面一动不动。`MainActivity` 会先查内核版本，低于 61 时给一页说明
（引导去应用商店更新 WebView），而不是让人对着白屏猜。

站点代码本身已把兼容下限压到 Chrome 61：`??`、无参 `catch {}`、`.finally()`
这些更高版本才有的写法都已改掉。再往下就要动模块入口了，代价过大。

## assetlinks.json

`site/.well-known/assetlinks.json` 原是 TWA 用来去掉地址栏的凭据。
离线应用不再需要它，但**先别删**——已装 1.0.4 的用户升级前仍在走 TWA 路径。
等这批用户基本升上来，再考虑清理。

## Google Play 上架要点（2026 年 12 月查自官方说明，上架前以 Console 提示为准）

- 目标 API 须为 36；新应用只收 AAB。
- 2023-11-13 之后注册的**个人**开发者账号，要先做封闭测试（12 人以上、连续 14 天）才能申请正式版。
- **签名密钥的选择只有一次机会**：创建应用后默认由 Google 生成密钥。想让官网版与 Play 版能互相覆盖，
  须在发布到开放测试或正式版之前，改为提供自己的密钥。
- 有 AI 生成内容，应用内必须能举报（已做）。商店图片若用 AI 制作，上传时要声明。
- 隐私政策要有公开网址，应用内也要有入口（`web/app-privacy.html`，定稿后同时放到网站）。
- 数据安全表单须与隐私政策一致：问题与反馈会发送并保存。

## 官网 APK 分发注意

- 下载页要附「安装未知应用」引导（各国产 ROM 会拦）
- 每次发新 APK 记得同步改 `site/config.js` 的 `apkUrl` 与 `apkVersion`
- 20MB 的包，下载页最好标明体积与「装完即可离线阅读」，让人知道这 20MB 换来了什么
