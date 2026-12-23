"""Travel-blog ingestion adapter — treat a blog post + its author/site as a creator source.

Fetches an article, reduces it to readable text, and runs the SAME gate + extractor as videos.
Stores extracted FACTS + attribution (site as creator) + the article link only.

Usage:
    python scripts/ingest_blog.py "https://someblog.com/best-places-in-sikkim" [more urls...]

Then run scripts/resolve.py + scripts/score.py.
"""
from __future__ import annotations

import hashlib
import re
from html import unescape
import sys
from pathlib import Path
from urllib.parse import urlparse

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

from pipeline import http  # noqa: E402
from pipeline.grounding import looks_like_error_page  # noqa: E402
from pipeline.ingest import ingest_text_source  # noqa: E402

try:  # main-content extraction: drops menus, sidebars, footers, "related posts" listings
    import trafilatura
except ImportError:  # pragma: no cover — fall back to the crude stripper below
    trafilatura = None


def html_to_text(html: str) -> tuple[str, str]:
    """Return (title, body_text). Main content via trafilatura; crude tag-stripping fallback.

    The crude path only drops *semantic* non-content tags, so div-based mega-menus (tourmyindia:
    "Hawa Mahal, Amber Fort, …" on every page) reached the extractor as article text.
    """
    title = ""
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
    if m:
        title = re.sub(r"\s+", " ", unescape(m.group(1))).strip()
    cards = _card_list_text(html)
    if cards:
        return title, cards
    if trafilatura is not None:
        body = trafilatura.extract(html, include_comments=False, include_tables=True,
                                   favor_precision=True, deduplicate=True)
        if body and len(body) >= 200:
            return title, body.strip()
    return title, _crude_text(html)


def _card_list_text(html: str) -> str:
    """Listing pages that put each attraction in a card (holidify "N places to visit in X":
    .content-card > .card-heading + .card-text + .objective tags). trafilatura keeps only the
    intro (808 of a 30-place page's chars) and drops the cards — the part we want. Returns ""
    when the page isn't a card list (fewer than 5 headed cards)."""
    if "card-heading" not in html:
        return ""
    import lxml.html
    doc = lxml.html.fromstring(html)
    cards = [c for c in doc.find_class("content-card") if c.find_class("card-heading")]
    if len(cards) < 5:
        return ""
    clean = lambda e: re.sub(r"\s+", " ", e.text_content()).strip()  # noqa: E731
    intro = doc.find_class("readMoreText") or doc.find_class("atf-text") or []
    parts = [clean(intro[0])] if intro else []
    for c in cards:
        head = clean(c.find_class("card-heading")[0])
        tags = [t for t in (clean(o) for o in c.find_class("objective")) if t]
        body = " ".join(t for t in (clean(x) for x in c.find_class("card-text")) if t)
        parts.append(f"{head}" + (f" ({'; '.join(tags)})" if tags else "") + (f"\n{body}" if body else ""))
    return "\n\n".join(p for p in parts if p)


def _crude_text(html: str) -> str:
    # Drop non-content blocks, then strip tags.
    html = re.sub(r"<(script|style|nav|footer|header|form|aside|noscript)[^>]*>.*?</\1>", " ", html, flags=re.I | re.S)
    html = re.sub(r"<!--.*?-->", " ", html, flags=re.S)
    html = re.sub(r"<br\s*/?>", "\n", html, flags=re.I)
    html = re.sub(r"</(p|div|h[1-6]|li|tr)>", "\n", html, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", html)
    text = unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    return text


def _redirected_away(asked: str, final: str) -> bool:
    """A moved/removed article often 30x-redirects to the site's home or a section index —
    a 200 with the wrong content. Treat a redirect that drops most of the path as a miss."""
    a, f = urlparse(asked), urlparse(final)
    if a.netloc.replace("www.", "") != f.netloc.replace("www.", ""):
        return True
    ap, fp = a.path.strip("/"), f.path.strip("/")
    return bool(ap) and (not fp or (ap != fp and len(fp) < len(ap) / 2))


def ingest_url(url: str, no_extract: bool = False) -> None:
    # Dedup before fetching: skip URLs already ingested (saves the fetch + extract).
    key = "blog_" + hashlib.sha1(url.encode()).hexdigest()[:12]
    try:
        from pipeline import db
        with db.connect() as c:
            ex = db.find_source_by_video_id(c, key)
        if ex and ex.get("status") in ("extracted", "resolved"):
            print(f"[blog] skip (already ingested): {url}")
            return
    except Exception:  # noqa: BLE001 — never let a dedup check block ingestion
        pass
    try:
        # shared per-site budget (3 s between hits to one site, across all workers) + backoff
        r = http.get(url, browser=True, timeout=25, log_prefix="[blog]")
    except requests.RequestException as e:
        print(f"[blog] FETCH FAIL {url}: {e}")
        return
    if _redirected_away(url, r.url):
        print(f"[blog] skip {url}: redirected to {r.url} (moved/removed page)")
        return
    title, text = html_to_text(r.text)
    if looks_like_error_page(text) or looks_like_error_page(title):
        print(f"[blog] skip {url}: looks like an error / soft-404 page")
        return
    # Articles can be long; cap to keep extraction chunking sane.
    text = text[:18000]
    site = urlparse(url).netloc.replace("www.", "")
    print(f"[blog] {site} | \"{title[:70]}\" | {len(text)} chars")
    res = ingest_text_source(
        platform="blog", source_key=key, url=url,
        title=title or site, text=text, creator_name=site, trust_source=True, no_extract=no_extract,
    )
    if res.get("pending"):
        print("[blog] fetched - left at transcript_fetched for claude_extract.py --pending blog")
    elif res["ok"]:
        print(f"[blog] ok - {res['entities']} entities, {res['claims']} claims, dests={res['destinations']}")
    else:
        print(f"[blog] skipped - {res.get('reason')} {res.get('detail') or res.get('error') or ''}")


def main() -> None:
    args = sys.argv[1:]
    no_extract = "--no-extract" in args
    args = [a for a in args if a != "--no-extract"]
    urls: list[str] = []
    if args[:1] == ["--url-file"] and len(args) >= 2:
        with open(args[1], encoding="utf-8") as fh:
            urls = [ln.strip() for ln in fh if ln.strip() and not ln.strip().startswith("#")]
        urls += args[2:]
    else:
        urls = args
    if not urls:
        print("usage: python scripts/ingest_blog.py [--no-extract] <url> [url...] | --url-file FILE")
        sys.exit(1)
    for u in urls:
        ingest_url(u, no_extract=no_extract)  # pacing is per-site inside pipeline.http


if __name__ == "__main__":
    main()
