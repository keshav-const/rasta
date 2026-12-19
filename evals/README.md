# Khoj pipeline evals

A lightweight evaluation harness for the data pipeline (audit item **2.4**). It tests
the parts of the pipeline whose quality the product's "every result cites its sources"
promise rests on, against **real labeled cases** and the **real pipeline functions**
(not reimplementations), and fails loudly on a regression.

Three dimensions, chosen because they're the ones that silently corrupt the graph if
they drift:

| Eval | What it checks | Needs LLM? | Real code under test |
|---|---|---|---|
| **resolution** | dedup/matching: same real place links, distinct places don't **over-merge** | no | `normalize`, `similarity`, `FUZZY_AUTO/REVIEW` (stage6) |
| **scoring** | `recommendation_score` invariants (monotonic, clamped, corroboration ranks up) + `computeTrust` invariants | no | `stage8_score.score_poi` |
| **gate** | threshold logic (`decide`) always; and the real classifier confusion matrix with `--llm` | `decide` no / `classify` yes | `stage3_gate.decide`, `stage3_gate.classify` |

## Run

```bash
# Free, deterministic — no DB, no network, no secrets. This is the CI gate.
PYTHONPATH=. python evals/run_evals.py
PYTHONPATH=. python evals/run_evals.py -v          # per-check detail

# Add the real gate classifier (spends a few cents on the gate model; needs LLM_API_KEY):
PYTHONPATH=. python evals/run_evals.py --llm -v

# Individual evals (each exits non-zero on failure):
PYTHONPATH=. python evals/eval_resolution.py -v
PYTHONPATH=. python evals/eval_scoring.py -v
PYTHONPATH=. python evals/eval_gate.py -v          # add --llm for the classifier
```

The runner's exit code is non-zero if any eval fails, so it doubles as a CI gate
(`.github/workflows/evals.yml` runs the deterministic suite on every push/PR using the
slim `requirements-eval.txt`).

## What "pass" means

- **resolution** — the hard invariant is **zero false auto-merges**: no `gold:different`
  pair may cross `FUZZY_AUTO` (that would collapse two real places into one, silently).
  We also require ≥65% of `gold:same` pairs to be caught (auto-linked *or* queued for
  review) by string similarity alone; the rest are genuine aliases/reorderings
  (`Howrah Bridge` ↔ `Rabindra Setu` has zero string overlap) that the alias table,
  not similarity, is responsible for.
- **scoring** — invariants, not magic numbers, so they survive weight re-tuning and only
  fire on a true regression (sign flip, missing clamp, frequency no longer mattering).
- **gate** — `decide` threshold logic must hold exactly; the `--llm` classifier must be
  ≥80% accurate on the labeled set (currently 12/12).

## Data

Hand-labeled cases live in `data/`:
- `resolution_pairs.jsonl` — `{a, b, gold: same|different, note}`
- `gate_cases.jsonl` — `{gold: accept|reject, meta: {...youtube-style metadata}}`
- `extraction_gold.jsonl` — `{id, destination, lang, transcript, gold: [{name, entity_type, poi_category}], note}`

Add rows here to grow coverage — especially new **over-merge traps** (similar names,
different places) and **gate edge cases** (tutorials/news that look travel-adjacent).
Keep gold labels about ground truth (is this the same place? is this extractable travel
content?), independent of what the code currently outputs.

## Gold extraction benchmark (`eval_gold.py`, audit P1.7)

`extraction_gold.jsonl` is a labelled corpus of transcripts → the entities a correct
extraction should find. It runs two ways:

- **Deterministic (default CI):** `eval_gold.run()` *lints* the corpus — unique ids,
  non-empty gold sets, valid entity types, ≥8 cases, ≥4 entity types, and at least one
  non-English (Devanagari) case. This guards against a broken or shrinking benchmark
  without spending tokens, and is wired into `run_evals.py`.
- **Scoring (opt-in):** pass an `extract_fn(transcript, destination)` to
  `eval_gold.run(extract_fn=...)` to score real extraction output (precision / recall /
  F1 + type accuracy) against the labels. This needs an LLM and is **never** run in
  default CI — it produces the real quality numbers, and nothing here is fabricated.

**Growing it toward a representative 200–300 docs:** add cases that broaden coverage along
real axes — entity type (monument/restaurant/festival/cuisine/craft/performing_art/sport),
language (more Hindi + other Indian scripts), region (north/south/east/west/NE), and the
hard cases (same name across cities, a tradition vs its venue, transliteration variants).
Label from ground truth — what a careful human says the transcript contains — never from
what the current extractor happens to output.
