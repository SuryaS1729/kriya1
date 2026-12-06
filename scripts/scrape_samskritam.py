#!/usr/bin/env python3
"""
Build Kriya library text files from samskritam.ai, ready to upload to R2.

Writes scripts/texts/<slug>.json and refreshes scripts/texts/index.json (the
manifest the app reads). Upload the whole scripts/texts/ folder to R2 under
texts/ (next to translations/).

File format (same for every text, whatever its numbering):
    {
      "slug": "kathopanisad", "title": "Katha Upanishad", "version": 1,
      "sections": [{"id": "1.1", "short": "1.1", "title": "Adhyaya 1 · Valli 1", "n": 29}],
      "verses": [{"section": "1.1", "verse": 1, "label": "Adhyaya 1, Valli 1, Shloka 1",
                  "shloka": "...", "translation": "..."}]
    }

Shlokas are laid out exactly like the Gita rows in assets/db/gita.db, which the
home card's styling depends on:
    "जनक उवाच\n\nकथं ज्ञानमवाप्नोति कथं मुक्तिर्भविष्यति।\n\nवैराग्यं च ... प्रभो।।\n "
  - speaker line first (when the corpus has one), then one half-verse per line
  - lines separated by a blank line (\n\n), "।" after each, "।।" after the last
  - trailing "\n "
  - the corpus's word gaps closed (ज्ञानम् अवाप्नोति -> ज्ञानमवाप्नोति)

Resumable: raw site data is cached per chapter in scripts/.cache/raw/<slug>/.
Re-running fetches only missing chapters. Delete that folder to refetch.

Usage:
    python3 scripts/scrape_samskritam.py <slug> --title "Katha Upanishad" [--version 2]
    python3 scripts/scrape_samskritam.py --list
Bump --version whenever you re-upload a corrected file, so installed apps refetch it.
"""
import argparse
import json
import re
import time
import unicodedata
import urllib.request
from pathlib import Path

SITE = "https://www.samskritam.ai/data"
HERE = Path(__file__).parent
OUT_DIR = HERE / "texts"
HEADERS = {"User-Agent": "Mozilla/5.0 (shloka-scraper)"}

# Site level names -> words the app already uses for the Gita.
LEVEL_WORDS = {"chapter": "Adhyaya", "adhyaya": "Adhyaya", "valli": "Valli", "parvan": "Parva"}

# Independent vowel -> its dependent sign (matra) after a consonant. अ has none.
MATRA = {"अ": "", "आ": "ा", "इ": "ि", "ई": "ी", "उ": "ु", "ऊ": "ू", "ऋ": "ृ", "ॠ": "ॄ",
         "ऌ": "ॢ", "ए": "े", "ऐ": "ै", "ओ": "ो", "औ": "ौ"}
CONSONANT = "[क-हक़-य़]"


def join_gaps(line):
    """Close the corpus's word gaps after a halant, and before an avagraha."""
    # halant + space + vowel -> vowel sign on the consonant (म् अ -> म, म् इ -> मि)
    line = re.sub("् (" + "|".join(MATRA) + ")", lambda m: MATRA[m.group(1)], line)
    # halant + space + consonant -> conjunct (त् त्यज -> त्त्यज)
    line = re.sub("् (?=" + CONSONANT + ")", "्", line)
    # space before avagraha (नचिकेतो ऽथ -> नचिकेतोऽथ)
    return line.replace(" ऽ", "ऽ")


# Speaker labels come romanized from the site; Devanagari for the ones that occur.
SPEAKERS = {
    "janaka uvāca": "जनक उवाच",
    "aṣṭāvakra uvāca": "अष्टावक्र उवाच",
    "yama uvāca": "यम उवाच",
    "naciketā uvāca": "नचिकेता उवाच",
}


def format_shloka(lines, speaker):
    """Match the Gita DB layout (see module docstring)."""
    body = [join_gaps(l).strip().rstrip("।॥ ") for l in lines if l.strip()]
    body = [l + "।" for l in body[:-1]] + [body[-1] + "।।"] if body else []
    if speaker:
        dev = SPEAKERS.get(speaker.strip())
        if dev:
            body.insert(0, dev)
        else:
            print(f"  warning: no Devanagari for speaker {speaker!r}; add it to SPEAKERS")
    return "\n\n".join(body) + "\n "


def get_json(url, retries=4):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:
            if attempt == retries - 1:
                raise
            wait = 2 ** attempt
            print(f"  retry {attempt + 1} for {url} in {wait}s ({e})")
            time.sleep(wait)


def level_word(level):
    key = unicodedata.normalize("NFKD", level).encode("ascii", "ignore").decode().lower()
    return LEVEL_WORDS.get(key, key.capitalize())


def fetch_raw_chapter(base, ch_id):
    verses = get_json(f"{base}/{ch_id}.json")["verses"]
    trans = get_json(f"{base}/{ch_id}-translations.json").get("t", {})
    return [{"id": v["id"], "sp": v.get("sp"), "dev": v.get("dev", []), "translation": trans.get(v["id"], "")}
            for v in verses]


def build(slug, title, version):
    base = f"{SITE}/{slug}"
    cache = HERE / ".cache" / "raw" / slug
    cache.mkdir(parents=True, exist_ok=True)

    index = get_json(f"{base}/index.json")
    words = [level_word(l) for l in index["levels"]]

    for ch in index["chapters"]:
        f = cache / f"{ch['id']}.json"
        # Caches from before speakers were kept lack "sp": refetch those.
        if f.exists() and '"sp"' in f.read_text(encoding="utf-8"):
            print(f"{ch['id']}: cached, skipping")
            continue
        print(f"{ch['id']}: fetching ({ch['n']} verses)")
        raw = fetch_raw_chapter(base, ch["id"])
        if len(raw) != ch["n"]:
            print(f"  warning: {len(raw)} verses, index says {ch['n']}")
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
        tmp.replace(f)  # atomic: a half-written chapter never counts as done
        time.sleep(0.5)

    sections, verses = [], []
    for ch in index["chapters"]:
        parts = ch["id"].split(".")
        sec_title = " · ".join(f"{w} {p}" for w, p in zip(words, parts))
        raw = json.loads((cache / f"{ch['id']}.json").read_text(encoding="utf-8"))
        sections.append({"id": ch["id"], "short": ch["id"], "title": sec_title, "n": len(raw)})
        for v in raw:
            num = v["id"].split(".")[-1]
            verses.append({
                "section": ch["id"],
                "verse": int(num),
                "label": ", ".join([f"{w} {p}" for w, p in zip(words, parts)] + [f"Shloka {num}"]),
                "shloka": format_shloka(v["dev"], v.get("sp")),
                "translation": v["translation"],
            })

    OUT_DIR.mkdir(exist_ok=True)
    doc = {"slug": slug, "title": title, "version": version, "sections": sections, "verses": verses}
    out = OUT_DIR / f"{slug}.json"
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    missing = sum(1 for v in verses if not v["translation"])
    print(f"\nWrote {len(verses)} verses to {out}" + (f" ({missing} without translation)" if missing else ""))


def write_manifest():
    texts = []
    for f in sorted(OUT_DIR.glob("*.json")):
        if f.name == "index.json":
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        texts.append({"slug": d["slug"], "title": d["title"], "version": d["version"],
                      "file": f.name, "verses": len(d["verses"])})
    (OUT_DIR / "index.json").write_text(json.dumps({"texts": texts}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Manifest: {OUT_DIR / 'index.json'} ({len(texts)} texts)")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("slug", nargs="?")
    p.add_argument("--title", help="display title in the app (default: the site's title)")
    p.add_argument("--version", type=int, default=1)
    p.add_argument("--list", action="store_true", help="list texts available on the site")
    a = p.parse_args()

    if a.list:
        for t in get_json(f"{SITE}/texts.json"):
            print(f"{t['slug']:20} {t['title']} ({t['verses']} verses)")
        return
    if not a.slug:
        p.error("give a slug, or --list")

    title = a.title
    if not title:
        meta = next((t for t in get_json(f"{SITE}/texts.json") if t["slug"] == a.slug), None)
        title = meta["title"] if meta else a.slug
    build(a.slug, title, a.version)
    write_manifest()


if __name__ == "__main__":
    main()
