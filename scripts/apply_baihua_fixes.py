#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把旧白话的审校改正套用到 site/data/articles/（可重复运行）。

改正表在 scripts/baihua_fixes.json，分四类：
  withdraw  撤下的附文（从某一段起，到篇末为止）
  cautions  编者提醒：放在篇首，自成一段组
  fixes     白话里的错译、错字，按篇逐条替换
  quotes    全形直引号「＂」统一为“ ”的篇目

铁律：原文（orig）一字不动；某条既找不到旧文、也找不到改后的文字就报错，不默默跳过。

编者提醒存成 {"kind": "caution", "head": 标题, "src": 提醒文字, orig/trans/notes 皆空}。
阅读器与静态页本来就会把 head 与 src 画在正文段落之外，不算原文也不算白话，
所以朗读、段落定位、分享取段、搜索与问答索引都不会把它当成大师的话。

底本 docx 没有这些改正，重新解析会退回旧文，故 build_all.sh 在生成页面前必跑本脚本。
用法：python3 scripts/apply_baihua_fixes.py
"""
import json
import os

PROJ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(PROJ, "site", "data", "articles")
TABLE = os.path.join(PROJ, "scripts", "baihua_fixes.json")


def dump_like(raw, art):
    """照原文件的写法写回，免得 diff 里混进格式变动。"""
    for opts in ({}, {"separators": (",", ":")}, {"indent": 1}):
        if json.dumps(json.loads(raw), ensure_ascii=False, **opts) == raw:
            return json.dumps(art, ensure_ascii=False, **opts)
    return json.dumps(art, ensure_ascii=False)


def swap(text, old, new):
    """替换；new 里含有 old 时（如补括注），已改过的不再重复改。"""
    if old in new:
        text = text.replace(new, "\0")
    return text.replace(old, new).replace("\0", new)


def curly(text):
    """「＂」按所在位置换成前引号或后引号。"""
    out, inside = [], False
    for ch in text:
        if ch == "＂":
            ch = "”" if inside else "“"
        if ch in "“”":
            inside = ch == "“"
        out.append(ch)
    return "".join(out)


def main():
    table = json.load(open(TABLE, encoding="utf-8"))
    raw, arts = {}, {}
    for name in sorted(os.listdir(ART)):
        if name.endswith(".json"):
            raw[name[:-5]] = open(os.path.join(ART, name), encoding="utf-8").read()

    def art(aid):
        if aid not in arts:
            arts[aid] = json.loads(raw[aid])
        return arts[aid]

    def map_trans(aid, fn):
        for seg in art(aid)["segments"]:
            seg["trans"] = [fn(t) for t in seg["trans"]]

    for w in table["withdraw"]:
        segs = art(w["id"])["segments"]
        for i, seg in enumerate(segs):
            if seg["orig"] and seg["orig"][0].startswith(w["starts"]):
                del segs[i:]
                break

    for x in table["fixes"]:
        for aid in x["ids"]:
            text = "\n".join(t for s in art(aid)["segments"] for t in s["trans"])
            if x["from"] not in text and x["to"] not in text:
                raise SystemExit(f'{aid} 找不到「{x["from"]}」')
            map_trans(aid, lambda t: swap(t, x["from"], x["to"]))

    for aid in raw:
        if aid.startswith(tuple(table["quotes"])) and "＂" in raw[aid]:
            map_trans(aid, curly)

    for aid in {i for i in raw if '"caution"' in raw[i]} | {i for c in table["cautions"] for i in c["ids"]}:
        a = art(aid)
        heads = []
        for c in table["cautions"]:
            if aid in c["ids"]:
                text = c["text"] + "".join(e["text"] for e in c.get("extra", []) if aid in e["ids"])
                heads.append({"kind": "caution", "head": c["head"], "src": text,
                              "orig": [], "trans": [], "notes": []})
        a["segments"] = heads + [s for s in a["segments"] if s.get("kind") != "caution"]

    changed = 0
    for aid, a in arts.items():
        before = [p for s in json.loads(raw[aid])["segments"] for p in s["orig"]]
        after = [p for s in a["segments"] for p in s["orig"]]
        if before != after and aid not in {w["id"] for w in table["withdraw"]}:
            raise SystemExit(f"{aid} 原文被动到了，已停下")
        out = dump_like(raw[aid], a)
        if out != raw[aid]:
            with open(os.path.join(ART, aid + ".json"), "w", encoding="utf-8") as f:
                f.write(out)
            changed += 1
    print(f"旧白话审校：改动 {changed} 篇")


if __name__ == "__main__":
    main()
