#!/usr/bin/env python3
"""部署后通知 IndexNow（Bing、Yandex、Seznam 等共用；ChatGPT 搜索、Copilot 走 Bing 的索引）。

比较推送前后的 site/sitemap.xml，只提交新增的网址和 lastmod 变新的网址，
免得每次部署都把全站报一遍。

用法：python3 scripts/indexnow.py <推送前的 commit>
由 .github/workflows/deploy-cloudflare-pages.yml 在部署之后调用；失败不影响部署。
密钥文件 site/<KEY>.txt 随站点发布，IndexNow 据此确认网站归属（公开即可，不是机密）。
"""
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

KEY = "24480c6907da9f447578b104d0ac95c0"
HOST = "wenchao.foyue.org"
ROOT = Path(__file__).resolve().parents[1]
URL_RE = re.compile(r"<loc>([^<]+)</loc>(?:<lastmod>([^<]+)</lastmod>)?")


def parse(xml):
    return {loc: mod or "" for loc, mod in URL_RE.findall(xml)}


def main():
    before = sys.argv[1] if len(sys.argv) > 1 else ""
    if not re.fullmatch(r"[0-9a-f]{7,40}", before) or not before.strip("0"):
        print("IndexNow: 没有推送前的 commit，跳过")
        return 0
    now = parse((ROOT / "site" / "sitemap.xml").read_text(encoding="utf-8"))
    try:
        old_xml = subprocess.run(
            ["git", "show", f"{before}:site/sitemap.xml"],
            cwd=ROOT, check=True, capture_output=True, text=True).stdout
    except subprocess.CalledProcessError:
        print("IndexNow: 读不到推送前的 sitemap，跳过")
        return 0
    old = parse(old_xml)
    urls = [loc for loc, mod in now.items() if loc not in old or mod > old[loc]]
    if not urls:
        print("IndexNow: 这次没有内容网址变动")
        return 0
    body = json.dumps({
        "host": HOST,
        "key": KEY,
        "keyLocation": f"https://{HOST}/{KEY}.txt",
        "urlList": urls[:10000],
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.indexnow.org/indexnow", data=body, method="POST",
        headers={"Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            status = res.status
    except urllib.error.HTTPError as e:
        status = e.code
    print(f"IndexNow: 提交 {len(urls)} 个网址，返回 {status}")
    for u in urls[:20]:
        print("  " + u)
    return 0 if status in (200, 202) else 1


if __name__ == "__main__":
    sys.exit(main())
