"""Stage 5 extraction output validation (audit 2.3).

The extractor LLM is prompted to emit a specific JSON shape, but a model can and
does drift: confidences outside [0,1], enum fields with made-up values, claims that
aren't objects, entities with no name. Before Stage 5 persists `raw_extraction` we
run it through `validate_extraction`, which is a dependency-free, *coercing* validator:

  - it RAISES `SchemaError` only when the output is structurally unusable
    (no `entities` list at all) — that's the one hard failure Stage 5 retries on;
  - otherwise it CLEANS in place and returns warnings: confidences are clamped to
    [0,1], unknown enum values are flagged (and obviously-wrong ones normalized),
    malformed claims are dropped, and nameless entities are removed.

This deliberately avoids a Pydantic/jsonschema dependency — the pipeline keeps a slim
dependency set (same rationale as the evals suite) and the rules here are small and
explicit. The enum sets are kept in sync with the Stage 5 prompt and the Stage 6
resolver (`stage6_resolve._RESOLVABLE_TYPES`).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

# Kept in sync with stage5_extract._USER (ENTITY TYPES) and stage6_resolve.
ENTITY_TYPES = {
    "poi", "activity", "destination", "area",
    "art_form", "performing_art", "craft", "festival",
    "cuisine", "dish", "sport", "cultural",
}
POI_CATEGORIES = {
    "restaurant", "cafe", "bar", "street_food", "bakery", "sweet_shop", "attraction",
    "monument", "market", "hotel", "hostel", "shop", "park", "temple", "mosque",
    "gurudwara", "museum", "viewpoint", "mall", "coworking", "salon", "other",
}
STANCES = {"recommended", "mentioned", "warned_against", "mixed"}


class SchemaError(ValueError):
    """Raised when extraction output is structurally unusable (no entities list)."""


@dataclass
class ValidationReport:
    data: dict[str, Any]
    warnings: list[str] = field(default_factory=list)
    dropped_entities: int = 0
    dropped_claims: int = 0
    coerced_fields: int = 0

    def summary(self) -> dict[str, Any]:
        """Compact record for extraction_metadata."""
        return {
            "dropped_entities": self.dropped_entities,
            "dropped_claims": self.dropped_claims,
            "coerced_fields": self.coerced_fields,
            "warnings": self.warnings[:20],  # cap — the metadata row shouldn't balloon
        }


def _clamp01(x: Any) -> tuple[float, bool]:
    """Coerce to a float in [0,1]. Returns (value, was_coerced)."""
    try:
        v = float(x)
    except (TypeError, ValueError):
        return 0.0, True
    if v < 0.0:
        return 0.0, True
    if v > 1.0:
        # Models sometimes emit 0-100 or 0-10; a bare >1 is almost always a scale slip.
        return (1.0, True) if v <= 1.000001 else (min(v / 100.0, 1.0) if v > 10 else 1.0, True)
    return v, False


def _validate_claims(claims: Any, report: ValidationReport) -> list[dict[str, Any]]:
    """Keep only well-formed claims; clamp confidences; drop the rest."""
    if not isinstance(claims, list):
        if claims:
            report.dropped_claims += 1
            report.warnings.append("claims_not_a_list")
        return []
    out: list[dict[str, Any]] = []
    for c in claims:
        if not isinstance(c, dict):
            report.dropped_claims += 1
            continue
        field_name = str(c.get("field") or "").strip()
        value = c.get("value")
        if not field_name or value in (None, ""):
            report.dropped_claims += 1
            continue
        if "confidence" in c:
            v, coerced = _clamp01(c.get("confidence"))
            if coerced:
                report.coerced_fields += 1
            c["confidence"] = v
        out.append(c)
    return out


def _validate_entity(e: Any, report: ValidationReport) -> dict[str, Any] | None:
    """Clean one entity in place; return it, or None to drop it."""
    if not isinstance(e, dict):
        report.dropped_entities += 1
        return None
    name = str(e.get("normalized_name") or e.get("raw_name") or "").strip()
    if not name:
        report.dropped_entities += 1
        report.warnings.append("entity_without_name")
        return None

    etype = str(e.get("entity_type") or "poi").strip().lower()
    if etype not in ENTITY_TYPES:
        # Keep the value — Stage 6 queues unknown types for review rather than guessing —
        # but surface it so a drifting prompt is visible in the metadata.
        report.warnings.append(f"unknown_entity_type:{etype}")
    e["entity_type"] = etype

    cat = e.get("poi_category")
    if cat is not None:
        cat_l = str(cat).strip().lower()
        if cat_l in POI_CATEGORIES:
            e["poi_category"] = cat_l
        else:
            # Null out a made-up category rather than persist a fake enum value.
            report.warnings.append(f"unknown_poi_category:{cat_l}")
            report.coerced_fields += 1
            e["poi_category"] = None

    stance = str(e.get("stance") or "").strip().lower()
    if stance not in STANCES:
        if stance:
            report.coerced_fields += 1
            report.warnings.append(f"unknown_stance:{stance}")
        e["stance"] = "mentioned"
    else:
        e["stance"] = stance

    for conf_field in ("extraction_confidence", "recommendation_strength"):
        if conf_field in e:
            v, coerced = _clamp01(e.get(conf_field))
            if coerced:
                report.coerced_fields += 1
            e[conf_field] = v

    e["claims"] = _validate_claims(e.get("claims"), report)
    return e


def validate_extraction(data: Any) -> ValidationReport:
    """Validate + coerce a Stage 5 extraction dict. Raises SchemaError if unusable."""
    if not isinstance(data, dict):
        raise SchemaError("extraction output is not a JSON object")
    entities = data.get("entities")
    if not isinstance(entities, list):
        raise SchemaError("extraction output missing 'entities' list")

    report = ValidationReport(data=data)
    cleaned: list[dict[str, Any]] = []
    for e in entities:
        ve = _validate_entity(e, report)
        if ve is not None:
            cleaned.append(ve)
    data["entities"] = cleaned

    meta = data.get("extraction_metadata")
    if isinstance(meta, dict) and "overall_extraction_confidence" in meta:
        v, coerced = _clamp01(meta.get("overall_extraction_confidence"))
        if coerced:
            report.coerced_fields += 1
        meta["overall_extraction_confidence"] = v
    return report
