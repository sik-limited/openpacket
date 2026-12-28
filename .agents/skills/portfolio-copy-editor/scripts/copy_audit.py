#!/usr/bin/env python3
"""Count Korean slide-copy patterns that the portfolio-copy-editor skill forbids.

Input: a text file with one copy line per row. Optional structure the script understands:
  === slide name          starts a new slide (used for per-slide repetition checks)
  [h1] text               a title; [h2]/[h3]/[b]/[p.copy] ... any tag in brackets
  [title] text            the slide's name in the editor (slide_qa.mjs --copy-out writes it); checked as body copy,
                          but not counted for S7 (repetition inside a slide)
  plain text              treated as body copy
Lines inside drawn product UI should be removed before running (they are product strings).
slide_qa.mjs --copy-out FILE writes this format from a deck and leaves out --exempt (drawn UI) text.

Usage:
  copy_audit.py FILE                    human-readable report
  copy_audit.py FILE --json             machine-readable counts and hits
  copy_audit.py --compare BEFORE.json AFTER.json
                                        counts per rule, then the sentences each rule hits only in AFTER;
                                        exit 1 when a count rises or any rule has a new sentence
  copy_audit.py FILE --strict           exit 1 when a fail-level rule is hit
  copy_audit.py FILE --rules extra.json extra rules: [{"id": "...", "label": "...", "regex": "...", "titles_only": false, "fail": true}]
                                        an extra rule with a built-in id replaces it.
                                        Deck-specific example: references/extra-rules.example.json
  copy_audit.py FILE --allow 흐름선 --allow "첫 장"   words/phrases to ignore (official terms); quote phrases with spaces.
                                        Applied before every rule, D1 and S7 included.

Fail-level (count toward --strict): S1 S2 S3 B1 A1 A2 A3 A4 M1 M2 M3 D1
Warning-level: A5 A6 A7 T1 S9 F1 S7
Extra rules (--rules) are fail-level unless they say "fail": false.
Exit codes: 0 ok; 1 --strict hit, or --compare found a rise or a new sentence; 2 missing or unreadable input.
"""
import argparse
import json
import re
import sys
from collections import Counter, defaultdict

# S2: a topic word (X은/X는) must head both halves of a comma-split title. Words like 쓰는·하는·같은 are
# adnominal (they modify the next noun), not topics, so "자주 쓰는 메뉴를 앞에 두고, 덜 쓰는 메뉴를 접었습니다" passes.
ADNOMINAL = re.compile(
    r"^(?:[가-힣]*(?:하|되|시키|드리)는"
    r"|[가-힣]*(?:어|아|여|워|와|해|져|러|려|겨|켜|쳐|춰|눠|꿔|줘|봐)(?:주|지|보|두|놓|버리|내|가|오)는"
    r"|(?:쓰|보|두|주|오|가|있|없|받|찾|읽|만드|바꾸|누르|고르|드|나|모으|여|닫|넣|빼|아|고치|옮기|줄이|늘리|채우|지우"
    r"|그리|나누|맞추|다루|부르|보이|쓰이|남|담|올리|내리|띄우|붙이|켜|끄|사|느끼|생기|바뀌|움직이|넘기|숨기|드러나"
    r"|이끄|알리|돕|따르|기다리|머무르|흐르|오르|모르|지나|겹치|비|차|크|자라|늘|줄|바라|끝나|이어지|달라지|나타나|사라지"
    r"|맞|같|싶|않|잇|겪|쌓|잡|먹|막|묻|듣|걷|씻|입|웃|울|노|짓|낫|붓)는"
    r"|(?:같|많|작|좋|높|낮|넓|좁|짧|적|남|찾|읽|받|넣|얻|닫|붙|깊|얕|굵|늦|밝|맑|옳|싫|괜찮|짙|옅|길|먼|없|있)은)$"
)


def parallel_title(text):
    if "," not in text:
        return False
    halves = text.split(",", 1)

    def topic(half):
        words = half.split()
        return any(len(w) >= 2 and w[-1] in "은는" and not ADNOMINAL.match(w) for w in words[:-1])

    return topic(halves[0]) and topic(halves[1])


# S1: "A가 아니라/아닌 B", "~지 않고", "~대신(에)", "~하기보다". "~뿐만 아니라" adds rather than contrasts, and a
# plain comparative (기존보다, 크기보다) compares results, so neither counts.
ADDITIVE = re.compile(r"뿐(?:만)?(?:이|은)?\s*아니(?:라|고)")
NEGATION = re.compile(
    r"(?:이|가)\s*아니라|아니라(?=[,\s]|$)|(?:이|가)\s*아닌(?=[,\s]|$)|지\s*않고|대신(?:에)?(?=[,\s]|$)"
    r"|(?<![크인초동위용공얘야시기])기보다"
)


def negation_contrast(text):
    return NEGATION.search(ADDITIVE.sub(" ", text))


# causative endings after ~게 / ~도록: 하·했·합니다·한다·해(줍니다)·만들다. 어떻게·이렇게·그렇게 are not causative.
CAUS_VERB = r"(?:하(?:였|겠|는|면|고|기|여|다|지)|했|합니|한다|한\s*것|해(?=\s|$|[서도야요줍줬주.,])|만들|만듭|만든)"

# id, label, regex (or a function of the text), titles_only, fail (counts toward --strict)
RULES = [
    ("S1", "부정 대조(아니라·아닌·않고·대신(에)·기보다; 뿐만 아니라·기존보다는 제외)", negation_contrast, False, True),
    ("S2", "대구형 제목(X는 ~, Y는 ~; 쓰는·같은 같은 관형형은 제외)", parallel_title, True, True),
    ("S3", "질문형 제목", r"(?:\?|까요)\s*$", True, True),
    ("B1", "사동(~게·~도록 했다/합니다/만들었다; 어떻게·그렇게는 제외)",
     rf"(?<![떻렇])게\s*{CAUS_VERB}|도록\s*{CAUS_VERB}", False, True),
    ("A1", "추상명사: 흐름", r"흐름", False, True),
    ("A2", "추상명사: 순간", r"순간", False, True),
    ("A3", "추상명사: 맥락·컨텍스트", r"맥락|컨텍스트", False, True),
    ("A4", "빈 형용사(자연스럽게·매끄럽게·직관적)", r"자연스럽|매끄럽|직관적", False, True),
    ("A5", "숫자 없는 개선어(효율·최적화·고도화·다양한)", r"효율적|최적화|고도화|다양한", False, False),
    ("A6", "업계 외래어(인사이트·니즈·페인포인트·솔루션·프로세스·시나리오·유저)",
     r"인사이트|니즈|페인\s*포인트|솔루션|프로세스|시나리오|유저", False, False),
    ("A7", "추상어(경험을·경험이·가치를·사용자 중심)", r"경험을|경험이|가치를|사용자\s*중심", False, False),
    ("T1", "직역투(통해·활용하여·제공합니다·지원합니다·진행했·수행했·가능하게)",
     r"(?:을|를)\s*통해|활용하여|제공합니다|지원합니다|진행했|수행했|가능하게", False, False),
    ("M1", "메타 안내(다음 장부터·이 장에서는)", r"다음\s*장부터|이\s*장에서는", False, True),
    ("M2", "자리 표시·한 일 목록", r"확인\s*필요|\[[^\]]*내용[^\]]*\]|제가\s*한\s*일|내가\s*한\s*일|진행\s*현황", False, True),
    ("M3", "다른 덱 쪽 참조", r"\d+\s*쪽의|\d+\s*쪽에서", False, True),
    ("S9", "요약·비유 문장(즉 ~ 장치입니다)", r"^즉\s|장치입니다", False, False),
]
SUBHEAD_TAGS = {"h2", "h3", "b", "strong", "dt", "figcaption", "caption", "label"}
# F1: a short subhead that stops on a particle or on 함께/나란히. Nouns and adverbs that only end in the same
# syllable (측정 결과, 이동 경로, 화상 회의, 장바구니에서 바로) pass.
FRAGMENT_END = re.compile(r"(?:으로|로|를|을|에게|에서|에|와|과|의|나란히|함께)\s*$")
WHOLE_WORD_END = re.compile(
    r"(?:결과|성과|효과|통과|경과|초과|학과|교과|일과|회의|정의|동의|문의|주의|논의|합의|협의|강의|편의|건의|토의|질의|창의"
    r"|거의|임의|경로|도로|진로|통로|회로|항로|미로|피로|바로|별로|새로|서로|따로|홀로|주로|실로|스스로|저절로|그대로|마을|가을)\s*$"
)
F1_LABEL = "조사·함께·나란히로 끝나는 소제목(결과·경로·회의·바로처럼 명사·부사로 끝나면 제외)"
TERM_PAIRS = [("컴포넌트", "부품"), ("슬라이드", "페이지")]
# S7 counts words after taking these particles off (버튼을·버튼은·버튼이 → 버튼); the stem keeps at least 2 syllables
PARTICLES = ("으로", "에서", "에게", "까지", "부터", "은", "는", "이", "가", "을", "를", "도", "만", "의", "에", "로", "와", "과")
STOP = {"합니다", "습니다", "있습니다", "없습니다", "그리고", "그래서", "하지만", "에서", "으로", "니다", "있는", "하는", "되는", "없는", "같은"}


def fail(msg):
    print(msg, file=sys.stderr)
    sys.exit(2)


def read_text(path, what="입력 파일"):
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except FileNotFoundError:
        fail(f"{what}이 없습니다: {path}")
    except (OSError, UnicodeDecodeError) as e:
        fail(f"{what}을 읽지 못했습니다: {path} ({e})")


def read_json(path, what):
    text = read_text(path, what)
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        fail(f"{what}을 JSON으로 읽지 못했습니다: {path} ({e})")


def parse(path):
    slide, rows = "(전체)", []
    for raw in read_text(path).splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("==="):
            slide = line.strip("= ").strip() or slide
            continue
        m = re.match(r"\[([a-zA-Z0-9]+)(?:\.[^\]]*)?\]\s*(.*)", line)
        tag, text = (m.group(1).lower(), m.group(2)) if m else ("p", line)
        if text:
            rows.append({"slide": slide, "tag": tag, "text": text})
    return rows


def stem(word):
    for _ in range(2):
        for p in PARTICLES:
            if word.endswith(p) and len(word) - len(p) >= 2:
                word = word[: -len(p)]
                break
        else:
            break
    return word


def load_rules(extra):
    rules = {r[0]: r for r in RULES}
    if not isinstance(extra, list):
        fail("--rules 파일은 규칙 객체의 배열이어야 합니다")
    for i, r in enumerate(extra, 1):
        if not isinstance(r, dict) or not r.get("id") or not isinstance(r.get("regex"), str):
            fail(f"--rules {i}번째 규칙에 id나 regex가 없습니다: {json.dumps(r, ensure_ascii=False)}")
        rules[r["id"]] = (r["id"], r.get("label") or r["regex"], r["regex"], r.get("titles_only", False), r.get("fail", True))
    compiled = []
    for rid, label, rx, titles_only, is_fail in rules.values():
        if callable(rx):
            match = rx
        else:
            try:
                match = re.compile(rx).search
            except re.error as e:
                fail(f"정규식 오류 {rid}: {rx} ({e})")
        compiled.append((rid, label, match, titles_only, is_fail))
    return compiled


def audit(rows, extra=(), allow=()):
    rules = load_rules(list(extra))
    hits = defaultdict(list)
    seen = set()
    # --allow phrases are blanked out once, so every rule below (D1 and S7 included) sees the same text
    for row in rows:
        text = row["text"]
        for a in allow:
            text = text.replace(a, " ")
        row["_text"] = text
    for row in rows:
        key = (row["slide"], row["tag"], row["text"])
        if key in seen:
            continue
        seen.add(key)
        text = row["_text"]
        is_title = row["tag"] == "h1"
        for rid, label, match, titles_only, _ in rules:
            if titles_only and not is_title:
                continue
            if match(text):
                hits[rid].append(row)
        if row["tag"] in SUBHEAD_TAGS and len(text.strip()) <= 24 and FRAGMENT_END.search(text) and not WHOLE_WORD_END.search(text):
            hits["F1"].append(row)
    # term mixing across the whole set
    allt = "\n".join(r["_text"] for r in rows)
    for a, b in TERM_PAIRS:
        na, nb = allt.count(a), allt.count(b)
        if na and nb:
            hits["D1"].append({"slide": "(전체)", "tag": "-", "text": f"함께 씀: '{a}' {na}회, '{b}' {nb}회", "key": f"{a}/{b}", "n": na + nb})
    # same word 4+ times inside one slide, counted without its particle (버튼을·버튼은 → 버튼)
    per = defaultdict(Counter)
    forms = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r["tag"] == "title":
            continue
        for w in re.findall(r"[가-힣]{2,}", r["_text"]):
            s = stem(w)
            per[r["slide"]][s] += 1
            if w not in forms[r["slide"]][s]:
                forms[r["slide"]][s].append(w)
    for slide, c in per.items():
        for w, n in c.items():
            if n >= 4 and w not in STOP and not w.endswith("니다"):
                seen_forms = forms[slide][w]
                shown = f" ({'·'.join(seen_forms)})" if seen_forms != [w] else ""
                hits["S7"].append({"slide": slide, "tag": "-", "text": f"'{w}' {n}회{shown}", "key": f"{slide}\t{w}", "n": n})
    labels = {r[0]: r[1] for r in rules}
    labels.update({"F1": F1_LABEL, "D1": "같은 대상에 두 이름", "S7": "한 장에서 같은 단어 4회 이상(조사 뗀 낱말)"})
    fail_ids = {r[0] for r in rules if r[4]} | {"D1"}
    for row in rows:
        row.pop("_text", None)
    return labels, hits, fail_ids


def report(path, as_json, extra, allow):
    rows = parse(path)
    labels, hits, fail_ids = audit(rows, extra, allow)
    counts = {rid: len(hits.get(rid, [])) for rid in labels}
    if as_json:
        print(json.dumps({"file": path, "lines": len(rows), "counts": counts, "labels": labels,
                          "fail": sorted(fail_ids), "warn": sorted(set(labels) - fail_ids),
                          "hits": {k: v for k, v in hits.items()}}, ensure_ascii=False, indent=1))
    else:
        print(f"{path}: {len(rows)}줄")
        print(f"   실패 처리: {' '.join(r for r in labels if r in fail_ids)} / 경고: {' '.join(r for r in labels if r not in fail_ids)}")
        for rid, label in labels.items():
            n = counts[rid]
            mark = "✗" if n and rid in fail_ids else ("·" if n else " ")
            print(f" {mark} {rid:3} {label}: {n}")
            for h in hits.get(rid, [])[:12]:
                print(f"      - [{h['slide']}] {h['text'][:90]}")
    return counts, fail_ids


def new_hits(before, after):
    """Hits that appear only in AFTER: a sentence not hit before, or a D1/S7 entry that is new or grew."""
    keyed_before = {h["key"]: h.get("n", 1) for h in before if "key" in h}
    plain_before = Counter(h["text"] for h in before if "key" not in h)
    out = []
    for h in after:
        if "key" in h:
            if h["key"] not in keyed_before or h.get("n", 1) > keyed_before[h["key"]]:
                out.append(h)
        elif plain_before[h["text"]] > 0:
            plain_before[h["text"]] -= 1
        else:
            out.append(h)
    return out


def compare(a, b):
    A, B = read_json(a, "비교할 파일(전)"), read_json(b, "비교할 파일(후)")
    labels = {**A.get("labels", {}), **B.get("labels", {})}
    print("| 규칙 | 패턴 | 전 | 후 |\n|---|---|---|---|")
    for rid, label in labels.items():
        x, y = A.get("counts", {}).get(rid, 0), B.get("counts", {}).get(rid, 0)
        if x or y:
            print(f"| {rid} | {label} | {x} | {y} |")
    worse = [rid for rid in labels if B.get("counts", {}).get(rid, 0) > A.get("counts", {}).get(rid, 0)]
    fresh = {rid: new_hits(A.get("hits", {}).get(rid, []), B.get("hits", {}).get(rid, [])) for rid in labels}
    fresh = {rid: hs for rid, hs in fresh.items() if hs}
    if worse:
        print("\n늘어난 패턴:", ", ".join(worse))
    if fresh:
        print("\n후에만 있는 문장:")
        for rid, hs in fresh.items():
            print(f" {rid} {labels[rid]}")
            for h in hs:
                print(f"   - [{h['slide']}] {h['text'][:120]}")
    return 1 if worse or fresh else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file", nargs="?")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true")
    ap.add_argument("--compare", nargs=2, metavar=("BEFORE", "AFTER"))
    ap.add_argument("--rules")
    ap.add_argument("--allow", action="append", default=[])
    args = ap.parse_args()
    if args.compare:
        sys.exit(compare(*args.compare))
    if not args.file:
        ap.error("검사할 파일(FILE)을 넣으세요")
    extra = read_json(args.rules, "규칙 파일") if args.rules else []
    counts, fail_ids = report(args.file, args.json, extra, args.allow)
    if args.strict and any(counts[r] for r in fail_ids if r in counts):
        sys.exit(1)


if __name__ == "__main__":
    main()
