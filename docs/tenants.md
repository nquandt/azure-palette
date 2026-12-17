# Generated tenants

Our own tenant has good names. Many tenants do not. `test/fixtures/tenant-gen.ts` makes fake tenants with a seed, so we can measure the palette on tenants that look different from ours.

## Naming styles

| Style | Example key vault | Notes |
|---|---|---|
| `caf` | `kv-payments-prod-eus-01` | Cloud Adoption Framework order: type, workload, env, region. |
| `reverse` | `payments-prod-kv` | Workload first, type last. |
| `team` | `fin-payments-kv-p` | Team prefix and one-letter env. |
| `camel` | `paymentsProdVault` | camelCase, no separators. |
| `legacy` | `KV-PAY-04`, `PAYKEYVAULTDEVELOPMENT` | Short codes, upper case, env often only in the resource group. |
| `random` | `vault7f3a21`, `stuff2` | Portal defaults and random names. Tags are the only help. |
| `mixed` | all of the above | One tenant with all styles, as after mergers. |

The generator also changes the env words (`prod`, `prd`, `p`, `production`, `live`, `uat`, `stg`, `dv`), the subscription layout (one per env, one per team, or one for all), the tags (a part of the resources only) and adds noise resources.

## What the eval asks

For each resource, the eval asks what a user types, without the real name:

- **find**: `payments vault prod`. Is the resource first (hit@1) or in the top 5 (hit@5)?
- **act**: `restart payments postgres prod`. Does the Act card open for the right resource, open no card, or open for a WRONG resource?

A WRONG card is the worst result, because the user can confirm a restart on the wrong server. The rule: the card opens only when exactly one result fits all words. Each other result must be ruled out for certain (another known env, or another type). If not, no card opens and the user picks from the list.

## Results

`npm run eval:tenants -- 10 30` (10 seeds, 30 workloads, about 2,100 questions per style):

| Tenant | hit@1 | hit@5 | card right | no card | card WRONG |
|---|---|---|---|---|---|
| caf | 98% | 100% | 98–100% | 0–2% | 0% |
| reverse | 98% | 100% | 96–97% | 3–4% | 0% |
| team | 94% | 100% | 94% | 6% | 0% |
| camel | 93% | 100% | 92–94% | 6–8% | 0% |
| legacy, untagged | 91% | 100% | 1% | 99% | 0% |
| legacy, tagged | 93% | 100% | 68% | 32% | 0% |
| random, untagged | 57% | 81% | 9% | 91% | 0% |
| random, tagged | 84% | 96% | 48% | 52% | 0% |

Before this work, hit@5 was 64% (reverse), 40% (legacy) and 26% (random), and some cards opened for a wrong resource. The changes:

- camelCase and one-letter env words in names.
- An env word does not remove a resource with no known env. It only ranks it lower.
- Function apps and Logic Apps (Standard) are not "web apps".
- The card needs a certain exclusion of all other results.

Search in a mixed tenant of about 38,000 resources: median 26 ms, p95 33 ms (Node, one core).

`test/tenants.test.ts` keeps floors in CI: no WRONG card in any style, hit@5 floors for each style, and card floors for the styles with a name pattern.

## Limits

- The questions come from our own idea of how users type. Miss reports from users are better data.
- The generator has no workload codes that differ from the workload name (`PAY` for payments is easy, `FN7` for payments is not).
