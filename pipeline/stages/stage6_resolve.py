"""Stage 6: Entity Resolution.

Match each Stage-5 extracted mention to a canonical point_of_interest:
exact -> alias -> fuzzy, else create new (if confident) or queue for review.
Writes entity_evidence, logs every decision, and recounts POI frequency.

Google Places verification (spec Step 4) is deferred until GOOGLE_PLACES_API_KEY
is set; for now unmatched-but-confident entities become AI-extracted candidates.

Spec: pipeline-spec.md > STAGE 6.
"""
from __future__ import annotations

from collections import Counter
from typing import Any

import psycopg

from pipeline import grounding

from .. import db
from ..normalize import canonical_destination, normalize, similarity, slugify

FUZZY_AUTO = 0.85       # >= auto-link as fuzzy match
FUZZY_REVIEW = 0.70     # >= queue with suggestion; below = treat as no match
NEW_MIN_CONF = 0.70     # extraction_confidence >= to auto-create a new POI

_VALID_STANCES = {"recommended", "mentioned", "warned_against", "mixed"}
# Entity types we resolve into graph rows. Beyond physical places ("poi") and
# activities, we also keep CULTURAL entities (art forms, crafts, festivals,
# cuisines) — these anchor to a region/destination rather than a lat/lng, but
# otherwise match, dedupe and carry sourced claims exactly like a POI.
_POI_TYPES = {"poi", "activity"}
# "cultural" is a generic catch-all the extractor LLM often emits (e.g. for a
# tribe/community or an unlabeled tradition) — accept it alongside the specific types.
_CULTURAL_TYPES = {"art_form", "performing_art", "craft", "festival", "cuisine", "dish", "sport", "cultural"}
_RESOLVABLE_TYPES = _POI_TYPES | _CULTURAL_TYPES


def _clean_stance(s: Any) -> str:
    s = str(s or "").strip().lower()
    return s if s in _VALID_STANCES else "mentioned"


_PHYSICAL_TYPES = {"poi", "activity"}


def _type_group(entity_type: Any) -> str:
    """Collapse physical types into one group; each cultural type is its own group."""
    t = str(entity_type or "poi").strip().lower()
    return "physical" if t in _PHYSICAL_TYPES else t


def _types_compatible(entity: dict[str, Any], poi: dict[str, Any]) -> bool:
    """Category/type ambiguity guard (P1.2): a same-name candidate whose kind conflicts with
    the extracted mention (e.g. extracting a temple but matching a same-named restaurant, or a
    cuisine vs a POI) is NOT the same entity. Different type group, or a different concrete
    poi_category when both are set, blocks an auto-link; a blank category on either side is
    treated as compatible (unknown, not conflicting)."""
    if _type_group(entity.get("entity_type")) != _type_group(poi.get("entity_type")):
        return False
    c1 = str(entity.get("poi_category") or "").strip().lower()
    c2 = str(poi.get("poi_category") or "").strip().lower()
    if c1 and c2 and c1 != c2:
        return False
    return True


def _write_evidence_and_log(
    conn, *, entity_id, source_id, entity, match_type, confidence, source_meta, notes=""
):
    """Attach this source's evidence to the canonical POI and log the decision."""
    db.upsert_evidence(conn, {
        "entity_id": entity_id,
        "source_id": source_id,
        "stance": _clean_stance(entity.get("stance")),
        "recommendation_strength": entity.get("recommendation_strength"),
        "extraction_confidence": entity.get("extraction_confidence"),
        "claims": entity.get("claims") or [],
        "views": source_meta.get("view_count"),
        "upload_date": source_meta.get("upload_date"),
    })
    db.recount_poi_frequency(conn, entity_id)
    db.insert_resolution_log(conn, {
        "source_id": source_id,
        "raw_name": (entity.get("raw_name") or "")[:300],
        "normalized_name": normalize(entity.get("normalized_name") or entity.get("raw_name") or ""),
        "canonical_entity_id": entity_id,
        "match_type": match_type,
        "match_confidence": confidence,
        "resolved_by": "auto",
        "notes": notes or None,
    })


def _queue_review(conn, *, source_id, entity, suggested_id, confidence, reason):
    db.insert_review_queue(conn, {
        "source_id": source_id,
        "raw_extraction": entity,
        "suggested_match_id": suggested_id,
        "suggested_confidence": confidence,
        "status": "pending",
    })
    db.insert_resolution_log(conn, {
        "source_id": source_id,
        "raw_name": (entity.get("raw_name") or "")[:300],
        "normalized_name": normalize(entity.get("normalized_name") or entity.get("raw_name") or ""),
        "canonical_entity_id": suggested_id,
        "match_type": "review",
        "match_confidence": confidence,
        "resolved_by": "auto",
        "notes": reason,
    })


# Broad/vague "destinations" we never auto-create (too coarse to be useful on their own).
_DEST_BLOCKLIST = {
    "india", "bharat", "north india", "south india", "east india", "west india",
    "central india", "northeast india", "north east india", "northeast", "the himalayas",
    "himalayas", "western ghats", "incredible india", "n/a", "na", "none", "null",
    "multiple", "various", "unknown", "nan",
}
# Auto-seeded destinations that are states/regions (vs. a city) get type=region.
_REGION_NAMES = {
    "kerala", "rajasthan", "gujarat", "karnataka", "tamil nadu", "goa", "sikkim", "meghalaya",
    "assam", "ladakh", "himachal pradesh", "uttarakhand", "madhya pradesh", "odisha", "punjab",
    "west bengal", "maharashtra", "uttar pradesh", "arunachal pradesh", "nagaland", "manipur",
    "mizoram", "tripura", "andhra pradesh", "telangana", "jharkhand", "chhattisgarh", "bihar",
    "haryana", "jammu and kashmir", "kashmir",
}


def _ensure_destination(conn: psycopg.Connection, raw: str) -> str | None:
    """Auto-create a destination row for a specific new place, or None for noise/broad regions."""
    name = (raw or "").strip()
    low = name.lower()
    if len(name) < 3 or low in _DEST_BLOCKLIST:
        return None
    # Skip compound "X and Y", "X, Y", "X / Y" — not a single place.
    if any(sep in low for sep in (",", " and ", " & ", "/", ";")):
        return None
    slug = canonical_destination(name) or slugify(name)
    if not slug:
        return None
    existing = db.get_destination_id(conn, slug)
    if existing:
        return existing
    typ = "region" if low in _REGION_NAMES else "city"
    conn.execute(
        "insert into destinations (name, slug, type) values (%s, %s, %s) on conflict (slug) do nothing",
        (name.title(), slug, typ),
    )
    return db.get_destination_id(conn, slug)


def resolve_entity(
    conn: psycopg.Connection, source_id: str, entity: dict[str, Any], source_meta: dict[str, Any],
    new_min_conf: float = NEW_MIN_CONF,
) -> str:
    """Resolve a single extracted entity. Returns the outcome label.

    new_min_conf: the extraction confidence needed to auto-create a new entity. Only
    scripts/approve_review.py lowers it, for reviewed, grounded entities."""
    entity_type = str(entity.get("entity_type") or "poi").lower()
    if entity_type not in _RESOLVABLE_TYPES:
        _queue_review(conn, source_id=source_id, entity=entity, suggested_id=None,
                      confidence=None, reason=f"out_of_scope_type:{entity_type}")
        return "review:type"

    raw = entity.get("normalized_name") or entity.get("raw_name") or ""
    norm = normalize(raw)
    if not norm:
        _queue_review(conn, source_id=source_id, entity=entity, suggested_id=None,
                      confidence=None, reason="empty_name")
        return "review:empty"

    loc = entity.get("location") or {}
    raw_dest = (loc.get("destination") or "").strip()
    dest_slug = canonical_destination(raw_dest)
    dest_id = db.get_destination_id(conn, dest_slug) if dest_slug else None
    if dest_id is None:
        dest_id = _ensure_destination(conn, raw_dest)  # auto-seed a specific new place
    if dest_id is None:
        _queue_review(conn, source_id=source_id, entity=entity, suggested_id=None,
                      confidence=None, reason=f"unmapped_destination:{raw_dest}")
        return "review:destination"

    area_id = None
    if loc.get("area"):
        area_id = db.get_area_id(conn, dest_id, slugify(loc["area"]))

    # --- match: exact -> alias -> fuzzy ---
    match_id: str | None = None
    match_type = ""
    confidence = 0.0

    ex = db.find_poi_exact(conn, dest_id, norm)
    if ex:
        # Same name AND compatible kind -> link; same name but conflicting type/category
        # (e.g. a temple vs a same-named restaurant) is a different entity -> review (P1.2).
        if _types_compatible(entity, ex):
            match_id, match_type, confidence = ex["id"], "exact", 0.97
        else:
            _queue_review(conn, source_id=source_id, entity=entity, suggested_id=ex["id"],
                          confidence=0.97, reason="type_category_mismatch:exact")
            return "review:type_mismatch"
    else:
        al = db.find_alias(conn, norm, dest_id)
        if al and _types_compatible(entity, al):
            match_id, match_type, confidence = al["canonical_entity_id"], "alias", 0.9
        elif al:
            _queue_review(conn, source_id=source_id, entity=entity,
                          suggested_id=al["canonical_entity_id"], confidence=0.9,
                          reason="type_category_mismatch:alias")
            return "review:type_mismatch"
        else:
            best, best_sim = None, 0.0
            for poi in db.list_pois_for_destination(conn, dest_id):
                sim = similarity(norm, poi["normalized_name"] or "")
                if sim > best_sim:
                    best, best_sim = poi, sim
            if best and not _types_compatible(entity, best) and best_sim >= FUZZY_REVIEW:
                # A strong name match to a different KIND of entity — never auto-link; review.
                _queue_review(conn, source_id=source_id, entity=entity,
                              suggested_id=best["id"], confidence=round(best_sim, 2),
                              reason="type_category_mismatch:fuzzy")
                return "review:type_mismatch"
            if best and best_sim >= FUZZY_AUTO:
                match_id, match_type, confidence = best["id"], "fuzzy", round(best_sim, 2)
            elif best and best_sim >= FUZZY_REVIEW:
                _queue_review(conn, source_id=source_id, entity=entity,
                              suggested_id=best["id"], confidence=round(best_sim, 2),
                              reason=f"fuzzy_ambiguous:{round(best_sim, 2)}")
                return "review:fuzzy"

    # --- no match: create new (if confident) or queue ---
    if match_id is None:
        ext_conf = float(entity.get("extraction_confidence") or 0.0)
        if ext_conf < new_min_conf:
            _queue_review(conn, source_id=source_id, entity=entity, suggested_id=None,
                          confidence=ext_conf, reason=f"low_confidence_new:{ext_conf}")
            return "review:lowconf"
        display = raw.strip() or norm
        match_id = db.insert_poi(conn, {
            "destination_id": dest_id,
            "area_id": area_id,
            "name": display,
            "name_local": entity.get("raw_name_local"),
            "slug": slugify(display) or norm.replace(" ", "-"),
            "normalized_name": norm,
            "entity_type": entity_type,
            "poi_category": entity.get("poi_category"),
            "attributes": entity.get("attributes") or {},
        })
        match_type, confidence = "new", round(ext_conf, 2)

    _write_evidence_and_log(
        conn, entity_id=match_id, source_id=source_id, entity=entity,
        match_type=match_type, confidence=confidence, source_meta=source_meta,
    )
    return match_type


def resolve_source(conn: psycopg.Connection, source: dict[str, Any]) -> Counter:
    """Resolve all entities in one extracted source. Returns outcome counts."""
    data = source["raw_extraction"] or {}
    stats: Counter = Counter()
    meta = {"view_count": source.get("view_count"), "upload_date": source.get("upload_date")}
    entities = data.get("entities", []) or []

    # Grounding gate (pipeline/grounding.py): for text sources, only entities the stored text
    # actually names become evidence; an error/soft-404 page yields none at all.
    text = source.get("transcript") or ""
    if source.get("platform") in grounding.TEXT_PLATFORMS and len(text) >= 200:
        if grounding.looks_like_error_page(text):
            stats["error_page_source"] += 1
            return stats
        entities, dropped = grounding.filter_entities(entities, text)
        if dropped:
            stats["ungrounded_dropped"] += len(dropped)
            print(f"    [grounding] dropped {len(dropped)} not named in the text: {', '.join(dropped[:6])}")

    for entity in entities:
        stats[resolve_entity(conn, source["id"], entity, meta)] += 1
    return stats
