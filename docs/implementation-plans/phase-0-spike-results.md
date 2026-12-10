# Phase 0 spike: results so far (2026-12-10)

Part of the [interview question frequency feed plan](interview-question-frequency-feed.md), section 16, Phase 0. Scripts are in `phase-0-spike/` (Python, scikit-learn, rapidfuzz). They read one Tier A CSV (`Amazon/5. All.csv` from liquidslr/leetcode-company-wise-problems, fetched 2026-12-10); the CSV itself is not committed because the repo shows no licence.

## Status

| Phase 0 item | Status |
|---|---|
| Catalogue from Tier A CSVs | Done for one company file: **2,015 distinct problems** (enough for the spike; the real catalogue unions all companies). |
| Sibling-problem hard negatives | Done: 209 numbered sibling pairs (118 families), 4 min/max-style pairs found by title alone. |
| Raw lexical over-merge rate | Done (below). |
| Guard rules vs residual confusables | Done (below). |
| bge-small / granite-small throughput and embedding over-merge rate | **Blocked.** The sandbox network policy denies `huggingface.co` (HTTP 403), where the model weights live. I did not substitute made-up numbers. |
| Label 120 gold mentions | Not started: needs real posts, which only Rohan's clips can supply. A synthetic seed can be generated, but the plan says synthetic data is a sanity check only. |
| Node vs Python go/no-go | **Not decided yet**; depends on the blocked embedding measurement. Provisional: stay on TypeScript, as the plan recommends, until the Node route is shown to fail. |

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

## Plan changes proposed from these numbers

1. Add the changed-noun-phrase/number guard and a token-order feature to the L3 classifier inputs (section 7).
2. Keep the 0.98 auto-merge precision target and treat the 51-pair residual list as the first fixtures for `cascade.test.ts` hard negatives.
3. Use LeetCode slug/number resolution (L0/L1) wherever a post gives it, since title similarity is the weak path.

## What is needed to finish Phase 0

Allow `huggingface.co` (and its CDN, `cdn-lfs.huggingface.co`, or the newer `*.hf.co`) in the environment's network settings, then measure bge-small and granite-small throughput on a 2 to 4 vCPU box and the embedding over-merge rate on the same 209 + 51 pair set. Without that, the Node-vs-Python decision stays provisional.
