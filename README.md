# BMAD Tickets Viewer for Orca

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Orca](https://img.shields.io/badge/Orca-%E2%89%A51.4.248_desktop-blue)

A read-only viewer for [Orca](https://github.com/stablyai/orca) that shows the progress of a
BMAD-driven workspace: a **sidebar panel** (tree with state icons and blockers) and a
**BMAD Board** — a kanban editor tab in the center of the window — with dependency blocking,
live updates while agents edit the files, and one-click launch of BMAD skills in an agent.

## Install

Requires the Orca **desktop** app (≥ 1.4.248).

- One click: **https://orca.dev/plugins/ivanscm.bmad-tickets-viewer?catalog=community**
- Or: Settings → Plugins → ⋯ → Catalog sources… → add
  `https://github.com/stablyai/orca-community-plugins.git` (ref `main`), then install
  **BMAD Tickets Viewer** from it.
- Or from source: clone this repository and run `orca plugin dev watch .`.

> Installing from the community catalog asks for access approval once per capability level:
> read workspace, open files/tabs, launch agents, own storage and settings.

## What it reads

The worker scans the workspace's `_bmad-output/` folder (configurable via the **BMAD output
folder** setting; at the default it falls back to `core.output_folder` from
`_bmad/custom/config.user.toml`) using the same semantics as the `bmad-ticket` skill's
`tickets.py`:

- `tickets.toml` breakdowns (`[[epic]]` in initiatives, `[[entry]]` in epics) — ids, titles,
  descriptions, `after` prerequisites (sibling ids, cross-epic `"1.3"`, whole-epic
  `"epic-<slug>"` gates). The TZ aliases `dependsOn` / `depends_on` / `blocked_by` are
  accepted too.
- `*-plan.md` frontmatter (`ticket`, `status`, `assignee`, `blocked_at`, `blocked_reason`) —
  where a leaf's status actually lives; a leaf file's own `status` counts only when no plan
  exists; container statuses come from `<name>.md` frontmatter.
- Planning docs (`<initiative>.md`, `<epic>.md` containers and PRD/brief/architecture/UX/
  research docs by their names) — the **Artifacts** tab lists them with a completion badge;
  clicking one opens the file. Tickets (leaf files and plans) are not artifacts.
- States: `planned` (no file, no plan) → `backlog` (draft/ready-for-dev/none) →
  `in-progress` (in-progress/blocked) → `review` (in-review/built) → `done` / `dropped`.
- Blocking: an entry dependency is closed by state `done` **or** `review`; an epic gate
  closes only when the epic container is `done`. A dropped ticket still blocks what waits on
  it. `status: blocked` / `blocked_at` and `Unknown:` lines surface as their own markers.
- Standalone tickets in `backlog/` join every initiative's view; broken TOML or stray plans
  become a **Problems** list in the panel instead of a crash.

## The BMAD Board (center tab)

Every `tickets.toml` in the workspace opens with a **Source | BMAD Board** view toggle beside
the tab. The Board is a wide, read-only kanban for the initiative that file belongs to:

- columns by state (`planned → dropped`), wide cards with the epic tag, full description
  (click to expand), assignee/risk, and `after` dependencies — each dependency is a colored
  chip with a tooltip; clicking one scrolls the board to that ticket (or opens its file);
- a header with a **status ribbon** (a segmented done/review/in-progress/backlog bar, one
  segment per non-empty state, with a legend and per-state tooltips), an «Updated N ago»
  stamp and the problems list;
- a toolbar: epic filter, type filter, title search and «Hide done/dropped»;
- a **⋮ menu** on every card with the ticket-scoped BMAD skills (the state-mapped one is
  preselected with ▶); launching opens an agent terminal with the ticket's context —
  ref, title, epic and the ticket file path;
- clicking a card opens the ticket's file;
- it follows `workspace.changed`, worker rescans and edits to the open file without a reload;
  the worker also writes a revision into plugin storage that the board polls, so a board tab
  that missed an event still catches up within ~2s.

The sidebar keeps the tree (state icons, ready/blocked marks), a progress bar and an
**Open board** button — over two tabs:
**Tickets** (the tree) and **Artifacts** (the planning docs with completion badges).

## BMAD skill launch

Skills are **discovered, not hardcoded**: the worker scans the agents' skill folders
(`~/.zcode/skills`, `~/.agents/skills`, `~/.claude/skills` and the workspace's own) and
parses each `SKILL.md`, so different BMAD versions with different skill names work as long
as the names match a role (`build`, `review`, `walkthrough`, `ticket`, `spec`, `prd`,
`architect`, `correct-course`, `retro`). A ticket's state maps to a role
(`planned/backlog/in-progress → build`, `review → code-review`, `done → walkthrough`).
The agent is detected from PATH (`claude`, `opencode`, `zcode`, `codex`, …); the pick is
remembered in the plugin's storage, and the `Agent CLI override` setting wins when set.

## Usability extras

- A status bar item (`BMAD: 44 открыто · 8 заблокировано`, red when something is blocked) —
  `contributes.statusBarItems`, no extra capability.
- The sidebar picks up `core.active_initiative` from `_bmad/custom/config.user.toml` as the
  default initiative (a manual choice is remembered and wins).
- **ready** badges mark tickets that can start right now: prerequisites done or in review,
  no `Unknown:` lines, no pending refine — the same rule as `tickets.py next`'s
  `ready_to_start`.
- Localized: English by default, Russian included (the `Panel language` setting is
  `auto` — follows Orca's UI language — `en` or `ru`).

## Develop

```sh
npm run assets    # regenerate assets/icon.png and assets/cover.png
orca plugin dev watch .    # loads the folder into Orca; reloads on every save
```

`orca plugin dev watch` prints the plugin's logs, panel reloads and access requests (approve
with the `orca plugin dev reload . --approve <fingerprint>` command it prints). Save any
file and the panel or worker reloads in place — no build step: Orca transpiles the TS/TSX.

Quality gates (also usable as npm scripts):

```sh
npx tsc -p .               # "npm run typecheck" — types against .orca/types
orca plugin test .         # "npm run test"     — model, worker and panel tests
orca plugin check .        # "npm run check"    — renders src/panel.check.ts scenarios
orca plugin validate .     # "npm run validate" — manifest check
```

## Publishing

See [docs/PUBLISHING.md](docs/PUBLISHING.md) — repository setup, tags, the `orca-plugin`
topic, the community catalog, public-fixture screenshots and the optional self-hosted catalog.

## Notes

- The worker is a `trusted-worker` (it reads the workspace from disk); capabilities stay
  minimal: read workspace, open files/tabs, launch agents, own storage/settings.
- The worker runs on the desktop machine, so SSH/`runtime:` and WSL workspaces show a
  warning instead of a scan.
- The UI uses Orca's component catalog (no CSS in the sidebar) and `--orca-*` theme tokens
  in the board, so it follows light/dark themes automatically.

## License

[MIT](LICENSE)
