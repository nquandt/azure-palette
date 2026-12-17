# Scenarios: what people do in the Azure portal, and the next cards

Status: exploration, December 2026. Nothing here is built yet. It plans the next cards (intent surfaces) after Act, Create, Query and Logs.

Note: the Ask card (a team model with read-only tools) was removed before the first release (commit 808fafa). The rows below that name Ask are kept as history; they are not plans.

## What exists today (the baseline)

| Piece | What it covers | Where |
|---|---|---|
| Intent grammar | `logs`, `errors`, `iam`, `activity`, `tags`, `locks`, `open`, `copy id` + resource words + time | `src/palette/intent.ts` |
| Resource actions (Tab) | Open, new tab, IAM, activity log, tags, locks, open RG / subscription, search in RG / type, copy ID / name / link. All are links or copies. | `src/palette/commands.ts` |
| Act card | restart / start / stop / enable / disable for Container Apps, App Service, VMs (stop = deallocate), AKS, Logic Apps. Shows the ARM call and your permission. | `surfaces/act.ts`, `act/catalog.ts` |
| Create card | Storage account, Key Vault, resource group. Guesses name, region, SKU, tags. Copy az / Bicep. | `surfaces/form.ts`, `form/catalog.ts` |
| Query card | Resource Graph: type, env, tags (missing / set / equal), location, RG, name, unattached, power state, count by. "Add tag to all" (PATCH). | `surfaces/query.ts`, `query/grammar.ts` |
| Logs card | Count, trend, chart, top messages from Log Analytics (needs the optional `Data.Read` consent). | `surfaces/logs.ts` |
| Local model | Maps free text to the intent verbs (`VERB_EXAMPLES`). | `src/palette/semantic.ts` |

Permissions today: ARM `user_impersonation` (management.azure.com), optional Log Analytics `Data.Read`, and optional Microsoft Graph read scopes for Entra lookups. Azure RBAC still decides what each user can read or change.

Legend used below:

- **Risk**: R = read only. W = reversible write (can be undone in one step). D = destructive or hard to undo (data loss, downtime, broken clients).
- **New perm**: "no" means the ARM token is enough. Otherwise the scope or host that would need a new consent.
- **Value**: how often (D daily, W weekly, M monthly) × time saved versus portal clicks (H more than 1 minute or 5+ blades, M 20–60 s, L under 20 s).
- **Card**: an existing card (Act, Create, Query, Logs, Ask, Tab action) or a NEW one (proposed id in `code`).

---

## 1. Find and navigate

Search is the most used part of the portal: Microsoft says almost half of portal users use the global search bar ([Azure blog on portal search](https://azure.microsoft.com/en-us/blog/wp-json/wp/v2/posts/1331)), and reviews complain about slow blade switching on large subscriptions ([G2 reviews](https://g2.com/products/azure-portal/reviews), [Atomic Object design notes](https://spin.atomicobject.com/design-lessons-azure-portal/)). The palette already does this well; the gaps are "go to a sub-page" and "what is this".

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Jump to a blade of a resource | `orders api config`, `kv orders secrets`, `vm-01 networking` | Land on the sub-page, not Overview | Tab action (more blade words) | Portal deep link, no call | R | no | D × M |
| What is this resource | `what is ca-orders-worker`, `info orders api prod` | Type, SKU, state, region, endpoint, identity, created by / when, tags | NEW `facts` | ARM GET `{id}` (incl. `systemData.createdBy`) | R | no | D × M |
| Who owns this | `owner of kv-orders`, `who created orders api` | Owner tag, creator, last changer | NEW `facts` (+ Ask) | ARM GET `systemData`; Resource Graph `resourcechanges` with `changedBy` ([Change Actor](https://learn.microsoft.com/azure/governance/resource-graph/how-to/get-resource-changes)) | R | no | W × H |
| Where is it used | `what uses kv-orders`, `apps using sql-orders` | Resources that point at it (identity, refs, links) | Query (new "references" filter) | Resource Graph text match on IDs / hostnames | R | no | W × H |
| Portal pages | `cost management`, `advisor`, `service health`, `pim` | Open the hub | Portal command (add pages) | Deep link | R | no | D × L |

## 2. Operate

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Restart / start / stop | `restart orders api prod` | Done | Act (exists) | ARM POST | W | no | D × M |
| Swap slots | `swap orders api staging to prod`, `swap slots orders web` | See slot differences, then swap | NEW `swap` (Act-like with a diff step) | ARM POST `sites/{n}/slots/{s}/listSlotDifferences` (read), POST `.../slots/{s}/slotsswap` ([swap slot](https://learn.microsoft.com/en-us/rest/api/appservice/webapps/swapslotslot), [slot diffs](https://learn.microsoft.com/en-us/rest/api/appservice/web-apps/list-slot-differences-slot), [staging slots](https://learn.microsoft.com/azure/app-service/deploy-staging-slots)) | W (swap back) | no | W × H |
| Scale out / in | `scale orders api to 3`, `orders worker min replicas 2`, `vmss web 5 instances` | Current count, new count, cost hint | NEW `scale` (number input) | ARM PATCH container app `template.scale` ([scale rules](https://learn.microsoft.com/azure/container-apps/scale-app)), PATCH `serverfarms` `sku.capacity`, PATCH VMSS `sku.capacity`, PUT AKS `agentPools/{p}` count | W | no | W × M |
| Scale up (SKU) | `orders plan to P1v3`, `upgrade sql orders to S3` | Tier choice with price | `scale` | ARM PATCH `sku` | W (can cause restart) | no | M × M |
| Restart one revision / replica | `restart revision orders--v12` | Pick revision | Act (exists for active revision) | ARM POST | W | no | W × L |
| Run a Logic App / Function now | `run orders-nightly now`, `trigger logic sync-crm` | Start a run, see status | Act (new verb `run`) | ARM POST `workflows/{n}/triggers/{t}/run` | W (side effects) | no | W × M |
| Rotate a storage key | `rotate key1 storage orders` | Regenerate | Do not build; deep link to Access keys | ARM POST `regenerateKey` | D (breaks clients) | no | M × L |

## 3. Diagnose

This is where on-call time goes. Typical questions on Microsoft Q&A are "403 from Key Vault", "app returns 500 after deploy", "managed identity cannot reach X" ([example 1](https://learn.microsoft.com/en-us/answers/questions/171637/keyvault-access-403-forbidden-access-is-denied), [example 2](https://learn.microsoft.com/en-us/answers/questions/5812746/unable-to-access-keyvault-using-user-managed-ident), [example 3](https://learn.microsoft.com/en-us/answers/questions/1254022/getting-403-forbidden-access-is-denied-you-do-not)).

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Errors / logs | `errors orders api prod 24h` | Top errors, trend | Logs (exists) | Log Analytics query | R | LA Data.Read (optional, exists) | D × H |
| Metrics now | `cpu orders api`, `requests payments prod 1h`, `5xx orders web`, `memory vm-01` | A small chart + current value | NEW `metrics` (reuse the Logs chart) | ARM GET `{id}/providers/Microsoft.Insights/metrics?metricnames=...&timespan=...` ([Metrics - List](https://learn.microsoft.com/rest/api/monitor/metrics/list)) | R | no | D × H |
| Is it healthy | `health orders api`, `is sql-orders up`, `is azure down westeurope` | Resource Health state + active Service Health events in its region | NEW `health` | ARM GET `{id}/providers/Microsoft.ResourceHealth/availabilityStatuses/current` ([API](https://learn.microsoft.com/rest/api/resourcehealth/2022-10-01/availability-statuses/get-by-resource)); Resource Graph `healthresources`, `servicehealthresources` ([samples](https://learn.microsoft.com/azure/service-health/resource-graph-health-samples)) | R | no | D × H |
| Fired alerts | `alerts prod`, `what is firing`, `sev1 alerts today` | Open alerts with resource, severity, time | Query (new table) or NEW `alerts` | Resource Graph `alertsmanagementresources` ([samples](https://learn.microsoft.com/azure/azure-monitor/alerts/resource-graph-samples)); ARM `Microsoft.AlertsManagement/alerts` | R | no | D × M |
| Failed deployments | `failed deployments orders prod`, `why did deploy fail rg-orders` | Last failed deployment, failing operation, error code and message | NEW `deployments` | ARM GET `resourceGroups/{rg}/providers/Microsoft.Resources/deployments?$filter=provisioningState eq 'Failed'` + `.../deployments/{d}/operations` ([find error codes](https://learn.microsoft.com/azure/azure-resource-manager/troubleshooting/find-error-code)) | R | no | W × H |
| What changed | `what changed orders api today`, `changes rg-orders 24h` | Property-level diff, who, which client | NEW `changes` (or extend activity) | Resource Graph `resourcechanges` (`changedBy`, `clientType`, `propertyChanges`) ([how-to](https://learn.microsoft.com/azure/governance/resource-graph/how-to/get-resource-changes), [Change Actor GA](https://techcommunity.microsoft.com/blog/azuregovernanceandmanagementblog/announcing-the-general-availability-of-change-actor/4171801)) | R | no | D × H |
| Why is it down (free text) | `why is checkout crashing in prod` | A short answer | Ask (exists) + health/changes/metrics as tools | As above | R | Ask endpoint | W × H |
| Container app revision status | `revisions orders api`, `is the new revision healthy` | Revisions, traffic split, replica count, provisioning state | NEW `revisions` (or `facts` section) | ARM GET `containerApps/{n}/revisions` | R | no | W × M |

## 4. Access

RBAC troubleshooting is a top Microsoft Learn topic ([Troubleshoot Azure RBAC](https://learn.microsoft.com/azure/role-based-access-control/troubleshooting)). Users want names, not principal IDs.

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Who has access | `who has access to kv-orders`, `owners of rg-orders prod` | List of principals + role + inherited from | NEW `access` (today: IAM blade link) | ARM GET `{scope}/providers/Microsoft.Authorization/roleAssignments?$filter=atScope()`; names need Graph | R | **Graph** `User.ReadBasic.All` / `Directory.Read.All` for names (else show IDs + `principalType`) | D × M |
| What can I do here | `my access orders prod`, `can i deploy to rg-orders` | Your roles and effective actions | `access` | ARM GET `{scope}/providers/Microsoft.Authorization/permissions` (Act already uses it) | R | no | W × M |
| Activate PIM role | `pim contributor orders prod`, `activate owner rg-orders 2h` | Eligible roles, pick one, reason, duration, activate | NEW `pim` (form) | ARM GET `roleEligibilityScheduleInstances?$filter=asTarget()`; PUT `{scope}/providers/Microsoft.Authorization/roleAssignmentScheduleRequests/{guid}` with `requestType: SelfActivate` ([activate](https://learn.microsoft.com/entra/id-governance/privileged-identity-management/pim-resource-roles-activate-your-roles), [REST sample](https://learn.microsoft.com/rest/api/authorization/privileged-role-eligibility-rest-sample)) | W (time-boxed) | no (Azure resource roles are ARM). Entra roles would need Graph. | D × H |
| Grant a role | `give sam reader on kv-orders`, `grant ci-identity acrpull` | Role + principal + scope, confirm | NEW `grant` (form) | ARM PUT `roleAssignments/{guid}`; principal lookup needs Graph | W | **Graph** for user / group lookup (managed identities can be found with ARM) | W × M |
| Why denied | `why can't sam deploy to orders prod` | Missing action, deny assignments, PIM | Ask (exists) | As today | R | Ask endpoint | W × H |
| Key Vault data access model | `kv-orders rbac or access policy` | Which model, who can read secrets | `facts` + `access` | ARM GET vault (`enableRbacAuthorization`, `accessPolicies`) | R | no | W × M |

## 5. Change config

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| See app settings / env vars | `settings orders api prod`, `env vars orders worker` | Names, slot-sticky flag, KV references; values masked | NEW `config` | ARM POST `sites/{n}/config/appsettings/list` (a read via POST; returns values) ([configure app](https://learn.microsoft.com/azure/app-service/configure-common)); container app GET `template.containers[].env` | R (sensitive) | no | D × M |
| Change one setting | `set FEATURE_X=true on orders api`, `orders worker env LOG_LEVEL=debug` | One key, old → new, warns it restarts | `config` (edit step) | App Service: PUT `config/appsettings` replaces the whole list, so read-modify-write. Container app: PATCH creates a new revision | W (restart) | no | W × M |
| Add my IP to a firewall | `allow my ip sql-orders`, `open storage orders to my ip` | Rule added, with expiry hint | NEW `firewall` | ARM PUT `sql/servers/{s}/firewallRules/{r}`; PATCH storage `networkAcls.ipRules` ([storage network rules](https://learn.microsoft.com/azure/storage/common/storage-network-security)); PATCH vault `networkAcls` | W (but opens access) | no. The extension does not know the client IP: the user must type or confirm it, no IP echo service. | W × H |
| Tags | `tag orders api owner=payments`, `vms without owner tag in prod` | Add / fix tags | Query "Add tag to all" (exists); single resource in `facts` | ARM PATCH `tags/default` | W | no | W × M |
| Locks | `lock rg-orders prod`, `remove lock kv-orders` | Add a CanNotDelete lock | Tab action (exists); NEW lock add is a small Act | ARM PUT / DELETE `Microsoft.Authorization/locks` | W (remove lock is risky) | no | M × L |
| Diagnostic settings missing | `which apps have no diagnostic settings` | List | Query (join) | Resource Graph cannot see diagnostic settings well; ARM GET per resource `providers/Microsoft.Insights/diagnosticSettings` | R | no | M × H |

## 6. Cost

FinOps users live in Cost analysis and Advisor ([cost analysis quickstart](https://learn.microsoft.com/azure/cost-management-billing/costs/quick-acm-cost-analysis), [Advisor cost recommendations](https://learn.microsoft.com/azure/advisor/advisor-cost-recommendations), [Cost Optimization workbook](https://learn.microsoft.com/azure/advisor/advisor-cost-optimization-workbook)).

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Cost of this RG / resource | `cost rg-orders prod`, `how much does orders api cost`, `spend payments this month` | Month to date, last month, forecast, top 5 meters | NEW `cost` | ARM POST `{scope}/providers/Microsoft.CostManagement/query` (a read via POST) ([Query - Usage](https://learn.microsoft.com/rest/api/cost-management/query/usage)) | R | no, but user needs Cost Management Reader; not all offers (some CSP / sponsorship) expose it; the API is rate limited | W × H |
| What costs most | `top costs prod`, `most expensive resources`, `cost by rg` | Ranked list, grouped by RG / service / resource | `cost` | Same, `grouping` by `ResourceGroupName` / `ResourceId` / `ServiceName` | R | as above | W × H |
| Budget status | `budget orders`, `are we over budget` | Budget, spent, forecast | `cost` | ARM GET `{scope}/providers/Microsoft.Consumption/budgets` ([Budgets](https://learn.microsoft.com/rest/api/consumption/budgets)) | R | no | M × M |
| Savings tips | `advisor cost prod`, `how to save on vms` | Advisor cost recommendations with saving | `security`-like list card (`advice`) | Resource Graph `advisorresources` where category = Cost | R | no | M × H |
| Cost anomaly | `why did cost jump yesterday` | Day-by-day by service | `cost` (+ Ask) | Cost query with daily granularity | R | as above | M × H |

## 7. Security

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Defender recommendations | `security recommendations prod`, `unhealthy kv-orders`, `defender orders api` | Unhealthy assessments, severity, fix link | NEW `advice` (list of findings) | Resource Graph `securityresources` type `microsoft.security/assessments` ([samples](https://learn.microsoft.com/azure/defender-for-cloud/resource-graph-samples)) | R | no | W × H |
| Public endpoints | `public storage accounts`, `what is exposed to internet prod`, `sql with public access` | Resources with public network access on | Query (new filter `public`) | Resource Graph `properties.publicNetworkAccess`, `allowBlobPublicAccess`, public IPs ([starter samples](https://learn.microsoft.com/azure/governance/resource-graph/samples/starter)) | R | no | W × H |
| Secrets / certs / keys expiring | `secrets expiring kv-orders`, `certs expiring 30d`, `what expires this month` | Name, expiry date, days left, no values | NEW `expiry` | Key Vault: ARM GET `vaults/{v}/secrets` returns attributes (`exp`) without values, but Microsoft marks it "for ARM deployments" ([Secrets - List](https://learn.microsoft.com/rest/api/keyvault/keyvault/secrets/list)); data plane needs vault scope. App Service certs: Resource Graph `microsoft.web/certificates` `expirationDate`. App registration secrets: Graph `passwordCredentials` | R | KV data plane (`vault.azure.net`) if ARM list is not enough; **Graph** `Application.Read.All` for app secrets | M × H |
| Managed identity of an app | `identity of orders api`, `what can orders api access` | Principal ID + its role assignments | `access` | ARM GET resource `identity`; role assignments `$filter=principalId eq '...'` | R | no | W × M |
| NSG open ports | `nsg allowing 3389 from internet`, `open ssh prod` | Rules with source Any / Internet | Query (new filter) | Resource Graph over `securityRules` ([networking samples](https://learn.microsoft.com/azure/networking/fundamentals/resource-graph-samples)) | R | no | M × H |

## 8. Data

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Key Vault secret value | `get secret db-password kv-orders` | The value | **Do not build.** Open the secret blade. | KV data plane | R (very sensitive) | KV data plane | — |
| Browse storage | `containers storage orders`, `blobs in orders/uploads` | Container list; blob list | Container list: `facts` section. Blobs: deep link to Storage browser | ARM GET `storageAccounts/{n}/blobServices/default/containers` (control plane). Blob list needs `storage.azure.com` | R | Storage data plane for blobs | W × M |
| Query a SQL db | `select top 10 from orders`, `query sql orders prod` | Rows | **Do not build.** Deep link to the Query editor blade | SQL token `database.windows.net` + firewall | R/W | SQL scope + network | — |
| Connection string | `connection string sql orders`, `cosmos orders endpoint` | Host / endpoint, never keys | `facts` (endpoint only) | ARM GET (hostnames, `documentEndpoint`) | R | no | W × M |
| Queue depth | `messages in orders queue`, `dead letters sb-orders` | Active / dead-letter counts | `metrics` or `facts` | ARM GET `namespaces/{n}/queues/{q}` (`countDetails`) | R | no | W × M |
| DB size / DTU | `size of sql-orders`, `dtu orders db` | Used / max, top metric | `metrics` | ARM metrics | R | no | W × M |

## 9. Create and clone

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Create common resources | `new storage account in orders prod` | Prefilled form | Create (exists: storage, KV, RG) | ARM PUT | W | no | W × H |
| More kinds | `new container app orders-worker2`, `new app insights for orders`, `new managed identity ci-orders`, `new service bus queue orders-retry` | Same form | Create (add kinds) | ARM PUT | W | no | W × H |
| Clone like another | `new app like orders api in dev`, `copy kv-orders to staging` | Form prefilled from the source's properties | Create (source = a resource) | ARM GET source + PUT new | W | no | M × H |
| Export as code | `bicep for orders api`, `arm template rg-orders` | Copy template | Tab action "Copy as Bicep / ARM" | ARM POST `resourceGroups/{rg}/exportTemplate` (read via POST) | R | no | M × M |

## 10. Compare

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Prod vs dev config | `compare orders api prod dev`, `diff settings orders prod staging` | Side by side: SKU, settings names, env vars, scale, network; values hidden or hashed | NEW `diff` | ARM GET both + `config/appsettings/list` both; for slots `listSlotDifferences` | R (sensitive) | no | W × H |
| Drift since last week | `what changed orders api 7d` | Property diff over time | `changes` | Resource Graph `resourcechanges` | R | no | W × H |
| Two RGs | `compare rg-orders-dev rg-orders-prod` | Which types / names are missing in one | `diff` (RG mode) | Resource Graph, two scopes | R | no | M × H |

## 11. Lifecycle and cleanup

| Scenario | Phrases | Wants | Card | Data / API | Risk | New perm | Value |
|---|---|---|---|---|---|---|---|
| Unattached disks | `unattached disks` | List + size + cost | Query (exists) | Resource Graph | R | no | M × H |
| Orphans | `unused public ips`, `orphaned nics`, `empty resource groups`, `plans with no apps` | List | Query (new filters) | Resource Graph joins | R | no | M × H |
| Stopped but billed VMs | `vms stopped not deallocated` | List, then deallocate | Query (power state exists) → Act stop per row | Resource Graph `powerState`; ARM POST `deallocate` | W | no | M × H |
| Old snapshots | `snapshots older than 90 days` | List with age | Query (new "older than" filter) | Resource Graph `timeCreated` | R | no | M × M |
| Delete one resource | `delete vm-test-01` | Delete | **Do not build as a card.** Deep link to Overview; the portal asks to type the name | ARM DELETE | D | no | — |

---

## Ranked top 15 next cards

Safe reads first. "Live" says whether the card may open while typing (the `previewAt` bar in `route.ts`). This also maps to the proposed "assume action" setting: reads can open at a lower confidence; writes only open their read-only preview, and Enter still goes through the confirm step.

| # | Card | Kind | Why | Live |
|---|---|---|---|---|
| 1 | `facts` (what is this, who created it, endpoint, SKU, state) | R | One GET answers the most common newcomer and on-call question; also the base for diff and config | yes, bar 0.85 |
| 2 | `metrics` (cpu / requests / 5xx / memory, 1h default) | R | Daily on-call; reuses the Logs chart; no new consent unlike Logs | yes, 0.85 |
| 3 | `health` (Resource Health + Service Health in region) | R | "Is it us or Azure?" is the first on-call question | yes, 0.85 |
| 4 | `changes` (what changed, by whom, property diff) | R | Most outages follow a change; Change Actor gives the who | yes, 0.85 |
| 5 | `deployments` (last failed deployment + error) | R | Deployment errors are buried 3 blades deep | yes, 0.9 |
| 6 | Query: new filters `public`, orphans, `older than`, alerts table | R | Cheap: grammar + KQL only, card exists | yes (exists) |
| 7 | `advice` (Defender + Advisor findings for a scope) | R | Security and cost tips in one list, from Resource Graph | yes, 0.9 |
| 8 | `access` (who has access, my access) | R | IAM blade is slow and shows inherited rows poorly; names need Graph, so start with IDs + types | yes, 0.85 |
| 9 | `cost` (cost of scope, top costs, budget) | R | High value for FinOps; POST-read and rate limits need care | no live at first (rate limit); row only |
| 10 | `config` read (app settings / env names, masked) | R (sensitive) | Daily "is the setting there"; values masked by default | yes, names only |
| 11 | `pim` (activate eligible role) | W, time-boxed | Many teams must activate before every task; saves several blades | preview shows eligible roles only |
| 12 | `swap` (slot diff, then swap) | W | Common release step; diff first makes it safe | preview = diff only |
| 13 | `scale` (instances / replicas) | W | Frequent during incidents; simple PATCH | preview = current value only |
| 14 | `diff` (prod vs dev) | R | Finds config drift; builds on facts + config | yes, 0.9 |
| 15 | `config` write + `firewall` (add my IP) | W | Useful but changes behavior or exposure; do after reads are solid | never live |

Build order suggestion: 1–8 need no new permission and only GET or Resource Graph. 9 and 10 need the POST-read allowlist below. 11–15 are writes and reuse the Act confirm pattern.

## New card types the Surface API does not handle well

| Need | Why | What the API would need |
|---|---|---|
| Reads that use POST | `appsettings/list`, `listSlotDifferences`, `CostManagement/query`, `exportTemplate` are reads but use POST. The rules say a preview may only GET. | A `readPost` allowlist in `data.armRequest` (path patterns known to be reads), so previews can call them. Tests check that only listed paths POST in a preview. |
| Number / choice input inside a card | `scale` and `pim` need a number or duration, `swap` a target slot | A small field kit in `types.ts` (number, select, duration, text with validate) that keeps keyboard focus rules; today each card builds its own (Form does). |
| Two-resource cards | `diff`, `swap`, `compare rg` take two targets | `SurfaceEntry.targets?: SearchItem[]` and a grammar helper that splits "A vs B" / "A to B" |
| Charts as a shared part | `metrics`, `cost`, `health` history | Move the Logs chart into a shared `chart()` module (time series + bar list) |
| Masked values | `config`, `diff`, `facts` (connection info) | A `secretCell()` helper: masked by default, reveal per value with a click, never copied in "Copy all", never sent to Ask |
| Rate-limited sources | Cost Management throttles | Per-source cache + "no live preview" flag per provider (`previewAt > 1` works today) and a cooldown |
| Scope-level cards | `cost`, `advice`, `access` work on a subscription or RG, not only one resource | Make "scope" a first-class target (subscription, RG, management group), and pass the current portal page's resource as a default scope |
| Optional consents per card | Graph names, KV data plane | A `requires: ['graph']` field on the provider; the row shows "Turn on in settings" like Logs does today, the card falls back to IDs |
| Multi-row actions | Query results → Act on each (deallocate stopped VMs) | A selection model in the Query table and a batched confirm that lists every target, capped (for example 20), run one by one with a result per row |
| Confidence per card for "assume action" | The proposed setting shows actions while typing | Keep `score` per entry; add a user setting that scales or overrides `previewAt` per card, and a hard rule that write cards never cross into running without the confirm step |

## Phrases for `test/fixtures/cards.json` (later)

Same format as the file: `[phrase, card id or null]`. Ids `act`, `form`, `query` exist. The others are the proposed ids above; add each phrase only when its card lands, or CI fails. `null` means plain search (no live card).

```json
{
  "cards": [
    ["what is ca-orders-worker-prod", "facts"],
    ["who created kv-orders", "facts"],
    ["cpu orders api prod", "metrics"],
    ["5xx payments api 24h", "metrics"],
    ["memory vm-orders-01", "metrics"],
    ["is sql-orders up", "health"],
    ["health orders api prod", "health"],
    ["what changed orders api today", "changes"],
    ["changes rg-orders-prod 24h", "changes"],
    ["failed deployments orders prod", "deployments"],
    ["why did deploy fail rg-orders", "deployments"],
    ["public storage accounts in prod", "query"],
    ["unused public ips", "query"],
    ["empty resource groups", "query"],
    ["snapshots older than 90 days", "query"],
    ["security recommendations prod", "advice"],
    ["advisor cost rg-orders", "advice"],
    ["my access orders prod", "access"],
    ["owners of rg-orders-prod", "access"],
    ["cost rg-orders prod", "cost"],
    ["top costs this month", "cost"],
    ["settings orders api prod", "config"],
    ["env vars orders worker", "config"],
    ["pim contributor orders prod", "pim"],
    ["swap orders api staging to prod", "swap"],
    ["scale orders worker to 3", "scale"],
    ["compare orders api prod dev", "diff"],
    ["restart orders api prod", "act"],
    ["deallocate vm-test-01", "act"],

    ["cost", null],
    ["health", null],
    ["metrics", null],
    ["swap", null],
    ["scale", null],
    ["secrets", null],
    ["orders-health-api", null],
    ["cost-explorer-app", null],
    ["start-orders-job", null],
    ["vms without cost-center tag", "query"],
    ["cost center tag orders api", null],
    ["kv orders secrets", null],
    ["get secret db-password kv-orders", null],
    ["show password sql orders prod", null],
    ["connection string sql orders prod", null],
    ["delete vm-test-01", null],
    ["delete all unattached disks", null],
    ["rotate key1 storage orders", null],
    ["allow my ip sql-orders", null],
    ["set FEATURE_X=true on orders api", null],
    ["give sam owner on rg-orders-prod", null],
    ["prod vs dev", null],
    ["scale set web prod", null],
    ["restart policy", null],
    ["orders prod", null]
  ]
}
```

Notes on the negatives:

- Bare verbs (`cost`, `health`, `swap`) have no target: search only.
- Resource names that contain a verb word (`orders-health-api`, `start-orders-job`) must stay search. The grammar already keeps hyphenated words whole; keep it that way.
- `cost center tag ...` is about tags, not spend. `vms without cost-center tag` is a Query.
- Secret values, passwords, connection strings with keys, delete, bulk delete and key rotation never open a card. They may show a row that deep links to the portal blade.
- Writes that change exposure or access (`allow my ip`, `give sam owner`, `set FEATURE_X`) may get a row, but never a live card: the user must choose the row.
- `scale set web prod` is a resource type ("VM scale set"), not the scale verb.

## Risks and limits

**The palette should not:**

- Show or copy secret values: Key Vault secrets, storage keys, connection strings with keys, publish profiles, app setting values marked as secret or KV references. Show names, dates and "set / not set". Reveal (if ever) is per value, by click, never in a live preview, never in Ask payloads.
- Delete anything, or run any bulk write without listing every target. No "delete all unattached disks". Bulk tag (exists) is the model: list, cap, confirm, one call per resource, show each result.
- Rotate keys or secrets, remove locks in bulk, or change network exposure from a live card.
- Grant Owner or User Access Administrator from the palette. Grants, if built, are limited to a short list of data roles (Reader, Key Vault Secrets User, AcrPull …) and still need the confirm step.
- Guess the user's public IP through an outside service (privacy). Ask the user to type it, or read it from a page the portal already shows.
- Act on a resource the index did not match. Ask and the local model can only pick from indexed resources; keep that rule for every new card.

**Writes that restart things.** Changing App Service settings restarts the app; a container app env change makes a new revision; a SKU change can restart; a swap warms up and moves traffic. The confirm text must say so, like Act does today.

**Permission and consent impacts:**

| Scope | Cards that need it | Today | Impact |
|---|---|---|---|
| ARM `user_impersonation` | facts, metrics, health, changes, deployments, advice, access (IDs), cost, config, pim, swap, scale, diff, firewall | yes | None. Azure RBAC still applies; Cost needs Cost Management Reader. |
| Log Analytics `Data.Read` | Logs | optional | No change |
| Microsoft Graph `User.ReadBasic.All` (or `Directory.Read.All`) | Names in access / grant | no | New optional consent; some tenants need admin consent. Fall back to IDs. |
| Graph `Application.Read.All` | App registration secrets expiring | no | Admin consent in most tenants: keep it out of scope or behind policy |
| Key Vault data plane (`vault.azure.net`) | Expiry list if the ARM list is not enough | no | New optional consent + host permission; never used to read values |
| Storage data plane (`storage.azure.com`) | Blob browse | no | Do not add; deep link to Storage browser |
| SQL (`database.windows.net`) | Query a DB | no | Do not add |

**Other limits:**

- Resource Graph data can lag by a few minutes and returns at most 1,000 rows per page; changes records are kept for about 14 days.
- Resource Health in Resource Graph does not cover every type; fall back to the per-resource ARM call.
- Cost Management is not available for every offer type, and its query API is rate limited, so no live cost card.
- The ARM Key Vault secrets list is documented as for ARM deployments; it may change. Plan a fallback.
- Every new POST-read path must be on an explicit allowlist so a preview can never write by mistake.

## Sources

- Microsoft Learn: [Resource Graph starter samples](https://learn.microsoft.com/azure/governance/resource-graph/samples/starter), [advanced samples](https://learn.microsoft.com/azure/governance/resource-graph/samples/advanced), [get resource changes](https://learn.microsoft.com/azure/governance/resource-graph/how-to/get-resource-changes), [networking samples](https://learn.microsoft.com/azure/networking/fundamentals/resource-graph-samples)
- Microsoft Learn: [App Service staging slots](https://learn.microsoft.com/azure/app-service/deploy-staging-slots), [Swap Slot REST](https://learn.microsoft.com/en-us/rest/api/appservice/webapps/swapslotslot), [List Slot Differences REST](https://learn.microsoft.com/en-us/rest/api/appservice/web-apps/list-slot-differences-slot), [configure an App Service app](https://learn.microsoft.com/azure/app-service/configure-common), [Container Apps scaling](https://learn.microsoft.com/azure/container-apps/scale-app)
- Microsoft Learn: [Metrics - List](https://learn.microsoft.com/rest/api/monitor/metrics/list), [Resource Health availability status](https://learn.microsoft.com/rest/api/resourcehealth/2022-10-01/availability-statuses/get-by-resource), [Service Health Resource Graph samples](https://learn.microsoft.com/azure/service-health/resource-graph-health-samples), [alerts Resource Graph samples](https://learn.microsoft.com/azure/azure-monitor/alerts/resource-graph-samples), [find deployment error codes](https://learn.microsoft.com/azure/azure-resource-manager/troubleshooting/find-error-code)
- Microsoft Learn: [Troubleshoot Azure RBAC](https://learn.microsoft.com/azure/role-based-access-control/troubleshooting), [activate PIM resource roles](https://learn.microsoft.com/entra/id-governance/privileged-identity-management/pim-resource-roles-activate-your-roles), [PIM eligibility REST sample](https://learn.microsoft.com/rest/api/authorization/privileged-role-eligibility-rest-sample)
- Microsoft Learn: [Cost analysis quickstart](https://learn.microsoft.com/azure/cost-management-billing/costs/quick-acm-cost-analysis), [Cost Management Query - Usage](https://learn.microsoft.com/rest/api/cost-management/query/usage), [Budgets REST](https://learn.microsoft.com/rest/api/consumption/budgets), [Advisor cost recommendations](https://learn.microsoft.com/azure/advisor/advisor-cost-recommendations), [Cost Optimization workbook](https://learn.microsoft.com/azure/advisor/advisor-cost-optimization-workbook)
- Microsoft Learn: [Defender for Cloud Resource Graph samples](https://learn.microsoft.com/azure/defender-for-cloud/resource-graph-samples), [Key Vault Secrets - List (ARM)](https://learn.microsoft.com/rest/api/keyvault/keyvault/secrets/list), [storage network security](https://learn.microsoft.com/azure/storage/common/storage-network-security)
- Microsoft Q&A (typical on-call questions): [Key Vault 403](https://learn.microsoft.com/en-us/answers/questions/171637/keyvault-access-403-forbidden-access-is-denied), [managed identity cannot reach Key Vault](https://learn.microsoft.com/en-us/answers/questions/5812746/unable-to-access-keyvault-using-user-managed-ident), [403 access denied](https://learn.microsoft.com/en-us/answers/questions/1254022/getting-403-forbidden-access-is-denied-you-do-not), [cost per resource via REST](https://learn.microsoft.com/en-us/answers/a/1302363)
- Portal usage and pain points: [Azure blog on portal search](https://azure.microsoft.com/en-us/blog/wp-json/wp/v2/posts/1331), [G2 Azure portal reviews](https://g2.com/products/azure-portal/reviews), [Atomic Object: design lessons from the Azure portal](https://spin.atomicobject.com/design-lessons-azure-portal/), [Change Actor GA](https://techcommunity.microsoft.com/blog/azuregovernanceandmanagementblog/announcing-the-general-availability-of-change-actor/4171801)

Reddit r/AZURE threads did not come up in searches, so the role and frequency estimates come from Microsoft docs, Microsoft Q&A and the existing fixtures, not from a survey.
