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

Add rows here to grow coverage — especially new **over-merge traps** (similar names,
different places) and **gate edge cases** (tutorials/news that look travel-adjacent).
Keep gold labels about ground truth (is this the same place? is this extractable travel
content?), independent of what the code currently outputs.
