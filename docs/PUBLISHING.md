# Publishing

How this plugin gets from this folder to Orca users. Two paths: the **plugin directory** at
`orca.dev/plugins` (recommended, zero maintenance) and an optional **self-hosted catalog**.

## One-time setup

- Public GitHub repository `ivanscm/bmad-tickets-viewer` (the catalog reads it without a
  token). The repository **owner** becomes the Orca publisher: installs are identified as
  `ivanscm.bmad-tickets-viewer`.
- `LICENSE` (MIT) committed; the plugin must stay free to install and use — that is what the
  listing policy requires.
- Source in the repository (no bundles needed here: Orca transpiles the TS/TSX itself).

## A. Plugin directory (recommended)

1. Push `main`:
   ```sh
   git remote add origin https://github.com/ivanscm/bmad-tickets-viewer.git
   git push -u origin main
   ```
2. Final local checks: `orca plugin validate .` and `orca plugin test .`.
3. Tag the release and push the tag:
   ```sh
   git tag -a v0.3.1 -m v0.3.1 && git push origin v0.3.1
   ```
4. Add the topic Orca's directory crawls:
   ```sh
   gh repo edit ivanscm/bmad-tickets-viewer --add-topic orca-plugin
   ```
   (or GitHub web → About → Topics → `orca-plugin`)
5. The listing appears at `https://orca.dev/plugins/ivanscm/bmad-tickets-viewer`.
6. Enlist in the community catalog (machine-generated, no manual PR):
   open `https://onorca.dev/plugins/add/` and follow the steps. The catalog repo
   [stablyai/orca-community-plugins](https://github.com/stablyai/orca-community-plugins)
   is append-only and pins every listed version (commit + content hash), so a moved tag
   never replaces what was listed.

Install links for the README and issues:

```
https://orca.dev/plugins/ivanscm.bmad-tickets-viewer?catalog=community
```

Users add the community marketplace once: Settings → Plugins → ⋯ → Catalog sources… →
`https://github.com/stablyai/orca-community-plugins.git` (ref `main`).

## Screenshots (public fixture only)

**Never publish screenshots of a real workspace.** Capture from the public demo fixture
(`test/fixtures/demo`) — the panel renders fixture data through a check scenario, the board
needs a demo workspace:

1. Demo workspace (outside the repository): `F:\_projects\bmad-tickets-viewer-demo` —
   contains `_bmad-output` (public fixture data) and `.zcode/skills/bmad-build`. Add that
   folder as an Orca workspace once (Add workspace → folder), focus it.
2. Minimize the Orca window (captures refuse to click/draw over a visible window).
3. Sidebar:
   ```sh
   orca plugin shot local.bmad-tickets-viewer --panel bmad-tickets --scenario loaded --width 1280 --out docs/screenshots/sidebar.png
   ```
   (renders the panel from the check scenario's stand-in host — real panel/storage never
   see it)
4. Board:
   ```sh
   orca plugin shot local.bmad-tickets-viewer --editor "F:/_projects/bmad-tickets-viewer-demo/_bmad-output/initiative-checkout/tickets.toml" --width 1600 --height 900 --out docs/screenshots/board.png
   ```
   (the worker matches the open `tickets.toml` against the focused demo workspace and
   renders the board with fixture data)
5. Requirements: PNG/JPEG/WEBP, static, screenshots ≥1280×800 (≤6, ≤1536 KB), cover
   ≥800×500, icon ≥128×128 ≤256 KB; `alt` is required for each catalog image.

## B. New version

1. Bump `version` in `orca-plugin.json`, update the release notes.
2. Commit, tag, push: `git tag -a vX.Y.Z -m vX.Y.Z && git push origin vX.Y.Z`.
3. Auto-updates: users get the new version at Orca start / every 6 hours; a version is
   auto-installed only after it has been listed for 12 hours (manual Update click works at
   once). Re-approval is asked only when a capability, the execution profile or
   contributions change.

## C. Optional: self-hosted catalog

For pinning installs to exact commits (independent of the community catalog):

1. `orca plugin release-entry .` in the plugin folder — it prints the release entry for
   HEAD: `version`, full 40-character commit SHA, `contentHash`, `execution`,
   `minimumOrca`, contributions, capabilities, file types. Paste it rather than retyping.
2. Put it into `orca-catalog.json` at the repository root
   (`catalogVersion: 2`, entries newest-first; keep older releases listed when
   `engines.orca` rises).
3. Users add your repository as a catalog source (Settings → Plugins → ⋯ → Catalog
   sources…) — Orca refuses installs whose bytes differ from the listed `contentHash`.

## Listing rules (short)

Free to install and use; no analytics/tracking; safe code with sources in the repository;
no impersonation (the plugin is a viewer *for* BMAD workspaces — it does not represent the
BMAD project); images must not imitate Orca's trust badges. Reports can remove a listing;
harmful plugins can be disabled via Orca's kill list.
