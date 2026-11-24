#!/usr/bin/env python3
"""Reclassify clear TEXTILE CRAFTS (weaves, sarees, embroidery, block-prints) that the
extractor filed under 'cultural' into entity_type='craft' — the same kind of
classification cleanup as reclassify_sports.py. Scoped to entity_type='cultural' only
(so POIs like 'Lalbagh', 'Hazaribagh', cuisines, museums are never touched), with an
INCLUDE keyword set and an EXCLUDE set to drop the non-craft matches (a tribe, a
language, a dance, a painting school, a garden 'bagh', a festival/utsav, etc.).

Usage:  python scripts/reclassify_textiles.py            # dry-run
        python scripts/reclassify_textiles.py --apply    # write
"""
import sys
from pipeline.db import connect

INCLUDE = [
    "saree", "sari ", "sari", "silk", "embroidery", "phulkari", "bandhani", "bandhej",
    "ikat", "ikkat", "pashmina", "kalamkari", "ajrak", "zardozi", "jamdani", "patola",
    "paithani", "chikankari", "chikan ", "kasuti", "kantha", "zari", "brocade",
    "leheria", "leheriya", "dabu", "block print", "handloom", "hand block", "weaving",
    "weaver", "gota", "mirror work", "chamba rumal", "kota doria", "pochampally",
    "chanderi", "maheshwari", "sambalpuri", "baluchari", "bomkai", "ilkal", "gadwal",
    "uppada", "narayanpet", "dharmavaram", "kasavu", "bhagalpuri", "muga", "tussar",
    "pat silk", "banarasi", "bagh print", "aari", "kutch embroidery", "kutchi bharat",
    "heer bharat", "banjara embroidery",
]
# If the name contains any of these, it is NOT a textile craft — skip it.
EXCLUDE = [
    "tribe", "language", "wedding", "custom", "school", "nacha", "dance", "harikatha",
    "utsav", "cuisine", "kulcha", "lassi", "paneer", "temple", "museum", "factory",
    "centre", "center", "society", "railway", "cave", "palace", "hospital", "institute",
    "directorate", "market", "mosque", "jail", "sanctuary", "national park", "beach",
    "lake", "lodge", "station", "mahal", "hotel", " shop", "baghdad", "art forms",
    "todas", "toda ", "garden", "zoo", "fort", "barrage", "bhavan", "darga", "bath",
    "amritsari", "muktsari",  # place-adjectives that match the 'sari' substring, not weaves
]


def is_textile(name: str) -> bool:
    n = (name or "").lower()
    if any(x in n for x in EXCLUDE):
        return False
    return any(k in n for k in INCLUDE)


def main() -> None:
    apply = "--apply" in sys.argv
    with connect() as conn:
        cur = conn.cursor()
        cur.execute(
            "select id, name, entity_type from points_of_interest "
            "where is_active and entity_type = 'cultural'"
        )
        hits = []
        for r in cur.fetchall():
            v = r if isinstance(r, dict) else {"id": r[0], "name": r[1], "entity_type": r[2]}
            if is_textile(v["name"]):
                hits.append(v)

        print(f"{'APPLYING' if apply else 'DRY-RUN'}: {len(hits)} cultural -> craft")
        for v in sorted(hits, key=lambda x: (x["name"] or "").lower()):
            print(f"  {v['name']}")

        if apply and hits:
            ids = [v["id"] for v in hits]
            cur.execute(
                "update points_of_interest set entity_type='craft', updated_at=now() "
                "where id = any(%s)",
                (ids,),
            )
            conn.commit()
            print(f"Updated {cur.rowcount} rows.")


if __name__ == "__main__":
    main()
