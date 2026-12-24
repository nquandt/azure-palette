---
name: install-palette-for-azure
description: Install or update the Palette for Azure browser extension (Chrome or Edge) from its GitHub release, and set it up with an Entra app registration client ID and tenant that the user gives. Use when the user asks to install, set up or update Palette for Azure before it is in the browser stores.
---

# Install Palette for Azure

Palette for Azure is a command palette for the Azure portal and the Microsoft Entra admin center. Until it is in
the Chrome Web Store and Edge Add-ons, people install the release zip as an unpacked extension. This skill
downloads and extracts the zip, then guides the user through the two clicks that only a person can do, and
through the settings.

Source: https://github.com/nquandt/azure-palette (MIT). The zip has the same extension ID as the store version
(`ognpobhfkofcebffelcfkljmbefneneb`), so the same app registration redirect URI works for both.

## Inputs

Get these from the user's request. If one is missing, ask for it before step 1. Do not guess them.

- **Client ID:** the Application (client) ID of the Entra app registration that the organization uses for
  the palette. A GUID.
- **Tenant:** the tenant ID (GUID) or domain (for example `contoso.onmicrosoft.com`). If the user did not give
  one, use `organizations` (the user's home tenant). The palette signs in to one tenant at a time. If the user
  gives more than one tenant, ask which one to set first; they can change it later on the settings page.
- **Browser:** Chrome or Edge. If the user did not say, ask. Firefox is not supported by this skill (see the end).

The app registration already exists: the organization made it, with the redirect URI and the consent, and put
its client ID and tenant in the prompt. Do not create, change or inspect app registrations.

## Rules

- Download only from `https://github.com/nquandt/azure-palette/releases`. Do not use other mirrors or CI artifacts.
- Do not change browser policies, the registry, or browser profile files. Do not try to automate
  `chrome://` or `edge://` pages. The user does those steps.
- Do not enter or ask for passwords. The user signs in to Microsoft in the browser.
- Keep the extension folder: the browser loads the extension from it each time it starts. Do not put it in a
  temp folder.

## Steps

### 1. Find the latest release

Read `https://api.github.com/repos/nquandt/azure-palette/releases/latest`. Note `tag_name` and the asset whose
name ends in `-chrome.zip` (the same zip is for Chrome and Edge). Use its `browser_download_url`.

If there is no release, stop and tell the user that no release is published yet.

### 2. Download and extract into a fixed folder

Use this folder (make it if it does not exist):

| OS | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\PaletteForAzure\extension` |
| macOS | `~/Library/Application Support/PaletteForAzure/extension` |
| Linux | `~/.local/share/palette-for-azure/extension` |

1. Download the zip to a temporary file.
2. If the folder exists (an update), delete only its contents.
3. Extract the zip into the folder. `manifest.json` must be directly in the folder, not in a subfolder.
4. Read `manifest.json`. Check that `name` is `Palette for Azure` and that `version` matches the release tag
   (without the `v`). If not, stop and report it.
5. Delete the temporary zip.

Windows (PowerShell):

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'PaletteForAzure\extension'
$zip = Join-Path $env:TEMP 'palette-for-azure.zip'
Invoke-WebRequest -Uri '<browser_download_url>' -OutFile $zip
if (Test-Path $dir) { Remove-Item -Recurse -Force -Path (Join-Path $dir '*') } else { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
Expand-Archive -Path $zip -DestinationPath $dir
Remove-Item $zip
Get-Content (Join-Path $dir 'manifest.json') -Raw | ConvertFrom-Json | Select-Object name, version
```

macOS and Linux:

```sh
dir="$HOME/Library/Application Support/PaletteForAzure/extension"   # Linux: $HOME/.local/share/palette-for-azure/extension
zip="$(mktemp -t palette-for-azure).zip"
curl -fsSL -o "$zip" '<browser_download_url>'
mkdir -p "$dir" && rm -rf "$dir"/*
unzip -q "$zip" -d "$dir" && rm "$zip"
grep -E '"(name|version)"' "$dir/manifest.json"
```

### 3. Load the extension (the user does this)

If this is an update and the extension is already loaded, tell the user to open `chrome://extensions`
(Edge: `edge://extensions`) and click the reload icon on **Palette for Azure**. Then go to step 5.

Otherwise, give the user these steps, with the full folder path from step 2:

1. Open `chrome://extensions` (Edge: `edge://extensions`) in the address bar.
2. Turn on **Developer mode** (Chrome: top right; Edge: left side).
3. Click **Load unpacked** and select the folder `<full folder path>`.
4. Check that the card shows **Palette for Azure** with the ID `ognpobhfkofcebffelcfkljmbefneneb`.

Wait until the user says it is done. If **Developer mode** or **Load unpacked** is missing or turned off, the
organization blocks unpacked extensions with a browser policy. Stop: the user must wait for the store version or
ask IT.

### 4. Set the client ID and tenant (the user does this)

The settings page opens by itself after the first install. If it did not, the user clicks the extension's
toolbar icon on any page that is not the Azure portal. Give the user these values to paste:

- **Application (client) ID:** `<client ID>`
- **Tenant:** `<tenant>`

Then the user clicks **Save**, then **Sign in**, and signs in with their work account.

### 5. Check that it works

Tell the user to open https://portal.azure.com (reload the tab if it was open) and press `Ctrl+K` (`⌘K` on
macOS). The palette opens. The first index of resources can take a few seconds. Type `?` for help.

## Errors

| Error | Cause and fix |
| --- | --- |
| `AADSTS700016` (application not found) | The client ID or the tenant on the settings page does not match the prompt. Paste both values again. |
| `AADSTS50011` (redirect URI does not match) | Check that the extension ID is `ognpobhfkofcebffelcfkljmbefneneb` (step 3). If it is, tell the user to report the error to the person who sent the prompt. |
| `AADSTS65001` or "Need admin approval" | Tell the user to report the error to the person who sent the prompt. |
| The palette does not open | Reload the portal tab. Tabs that were open before the install do not have the extension. |

## Updates

Unpacked extensions do not update by themselves. To update, run this skill again: it replaces the folder
contents (step 2), and the user clicks reload on the extension card (step 3). The settings stay.

## Firefox

Not supported by this skill. Firefox keeps an unsigned extension only until the browser closes. Use the
Firefox Add-ons version when it is published.
