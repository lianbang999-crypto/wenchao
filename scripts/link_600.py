# -*- coding: utf-8 -*-
"""
《答念佛600问》← 文钞白话 回配（build_600.py 之后、build_article_pages.py 之前运行）

600问 的每段引文都摘自文钞书信。本站增广 / 续编 / 三编 / 三编补 / 精选读本 / 嘉言录
已有人工白话译文且逐段对照。本脚本只做「找原篇、搬现成译文」，不翻译、不改字：

  1. 精确匹配：某段引文（去标点空白后）与某原篇中连续若干整段原文完全一致
     → 把那几段的现成白话 trans 配上；若跨多段，按原篇分段把引文切开（只切分不改字），
       使原文与白话逐段对照。并写 srcId 指向原篇，出处行变成可点的链接。
  2. 只摘了半段、或字句与新编本略有出入（相似度 ≥ 0.90）：不配白话（译文对不上），
     只写 srcId，读者点出处即到该篇的文白对照全文。
  3. 其余：保持原样，记入 scripts/report_600_link.md 供人工复核。

可重复运行：每次都从 build_600.py 产出的原始 JSON 重新计算（已配过的段会先清空）。
用法：python3 scripts/link_600.py
"""
import difflib
import glob
import json
import os
import re

PROJ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(PROJ, "site", "data")
ART = os.path.join(DATA, "articles")
BOOKS = os.path.join(DATA, "books.json")
REPORT = os.path.join(PROJ, "scripts", "report_600_link.md")

SRC_VOLS = ("jx", "zg1", "zg2", "xb1", "xb2", "sb1", "sb2", "sbu", "jy")
NEAR_MIN = 0.90
MIN_LEN = 12          # 太短的引文（如一句偈）不做匹配，避免误配
WIN = 8               # 近似匹配的定位窗口长度

PUNCT_RE = re.compile(r"[\s\W_]+")
OPENERS = set("“‘「『（(《〈【[")


def norm(s: str) -> str:
    return PUNCT_RE.sub("", s)


def is_content(ch: str) -> bool:
    return not PUNCT_RE.fullmatch(ch)


def split_by_counts(raw: str, counts: list[int]) -> list[str] | None:
    """把 raw 按「每段内容字数」切开（标点跟随前一段，开引号跟随后一段）。只切不改字。"""
    pieces, start, i = [], 0, 0
    n = len(raw)
    for c in counts[:-1]:
        seen = 0
        while i < n and seen < c:
            if is_content(raw[i]):
                seen += 1
            i += 1
        while i < n and not is_content(raw[i]) and raw[i] not in OPENERS:
            i += 1
        pieces.append(raw[start:i].strip())
        start = i
    pieces.append(raw[start:].strip())
    if [len(norm(p)) for p in pieces] != counts or "".join(pieces).replace(" ", "") != raw.replace(" ", ""):
        return None
    return pieces


def load_sources():
    arts = {}
    for f in sorted(glob.glob(os.path.join(ART, "*.json"))):
        aid = os.path.basename(f)[:-5]
        if not aid.split("-")[0] in SRC_VOLS:
            continue
        a = json.load(open(f, encoding="utf-8"))
        paras = []  # (norm_orig, trans_or_None)
        for seg in a.get("segments", []):
            o, t = seg.get("orig", []), seg.get("trans", [])
            ok = bool(t) and len(t) == len(o)
            for k, p in enumerate(o):
                paras.append((norm(p), t[k] if ok else None))
        if paras:
            arts[aid] = {"title": a.get("title", ""), "paras": paras,
                         "text": "".join(p[0] for p in paras)}
    return arts


def para_span(paras, pos, length):
    """全文偏移 → (首段, 末段, 是否整段起, 是否整段止)"""
    off, first = 0, None
    start_ok = end_ok = False
    for i, (p, _) in enumerate(paras):
        L = len(p)
        if first is None and off + L > pos:
            first, start_ok = i, off == pos
        if off + L >= pos + length:
            return first, i, start_ok, off + L == pos + length
        off += L
    return None


def src_name(src: str) -> str:
    """出处串里的篇名核心，如「（《新编全本…》卷一第93页 与陈锡周居士书）」→「与陈锡周居士书」"""
    m = re.search(r"页\s*(.+?)）\s*$", src or "")
    return re.sub(r"[（(].*", "", m.group(1)).strip() if m else ""


def title_ok(name: str, title: str) -> bool:
    """篇名粗比：前四字互相包含即可（容许「复/与」「惭/渐」之类异文）。"""
    n, t = norm(name), norm(title)
    return bool(n and t) and (n[1:5] in t or t[1:5] in n)


def find_exact(s, arts, name=""):
    best = None
    for aid, a in arts.items():
        pos = a["text"].find(s)
        if pos < 0:
            continue
        span = para_span(a["paras"], pos, len(s))
        if not span:
            continue
        i, j, so, eo = span
        whole = so and eo
        has_trans = all(a["paras"][k][1] for k in range(i, j + 1))
        # 优先：整段且有白话 > 篇名对得上 > 书信原篇（而非嘉言录分类摘录）
        score = (whole and has_trans, title_ok(name, a["title"]), not aid.startswith("jy-"),
                 whole, has_trans)
        if best is None or score > best[0]:
            best = (score, aid, i, j)
    return best


def find_near(s, arts, name=""):
    wins = [s[k:k + WIN] for k in range(0, max(1, len(s) - WIN), WIN)]
    need = max(2, len(wins) // 3)
    best = None
    for aid, a in arts.items():
        if sum(w in a["text"] for w in wins) < need:
            continue
        ps = [p for p, _ in a["paras"]]
        idx = [k for k, p in enumerate(ps) if any(w in p for w in wins)]
        if not idx:
            continue
        lo, hi = min(idx), max(idx)
        for i in range(max(0, lo - 1), lo + 2):
            for j in range(max(i, hi - 1), min(len(ps), hi + 2)):
                r = difflib.SequenceMatcher(None, s, "".join(ps[i:j + 1]), autojunk=False).ratio()
                key = (r >= NEAR_MIN and title_ok(name, a["title"]), r)
                if best is None or key > best[2]:
                    best = (r, aid, key)
    return best


def main():
    arts = load_sources()
    q_files = sorted(glob.glob(os.path.join(ART, "q600-*.json")))
    stats = {"exact": 0, "linked": 0, "none": 0, "short": 0}
    q_full = q_any = 0
    paired_ids = set()
    review = []

    for f in q_files:
        q = json.load(open(f, encoding="utf-8"))
        n_trans = n_seg = 0
        for seg in q["segments"]:
            seg["trans"] = []
            seg.pop("srcId", None)
            raw = "".join(seg.get("orig", []))
            s = norm(raw)
            if not s:
                continue
            n_seg += 1
            if len(s) < MIN_LEN:
                stats["short"] += 1
                continue
            name = src_name(seg.get("src"))
            ex = find_exact(s, arts, name)
            if ex and ex[0][0]:
                _, aid, i, j = ex
                paras = arts[aid]["paras"][i:j + 1]
                orig = seg["orig"]
                if len(orig) != len(paras):
                    pieces = split_by_counts(raw, [len(p) for p, _ in paras])
                    if pieces:
                        orig = pieces
                seg["orig"] = orig
                seg["trans"] = [t for _, t in paras]
                if seg.get("src"):
                    seg["srcId"] = aid
                stats["exact"] += 1
                n_trans += 1
                continue
            hit = (ex[1], 1.0) if ex else None
            if not hit:
                nr = find_near(s, arts, name)
                if nr and nr[0] >= NEAR_MIN:
                    hit = (nr[1], nr[0])
            if hit and seg.get("src"):
                seg["srcId"] = hit[0]
                stats["linked"] += 1
                if hit[1] < 1.0:
                    review.append((q["id"], seg["src"], hit[0], arts[hit[0]]["title"], round(hit[1], 3)))
            else:
                stats["none"] += 1
        if n_seg and n_trans == n_seg:
            q_full += 1
            paired_ids.add(q["id"])
        if n_trans:
            q_any += 1
        json.dump(q, open(f, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

    # books.json：q600 各问的 paired 标记跟着实际配对情况走
    books = json.load(open(BOOKS, encoding="utf-8"))
    for b in books:
        if b.get("id") != "q600":
            continue
        for j in b.get("juans", []):
            for c in j.get("cats", []):
                for it in c.get("items", []):
                    it["paired"] = it["id"] in paired_ids
    json.dump(books, open(BOOKS, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

    lines = [
        "# 《答念佛600问》白话回配报告",
        "",
        f"- 问数：{len(q_files)}；全部引文都配上白话：{q_full} 问；至少一段配上：{q_any} 问",
        f"- 引文段：精确配上白话 {stats['exact']}；只加原篇链接 {stats['linked']}；"
        f"未找到原篇 {stats['none']}；太短不配 {stats['short']}",
        "",
        "## 近似匹配（只加链接、未配白话）— 请人工确认链接到的原篇无误",
        "",
        "| 问 | 出处 | 链接到 | 原篇 | 相似度 |",
        "|---|---|---|---|---|",
    ]
    lines += [f"| {a} | {b} | {c} | {d} | {e} |" for a, b, c, d, e in review]
    open(REPORT, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print("\n".join(lines[:5]))


if __name__ == "__main__":
    main()
