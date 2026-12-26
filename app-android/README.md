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

包名 `org.foyue.wenchao.reader`（**发布后永不可改**）· minSdk 21 · 桌面名「印光文钞」。

1.1.5 及之前是另一个应用（包名 `org.foyue.wenchao`，桌面名「印祖文钞」）。它的签名密钥 2026-12-25 确认遗失，
系统不许换密钥覆盖更新，只能从 2.0.0 起换包名当成新应用发，两个可以同时装着。

## 构建

推到任何分支（main 除外）都会触发 `.github/workflows/android-app.yml`：打包、单元测试、
核对包的内容，再在 Android 16 模拟器上走一遍。签名包 `wenchao-sign-kit`（未签名的安装包、签名工具、说明）在运行页面的 Artifacts 里。
它不签名、不发布，也不部署网站。

在自己电脑上打包：

```bash
# 1. 先把站点内容同步进 assets —— 漏了这步，装出来是个没有经文的空壳
python3 scripts/build_app_assets.py

# 2. 打包
cd app-android
./gradlew :app:testDebugUnitTest :app:assembleRelease

# 3. 签名：打包测试全部通过、程序也合并到 main 之后，手动触发 Sign Android app（.github/workflows/android-sign.yml）
#    run_id 是那次打包测试的编号，sha256 在 build 的记录里，branch 是要合并上线的分支
gh workflow run android-sign.yml --ref main -f run_id=… -f sha256=… -f branch=claude/…
#    签好核对后，安装包和公开指纹会自动提交到那个分支。GitHub 用不了时，可在存有密钥的电脑上跑 bash 簽名.sh（见 sign-kit/）
```

发新版：改 `app/build.gradle` 的 `versionCode`（+1）与 `versionName`，重走以上各步。
再把 APK 拷进 `site/app/`，同步改 `site/config.js` 的 `apkUrl` 与 `apkVersion`。
部署时 `check_release.sh` 会照 `release-cert.txt` 核对是不是上线那把密钥签的，不是就停下不部署。
`app-android/release-cert.txt` 是公开指纹（不是密钥），第一次签名时自动写入，从此不改。

## 与旧应用的关系

两个应用各存各的，旧应用里的收藏、划线不会过来。2026-12-26 使用者决定不再处理旧应用，对读者照实说，
也不请人移除旧应用。搬家功能做过、在模擬器上全部通过，没有发布；日后要用，见提交 fa9dc7fff7。

## 代码结构

| 文件 | 职责 |
|---|---|
| `MainActivity.java` | WebView 配置、AssetLoader 挂载、外链外跳、返回键、内核过旧的提示页 |
| `AppContentHandler.java` | 内容取件：覆盖层 → 出厂内容 → SPA 回退三级查找，MIME 判定 |
| `ContentUpdater.java` | 经文增量更新：比对清单、下载变动篇目、核对摘要、全部到齐才生效；装新版后清旧覆盖层 |
| `NativeBridge.java` | 暴露给页面的 `window.__wcNative`：查更新、装新包、朗读、存图、网络状态 |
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
但 index.html 不在其列，新脚本配旧页面可能对不上。

清单在每次部署网站时自动生成（见 `deploy-cloudflare-pages.yml`），不必手动跑，也不进仓库。
以前要人记得生成，2026-08-31 之后就没跟上。

`content-manifest.json`（没有 v2）是 1.1.5 及之前的旧应用看的，停在 2026-08-31，不再更新，也不要删。

**外壳线（换包）**
阅读器本身改版才需要。站点 `config.js` 的 `apkVersion` 一改，部署后
APP 在「我的」页检查更新时就会提示下载安装。

## ⚠️ 签名密钥（绝不进仓库，也不进聊天）

使用者 2026-12-25 在自己的电脑上建立（PKCS12，别名 `wenchao`），由使用者自行备份。签名只用这一把，任何工具都不再产生新的。
使用者 2026-12-26 决定改成自动签名：密钥和密码由使用者自己存进 GitHub 环境 `android-release`
（`WENCHAO_KEY_B64`、`WENCHAO_KEY_PASSWORD`，只限 main 分支）。只有 `android-sign.yml` 的签名那一步读得到；
要改这个工作流或 `release-sign/`，务必保持这一点，也不要加 `pull_request_target` 之类能让外人触发的入口。

**丢失 = 2.0.0 起的应用也永远无法再更新**，只能再换一次包名、再请读者搬一次。旧应用那把就是这么丢的。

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

## 只在官网分发

2026-12-24 定：只放官网，不上 Google Play。以后若要上架，须另做一个不含「下载安装包」
代码和安装权限的版本（Play 不允许应用自行更新），提交 b34b6347b 里有现成做法可参考。

Google 正在推行安卓开发者验证：2027 年起会扩大到全球，经过认证的安卓手机可能只让装
已登记开发者的应用。到时要在 Google 的开发者后台登记包名与签名，官网下载也受影响。

## 官网 APK 分发注意

- 下载页要附「安装未知应用」引导（各国产 ROM 会拦）
- 每次发新 APK 记得同步改 `site/config.js` 的 `apkUrl` 与 `apkVersion`
- 20MB 的包，下载页最好标明体积与「装完即可离线阅读」，让人知道这 20MB 换来了什么
