# WaterSheep: an evaluation for Palette for Azure

WaterSheep ([Hugging Face](https://huggingface.co/samratduttaofficial/WaterSheep), [GitHub](https://github.com/SamratDuttaOfficial/WaterSheep), [site](https://samratduttaofficial.github.io/WaterSheep/)) is ModernBERT-base with a small decision head. You give it a text, a question and up to 10 options. It returns a probability for each option. Can it be the "which card / which intent" model of the palette?

**Short answer: not now.** It does work in our runtime and it understands paraphrases, but it is about 6.5 times bigger than our model, 60 to 120 times slower per request, and less accurate than MiniLM + examples on our intent sets. Use it in a test only for the card choice, and only if MiniLM can't do that choice well.

All numbers come from `node scripts/eval-watersheep.mts <modelFolder> [bench|intents|cards|fields]` (Node 26, ONNX Runtime Web 1.22 WASM, 1 thread, the same settings as `src/model/runner.ts`). The script does not use their code. It builds the model input itself, as their `watersheep.js` and `pipeline_watersheep.py` describe it:

```
[CLS] "[choose] <question>" [SEP] [MASK] option 1 [MASK] option 2 ... [SEP] text [SEP]
```

The model gives one logit for each `[MASK]`. Softmax over the logits, divided by the temperature for the question type (`watersheep.json`: 1.063 for choice, 1.059 for yes/no), gives the probabilities. Yes/no is a choice with the options `yes`, `no` and the tag `[yes/no]`.

## The project

| | |
|---|---|
| License | Apache 2.0 (model and code). Training data credits in `NOTICE`. |
| Version | 0.1.0, `watersheep-20260928-125452`. Hugging Face commit `236de649` (2026-10-10). |
| Activity | GitHub repo created 2026-09-29, last push 2026-11-23. 14 stars, 4 forks, 0 open issues, 2 merged outside pull requests. 73 downloads on Hugging Face. One author. It is young and small. |
| Language | English only. |
| Their own numbers | 77.8 % accuracy on their test split, 61.2 % on datasets not seen in training (ECE 0.026 and 0.043). |

## Files and sizes

| File | Size | Needed in the browser |
|---|---|---|
| `onnx/model_quantized.onnx` (int8) | 158.2 MB (158,196,995 bytes) | yes |
| `tokenizer/tokenizer.json` | 3.6 MB | yes |
| `tokenizer/tokenizer_config.json`, `watersheep.json` | under 1 KB each | yes |
| `model.safetensors` (fp32, PyTorch) | 617 MB | no |
| fp32 ONNX | not published | - |

The browser would download about **162 MB**, against about 24 MB for MiniLM today. SHA-256 of the ONNX file: `160ae91868f919ae0ddc6d1bd509b17d93194102aa33a466095469fbf04dc25b` (the same as the LFS hash on Hugging Face).

## Does it run in our runtime?

Yes. The ONNX file loads in the onnxruntime-web WASM build that is already in `node_modules` (1.22.0-dev). Inputs: `input_ids`, `attention_mask`, `option_positions`, `option_mask` (all int64). Output: `logits`. The tokenizer loads with transformers.js `AutoTokenizer` from the local folder (with a warning: it does not know the class `TokenizersBackend` and uses the base class; the tokens are correct).

| | WaterSheep (1 thread) | WaterSheep (4 threads) | MiniLM today (README) |
|---|---|---|---|
| Load (session create) | 0.6 s | 0.6 s | 0.6 s |
| Process memory (RSS) | 83 MB before, 703 MB after load, 950 MB after some requests | 731 / 978 MB | much smaller |
| One choice, 8 options, short text | median **618 ms**, p95 793 ms | median 379 ms, p95 500 ms | 5 to 10 ms |
| One yes/no, short text | median **477 ms**, p95 522 ms | median 335 ms, p95 364 ms | - |

The extension uses 1 thread (the offscreen document is not cross-origin isolated). Half a second per keystroke is too slow to rank as you type. It could only run after a pause in typing, or on Tab. Filling 3 fields of a card is 3 requests, about 1.5 s.

## Accuracy

"Right / wrong / unsure": unsure means the top option is below the bar, so the palette shows only the resources. Wrong means a wrong action or card is shown, which is the error we care about most.

### a) Intents (`test/fixtures/intents.json` 48, `intents-holdout.json` 16)

Options: the 8 verbs + "just search". I tried 3 wordings on the main set and checked the best one on the holdout set:

- w0: "What does the user want to do with the Azure resource?" with plain options ("find errors or failures", "read the log output", ...).
- w1: "Which action fits the request?" with keyword lists ("errors, failures, exceptions, health", "access, permissions, roles", ..., "none, just a resource name").
- w2: "Which Azure portal page does the user need?" with portal page names ("Failures and exceptions", "Log stream", "Access control (IAM)", ...).

Model only, on every phrase:

| Wording | Bar | Main right | Main wrong | Main unsure | Holdout right | Holdout wrong | Holdout unsure |
|---|---|---|---|---|---|---|---|
| w0 | 0.7 | 37/48 | 2 | 9 | 11/16 | 4 | 1 |
| **w1** | 0.5 | 41/48 | 4 | 3 | 15/16 | 0 | 1 |
| **w1** | 0.7 | 40/48 | 2 | 6 | 12/16 | 0 | 4 |
| w1 | 0.85 | 36/48 | 1 | 11 | 12/16 | 0 | 4 |
| w2 | 0.85 | 22/48 | 2 | 24 | 6/16 | 0 | 10 |
| **MiniLM + grammar today** | 0.45 / 0.6 | **47/48** | **0** | 1 | **15/16** | **0** | 1 |

With the grammar first (the model only where the grammar finds nothing, like today), w1 at 0.7 gives 41/48 and 2 wrong. The wording matters a lot (w2 is far worse), so the questions and options would need tuning and an eval, like `VERB_EXAMPLES` today.

The misses of w1 (bar 0) on the main set:

| Phrase | Want | Got |
|---|---|---|
| what is the inventory worker doing | logs | activity 0.71 |
| sam cannot deploy to orders prod | iam | errors 0.65 |
| who are the owners of the catalog subscription | iam | tags 0.88 |
| app insights for reports | search | logs 0.69 |
| orders key vault | search | locks 0.37 |
| give alex contributor on rg payments dev | iam | search 0.30 |
| arm path for st payments | copy-id | search 0.58 |
| bring up the orders sql server | open | search 0.43 |

No bar removes all wrong answers on the main set without losing many right ones. "who are the owners of the catalog subscription" is wrong at 0.88.

### b) Cards (`test/fixtures/cards.json`, 24 phrases)

Options: act, form, query, "look at logs or errors", "check who has access", "just search for a resource by name". A card opens only for act, form or query above the bar. Two wordings: w0 "What does the user want to do in the Azure portal?" with "restart, start or stop a resource", "create a new resource", "find or count resources with filters", ...; w1 "Which card should open?" with "run an action: restart, start, stop", "a form to create a new resource", ..., "no card, just chat or search".

| Wording | Bar | Right | Wrong | Unsure |
|---|---|---|---|---|
| w0 | 0.5 | 16/24 | 7 | 1 |
| w0 | 0.85 | 17/24 | 3 | 4 |
| w1 | 0.7 | 17/24 | 3 | 3 |
| w1 | 0.85 | 17/24 | 2 | 5 |
| Grammar today (`route.ts`) | - | 24/24 | 0 | 0 |

5 phrases are "no card" for reasons that are not about intent: `restart`, `restart orders` (no single resource), `new storage account` (no group or region), `> theme`, `?` (commands, filtered before any routing). The model can't know this, and the code must still check it. All wrong answers at bar 0.85 are in this group (`restart` 0.96-0.97, `restart orders` 0.95-0.96, `new storage account` 0.87 with w0). On the other 19 phrases, w0 at 0.85 gives **15/19 right, 0 wrong, 4 unsure** (unsure: "bounce the payments api in dev" 0.84, "new storage account in orders prod westeurope" 0.73, "vms without owner tag in prod", "unattached disks"). The query phrases are the weak spot: "unattached disks" went to "restart, start or stop" at 0.81.

### c) Field filling (domain questions, 5 Act/Form phrases)

15 questions on "restart orders api prod", "bounce the payments api in dev", "stop app orders web prod", "start ca-orders-worker-prod", "new storage account in orders prod westeurope", "create a key vault for payments prod":

| Question | Right |
|---|---|
| Which environment? (prod / dev / test / not said) | 5/5, all at 0.92 or more |
| Which action? (restart / start / stop / delete) | 3/4. "bounce" → stop 0.65 (want restart) |
| Which resource type? | 2/2, 0.97 or more |
| Which region? (incl. "not said") | 2/2. westeurope 0.94. "not said" right but at 0.42 |
| Which team or app? | 1/2. "orders" in "new storage account in orders prod westeurope" → "not said" 0.65 |
| **Total** | **13/15** |

When the word is in the text, it is reliable and confident. That is also where our grammar and index already find the value exactly. On "bounce" (the case where a model should help), it was wrong.

### d) Calibration: is the probability usable as a bar?

Top probability against right or wrong, intents main set, best wording (w1), model only:

| Top probability | Right | Wrong |
|---|---|---|
| under 0.5 | 0 | 3 |
| 0.5 to 0.7 | 4 | 3 |
| 0.7 to 0.85 | 7 | 1 |
| 0.85 to 0.95 | 23 | 1 |
| 0.95 to 1 | 6 | 0 |

Cards, w0, all 24 phrases (wrong includes the 5 structural cases):

| Top probability | Right | Wrong |
|---|---|---|
| under 0.5 | 2 | 6 |
| 0.7 to 0.85 | 2 | 4 |
| 0.85 to 0.95 | 4 | 1 |
| 0.95 to 1 | 3 | 2 |

The probability is useful: answers under 0.7 are wrong about half the time, and above 0.85 about 1 in 25 (intents). This is the shape the "assume action" setting with a confidence level needs: a bar around 0.85 for "show the action first", 0.7 for "show it below the resources". But it is not perfect: wrong answers at 0.88 to 0.97 exist, and the temperature makes probabilities over 0.97 rare, so a bar above about 0.95 would hide almost everything.

## Fit for the extension

| Need | WaterSheep |
|---|---|
| MV3: no remote code | Their `watersheep.js` imports ONNX Runtime and a tokenizer from jsDelivr: we can't use it. We don't need it: our runner (bundled onnxruntime-web + transformers.js tokenizer, as in `scripts/eval-watersheep.mts`) runs the ONNX file. The model files are data: download them like MiniLM (settings page, SHA-256 per file in `src/model/files.ts`, Cache API). |
| CSP `'wasm-unsafe-eval'` | Same as today. No change. |
| Offscreen document (Chrome, Edge) | Works the same way, but holds about 600 to 900 MB of memory while open. The 10-minute close is important. |
| Firefox (background page) | Runs, but the same memory stays in the background page, next to the index. Risky. |
| Cache API, 162 MB | Fits the quota on most machines, but the first download is 6.5 times bigger than today. Managed `aiModelUrl` mirrors must host 162 MB per copy. |
| English only | Same as MiniLM. |
| Speed | 0.5 to 0.6 s per decision with 1 thread. Not usable per keystroke. |

## Recommendation

**Not now. Keep MiniLM. Do not replace it, and do not add WaterSheep as an optional model yet.**

- Intents: MiniLM + grammar is better on our sets (47/48 and 15/16 with 0 wrong) than WaterSheep's best wording (41/48 with 4 wrong, or 40/48 with 2 wrong at bar 0.7; holdout 15/16, 0 wrong). WaterSheep is also 6.5 times bigger and 60 to 120 times slower.
- Cards: it understands the intent of most card phrases (15/19 with 0 wrong at bar 0.85), but the grammar is 24/24 today, and the "no card" cases that depend on the index (no single resource, missing fields) still need code. It is weakest on query phrases, where we would want help most.
- Field filling: right when the value is in the text (which the grammar already does), wrong on the paraphrase "bounce".
- The probabilities are calibrated enough to drive the "assume action" confidence setting. That idea does not need WaterSheep: we can calibrate the MiniLM score the same way (a right/wrong table per score band from `npm run eval`).

When to look again: if a later version is published under about 50 MB (for example a distilled or ModernBERT-small head) and runs under about 50 ms, or if we add card phrases that MiniLM + examples gets wrong. Then the test is: one shared choice "which card?" (act / form / query / logs / access / just search) on Tab or after a pause in typing, never per keystroke, with bar 0.85, and our code still checks the resource and fields before a card opens.
