#!/usr/bin/env python3
"""把站点内容打进安卓 APP 的 assets —— 让 APP 装完即可离线阅读。

为什么要有这一步：
  旧版 APP 是 TWA 外壳，包里一篇经文都没有（2.5MB），每次打开都得联网
  从 wenchao.foyue.org 现取。站点在 Cloudflare 上，国内网络一波动就打不开。
  现在改为把内容随 APK 一起装进手机，网络只用于「检查更新」。

打包哪些、不打包哪些：
  · 打包 —— 阅读器真正要用的：data/(篇 JSON 与目录) font/ img/ css/ js/
            以及 v/ t/ ask/ ying/ 这几处站内页面（合计不到 450KB，一并带上
            省得 APP 里点进去 404）。
  · 不打包 —— a/：2565 个每篇一份的 SEO 静态页，46MB。阅读器走的是 SPA 路由
            （app.js 的 goArticle 用 pushState + fetch 篇 JSON），正常点击根本
            不会请求它们；冷启动直接落到 /a/xxx/ 的情况，由 MainActivity 的
            SPA 回退兜到 index.html。省下的 46MB 是包体的大头。
  · 不打包 —— sw.js：内容已在本地，再套一层 Service Worker 只会和 assets
            加载互相打架。app.js 会按域名判断，在 APP 里跳过注册。
  · 不打包 —— _headers/robots.txt/sitemap.xml/llms.txt/i/：服务端与 SEO 专用。

  · 额外加进包里 —— app-android/web/ 下的文件（隐私政策、APP 专用脚本）。
            它们只在 APP 里用，网站上没有。

内容清单有两份，用于增量更新经文（内容改了不必换整包）：
  · assets/content-version.json  —— 随 APK 出厂，记录「这个包里的内容是哪一版」
  · site/app/content-manifest-v2.json —— 发到线上，1.2.0 起的 APP 拿它比对，只下变动的篇目

另有一份 site/app/content-manifest.json 留给 1.1.5 及之前的 APP（包名 org.foyue.wenchao，签名密钥已遗失，
不能再覆盖更新）。它只做一件事：请读者搬到新应用。故
  · 经文摘要停在 1.1.5 出厂时的样子，不让旧版下载几百篇旧阅读器认不全的新内容；
  · assets 只列 js/offline.js 与 js/old-app-move.js 两个文件，旧版按「立即更新」就取到搬家页；
  · app.version 停在 1.1.5（免得旧版另出一行「下载新版」、装完找不到收藏），url 指向新应用，供搬家页取用。

用法：
  python3 scripts/build_app_assets.py              # 打包，不碰 site/
  python3 scripts/build_app_assets.py --manifest   # 只重新生成线上那份清单（部署网站时用）
  python3 scripts/build_app_assets.py --check      # 只看会打包什么，不写文件
"""
import hashlib
import io
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "site")
ASSETS = os.path.join(ROOT, "app-android", "app", "src", "main", "assets")
APP_WEB = os.path.join(ROOT, "app-android", "web")
MANIFEST_OUT = os.path.join(SITE, "app", "content-manifest-v2.json")
MANIFEST_V1 = os.path.join(SITE, "app", "content-manifest.json")

# 线上站点地址：APP 页面跑在本地域上，接口类的相对地址要改写成它才打得到后端
SITE_ORIGIN = "https://wenchao.foyue.org"

# 整目录拷贝
DIRS = ["data", "font", "img", "css", "js", "v", "t", "ask", "ying"]
# 根目录下的单文件
FILES = ["index.html", "config.js", "manifest.webmanifest",
         "icon.svg", "apple-touch-icon.png", "favicon.ico", "404.html"]
# 即便在上述目录里也要剔除的
SKIP_NAMES = {".DS_Store", "sw.js", "old-app-move.js"}   # 后者只给 1.1.x 旧应用用

# 追加到 config.js 末尾：把相对的接口地址改成绝对，并留下环境标记。
# 用追加而非改写原有行——原文怎么写都不影响这里，升级站点配置不会打架。
CONFIG_PATCH = """
/* ===== 以下由 scripts/build_app_assets.py 自动追加，仅存在于 APP 包内 =====
   APP 的页面跑在 appassets.androidplatform.net 这个本地域上，'/api/ai' 这类
   相对地址会落到本地、打不到后端，故在此逐个改写为绝对地址。
   离线时这些接口自然失败，各自的调用点已有降级分支，不影响正文阅读。 */
(function () {
  var C = window.WENCHAO_CONFIG || (window.WENCHAO_CONFIG = {});
  var ORIGIN = '%s';
  var abs = function (u) { return (u && u.charAt(0) === '/') ? ORIGIN + u : u; };
  C.aiEndpoint = abs(C.aiEndpoint);
  C.apkUrl = abs(C.apkUrl);
  C.siteOrigin = ORIGIN;
  C.isOfflineApp = true;      // 供页面判断「我在离线 APP 里」
})();
""" % SITE_ORIGIN


def sha(path, n=12):
    """取文件内容摘要前 n 位，用于增量更新时判断某篇是否变过。"""
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()[:n]


def human(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return "%.1f %s" % (n, unit)
        n /= 1024.0


def copy_tree(src, dst):
    """拷贝目录，剔除 SKIP_NAMES；返回 (文件数, 字节数)。"""
    cnt = size = 0
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = [d for d in dirnames if d not in SKIP_NAMES]
        rel = os.path.relpath(dirpath, src)
        target = dst if rel == "." else os.path.join(dst, rel)
        os.makedirs(target, exist_ok=True)
        for name in filenames:
            if name in SKIP_NAMES:
                continue
            s = os.path.join(dirpath, name)
            shutil.copy2(s, os.path.join(target, name))
            cnt += 1
            size += os.path.getsize(s)
    return cnt, size


def read_app_release():
    """从 site/config.js 取当前发布的外壳版本与安装包地址。

    为什么必须写进这份线上清单：APP 里的 config.js 是随安装包出厂的那一份，
    1.1.2 的包里写着 apkVersion 1.1.2，跟它自己的版本一模一样——拿自己比自己，
    verLt 永远为假，于是「检查更新」永远说已是最新。TWA 时代 config.js 从线上取，
    这条链是通的；改成离线应用后就断了。故外壳版本改由此处下发。
    """
    src = io.open(os.path.join(SITE, "config.js"), encoding="utf-8").read()
    ver = re.search(r"apkVersion:\s*'([^']+)'", src)
    url = re.search(r"apkUrl:\s*'([^']+)'", src)
    return {
        "version": ver.group(1) if ver else "",
        "url": url.group(1) if url else "",
    }


def build_manifest():
    """扫描篇 JSON 与目录，生成清单。版本号后半段取内容聚合摘要，内容没变则不变。

    只列经文，不列 js/css：index.html 不能增量更新，新脚本配旧页面可能对不上，
    阅读器代码一律等用户装新版安装包时一起换。"""
    arts_dir = os.path.join(SITE, "data", "articles")
    articles = {}
    for name in sorted(os.listdir(arts_dir)):
        if not name.endswith(".json"):
            continue
        articles[name[:-5]] = sha(os.path.join(arts_dir, name))
    books = sha(os.path.join(SITE, "data", "books.json"))

    agg = hashlib.sha1()
    agg.update(books.encode())
    for k in sorted(articles):
        agg.update((k + articles[k]).encode())
    version = datetime.now(timezone.utc).strftime("%Y%m%d") + "-" + agg.hexdigest()[:8]

    return {
        "version": version,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(articles),
        "books": books,
        "articles": articles,
        "app": read_app_release(),
    }


# 旧应用取得到、也只取得到的两个文件
OLD_APP_FILES = ["js/offline.js", "js/old-app-move.js"]


def manifest_for_old_apps(manifest):
    """给 1.1.5 及之前的 APP 用的清单，规则见文件开头。"""
    old = json.load(io.open(MANIFEST_V1, encoding="utf-8"))
    old["assets"] = {p: sha(os.path.join(SITE, p)) for p in OLD_APP_FILES}
    digest = hashlib.sha1("".join(old["assets"].values()).encode()).hexdigest()[:8]
    old["version"] = "%s-m%s" % (old["version"].split("-m")[0], digest)
    old["generated"] = manifest["generated"]
    old["app"] = {"version": "1.1.5", "url": manifest["app"]["url"]}
    return old


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def sides(m):
    """inset: a b c d → top/right/bottom/left，两种写法画出来一样。"""
    v = m.group(1).split()
    v = [v[0], v[1] if len(v) > 1 else v[0], v[2] if len(v) > 2 else v[0], v[3] if len(v) > 3 else (v[1] if len(v) > 1 else v[0])]
    return "top: %s; right: %s; bottom: %s; left: %s" % tuple(v)


def support_old_webviews():
    """旧手机的系统 WebView（没有 Google Play 就不会更新）认不得 inset、min()、color-mix，
    弹层会塌成一团、插画不见。inset 直接换写法，其余由 old-webview.css 补替代；新机上样子不变。"""
    paths = [os.path.join(ASSETS, "css", n) for n in ("app.css", "skins.css")]
    paths += [os.path.join(dp, n) for dp, _, ns in os.walk(ASSETS) for n in ns if n.endswith(".html")]
    for p in paths:
        src = io.open(p, encoding="utf-8").read()
        out = re.sub(r"(?<![-\w])inset: *([^;{}()]+)(?=[;}])", sides, src)
        out = re.sub(r"(?<![-\w])height: 100dvh", "height: 100vh; height: 100dvh", out)
        if p.endswith("app.css"):
            out += io.open(os.path.join(APP_WEB, "old-webview.css"), encoding="utf-8").read()
        if out != src:
            with io.open(p, "w", encoding="utf-8") as f:
                f.write(out)


def add_app_only_files():
    """把 app-android/web/ 放进包里，并在各页末尾挂上 app-only.js。"""
    for name in sorted(os.listdir(APP_WEB)):
        if name not in SKIP_NAMES and name != "old-webview.css":
            shutil.copy2(os.path.join(APP_WEB, name), os.path.join(ASSETS, name))
    # 隐私页也跟着读者选的主题与底色：首帧脚本与样式照抄首页那一段
    index = io.open(os.path.join(ASSETS, "index.html"), encoding="utf-8").read()
    head = re.search(r"<!-- THEME-INIT-START.*?<!-- THEME-INIT-END -->\n", index, re.S)
    skin = re.search(r"<!-- SKIN-CSS-START.*?<!-- SKIN-CSS-END -->\n", index, re.S)
    link = '<link rel="stylesheet" href="/css/app.css">\n'
    p = os.path.join(ASSETS, "app-privacy.html")
    html = io.open(p, encoding="utf-8").read()
    if not head or not skin or html.count(link) != 1:
        sys.exit("隐私页接不上主题：index.html 或 app-privacy.html 的结构变了")
    with io.open(p, "w", encoding="utf-8") as f:
        f.write(html.replace(link, head.group(0) + link + skin.group(0)))
    tag = '<script src="/app-only.js" defer></script>\n</body>'
    pages = ["index.html"]
    for d in ("ask", "ying", "t", "v"):
        for dirpath, _, names in os.walk(os.path.join(ASSETS, d)):
            pages += [os.path.relpath(os.path.join(dirpath, n), ASSETS) for n in names if n.endswith(".html")]
    for page in pages:
        p = os.path.join(ASSETS, page)
        html = io.open(p, encoding="utf-8").read()
        if html.count("</body>") != 1 or html.count("<head>") != 1:
            sys.exit("挂不上 app-only.js，页面结构变了：" + page)
        with io.open(p, "w", encoding="utf-8") as f:
            # move-in.js 要赶在一切脚本之前：搬进来的底色、字号，首帧就用得上
            f.write(html.replace("<head>", '<head>\n<script src="/move-in.js"></script>', 1).replace("</body>", tag))


def main():
    check_only = "--check" in sys.argv
    if not os.path.isdir(SITE):
        sys.exit("找不到站点目录：" + SITE)

    manifest = build_manifest()
    print("内容版本：%s（%d 篇）" % (manifest["version"], manifest["count"]))

    if "--manifest" in sys.argv:
        write_json(MANIFEST_OUT, manifest)
        write_json(MANIFEST_V1, manifest_for_old_apps(manifest))
        print("线上比对清单：%s" % os.path.relpath(MANIFEST_OUT, ROOT))
        return

    if check_only:
        total = 0
        for d in DIRS:
            p = os.path.join(SITE, d)
            if not os.path.isdir(p):
                print("  ! 缺目录 %s，跳过" % d)
                continue
            n = sum(os.path.getsize(os.path.join(dp, f))
                    for dp, _, fs in os.walk(p) for f in fs)
            total += n
            print("  %-6s %s" % (d, human(n)))
        print("合计约 %s（未压缩）；a/ 已排除" % human(total))
        return

    # 全量重建：assets 是纯构建产物，直接清掉重来，避免删过的文件残留在包里
    if os.path.isdir(ASSETS):
        shutil.rmtree(ASSETS)
    os.makedirs(ASSETS, exist_ok=True)

    total_files = total_size = 0
    for d in DIRS:
        src = os.path.join(SITE, d)
        if not os.path.isdir(src):
            print("  ! 缺目录 %s，跳过" % d)
            continue
        c, s = copy_tree(src, os.path.join(ASSETS, d))
        total_files += c
        total_size += s
        print("  %-6s %5d 个文件  %s" % (d, c, human(s)))

    for name in FILES:
        src = os.path.join(SITE, name)
        if not os.path.isfile(src):
            print("  ! 缺文件 %s，跳过" % name)
            continue
        shutil.copy2(src, os.path.join(ASSETS, name))
        total_files += 1
        total_size += os.path.getsize(src)

    # config.js 追加 APP 专用覆盖段
    cfg = os.path.join(ASSETS, "config.js")
    with io.open(cfg, "a", encoding="utf-8") as f:
        f.write(CONFIG_PATCH)

    add_app_only_files()
    support_old_webviews()

    # 出厂内容清单（随 APK 走）
    write_json(os.path.join(ASSETS, "content-version.json"), manifest)

    print("—" * 46)
    print("assets 就绪：%d 个文件，%s（未压缩）" % (total_files, human(total_size)))
    print("  %s" % ASSETS)
    print("提示：APK 会对 assets 再压缩一轮，实际增量约 %s" % human(total_size * 0.56))


if __name__ == "__main__":
    main()
