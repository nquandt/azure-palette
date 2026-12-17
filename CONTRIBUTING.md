# Contributing

The palette has no telemetry. It learns new phrases only from issues.

**This repository does not accept pull requests.** Open an issue instead: a missed phrase, a bug, or an idea. The maintainer makes the change. The steps below are for the maintainer, and for forks.

## Add a phrase

1. Open a "Missed phrase" issue, or take an issue that has the `phrase` label.
2. Add the phrase to `test/fixtures/intents.json` as `["phrase", "verb"]`. Use plain resource words (`payments api prod`), not names from a real tenant.
3. If the grammar can read the phrase (a verb word at the start), add the word to `src/palette/intent.ts`. This works with no model.
4. Otherwise, add a short, general example to `VERB_EXAMPLES` in `src/palette/semantic.ts`. Do not copy the fixture sentence: the example must teach the meaning, not the test.
5. Run the eval:

   ```sh
   node scripts/fetch-model.mts .model
   npm run eval
   npm run eval -- test/fixtures/intents-holdout.json
   ```

6. Raise the `--min` values in `.github/workflows/ci.yml` if the count goes up.

CI fails if any sentence gives a wrong action. A wrong action is worse than no suggestion: the user sees a normal search when the palette is not sure.

Do not add sentences to `test/fixtures/intents-holdout.json` after you tune with them. That file tells us if the examples work on phrases that nobody tuned for.

## Add an action (a new verb)

An action needs three parts:

1. A command that opens a portal page for a resource (`src/palette/commands.ts`). Check the portal route by hand.
2. A verb in `Verb` (`src/palette/intent.ts`) with its words, and in `SemanticVerb` with examples (`src/palette/semantic.ts`).
3. Fixture sentences for the verb, and a unit test for the grammar.

Keep each action behind the feature checks in `getCapabilities` if it needs a permission.

## Checks

```sh
npm run typecheck
npm test
npm run build:all
npm run lint:firefox
```
