"""Grounding: an entity extracted from a TEXT source must actually be named in that text.

Found in the wild: a blog URL served a soft-404 ("Sorry for inconvenience… 10000+ tours"), the
LLM extracted 28 places from all over India from the tour-package listing, and e.g. "Hawa Mahal"
did not occur anywhere in the stored text — yet it became evidence for Hawa Mahal. The gate
rejects such extractions at ingestion (pipeline.ingest) and scripts/audit_grounding.py applies
the same test retroactively.

Only for text platforms. Video/podcast transcripts are speech-to-text, where names are often
misheard, so this exact-text test would wrongly drop real mentions there.
"""
from __future__ import annotations

import html
import re
import unicodedata

TEXT_PLATFORMS = {"blog", "wikipedia", "wikivoyage", "reddit"}

# Generic place words: "Hawa Mahal" must be grounded by "hawa", not by any "mahal" in the text.
GENERIC = {
    "the", "of", "and", "in", "at", "a", "an", "sri", "shri", "shree",
    "temple", "mandir", "fort", "palace", "mahal", "lake", "river", "hill", "hills", "beach",
    "falls", "waterfall", "park", "national", "sanctuary", "wildlife", "museum", "market",
    "bazaar", "garden", "gardens", "gate", "tomb", "mosque", "masjid", "church", "cathedral",
    "monastery", "gompa", "cave", "caves", "village", "valley", "dam", "peak", "point", "view",
    "restaurant", "cafe", "hotel", "resort", "festival", "dance", "art", "craft", "food",
    "street", "road", "city", "old", "new", "great", "big", "small", "india", "indian",
}


def norm(s: str) -> str:
    """Lowercase, strip diacritics, drop apostrophes ("Queen's" -> "queens"), collapse anything
    else non-alphanumeric to single spaces."""
    s = html.unescape(s or "")  # stored blog text can still hold "Queen&#039;s"
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"['’`]", "", s.lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


# Indian place names are transliterated many ways (Airavatesvara/Airavateswara,
# Athirappilly/Athirapalli, Chowmohalla/Chowmahalla, Kudremukha/Kudremukh). A consonant
# "skeleton" makes those compare equal. Only skeletons of >= MIN_SKELETON letters are used, so a
# short name like "Hawa" (skeleton "hv") can never be grounded by "have".
MIN_SKELETON = 3


def skeleton(token: str) -> str:
    t = token.replace("w", "v").replace("ph", "f").replace("z", "j")
    t = t[0] + re.sub(r"[aeiouy]", "", t[1:]) if t else t
    return re.sub(r"(.)\1+", r"\1", t)


class Text:
    """A source text prepared once for many grounding checks."""

    def __init__(self, raw: str):
        self.norm = norm(raw)
        self.hay = f" {self.norm} "
        toks = self.norm.split()
        self.tokens = set(toks)
        self.skels = {skeleton(t) for t in toks if len(skeleton(t)) >= MIN_SKELETON}


def _token_present(tok: str, text: Text) -> bool:
    if tok in text.tokens:
        return True
    sk = skeleton(tok)
    return len(sk) >= MIN_SKELETON and sk in text.skels


def is_grounded(name: str, text: "Text | str") -> bool:
    """True if `name` is mentioned in the text.

    1. the full name as a whole-word phrase;
    2. else every distinctive (non-generic, >=3 chars) token present — exactly or by
       transliteration skeleton;
    3. else the name written as one word ("Padmanabha Swamy" ~ "Padmanabhaswamy").
    A name made only of generic words ("City Palace") must match as a phrase.
    """
    if isinstance(text, str):
        text = Text(text)  # norm() is idempotent, so raw or pre-normalised text both work
    n = norm(name)
    if not n:
        return False
    if f" {n} " in text.hay:
        return True
    toks = n.split()
    distinct = [t for t in toks if len(t) >= 3 and t not in GENERIC]
    if distinct and all(_token_present(t, text) for t in distinct):
        return True
    if len(toks) > 1:
        joined = "".join(t for t in toks if t not in GENERIC) or "".join(toks)
        if len(joined) >= 6 and _token_present(joined, text):
            return True
    return False


def entity_names(ent: dict) -> list[str]:
    return [n for n in (ent.get("raw_name"), ent.get("normalized_name"), ent.get("raw_name_local")) if n]


def filter_entities(entities: list[dict], text: str) -> tuple[list[dict], list[str]]:
    """Split extracted entities into (grounded, dropped_names) against the source text."""
    t = Text(text)
    kept, dropped = [], []
    for e in entities:
        names = entity_names(e)
        if any(is_grounded(n, t) for n in names):
            kept.append(e)
        else:
            dropped.append(names[0] if names else "?")
    return kept, dropped


# Soft-404 / block pages: the site answered 200 but served an error or a generic listing.
SOFT_404 = re.compile(
    r"sorry for (the )?inconvenience|page (you are looking for )?(was )?not found|404 (error|not found)"
    r"|this page (does not|doesn.t) exist|access denied|are you a robot|enable javascript and cookies",
    re.I,
)


def looks_like_error_page(text: str) -> bool:
    """Error/blocked pages state it near the top; real articles don't open that way."""
    return bool(SOFT_404.search((text or "")[:1500]))
