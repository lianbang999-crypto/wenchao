#!/bin/bash
# 全量数据构建管线（顺序固定，可重复运行）
# 用法: bash scripts/build_all.sh
set -e
cd "$(dirname "$0")/.."

echo "==> 1/5 解析白话版底本 (docx → build/)"
for v in 03 04 05 06 07; do python3 scripts/parse_v2.py "$v"; done
python3 scripts/parse_jiayan.py
# 菁华录(jh)已撤下（与嘉言录内容重叠）；parse_jinghua.py 保留备用

echo "==> 2/5 迁移到站点数据 (build/ → site/data/)"
for v in 00 jy 01 02 03 04 05 06 07; do python3 scripts/migrate_v2.py "$v"; done

echo "==> 3/5 构建嘉言录↔文钞双链"
python3 scripts/link_src.py

echo "==> 4/5 构建《答念佛600问》(原文切分 + 回配文钞现成白话)"
python3 scripts/build_600.py
#   再从已有白话的文钞篇目里，把同一段话的现成译文配回来（只搬不译，见脚本说明）
python3 scripts/link_600.py

echo "==> 套用旧白话审校的改正与编者提醒（底本没有这些，不跑就会退回旧文）"
python3 scripts/apply_baihua_fixes.py

echo "==> 5/5 生成文章独立 URL 页面"
python3 scripts/build_article_pages.py
# 字体按语料子集化（site/font/ + css/fonts.css）已就位。语料字集变了（增删篇目）才需重跑：
#   .venv/bin/python scripts/build_font_subset.py   （需 fonttools+brotli、node；源字体缓存在 .fontsrc/）

echo "==> 完成。改数据后记得给 site/sw.js 的 VER 升版号。"
