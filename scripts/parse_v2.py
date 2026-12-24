# -*- coding: utf-8 -*-
"""
印光法师文钞（白话版底本）docx → 实验模型 JSON 解析器 · 主项目版
源自 -2025/scripts/parse_wenchao.py，扩展支持 03-07 的结构形态：
  - 卷/类别标记可为普通行（03/04 卷、05/06 类别）或 Heading 1（03 跋、
    04/06 附录、05/06 卷、07 类别）
  - 普通行标记仅在「目次之后」生效（marks_after_title），避免误吃
    Word 自动目录与书内目次的同名行
  - 07 无目次 H1：plain_skip_titles 指定的普通行起、至下一个 H1 止，
    整段跳过（书内目次誊录区）
通用规律：Heading 1=篇标题；粗体段=原文、非粗体段=白话，通常逐段配对；
注释段 [n]【术语】… 按原位置存放。
校验：逐篇将 JSON 重建文本流与文档原文逐字比对（忽略空白），必须一致。

用法: python3 parse_v2.py 03   （输出 → build/{vol}/ 与 build/reports/）
"""
import bisect
import json
import os
import re
import sys
from difflib import SequenceMatcher

import docx

from numbered_parallel import parse_numbered_parallel

PROJ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 底本 docx 目录：默认取仓库内的「印祖文钞/」，可用环境变量另指
BASE = os.environ.get("WENCHAO_SOURCE_DIR", os.path.join(PROJ, "印祖文钞"))

NOTE_RE = re.compile(r'^\[(\d+)\]\s*(.+)$', re.S)
TRANSLATOR_RE = re.compile(r'^[一-鿿、，·\s]{2,28}(译|谨记|记|校审)$')
SUMMARY_RE = re.compile(r'^【提要】\s*(.*)$')


def squash(s):
    return re.sub(r'[\s　]+', '', s)


def likeness(o, t):
    """白话 t 沿用原文 o 的比例（同字且同序）。对译通常过半，不相干的两段多在三成以下。"""
    a, b = (re.sub(r'[^\u3400-\u9fff]', '', re.sub(r'（注\d+）', '', x)) for x in (o, t))
    if not a or not b:
        return 0.0
    same = sum(m.size for m in SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks())
    return same / len(a)


def layouts(ps):
    """偶数段的两种排法：交替式（原白原白…）与对半式（前半原文后半白话）。"""
    h = len(ps) // 2
    return [list(zip(ps[0::2], ps[1::2])), list(zip(ps[:h], ps[h:]))]


def best_layout(ps):
    """两种排法中字面更相应的一种，及其平均相似度。"""
    return max(((sum(likeness(o, t) for o, t in pr) / len(pr), i, pr)
                for i, pr in enumerate(layouts(ps))), key=lambda x: (x[0], -x[1]))[::2]


def pair_by_text(ps):
    """整组文白相杂的段落 → [(原文, 白话), …]；认不准则返回 None。

    虚词密度分不出的几类段落要靠它：偈颂、引经（白话与原文几乎同文，只加标点
    书名号）、短段（白话里碰巧没有「的」「这」），以及略带白话的开示原文。"""
    if len(ps) < 2 or len(ps) % 2:
        return None
    mean, pairs = best_layout(ps)
    ok = mean >= 0.5 and all(
        likeness(o, t) >= 0.4 and len(t) >= len(o) * 0.9 for o, t in pairs)
    return pairs if ok else None


def lay_out(ps, pattern):
    """按人工核定的排法切分：H=标题（独立原文），O=原文，T=白话；连续 O…T… 为一对照块。"""
    if len(ps) != len(pattern):
        raise ValueError(f"排法 {pattern} 与段数 {len(ps)} 不符: {ps[0][:20]}")
    out, os_, ts = [], [], []

    def flush():
        nonlocal os_, ts
        if os_:
            out.append({"os": os_, "ts": ts})
        else:
            out.extend({"t": t} for t in ts)
        os_, ts = [], []

    for x, k in zip(ps, pattern):
        if k == "H" or (k == "O" and ts):
            flush()
        if k == "H":
            out.append({"o": x})
        elif k == "O":
            os_.append(x)
        else:
            ts.append(x)
    flush()
    return out


# 底本排法特殊、规则认不出的段落组：篇题 → {组首文字: 排法}，逐一对照 docx 核定
_POEM = "HOOOOTTTT"
LAYOUTS = {
    "缘起": {
        "印光大师文钞白话简短摘录": "HHOT", "2.纲要秘诀": "HOT", "3.真信切愿": "HOT",
        "4.念佛方法": "HHOTHOT", "5.回向西方": "HHOT", "6.正行助行": "HOOTT",
        "7.要肯服药": "HOT", "8.家即道场": "HOT", "附：何为真信切愿": "HHOOTT",
        "切愿：": "HOT", "六字经行": "TT",
    },
    "赠太虚法师诗二首": {"其一": _POEM, "其二": _POEM, "附太虚法师和诗": "H" + _POEM},
    # 白话段在底本里误标粗体
    "杨椒山先生言行录序（民二十年）": {"则人心既转": "OT"},
}


def known_layout(title, ps):
    for head, pattern in LAYOUTS.get(title, {}).items():
        if ps[0].startswith(head):
            return lay_out(ps, pattern)
    return None


# ---------------- 各册配置 ----------------
VOLUMES = {
    "03": {
        "src": "03印光法师文钞续编上册--白话20250211.docx",
        "title": "印光法师文钞续编 上册",
        "juan_re": re.compile(r'^印光法师文钞续编卷上$'),
        "juan_label": lambda m: "卷上",
        "default_cat": lambda m: "书",
        "cats": {"书", "跋"},
        "front_part": "卷首",
        "skip_titles": {"印光法师文钞续编卷上目次"},
        "marks_after_title": "印光法师文钞续编卷上目次",
        "plain_skip_titles": set(),
    },
    "04": {
        "src": "04印光法师文钞续编下册--白话20250228.docx",
        "title": "印光法师文钞续编 下册",
        "juan_re": re.compile(r'^印光法师文钞续编卷下$'),
        "juan_label": lambda m: "卷下",
        "default_cat": lambda m: "序",
        "cats": {"序", "记", "疏", "跋", "杂著", "颂", "赞", "颂赞", "楹联", "附录", "法语"},
        "front_part": "",
        "skip_titles": {"印光法师文钞续编卷下目次"},
        "marks_after_title": "印光法师文钞续编卷下目次",
        "plain_skip_titles": set(),
    },
    "05": {
        "src": "05印光法师文钞三编上册--白话20250307.docx",
        "title": "印光法师文钞三编 上册",
        "juan_re": re.compile(r'^印光法师文钞三编卷第([一二])$'),
        "juan_label": lambda m: "卷" + m.group(1),
        "default_cat": lambda m: "书" + m.group(1),
        "cats": {"书一", "书二"},
        "cat_juan": {"书一": "卷一", "书二": "卷二"},  # 书二无卷第二标题行，由类别定卷
        "front_part": "卷首",
        "skip_titles": {"印光法师文钞三编上册目次"},
        "marks_after_title": "印光法师文钞三编上册目次",
        "plain_skip_titles": set(),
    },
    "06": {
        "src": "06印光法师文钞三编下册--白话20250305.docx",
        "title": "印光法师文钞三编 下册",
        "juan_re": re.compile(r'^印光法师文钞三编卷第([三四])$'),
        "juan_label": lambda m: "卷" + m.group(1),
        "default_cat": lambda m: "书" + m.group(1) if m.group(1) == "三" else "",
        "cats": {"书三", "书四", "论", "序", "记", "疏", "杂著", "颂", "赞", "颂赞",
                 "附录", "法语", "开示", "问答", "楹联"},
        "front_part": "",
        "skip_titles": {"印光法师文钞三编下册目次"},
        "marks_after_title": "印光法师文钞三编下册目次",
        "plain_skip_titles": set(),
    },
    "07": {
        "src": "07印光法师文钞三编补--白话20250320.docx",
        "title": "印光法师文钞三编补",
        "juan_re": re.compile(r'^印光法师文钞三编补$'),
        "juan_label": lambda m: "",
        "default_cat": lambda m: "",
        "cats": {"书信", "法语开示", "序跋疏", "偈颂愿文对联", "传记记事祭文",
                 "论文", "附录", "杂记", "颂赞", "序跋", "疏", "传记", "祭文"},
        "front_part": "卷首",
        "skip_titles": set(),
        "marks_after_title": None,   # 无目次 H1，普通行标记从首个类别 H1 之后生效
        "plain_skip_titles": {"印光法师文钞三编补目次"},
        # 六十七则，仅第十六至十八则留有粗体；按分则标题、空行、【注释】界定
        "numbered_parallel": {
            "上堂法语（居普陀山时代友作，六十七篇，出自原三编手抄本）": 67,
        },
    },
}


def para_bold(p):
    """按字符数判断段落是否整体为粗体"""
    bc = tc = 0
    for r in p.runs:
        t = r.text.strip()
        if not t:
            continue
        tc += len(t)
        if r.bold:
            bc += len(t)
    return tc > 0 and bc / tc >= 0.5


def split_mixed(p):
    """粗体混排段：拆为（粗体前缀=原文，非粗体后缀=白话）"""
    bold_part, plain_part = [], []
    seen_plain = False
    for r in p.runs:
        if not r.text:
            continue
        if r.bold and not seen_plain:
            bold_part.append(r.text)
        else:
            seen_plain = True
            plain_part.append(r.text)
    o = "".join(bold_part).strip()
    t = "".join(plain_part).strip()
    if len(o) >= 10 and len(t) >= 10:
        return o, t
    return None


def marker_kind(cfg, text):
    """结构标记：('juan', m) / ('cat', 类别名) / None（按去空格文本匹配）"""
    sq = squash(text)
    if not sq or len(sq) > 14:
        return None
    m = cfg["juan_re"].match(sq)
    if m:
        return ("juan", m)
    if sq in cfg["cats"]:
        return ("cat", sq)
    return None


def parse_volume(vol):
    cfg = VOLUMES[vol]
    src = os.path.join(BASE, cfg["src"])
    out_dir = os.path.join(PROJ, "build", vol)
    report_path = os.path.join(PROJ, "build", "reports", f"report_{vol}.txt")
    os.makedirs(os.path.join(out_dir, "articles"), exist_ok=True)
    os.makedirs(os.path.dirname(report_path), exist_ok=True)

    d = docx.Document(src)
    paras = d.paragraphs
    h1_idx = [i for i, p in enumerate(paras) if p.style.name == "Heading 1"]

    # 普通行结构标记的生效起点：书内目次 H1 之后（07 用首个类别 H1）
    marks_after = 0
    if cfg["marks_after_title"]:
        for i in h1_idx:
            if squash(paras[i].text.strip().split("\n")[0]) == squash(cfg["marks_after_title"]):
                marks_after = i
                break
    elif vol == "07":
        for i in h1_idx:
            if marker_kind(cfg, paras[i].text.strip().split("\n")[0]):
                marks_after = i
                break

    # 普通行目次区跳过范围（07）：从指定普通行起至下一个 H1
    skip_ranges = []
    for i, p in enumerate(paras):
        if squash(p.text.strip()) in {squash(x) for x in cfg["plain_skip_titles"]}:
            pos = bisect.bisect_right(h1_idx, i)
            nxt = h1_idx[pos] if pos < len(h1_idx) else len(paras)
            skip_ranges.append((i, nxt))

    def in_skip(i):
        return any(a <= i < b for a, b in skip_ranges)

    # ---- 收集结构标记：H1 标记 + 目次后的"干净"普通行标记 ----
    h1_markers = {}   # 段索引 → ('juan'|'cat', ...)
    for i in h1_idx:
        mk = marker_kind(cfg, paras[i].text.strip().split("\n")[0])
        if mk:
            h1_markers[i] = mk

    body_marks = []   # (位置, 分部名)
    cur_juan = ""
    all_marks = []    # (位置, mk)
    for i, p in enumerate(paras):
        t = p.text.strip()
        if i in h1_markers:
            all_marks.append((i, h1_markers[i]))
            continue
        if i < marks_after or in_skip(i):
            continue
        mk = marker_kind(cfg, t)
        if not mk:
            continue
        pos = bisect.bisect_right(h1_idx, i)
        nxt = h1_idx[pos] if pos < len(h1_idx) else len(paras)
        clean = True
        for j in range(i + 1, nxt):
            tj = paras[j].text.strip()
            if tj and not marker_kind(cfg, tj):
                clean = False
                break
        if clean:
            all_marks.append((i, mk))
    all_marks.sort(key=lambda x: x[0])
    for i, mk in all_marks:
        if mk[0] == "juan":
            cur_juan = cfg["juan_label"](mk[1])
            cat = cfg["default_cat"](mk[1])
        else:
            cat = mk[1]
            cur_juan = cfg.get("cat_juan", {}).get(cat, cur_juan)
        name = (cur_juan + " · " + cat) if (cur_juan and cat) else (cur_juan or cat)
        body_marks.append((i, name))

    report = [f"源文件: {cfg['src']}",
              f"总段落: {len(paras)}  Heading1: {len(h1_idx)}",
              f"分部标记: {[t for _, t in body_marks]}"]

    articles, anomalies = [], []
    bounds = list(zip(h1_idx, h1_idx[1:] + [len(paras)]))
    art_no = 0
    skip_sq = {squash(x) for x in cfg["skip_titles"]}

    for s, e in bounds:
        raw_title = paras[s].text.strip()
        if not raw_title or squash(raw_title.split("\n")[0]) in skip_sq or s in h1_markers:
            continue
        art_no += 1
        title_lines = [ln.strip() for ln in raw_title.split("\n") if ln.strip()]
        title = title_lines[0]
        translator = ""
        for extra in title_lines[1:]:
            if TRANSLATOR_RE.match(extra):
                translator = extra
            else:
                anomalies.append(f"[{title}] 标题内嵌未识别行: {extra}")

        expected_sections = cfg.get("numbered_parallel", {}).get(title)
        if expected_sections:
            segments = parse_numbered_parallel(
                [paras[i].text for i in range(s + 1, e)
                 if not in_skip(i) and not marker_kind(cfg, paras[i].text.strip())],
                expected_sections)
            part = cfg["front_part"]
            for mi, mt in body_marks:
                if mi < s:
                    part = mt
            articles.append({
                "id": f"{art_no:03d}", "title": title, "translator": translator,
                "summary": "", "part": part, "segments": segments, "_range": (s, e),
            })
            anomalies.append(f"[{title}] 按底本分则及空行配对: {expected_sections} 则")
            continue

        # 无粗体文章（如三编补"序跋疏"以后、续编个别序）：底本以
        # 空行分组、组内前半原文后半白话。偶数组对半切分，并以"的"字
        # 密度验证后半确为白话；不合者整组按白话并记入报告。
        # 注：结构行/注释区头/注释条目的粗体不算内容粗体
        def content_bold(i):
            p2 = paras[i]
            t2 = p2.text.strip()
            if not t2 or marker_kind(cfg, t2) or NOTE_RE.match(t2):
                return False
            if re.sub(r'[\s　]+', '', t2) in ('【注释】', '注释', '【注：】', '注：', '【注】'):
                return False
            return para_bold(p2)

        # 只有个别小标题带粗体（如《临终舟楫》仅「碑 记」二字）的，仍按无粗体文章处理
        chars = {True: 0, False: 0}
        for i in range(s + 1, e):
            chars[content_bold(i)] += len(paras[i].text.strip())
        has_bold = chars[True] > 0.01 * chars[False]
        if not has_bold:
            segments = []
            groups, g = [], []
            for i in range(s + 1, e):
                if in_skip(i):
                    continue
                text = paras[i].text.strip()
                if not text:
                    if g:
                        groups.append(g)
                        g = []
                    continue
                if marker_kind(cfg, text):
                    continue
                m = NOTE_RE.match(text)
                if m:
                    if g:
                        groups.append(g)
                        g = []
                    groups.append(('note', int(m.group(1)), m.group(2).strip()))
                    continue
                blocks = [[ln.strip() for ln in b.split("\n") if ln.strip()]
                          for b in text.split("\n\n")]
                if len(blocks) > 1 and all(len(b) == 2 for b in blocks):
                    # 整篇挤在一个段落里、靠空行分块（三编《复陈飞青居士书一》）
                    groups.extend(([g] if g else []) + blocks)
                    g = []
                    continue
                g.append(text)
            if g:
                groups.append(g)

            # 白话虚词密度（文言近零；避开文言常用的"了"，如"了生死"）
            MARKERS = ('的', '这', '吗', '呢', '啊', '们', '您',
                       '已经', '因为', '所以', '就是', '什么')

            def score(ps):
                if isinstance(ps, str):
                    ps = [ps]
                total = sum(len(x) for x in ps) or 1
                return sum(x.count(m) for x in ps for m in MARKERS) / total

            n_pair = n_fallback = 0
            for grp in groups:
                if isinstance(grp, tuple):
                    segments.append({"n": grp[1], "note": grp[2]})
                    continue
                fixed = known_layout(title, grp)
                if fixed:
                    segments.extend(fixed)
                    n_pair += 1
                    continue
                n = len(grp)
                if n >= 2 and n % 2 == 0:
                    # 先看字面对译；再看虚词密度（白话一侧显著更高）。两者都认不出才逐段归类
                    pairs = pair_by_text(grp)
                    if not pairs:
                        cand = best_layout(grp)[1]
                        od = [t for _, t in cand]
                        if score(od) >= 0.006 and score(od) > 2 * score([o for o, _ in cand]):
                            pairs = cand
                    if pairs:
                        if pairs == layouts(grp)[0]:
                            segments.extend({"o": o, "t": t} for o, t in pairs)
                        else:
                            segments.append({"os": [o for o, _ in pairs], "ts": [t for _, t in pairs]})
                        n_pair += 1
                        continue
                # 不成对：逐段归类——显式"译文："前缀与年月落款优先，
                # 其余按虚词密度（对联/偈→原文，前言类→白话）
                for x in grp:
                    if x.startswith(('译文：', '译文:')) or re.match(r'^\d{4}年|^[（(]?民国|^[一-鿿]{2,6}弟子$', x):
                        segments.append({"t": x})
                    else:
                        segments.append({"t": x} if score(x) >= 0.006 else {"o": x})
                n_fallback += 1
            if n_pair or n_fallback:
                anomalies.append(f"[{title}] 无粗体·空行配对：成对{n_pair}组，逐段归类{n_fallback}组")
            part = cfg["front_part"]
            for mi, mt in body_marks:
                if mi < s:
                    part = mt
            articles.append({
                "id": f"{art_no:03d}", "title": title, "translator": translator,
                "summary": "", "part": part, "segments": segments,
                "_range": (s, e),
            })
            continue

        summary = ""
        segments = []
        obuf, tbuf = [], []

        def commit():
            nonlocal obuf, tbuf
            if not obuf and not tbuf:
                return
            M, N = len(obuf), len(tbuf)
            if M and N:
                k = min(M, N)
                for x in obuf[:M - k]:
                    segments.append({"o": x})
                if k >= 2:
                    segments.append({"os": obuf[M - k:], "ts": tbuf[:k]})
                    anomalies.append(f"[{title}] 连排对照块 {M}x{N} 已按位配对: {obuf[M-k][:16]}...")
                else:
                    segments.append({"o": obuf[-1], "t": tbuf[0]})
                for x in tbuf[k:]:
                    segments.append({"t": x})
            elif M:
                fixed = known_layout(title, obuf)
                segments.extend(fixed or [{"o": x} for x in obuf])
            else:
                for x in tbuf:
                    segments.append({"t": x})
            obuf, tbuf = [], []

        for i in range(s + 1, e):
            if in_skip(i):
                continue
            p = paras[i]
            text = p.text.strip()
            if not text or marker_kind(cfg, text):
                continue
            in_note_block = (not obuf and not tbuf
                             and bool(segments) and "n" in segments[-1])
            bold = para_bold(p)
            m = NOTE_RE.match(text)
            if m:
                commit()
                segments.append({"n": int(m.group(1)), "note": m.group(2).strip()})
                continue
            if in_note_block and not bold and text != "【注释】":
                segments[-1]["note"] += "\n" + text
                continue
            sm = SUMMARY_RE.match(text)
            if sm and not segments and not obuf and not tbuf:
                summary = sm.group(1).strip()
                continue
            bolds = {bool(r.bold) for r in p.runs if r.text.strip()}
            if len(bolds) > 1:
                sp = split_mixed(p)
                if sp:
                    commit()
                    segments.append({"o": sp[0], "t": sp[1]})
                    anomalies.append(f"[{title}] 混排段已拆分: {sp[0][:20]}...")
                    continue
            if bold:
                if tbuf:
                    commit()
                obuf.append(text)
            else:
                tbuf.append(text)
        commit()

        part = cfg["front_part"]
        for mi, mt in body_marks:
            if mi < s:
                part = mt
        articles.append({
            "id": f"{art_no:03d}", "title": title, "translator": translator,
            "summary": summary, "part": part, "segments": segments,
            "_range": (s, e),
        })

    # ---- 统计 ----
    def seg_counts(a):
        pr = oo = tt = nn = 0
        for g in a["segments"]:
            if "n" in g:
                nn += 1
            elif "os" in g:
                pr += len(g["os"])
            elif "o" in g and "t" in g:
                pr += 1
            elif "o" in g:
                oo += 1
            else:
                tt += 1
        return pr, oo, tt, nn

    tot = [0, 0, 0, 0]
    for a in articles:
        for k, v in enumerate(seg_counts(a)):
            tot[k] += v
    report.append(f"\n解析出文章数: {len(articles)}")
    report.append(f"文白配对段: {tot[0]}  独立原文段: {tot[1]}  独立白话段: {tot[2]}  注释: {tot[3]}")

    # ---- 逐篇精确对账 ----
    def sq_all(x):
        return re.sub(r'\s+', '', x)

    diffs = []
    for a in articles:
        s, e = a["_range"]
        doc_stream = []
        for i in range(s + 1, e):
            if in_skip(i):
                continue
            t = paras[i].text.strip()
            if not t or marker_kind(cfg, t):
                continue
            doc_stream.append(t)
        json_stream = []
        if a["summary"]:
            json_stream.append("【提要】" + a["summary"])
        for g in a["segments"]:
            if "n" in g:
                json_stream.append(("" if g.get("unnumbered") else f"[{g['n']}]") + g["note"])
            elif "os" in g:
                json_stream.extend(g["os"])
                json_stream.extend(g["ts"])
            else:
                if "o" in g:
                    json_stream.append(g["o"])
                if "t" in g:
                    json_stream.append(g["t"])
        d_sq, j_sq = sq_all("".join(doc_stream)), sq_all("".join(json_stream))
        if d_sq != j_sq:
            pos = next((k for k in range(min(len(d_sq), len(j_sq))) if d_sq[k] != j_sq[k]),
                       min(len(d_sq), len(j_sq)))
            diffs.append(f"{a['id']} {a['title'][:20]} 文档{len(d_sq)}字/JSON{len(j_sq)}字 "
                         f"首分歧@{pos}: 文档[...{d_sq[max(0,pos-8):pos+12]}] JSON[...{j_sq[max(0,pos-8):pos+12]}]")
    if diffs:
        report.append(f"\n⚠ 对账不一致的文章 {len(diffs)} 篇:")
        report.extend("  " + x for x in diffs)
    else:
        report.append(f"逐篇对账: 全部 {len(articles)} 篇 JSON 与文档原文逐字一致 ✓")

    # ---- 每篇概况 ----
    report.append("\n--- 每篇概况 ---")
    for a in articles:
        pr, oo, tt, nn = seg_counts(a)
        flags = []
        if oo > 2:
            flags.append(f"独立原文段x{oo}")
        if tt > 2:
            flags.append(f"独立白话段x{tt}")
        line = f"{a['id']} {a['title'][:24]:<26} 对{pr:>3} 原{oo} 白{tt} 注{nn}  [{a['part']}]"
        if flags:
            line += "  ⚠ " + "; ".join(flags[:2])
        report.append(line)
    if anomalies:
        report.append("\n--- 处理记录 ---")
        report.extend(anomalies)

    # ---- 输出 ----
    parts = []
    for a in articles:
        pt = a["part"] or "其他"
        if not parts or parts[-1]["title"] != pt:
            parts.append({"title": pt, "articles": []})
        parts[-1]["articles"].append({"id": a["id"], "title": a["title"], "summary": a["summary"]})
    index = {"id": vol, "title": cfg["title"], "parts": parts, "count": len(articles)}
    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
    for a in articles:
        out = {k: v for k, v in a.items() if not k.startswith("_")}
        with open(os.path.join(out_dir, "articles", a["id"] + ".json"), "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    with open(report_path, "w", encoding="utf-8") as f:
        f.write("\n".join(report))
    print("\n".join(report[:6]))
    if diffs:
        print(f"⚠ 对账不一致 {len(diffs)} 篇，详见报告")
    else:
        print(f"逐篇对账全部一致 ✓ 共 {len(articles)} 篇")
    print(f"报告: {report_path}")


if __name__ == "__main__":
    parse_volume(sys.argv[1] if len(sys.argv) > 1 else "03")
