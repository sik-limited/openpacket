#!/usr/bin/env python3
"""Assemble slide files into JSONL for rendering, checking and publishing.

Layout of DECK_DIR:
  base.css                 shared styles, prepended to every slide's CSS
  NN-name.html             one slide; may start with <!--title:...--> and <!--notes:...-->
  NN-name.css              optional slide CSS; start it with /*standalone*/ to skip base.css
Placeholders in HTML: {{N}} the page number from the file's two-digit prefix (03-flow.html -> 03),
{{T}} total pages (the file count, or the highest prefix if that is larger).
DECK_TOTAL overrides {{T}} when the deck continues past these files.
A warning is printed when prefixes skip a number or repeat.

Usage: build_deck.py DECK_DIR OUT.jsonl [FILTER ...]
FILTER keeps the files whose name starts with it (03 -> 03-flow; 1 -> 10-, 11-, ...).
Each output line: {"name", "title", "notes", "html", "css"}
Exits 1 without writing OUT when no slide is found or no file matches the filters.
"""
import glob, json, os, re, sys
from collections import Counter

def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    deck, out, only = sys.argv[1], sys.argv[2], sys.argv[3:]
    if not os.path.isdir(deck):
        sys.exit(f'장 폴더가 없습니다: {deck}')
    base_path = os.path.join(deck, 'base.css')
    base = open(base_path, encoding='utf-8').read() if os.path.exists(base_path) else ''
    files = sorted(glob.glob(os.path.join(deck, '[0-9][0-9]-*.html')))
    if not files:
        sys.exit(f'장 파일이 없습니다: {deck} 안에 NN-이름.html 파일을 두세요')
    nums = [int(os.path.basename(f)[:2]) for f in files]
    repeated = sorted(n for n, c in Counter(nums).items() if c > 1)
    skipped = sorted(set(range(min(nums), max(nums) + 1)) - set(nums))
    if repeated:
        print(f'경고: 같은 번호의 장이 여럿입니다: {", ".join(f"{n:02d}" for n in repeated)} ({{{{N}}}}이 겹칩니다)', file=sys.stderr)
    if skipped:
        print(f'경고: 빠진 번호가 있습니다: {", ".join(f"{n:02d}" for n in skipped)} ({{{{N}}}}은 파일 이름 앞 두 자리를 씁니다)', file=sys.stderr)
    total = int(os.environ.get('DECK_TOTAL') or max(len(files), max(nums)))
    rows = []
    for f, n in zip(files, nums):
        name = os.path.basename(f)[:-5]
        if only and not any(name.startswith(o) for o in only):
            continue
        html = open(f, encoding='utf-8').read()
        css_path = f[:-5] + '.css'
        own = open(css_path, encoding='utf-8').read() if os.path.exists(css_path) else ''
        css = own if own.startswith('/*standalone*/') else (base + '\n' + own)
        html = html.replace('{{N}}', f'{n:02d}').replace('{{T}}', f'{total:02d}')
        title = re.search(r'<!--title:(.*?)-->', html)
        notes = re.search(r'<!--notes:(.*?)-->', html, re.S)
        html = re.sub(r'<!--(?:title|notes):.*?-->\s*', '', html, flags=re.S).strip()
        rows.append({'name': name, 'title': title.group(1).strip() if title else name,
                     'notes': notes.group(1).strip() if notes else '', 'html': html, 'css': css})
    if not rows:
        sys.exit(f'필터에 맞는 장이 없습니다: {" ".join(only)} (파일 이름 앞부분과 비교합니다. 예: 03 -> 03-이름.html)')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + '\n')
    print(f'{len(rows)} slides (deck total {total}) -> {out}')

if __name__ == '__main__':
    main()
