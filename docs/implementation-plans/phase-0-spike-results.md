# Phase 0 spike: results (2026-12-10)

Part of the [interview question frequency feed plan](interview-question-frequency-feed.md), section 16, Phase 0. Scripts are in `phase-0-spike/` (Python, scikit-learn, rapidfuzz). They read one Tier A CSV (`Amazon/5. All.csv` from liquidslr/leetcode-company-wise-problems, fetched 2026-12-10); the CSV itself is not committed because the repo shows no licence.

## Status

| Phase 0 item | Status |
|---|---|
| Catalogue from Tier A CSVs | Done for one company file: **2,015 distinct problems** (enough for the spike; the real catalogue unions all companies). |
| Sibling-problem hard negatives | Done: 209 numbered sibling pairs (118 families), 4 min/max-style pairs found by title alone. |
| Raw lexical over-merge rate | Done (below). |
| Guard rules vs residual confusables | Done (below). |
| bge-small / granite-small throughput and embedding over-merge rate | **Done** (section 5 and 6 below), measured 2026-12-10 after Rohan allowed the Hugging Face hosts. |
| Label 120 gold mentions | Not started: needs real posts, which only Rohan's clips can supply. A synthetic seed can be generated, but the plan says synthetic data is a sanity check only. |
| Node vs Python go/no-go | **Decided: Node (TypeScript) passes.** See section 6. |

## Measured results

**1. Title similarity alone would merge most sibling problems.** Character 3-4-gram TF-IDF cosine on titles, numbered siblings (e.g. "Number of Islands" / "Number of Islands II"), n = 209:

| Auto-merge threshold | Sibling pairs wrongly merged |
|---|---|
| cos >= 0.80 | 94.7% |
| cos >= 0.90 | 84.7% |
| cos >= 0.95 | 59.8% |

Fuzzy token-set ratio is worse (90% wrongly merged even at 0.95). Random unrelated pairs have a 99th percentile cosine of 0.29, so the threshold works for unrelated problems and fails exactly on siblings. This confirms the plan's rule that **similarity can only nominate candidates and never merge on its own**.

**2. Cheap guard rules remove most of that danger.** Among all distinct-problem pairs with cos >= 0.85 (252 pairs): the numeral-suffix guard (same stem, different "II/III/4") blocks 192, the guard-word list (min/max, first/last, ...) blocks 9, leaving **51 residual confusable pairs (20%)**. These need the embedding and classifier layers or the review queue.

**3. What the residual looks like.** Examples at cos 0.91 to 1.00: "Roman to Integer" vs "Integer to Roman" (word order, lexically identical), "Construct String from Binary Tree" vs "Construct Binary Tree from String", "Merge k Sorted Lists" vs "Merge Two Sorted Lists", "Longest Substring with At Most K Distinct Characters" vs "... Two Distinct Characters", "Lowest Common Ancestor of a Binary Tree" vs "... Binary Search Tree", "Serialize and Deserialize Binary Tree" vs "... N-ary Tree". Two lessons for the plan:
- Character n-grams are order-blind, so candidate generation must also carry a word-order-aware feature (token sequence ratio) and the classifier must use it.
- A guard for **changed noun phrases** (Binary Tree / BST / N-ary Tree / Sorted List / Sorted Array, K / Two / 3) is needed: when two titles differ by a data-structure or number token, do not auto-merge.

**4. Sanity check:** trivially reordered or de-punctuated paraphrases keep cosine ~1.00, so lexical candidate generation does not miss easy rewordings.

**5. Embedding over-merge (measured).** Same catalogue (2,015 titles), same pair sets: the 209 numbered siblings, 4 opposite-word siblings, the 51 residual pairs left by the guards, and 20,000 random pairs. Share of pairs whose cosine is at or above the threshold, i.e. wrongly merged if cosine alone decided (CLS pooling, normalised):

| Pair set | Model | >=0.90 | >=0.95 | >=0.98 |
|---|---|---|---|---|
| Numbered siblings (n=209) | bge-small fp32 | 70.8% | 35.4% | 12.0% |
| | bge-small int8 | 70.3% | 35.9% | 10.0% |
| | granite-small fp32 | 98.6% | 55.5% | 12.9% |
| | granite-small int8 | 95.2% | 44.0% | 4.8% |
| Residual after guards (n=51) | bge-small fp32 | 78.4% | 39.2% | 9.8% |
| | bge-small int8 | 78.4% | 37.3% | 7.8% |
| | granite-small fp32 | 100% | 70.6% | 9.8% |
| | granite-small int8 | 94.1% | 54.9% | 7.8% |
| Random pairs (n=20,000) | bge-small fp32 | 0.0% | 0.0% | 0.0% |
| | granite-small fp32 | 0.2% | 0.0% | 0.0% |

Reading: embeddings are better than character n-grams at separating siblings (bge-small wrongly merges 70.8% at 0.90 against 84.7% for the n-gram cosine), but **no threshold is safe on its own**: even at 0.98, 8 to 13% of sibling pairs and 8 to 10% of the guard-residual pairs would merge. Meanwhile real rewordings (lower-case, no punctuation, stopwords dropped, n=2,015, a synthetic sanity set) score median 0.995 for bge-small fp32 but only recall 76.3% at >=0.98, so raising the threshold to be safe loses true matches. granite-small is **worse than bge-small** here: random pairs already reach 0.8 cosine in 12.8% of cases (bge-small 0.3%), its cosines are compressed into a high band, and its siblings sit above 0.95 more often. int8 quantisation changes these numbers by a few points and does not change the conclusion.

Consequence for the plan: embeddings stay a **candidate generator and a classifier feature** (L2, L3), never an accept rule. Keep bge-small as the default; drop granite-small from the shortlist unless long texts (more than 512 tokens) turn out to matter. The guards (numeral suffix, guard words, and the proposed noun-phrase/number guard) still carry the safety load, and the 51-pair residual list remains the first hard-negative fixture.

## 6. Throughput and memory: Node vs Python

Measured on this session's container, pinned to 2 CPU cores (`taskset -c 0,1`, 2 ONNX threads), 2,015 short titles, batch 32, after an 8-text warm-up. Model load time includes reading the ONNX file. Pinned revisions: `Xenova/bge-small-en-v1.5` @ `ea104dacec62c0de699686887e3f920caeb4f3e3`, `onnx-community/granite-embedding-small-english-r2-ONNX` @ `1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8`.

| Model | Runtime | Texts/s | Peak RSS | Load |
|---|---|---|---|---|
| bge-small fp32 | Node 22 + transformers.js 4.3.2 (onnxruntime-node 1.30.0) | 239.5 | 376 MB | 0.7 s |
| bge-small fp32 | Python + onnxruntime 1.29.0 | 202.8 | 240 MB | 0.3 s |
| bge-small int8 | Node | 622.5 | 263 MB | 0.2 s |
| bge-small int8 | Python | 515.0 | 145 MB | 0.1 s |
| granite-small fp32 | Node | 168.1 | 378 MB | 0.5 s |
| granite-small fp32 | Python | 160.0 | 293 MB | 0.2 s |
| granite-small int8 | Node | 416.8 | 270 MB | 0.3 s |
| granite-small int8 | Python | 406.3 | 156 MB | 0.1 s |

Node and Python give identical fp32 embeddings (cosine 1.00000 for every title). int8 embeddings differ slightly between the two runtimes (median 0.9986, min 0.9937 for bge-small), so pick one runtime and one quantisation and keep it fixed across runs.

**Go/no-go: Node passes.** The bar was about 20 short texts/s on 2 vCPUs; Node does 239 texts/s (bge-small fp32), about 12 times the bar, with less than 400 MB peak memory. It is also slightly faster than Python in this run (the Python process peaks lower on memory). Caveats: this is titles only (short); long post bodies and a 2-vCPU GitHub runner were not measured, only a 2-core pin of a 4-core container, and the sandbox clock is not a CI runner. At the plan's volumes (thousands of texts per run) even a 5x error leaves wide margin. **Decision: keep the pipeline in TypeScript on Node 22 with transformers.js and bge-small fp32 (int8 is a free 2.6x speed-up if a run ever needs it).** The Python fallback is not needed.

## Plan changes proposed from these numbers

0. Pipeline stays TypeScript/Node 22 with bge-small (section 6); granite-small is dropped from the shortlist (section 5).
1. Add the changed-noun-phrase/number guard and a token-order feature to the L3 classifier inputs (section 7).
2. Keep the 0.98 auto-merge precision target and treat the 51-pair residual list as the first fixtures for `cascade.test.ts` hard negatives.
3. Use LeetCode slug/number resolution (L0/L1) wherever a post gives it, since title similarity is the weak path.

## What is still open in Phase 0

- **Label 120 gold mentions.** Needs real posts, which only Rohan's clips can supply. Until then the guard thresholds and classifier cut-offs are provisional.
- Re-run the throughput check on a real 2-vCPU GitHub Actions runner when the workflow exists (Phase 1); the numbers above are from a 2-core pin of a 4-core container.
- Not measured: cross-encoder reranker (L4) speed, and long-post embedding speed.

## Reproducing

All scripts are in `phase-0-spike/` and expect the Amazon CSV as `/tmp/spike/amazon_all.csv` (see top of this note), models under `/tmp/spike/models/<name>/onnx/`, and `/tmp/spike/cat.json` / `hardneg.json` from `embed_py.py` and `sibling_overmerge.py`. `embed_py.py` and `embed_node.mjs` produce the throughput table; `embed_overmerge.py` produces the over-merge table. The sibling-pair sets are the same ones as in sections 1 to 3.
