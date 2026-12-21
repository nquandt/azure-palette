# Palette for Azure

A command palette for the [Azure portal](https://portal.azure.com). It downloads all your resources, resource
groups and subscriptions from Azure Resource Graph into a local index. Then it finds any of them in milliseconds,
with fzf-style fuzzy search.

![Palette for Azure: search, Tab actions, a Resource Graph query and a restart](site/media/demo.gif)

**Install:** [Chrome Web Store](https://chromewebstore.google.com/detail/palette-for-azure/ognpobhfkofcebffelcfkljmbefneneb) (Chrome and Edge), [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/palette-for-azure/) (Firefox 140+).

**Docs and live demo:** https://nquandt.github.io/azure-palette/ (the real palette with mock data, in your browser).

Palette for Azure is an independent open-source project. It is not affiliated with, endorsed by, or made by Microsoft.
It has no telemetry. See the [privacy policy](PRIVACY.md). To report a security problem, see [SECURITY.md](SECURITY.md).

The code in this project is written by AI ([Claude Code](https://claude.com/claude-code)), including fixes and new features.

- **Open:** `Ctrl+K` (`⌘K` on macOS) in the Azure portal or the Entra admin center. If a page field uses `Ctrl+K` itself, use `Ctrl+Shift+K` (`⌘⇧K` on macOS, `Alt+Shift+K` in Firefox) or the toolbar button.
- **Search:** type a few letters of the name. Initials work (`fdp` → `front-door-prod`).
- **Act:** `Enter` opens the resource. `Ctrl+Enter` opens it in the other target (new tab or this tab). `Tab` shows the actions (IAM, activity log, tags, locks, resource group, copy ID…).
- **Commands:** type `>` for portal pages, "browse all" for each resource type in the index, refresh, settings, and sign-in.
- **Help:** type `?`.

## Search syntax

| Query            | Meaning                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `orders api`     | Fuzzy match. All words must match.                                                            |
| `orders ca`      | A word can also match the type, group, subscription or location at word starts (`ca` → Container App). |
| `t:containerapp` | Type filter: the friendly label or the ARM type (`t:microsoft.app/containerapps`). Also `type:`. |
| `rg:orders`      | Resource group filter. Also `resourcegroup:`. (`group:` searches Entra groups.)               |
| `s:prod`         | Subscription filter (name or ID). Also `sub:`.                                                |
| `l:westeurope`   | Location filter. Also `loc:`.                                                                 |
| `n:api`          | Name only.                                                                                    |
| `e:prod`         | Environment filter. Also `env:`. See below.                                                   |
| `tag:owner`      | Has the tag. `tag:owner=orders`: the value contains `orders`. Also `tags:`.                    |
| `'exact`         | Exact substring.                                                                              |
| `^start` `end$`  | Starts with, ends with. `^x$` is equal to.                                                    |
| `!test` `!t:disk`| Exclude.                                                                                      |
| `:`              | List all prefixes, with the Entra prefixes that need a permission.                            |

The rule: a short prefix filters the local index of Azure resources, and filters can be combined (`t:keyvault s:prod e:prod`). A word prefix searches Entra ID live, one prefix for each query:

| Query              | Meaning                                                                       |
| ------------------ | ----------------------------------------------------------------------------- |
| `user: jane`       | Users by name or email. Also `users:`.                                        |
| `jane@contoso.com` | Text with `@` searches users by email.                                        |
| `group: sql admins`| Groups by name. Also `groups:`.                                               |
| `app: payments`    | App registrations and enterprise apps. Also `apps:`.                          |
| `sp: id-orders`    | Enterprise apps and managed identities.                                       |
| `entra: payments`  | All Entra kinds. Also `aad:`.                                                 |
| a GUID             | An app (client) ID or an object ID: the matching Entra objects.               |

A word that starts a prefix (`gro`, `rg`, `type`) shows the prefix as a row after the first results. Enter types it. `?` shows all of this in the palette.

**Pages.** A type name or a portal page name also lists the page. `storage accounts` shows **Browse all: Storage account**, `cost` shows **Go to Cost Management**. If no resource name has the text, the page goes first. `>` lists all the portal pages and all the types.

### Access and PIM (read only)

| Where                         | What it shows                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `pim`                         | Your eligible and active Azure resource roles, and links to the PIM pages that activate a role (Azure resources, Entra roles, groups). |
| Tab → **Access here**         | Who has a role on the resource: on the resource, its group, its subscription and the root. Resource Graph `authorizationresources`. With the Entra permissions, names in place of IDs. |
| Tab → **PIM: my roles here**  | Your PIM roles that apply to the resource. Enter opens PIM.                                         |

These need no extra permission: the palette reads the role assignments with Resource Graph, and your PIM roles with ARM (`roleEligibilityScheduleInstances` and `roleAssignmentScheduleInstances`, `asTarget()`). The palette does not activate a role. PIM itself does that, in the portal. PIM needs Microsoft Entra ID P2 or Entra ID Governance in the tenant.

### Subscriptions to index

On the settings page (Resource index), clear **All subscriptions, new ones too** and select the subscriptions to index. In a large tenant, this keeps the index small. A new subscription then does not come into the index until you select it. IT can set the `syncSubscriptions` policy (comma-separated subscription IDs).

Recently opened resources rank higher. With an empty query, the palette shows the resource of the current
page (with its main actions) and your recent resources.

A word also matches data that is not in the name:

- **Environments.** `prod`, `prd`, `production` and `live` are the same environment. So are `dev` and `development`, and `stage`, `stg`, `staging` and `preprod`. The palette finds the environment of a resource from the tags `env`, `environment` or `stage`, then from the name (`orders-api-prd`, `orders-api-p`, `stordersprod01`), the group and the subscription name. A single letter (`-p`, `-d`) counts only at the end of a name or group.
- **Type words.** `database` finds SQL, Cosmos DB, PostgreSQL and MySQL. `secrets` finds key vaults, `k8s` finds AKS, `queue` finds Service Bus. The table is `TYPE_SYNONYMS` in `src/palette/enrich.ts`.
- **Tag values.** `checkout` finds a resource with the tag `team=checkout`, below the name matches. The index keeps 15 tags for each resource (80 characters each), and leaves out the `hidden-` tags of the portal.
- **Aliases.** In the settings (Behavior), **Search aliases** replaces your words before the search: `pmt = payments`. IT can set them with the `aliases` policy.

If nothing matches, the palette shows the closest resources for the words that occur in the index. It also shows two rows:

- **Search all of Azure** opens Resource Graph Explorer with a `name contains` query. Use it for a resource that is not in the index yet.
- **Copy a miss report** copies the text for a GitHub issue. Words from your index become `<name>`. Read the text before you paste it. See [CONTRIBUTING.md](CONTRIBUTING.md).

The palette sends nothing about your searches anywhere. It has no telemetry.

## Choose your setup

The extension needs a token for Azure Resource Graph. Find your case in this table, from the top.

| Your case | Setup | What works | Status |
|---|---|---|---|
| Your company can make one app registration for all users | IT makes the app registration and sets `clientId` and `tenantId` with policy ([Managed setup](#managed-setup-for-it)). | All features | Ready |
| You can make an app registration yourself (many tenants allow it) | [Make an app registration](#3-make-an-app-registration-bring-your-own) and paste the client ID. | All features | Ready |
| No app registration, but you have the Azure CLI and `az login` works | A small helper gets tokens from the Azure CLI for the extension (native messaging). | All features. The helper runs only on your computer. | Planned |
| No app registration and no Azure CLI | Export the resource list from the portal (Resource Graph Explorer, CSV) and import it in the settings. | Search and open. Logs open in the portal. No automatic sync. | Planned |

Do not use a token from the portal page, or the client ID of a Microsoft app. The extension does not do this: such a token gives the extension all portal permissions, and Microsoft can change it at any time.

## Setup

### 1. Install

**Chrome or Edge:** install from the [Chrome Web Store](https://chromewebstore.google.com/detail/palette-for-azure/ognpobhfkofcebffelcfkljmbefneneb),
then go to [step 3](#3-make-an-app-registration-bring-your-own). In Edge, allow extensions from other stores when Edge asks.

**Firefox:** install from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/palette-for-azure/) (Firefox 140+), then go to
[step 3](#3-make-an-app-registration-bring-your-own).

To build from source, do the steps that follow.

#### Build

```sh
git clone https://github.com/nquandt/azure-palette
cd azure-palette
npm install
npm run build          # Chrome and Edge -> dist/   (or: npm run watch)
npm run build:firefox  # Firefox 140+    -> dist-firefox/
npm run build:all      # both
```

### 2. Load the extension

**Chrome or Edge:**
1. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.

**Firefox:** run `npm run start:firefox` (a temporary profile with the add-on), or open `about:debugging` →
**This Firefox** → **Load Temporary Add-on** and select `dist-firefox/manifest.json`. The browser shortcut in
Firefox is `Alt+Shift+K`, because `Ctrl+Shift+K` opens the Web Console. `Ctrl+K` in the portal is the same.

The manifest has the Chrome Web Store's public `key`, so an unpacked build has the same extension ID as the store
version, `ognpobhfkofcebffelcfkljmbefneneb`, and one redirect URI works for both. (The private key is not necessary
for unpacked use. `npm run package` removes the `key` from the store zip.)

### 3. Make an app registration (bring your own)

Palette for Azure signs in with **your** Microsoft Entra ID app registration and calls Azure Resource Graph as you.
It needs no client secret.

1. Microsoft Entra ID → **App registrations** → **New registration**.
2. Redirect URI: platform **Single-page application (SPA)**. Each browser has its own URI. The settings page shows the URI for the current browser. Add one for each browser you use:
   - Chrome (Chrome Web Store or unpacked): `https://ognpobhfkofcebffelcfkljmbefneneb.chromiumapp.org/`
   - Firefox (Firefox Add-ons or unpacked): `https://4eb5b13319fa9ec1712a78f2dadc0693a7ae93fc.extensions.allizom.org/`
   - Edge Add-ons gives the extension another ID, so it needs its own URI.
3. Copy the **Application (client) ID** into the extension settings. Set **Tenant** to the tenant ID if you use a tenant that is not your home tenant, or if you sign in with a personal Microsoft account (the `organizations` endpoint does not accept personal accounts).
4. On first sign-in, consent to `Azure Service Management / user_impersonation`. If your organization blocks user consent, an admin must grant it.

The settings page shows the same steps and an Azure CLI script.

> The platform must be **SPA**. The token request comes from the extension with an `Origin` header, and Entra ID
> accepts that only for SPA redirect URIs. Errors `AADSTS9002326` or `AADSTS9002327` mean the platform is wrong.
> SPA refresh tokens last 24 hours. After that the extension tries a silent sign-in, and asks you to sign in only if that fails.

### 4. Sign in

Open the settings (the toolbar icon on a page that is not the portal, or `>settings` in the palette) and click
**Sign in**. The first index build starts after sign-in. It refreshes every hour by default (settings → Automatic refresh).

### Managed setup (for IT)

An organization can install and configure the extension for all users with browser policy, so users do nothing.
Settings from policy have priority, and the settings page shows them as locked. For all the keys, their types and
their descriptions, see [`src/managed_schema.json`](src/managed_schema.json). The most common keys are `clientId` and `tenant`.

- **Chrome / Edge:** `ExtensionInstallForcelist` installs the extension, and the `3rdparty` → `extensions` →
  `<extension id>` policy sets the values (Group Policy, Intune or a JSON policy file).
- **Firefox:** `policies.json` → `ExtensionSettings` installs it, and `3rdparty` → `Extensions` →
  `azure-palette@azure-palette.dev` sets the values.

Example (Chrome on Windows, registry): `HKLM\Software\Policies\Google\Chrome\3rdparty\extensions\<id>\policy`
with the string values `clientId` and `tenant`.

## How it works

```
background.js (service worker)        content.js (portal top frame)            frame.js (portal iframes)
 ├─ auth.ts   PKCE sign-in,            ├─ Palette UI in a closed shadow root     └─ forwards Ctrl/Cmd+K
 │            token refresh            ├─ loads the index from storage at idle      to the top frame
 ├─ sync.ts   Resource Graph paging    ├─ Searcher: fuzzy search in memory
 │            (1000/page, throttling)  └─ theme from the portal's CSS variables
 └─ index.ts  commands, alarms,
              messages, new tabs
                        │
              chrome.storage.local (unlimitedStorage)
              index:meta + index:<gen>:<n> chunks of 5000 tuples
```

- **Trust boundaries:** tokens are in IndexedDB of the extension origin (`src/shared/secrets.ts`), which content scripts cannot open.
  The background accepts messages only from extension pages and from the top frame of a portal tab. `frame.js` runs only in iframes on
  Microsoft portal hosts (`*.portal.azure.net`, `sandboxes.azure.com`), and from there the background accepts only `palette/toggle`.
  ARM tokens go only to `management.azure.com` paths under `/subscriptions`, `/providers` or `/tenants`.
  A write needs a confirm: a held Enter, or a second Enter within 400 ms of the confirm step, does not confirm.

- **Index:** two Resource Graph queries (`resourcecontainers` for subscriptions and groups, then `resources`).
  Each row is a compact tuple `[id, name, type, rg, subscriptionId, location, kind]`. A sync writes a new
  generation of chunks, switches `index:meta` to it, and then removes the old one.
- **Search:** fzf-style scoring (word-start, camelCase and consecutive bonuses; gap penalties). Three alignments
  per field (greedy, word-start first, substring) and the best one wins. Non-name fields repeat across many items,
  so their scores are cached per search term. When you add characters to the query, only the last matches are searched again.
  A warm full search of 100,000 resources takes about 20–30 ms on a laptop.
- **Navigation:** the portal is a single-page app, so the same-tab open sets `location.href` with no page reload.
  Resource links use the portal's own form, `#@<tenant domain>/resource<id>/overview`. The domain comes from the
  current portal URL, or from the ARM `/tenants` API during sync. The portal rewrites some URLs after it loads them
  (for example `#browse/...`) with a second `pushState`. `history.js` runs in the page's MAIN world and changes the
  first `pushState` after a palette navigation to `replaceState`, so **Back** works with one click. A user click or
  key press turns this off. New tabs come from the background (`chrome.tabs.create`).
- **Theme:** "Match the portal" reads `fxs-mode-dark` / `fxs-mode-light` from `<body>` and the portal's CSS
  variables (`--colorTextPrimary`, `--colorTextBrand`…). There are also System, Light and Dark.

## Development

```sh
npm test           # search engine unit tests (node --test)
npm run typecheck
npm run harness    # palette with mock data at http://localhost:5178 (no extension, no Azure)
npm run icons      # regenerate src/static/icons
npm run site:serve # docs site with the live demo at http://localhost:5179 (site/ -> site-dist/)
npm run demo:record   # record the demo clips, demo.mp4 and demo.gif into site/media/ (needs Chrome and ffmpeg)
npm run eval:tenants  # search and cards in generated tenants of each naming style (docs/tenants.md)
node scripts/gen-arm-catalog.mts <azure-rest-api-specs folder>  # refresh test/fixtures/arm-spec.json (docs/arm-catalog.md)
```

Add `?tenant=legacy&seed=3` (or `caf`, `reverse`, `team`, `camel`, `random`, `mixed`, `estate`) to the harness URL to use a generated tenant in place of the Contoso data.

After a rebuild, click the reload button of the extension in `chrome://extensions`, then reload the portal tab.

## Intents and optional features

Type what you want: a verb and some words for the resource, in any order. This needs no AI.

| You type | The palette shows |
|---|---|
| `logs payments api` | The newest log lines of the best matches |
| `errors orders prod 24h` | The top errors. Times: `30m`, `1h`, `24h`, `7d`, `today`, `last week` |
| `iam kv-orders`, `who has access to orders prod` | Access control (IAM) |
| `activity rg-orders`, `tags …`, `locks …`, `copy id …`, `open …` | The same resource actions as Tab |

Each feature shows only when it can work. Otherwise it uses a smaller form:

- **Entra ID lookups.** Paste an app (client) ID or an object ID: the palette shows the app registration, enterprise app, managed identity, user or group, and Tab shows its facts (secret end dates, owners, redirect URIs), its pages, and its Azure role assignments. `app: payments`, `sp:`, `user: jane` and `entra: sql admins` search by name. On the settings page (Account), select the Microsoft Graph permissions before you click **Sign in**: `User.ReadBasic.All` (a user can consent), `Application.Read.All` and `GroupMember.Read.All` (an admin must grant them; the settings page gives the admin consent link). Without them, a pasted ID still gives links to the portal pages, and the role assignments come from Resource Graph. The palette also works on `entra.microsoft.com`. Secret values are never read.
- **Log results.** In the settings (Features), click **Turn on**. The browser asks to allow `api.loganalytics.azure.com`, and Entra ID asks for consent to Log Analytics `Data.Read`. Then the palette runs the query and shows the rows. Without this access, the same row opens the portal Logs blade with the query and the time span.
- **Container apps.** Their console logs are in the workspace of the environment, so the extension finds that workspace with ARM and filters on the app name.
- **Text understanding (off by default).** In the settings (Features), set **Text understanding**:
  - **Small local model.** Click **Download the model** (24 MB, one time). Then free text such as `why is checkout crashing in prod` shows the action in the section **Suggested by meaning** while you type. Works in Chrome, Edge and Firefox. See below.
  - **Browser built-in model.** Chrome and Edge with the Prompt API (`LanguageModel`, about 2 GB). The palette shows the row **Interpret with on-device AI**, and the model rewrites the text into the grammar above.

  In both, the text does not leave the computer, and the normal code runs the result.

### Cards and actions: Tab or assume

Settings → **Cards (restart, create, query)**:

- **Assume** (default): when one card clearly fits your words, it opens under the input while you type. Enter opens it, ↓ goes to the results, Esc hides it.
- **Press Tab**: no card opens while you type. The footer shows `tab action card` (or create, query) when a card fits. Tab opens it.

**Offer a card when the palette is** sets how sure the palette must be:

| Value | Effect |
|---|---|
| Sure (default) | The bar of the card owner, and the card must be clearly ahead of the other cards. `restart orders` (6 apps) gives no card. |
| Fairly sure | A lower bar and a smaller margin. |
| Guessing | The lowest bar. `restart orders` opens the card for the first app and lists the others. Plain searches still give no card. |

A card never writes while it is a preview.

### Actions: Tab or assume

Settings → **Actions for a resource**:

- **Press Tab** (default): pick a result, then press Tab to see its actions.
- **Assume**: when the best result is clear, its actions show under it while you type. Tab still works.

**Assume when the match is** sets how clear the best result must be:

| Value | The actions show when |
|---|---|
| Certain (default) | there is one result, or one result alone has all your words in its name (`orders api prod` → `ca-orders-api-prod`) |
| Likely | the score of the best result is well above the second one |
| Any | always, for the first result |

The assumed rows include Restart, Start and Stop when the resource type has them. These rows open a confirm card. They never write without the confirm.

### Cards: act, create, query

Some text opens a card in the palette. The card shows what will happen before anything changes.

| You type | The card |
|---|---|
| `restart orders api prod`, `stop app orders web prod`, `start vm-…` | **Act.** The resource, what the action does, the ARM operation, and your access (from the permissions API). Enter runs it. |
| `new storage account in orders prod westeurope`, `create a key vault for payments prod` | **Create.** Name, group, region and SKU guessed from the group's resources, the group's tags, and Copy az / Copy Bicep. |
| `vms without owner tag in prod`, `how many storage accounts`, `unattached disks` | **Query.** Filter chips, the KQL, the Resource Graph results, and Open in Resource Graph Explorer. |
| `orders web prod url`, `min tls version front door`, `kubernetes version aks prod` | **Facts.** The live value, read with Resource Graph (child resources too, for example the Front Door custom domains), with Copy. More than one match: the value of each one. Secrets are never shown. |
| `available ips in wms subnet` | **Facts.** Each matching subnet: prefix, used and free addresses. |
| `requests per minute in the last hour for orders api`, `cpu orders web 24h` | **Facts.** The Azure Monitor metric: a chart, latest, average, max and total. |
| `errors payments api prod` (with log access) | **Logs.** The count, the trend from the hour before, a chart, the top messages, and links to resources they name. |

**Live cards.** When the palette is sure which card you want, the card opens under the input while you type, after a short pause. Enter opens the card, ↓ goes to the results, and Esc hides the card. When the palette is not sure, no card opens, and you see only the normal results. Each card sets its own bar (`previewAt`); see `src/palette/surfaces/route.ts`. A live card reads from Azure but never writes.

**When a call fails.** The card shows the ARM error code and message, a hint (for example "a lock blocks it" or "you need a role"), the inner details, and the request and correlation IDs. Copy error report puts all of it in the clipboard as plain text. Open the resource goes to the blade where you can do it by hand.

**Writes need a confirm.** Act, Create and "Add tag to all" change Azure only after you press the button (or Enter) on the confirm step. Nothing is retried. Azure still checks your role.

**Add a card.** Add a file in `src/palette/surfaces/` (see `types.ts`). Add phrases for it, and phrases that it must not take, to `test/fixtures/cards.json`. `npm test` fails if a card takes the phrases of another card.

### The small local model

The model is [Xenova/all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) (quantized ONNX), an embedding model. It does not write text, so it cannot invent a resource name:

1. The words that occur in the index (names and their parts, groups, types, locations) find the resource.
2. The model compares the other words with example sentences for each action (`VERB_EXAMPLES` in `src/palette/semantic.ts`).
3. If the best action has a score of 0.45 or more, and it is clearly better than the second one, the palette shows it.
4. If the score is 0.6 or more (and 0.05 better than the second one), the suggestion is first, and Enter runs it. Otherwise the resources are first, and the suggestion is below them.

Results on the sample sentences:

| Set | Grammar only | Grammar + model | Wrong actions |
|---|---|---|---|
| `test/fixtures/intents.json` | 17 / 48 | 47 / 48 | 0 |
| `test/fixtures/intents-holdout.json` | 1 / 16 | 15 / 16 | 0 |

To measure a change, run `node scripts/fetch-model.mts .model`, then `npm run eval`. CI fails on a wrong action. See [CONTRIBUTING.md](CONTRIBUTING.md).

How it runs:

- ONNX Runtime Web (WASM, about 11 MB) is in the package: an MV3 extension cannot load code from the network. The extension pages need `'wasm-unsafe-eval'` in the content security policy.
- Chrome and Edge run the model in an offscreen document (a service worker cannot load ONNX Runtime). The document closes after 10 minutes without use. Firefox runs it in the background page.
- The model loads in about 0.6 s. One request takes about 5 to 10 ms. WebGPU was slower for this small model, and it gave wrong scores on some adapters, so the extension uses WASM only.
- The model files are data, not code. The settings page downloads them, checks the SHA-256 of each file against the values in `src/model/files.ts`, and keeps them in the Cache API. A file with a wrong hash is not kept.

### Turn it on for a team

Set these managed settings (policy):

| Key | Value |
|---|---|
| `ai` | `local` |
| `aiModelUrl` | Optional. A folder URL with a copy of the model files, for example in your own blob storage. Empty: Hugging Face, at the pinned commit. |

A copy must contain the same files at the same paths (`config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/model_quantized.onnx`), and its server must allow CORS. Each user still clicks **Download the model** one time. The files must be identical, because the extension checks the built-in hashes.

## Next steps

- Resource-type actions on the current page (Container Apps revisions and logs, SQL query editor, and more).
- More than one tenant in one index.
- Safari: Safari has no `identity` API. Sign-in must use a normal tab and an `https://` redirect page.
- A Web Worker or WASM for the search, if indexes get much larger than 100,000 items.

## Publishing (maintainers)

Releases come from tags. `npm version patch` (or `minor`, `major`) sets the version in `package.json`, `src/manifest.json` and `src/shared/version.ts`, commits, and tags `vX.Y.Z`. Then run `git push --follow-tags`. The Release workflow has two jobs. The `build` job (read-only token, no secrets) tests the code and runs `npm run package`. The `publish` job runs no npm code: it attaches `azure-palette-<version>-chrome.zip` to a GitHub release, then uploads the zip to the Chrome Web Store and submits it for review (Chrome Web Store API v2).

One-time setup:

1. Upload the first version by hand in the developer dashboard (the API cannot create an item). Fill in the store listing and the privacy tab. Privacy policy URL: https://github.com/nquandt/azure-palette/blob/main/PRIVACY.md
2. Open **Package** → **View public key**. Put that key (one line, no BEGIN/END lines) in `"key"` in `src/manifest.json`. Local builds then get the store's extension ID, so one redirect URI works for both. Add `https://<store extension id>.chromiumapp.org/` as an SPA redirect URI to each app registration.
3. In Google Cloud: enable the Chrome Web Store API, make an OAuth client (Web application, redirect URI `https://developers.google.com/oauthplayground`), and get a refresh token for the scope `https://www.googleapis.com/auth/chromewebstore` in the OAuth Playground. Set the OAuth consent screen to **In production**: in **Testing**, refresh tokens expire after 7 days.
4. In GitHub, environment `chrome-web-store`: secrets `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`; variables `CWS_PUBLISHER_ID` (dashboard → Publisher → Settings) and `CWS_EXTENSION_ID`.
5. Protect the release: on the environment, add yourself as a required reviewer and allow deployments only from tags `v*`. Add a tag ruleset so that only you can create `v*` tags.

Without the secrets, the workflow makes the GitHub release only.

### Firefox Add-ons

The release also attaches `azure-palette-<version>-firefox.zip` (`npm run package:firefox`); CI keeps the same
files as the `azure-palette-firefox-<sha>` artifact. Upload it by hand at https://addons.mozilla.org/developers/.
The add-on ID is fixed in `build.mjs` (`azure-palette@azure-palette.dev`), so the redirect URI does not change.

The bundles are minified, so Firefox Add-ons asks for the source code. Upload the GitHub source zip of the
release tag (`https://github.com/nquandt/azure-palette/archive/refs/tags/vX.Y.Z.zip`) and give the reviewers
these build steps:

```sh
# Node.js 24 or later, npm 11 or later, on Linux, macOS or Windows
npm ci
npm run package:firefox   # -> release/azure-palette-<version>-firefox.zip (the same files as dist-firefox/)
```

Notes for the reviewers:

- `model.js` bundles Transformers.js and ONNX Runtime Web from npm (`package-lock.json`). Its only `import()`
  loads `ort/ort-wasm-simd-threaded.mjs` from the package. The build removes the CDN URL of ONNX Runtime and
  fails if one is still there. The model files (data, not code) come from huggingface.co, pinned to a commit
  and checked with SHA-256 (`src/model/files.ts`), only after the user turns on the local model.
- The extension has no telemetry. It sends data only to Microsoft endpoints (see [PRIVACY.md](PRIVACY.md)).

## Thanks

Inspired by Dan, a coworker, and the small desktop app that he built to search his Azure resources.

## License

MIT. See [LICENSE](LICENSE).
