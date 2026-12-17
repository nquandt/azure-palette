# Palette for Azure privacy policy

Last updated: 2026-12-17

Palette for Azure is a browser extension. It adds a command palette to the Azure portal and the Microsoft Entra admin center. It is an independent open-source project. It is not affiliated with, endorsed by, or made by Microsoft.

## Summary

- The extension has no telemetry and no analytics.
- The developer has no server. The developer receives none of your data.
- The extension sends data only to Microsoft endpoints. If you turn on the local model, it also downloads the model files from Hugging Face, or from a server that your IT sets.
- The extension does not sell your data, and does not give it to other parties.

## Data that the extension handles

| Data | Why | Where it is kept |
| --- | --- | --- |
| Microsoft Entra ID tokens | To call Azure as you, with your own app registration | IndexedDB of the extension, on your device. Web pages and content scripts cannot read it. |
| Your account name, email address and tenant ID (from the sign-in token) | To show who is signed in, and to sign in again without a prompt | `chrome.storage.local`, on your device |
| An index of your Azure resources (names, IDs, types, locations, tags) | To find resources fast | `chrome.storage.local`, on your device |
| Settings (client ID, tenant, feature switches, the subscription IDs to index) | To remember your choices | `chrome.storage.sync`. If you turn on Chrome sync, Google syncs the settings between your browsers. |
| The IDs of the items that you open from the palette, with the time and a count (at most a short list) | To show recent items first | `chrome.storage.local`, on your device |
| A small language model (optional) | Local text matching | The browser cache on your device |
| Entra ID objects that you look up (names, IDs, types, owners, end dates of secrets and certificates), optional | To show them in the palette | Memory only, for a few minutes. Never stored. The extension never reads the value of a secret. |

The extension reads the address of the Azure portal or Entra admin center page to find the resource that you look at. It does not read or keep your browsing history.

## Where data goes

- `login.microsoftonline.com`: sign-in, with the app registration that you or your IT set.
- `management.azure.com`: Azure Resource Graph, Azure Resource Manager and Azure Monitor calls, as you.
- `api.loganalytics.azure.com`: Log Analytics queries, only if you allow this host.
- `graph.microsoft.com`: Entra ID lookups (app registrations, enterprise apps, users, groups), read only, only if you allow this host and give the Graph permissions.
- `huggingface.co`: download of the local model files, only if you turn on the local model. The extension sends no personal data in this download.
- A model server that your IT sets (the `aiModelUrl` policy), in place of `huggingface.co`. The extension checks each file against a built-in SHA-256 hash.

Each call goes from your browser directly to that service. No call goes through a server of the developer.

## Limited Use

The extension's use of user data follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements. The extension uses data only for its single purpose: a command palette for the Azure portal and the Entra admin center.

## Delete your data

Remove the extension. The browser then deletes its local storage. To also delete the synced settings, clear the Chrome sync data in your Google account.

## Contact

azurepalettedev@gmail.com, or open an issue at https://github.com/nquandt/azure-palette/issues.
