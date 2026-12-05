<!-- GENERATED FILE — do not edit by hand. Regenerate with `python scripts/report_stats.py` after any ingestion/consolidation. -->

# Khoj — graph stats

_Snapshot generated 2026-12-05 (UTC) by `scripts/report_stats.py`, read live from Postgres. This file is the single source of truth for the graph's headline numbers; other docs link here instead of restating counts (audit 7.1)._

## Headline

| Metric | Count |
|---|--:|
| Active entities | 12,337 |
| Destinations | 1,297 |
| Resolved sources | 2,180 |
| Sourced claims | 14,623 |
| Corroborated (2+ sources) | 1,794 |
| Entities with coordinates | 9,084 (74% of all entities) |

> "Resolved sources" counts only sources whose extracted evidence is live in the graph. The ingestion funnel (fetched → extracted → resolved, plus failed/gated) is below; `/v1/stats` reports the resolved figure for the same reason.

## Entities by type

| Type | Count |
|---|--:|
| poi | 9,659 |
| cultural | 1,406 |
| cuisine | 464 |
| dish | 310 |
| activity | 172 |
| craft | 149 |
| festival | 113 |
| sport | 50 |
| performing_art | 12 |
| art_form | 2 |

## Resolved sources by platform

| Platform | Count |
|---|--:|
| wikipedia | 1,088 |
| youtube | 460 |
| blog | 292 |
| podcast | 213 |
| wikivoyage | 127 |

## Source funnel (all statuses)

| Status | Count |
|---|--:|
| resolved | 2,180 |
| failed | 87 |
| transcript_fetched | 2 |
| gated | 1 |
