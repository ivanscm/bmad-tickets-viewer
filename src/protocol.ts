// The panel <-> worker contract, declared once, and the domain model both sides read.
// The shape mirrors what the bmad-ticket skill's tickets.py computes (states, blocking,
// display refs), so the panel stays in the BMAD vocabulary.

import type { IconName } from 'orca'
import type { DiscoveredSkill } from './skills'

/** The states `tickets.py` derives: a leaf with no file and no plan is `planned`. */
export type TicketState = 'planned' | 'backlog' | 'in-progress' | 'review' | 'done' | 'dropped'

export const TICKET_STATES: readonly TicketState[] = [
  'planned',
  'backlog',
  'in-progress',
  'review',
  'done',
  'dropped'
]

/** One state icon per surface: the tree draws Orca's icons, the HTML board draws glyphs. */
export const STATE_ICON: Record<TicketState, IconName> = {
  planned: 'flag',
  backlog: 'book',
  'in-progress': 'hammer',
  review: 'search',
  done: 'check',
  dropped: 'close'
}

export const STATE_GLYPH: Record<TicketState, string> = {
  planned: '🚩',
  backlog: '📋',
  'in-progress': '🔨',
  review: '🔍',
  done: '✅',
  dropped: '✖'
}

export type TicketType = 'story' | 'spike' | 'bug'

export type DepKind = 'entry' | 'epic'

/** One resolved `after` (or an epic gate): `ref` is how tickets.py prints it. */
export type DepView = {
  ref: string
  kind: DepKind
  state: TicketState
  /** True while it still blocks: an entry in review satisfies an `after`; an epic gate waits for the epic to be done. */
  open: boolean
  /** What `ticket.open` takes for this dep: the dep ticket's key, or `epic:<slug>` for a gate. */
  targetKey: string
  /** The dep's title (a gate: the epic's title) — tooltips and navigation. */
  title: string
}

export type TicketView = {
  /** `<epic folder>/<id or file>` — unique within the workspace. */
  key: string
  /** How the ticket is named outside its epic: `<epic id>.<id>`, an id in backlog, or the file stem. */
  ref: string
  epic: string
  type: TicketType
  title: string
  state: TicketState
  /** The raw plan status (`draft`, `in-review`, ...), empty when nothing was written yet. */
  status: string
  description: string
  verify: string
  assignee: string
  risk: string
  hitl: boolean
  blocked: boolean
  blockedReason: string
  /** `Unknown:` lines of the leaf file, which gate the start. */
  unknown: string
  /** Human message when the leaf file and its breakdown entry disagree (`tickets.py` drift). */
  drift: string | null
  deps: DepView[]
  /** Ready to start right now: backlog/planned, every dep done or in review, no unknown, no pending refine. */
  ready: boolean
}

export type EpicView = {
  slug: string
  id: string
  title: string
  /** The container's own status (`in-progress`, `done`, `dropped`), empty until work starts. */
  status: string
  done: number
  /** Children excluding `dropped`. */
  total: number
  tickets: TicketView[]
}

export type StateCounts = Record<TicketState, number>

export type InitiativeSummary = {
  slug: string
  title: string
  counts: StateCounts
  done: number
  total: number
}

export type Problem = { where: string; message: string }

/** The planning docs the artifacts tab lists; tickets themselves are not artifacts. */
export type ArtifactKind =
  | 'initiative'
  | 'epic'
  | 'brief'
  | 'prd'
  | 'architecture'
  | 'ux'
  | 'research'
  | 'other'

export type ArtifactView = {
  /** Output-folder-relative path (`initiative-x/initiative-x.md`), the `doc.open` key. */
  path: string
  kind: ArtifactKind
  /** The frontmatter `title`, else the humanized file stem. */
  title: string
  status: 'complete' | 'in-progress'
}

/** Why the worker could not scan: the panel renders these localized. */
export type WarningCode = 'no-workspace' | 'unresolved-workspace' | 'remote-host' | 'wsl'

export type Warning = { code: WarningCode; detail?: string }

export type Snapshot = {
  generatedAt: string
  /** A workspace-level condition the worker could not scan past (no workspace, remote host, ...). */
  warning: Warning | null
  problems: Problem[]
  initiatives: InitiativeSummary[]
  /** `core.active_initiative` from the BMAD config, when it names a real initiative. */
  activeInitiative: string | null
  /** Workspace-wide counts over every initiative plus the backlog. */
  totals: { open: number; blocked: number }
  tree: { initiative: InitiativeSummary; epics: EpicView[]; backlog: TicketView[] } | null
  /** Planning docs across the workspace, sorted by kind then title. */
  artifacts: ArtifactView[]
}

export type BoardMatch = {
  /** The initiative the open `tickets.toml` belongs to, when it matched one. */
  initiative: string | null
  /** The epic whose breakdown matched, when the file was an epic's. */
  epic: string | null
}

export {}
declare module 'orca' {
  interface PluginRequests {
    /** The full view for one initiative (or the worker's pick) plus the workspace-wide lists. */
    'tree.get': { input: { initiative?: string }; output: Snapshot }
    /** Which initiative (and epic) an open `tickets.toml`'s content belongs to. */
    'board.match': { input: { text: string }; output: BoardMatch }
    /** Opens an initiative's `tickets.toml` in an editor tab (the Board view toggle is beside Source). */
    'board.open': { input: { initiative?: string }; output: { opened: boolean } }
    /** Opens a ticket's file (leaf .md, plan, or its breakdown) in an editor tab. */
    'ticket.open': { input: { key: string; initiative?: string }; output: { opened: boolean } }
    /** Opens a scanned artifact doc by its output-folder-relative path (whitelisted, no traversal). */
    'doc.open': { input: { path: string }; output: { opened: boolean } }
    /** The BMAD skills installed on this machine (worker scan of the agents' skill folders). */
    'skills.list': { output: { skills: DiscoveredSkill[] } }
    /** Agent kinds whose CLI exists on this machine. */
    'agents.detect': { output: { agents: string[] } }
    /** Launches a BMAD skill in an agent terminal, with the ticket's context when a key is given. */
    'skill.launch': {
      input: { skill: string; prompt?: string; key?: string; initiative?: string }
      output: { launched: boolean; agent?: string; error?: string }
    }
  }
  interface PluginPanelEvents {
    /** The worker rescan found new content; the panel answers with `tree.get`. */
    'tree.changed': { reason: 'scan' | 'workspace' | 'settings' }
  }
}
