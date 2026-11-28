// The plugin's worker. Orca starts it on the panel's first plugin.request; a save restarts it
// and drops its in-memory state, so `activate` rescans from scratch and the panel's `tree.get`
// rescans when the cache went stale (the watcher may have slept with the worker).
//
// Reads are read-only: the worker never writes to the workspace. Write-shaped calls are only
// `editor.open` (workspace:write) and `agent.launch` (agent:launch), which open tabs.
import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Snapshot, WarningCode } from '../protocol'
import { strings } from '../i18n'
import { buildPrompt, type SkillContext } from '../skills'
import { epicIndex, matchBoard, scanAll, snapshotFor, ticketView, workspaceTotals, type Scanned } from './model'
import { nodeMiniFs, readActiveInitiative, resolveOutputFolder, resolveWorkspacePath } from './scan'
import { detectAgents, discoverSkills } from './skills'
import { watchDirs, type WatchHandle } from './watch'

/** `fs.watch` events coalesce into one rescan (the TZ's ~200ms debounce). */
const DEBOUNCE_MS = 200
/** Past this age a `tree.get` rescans first: a slept worker missed its watcher events. */
const STALE_MS = 1500

type Cache = {
  scannedAt: number
  workspaceId: string | null
  rootPath: string | null
  outputPath: string | null
  /** The output folder relative to the workspace root: what `editor.open` takes. */
  outputRel: string | null
  warningCode: WarningCode | null
  warningDetail: string | null
  scanned: Scanned
  /** `core.active_initiative` from the BMAD config, when present. */
  activeInitiative: string | null
  /** The stable payload the last posted change carried; `generatedAt` is not in it. */
  fingerprint: string
}

let orca: OrcaWorkerApi
let cache: Cache | null = null
let watch: WatchHandle | null = null
let watchedPath: string | null = null
let timer: ReturnType<typeof setTimeout> | null = null
/** Serializes scans; every caller awaits its own run. */
let queue: Promise<void> = Promise.resolve()
/** Bumped by deactivate: a scan that started before it must not write state afterwards. */
let scanEpoch = 0
const disposables: { dispose(): void }[] = []

export default function activate(app: OrcaWorkerApi): void {
  orca = app
  orca.panels.handle('tree.get', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return snapshot(input?.initiative)
  })
  orca.panels.handle('board.match', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return matchBoard(cache?.scanned ?? { initiatives: [], backlog: [], problems: [], artifacts: [] }, input?.text ?? '')
  })
  orca.panels.handle('board.open', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return openPath(boardFile(input?.initiative))
  })
  orca.panels.handle('ticket.open', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return openPath(ticketFile(input?.key, input?.initiative))
  })
  orca.panels.handle('doc.open', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return openPath(docFile(input?.path))
  })
  orca.panels.handle('skills.list', async () => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return {
      skills: discoverSkills(nodeMiniFs(), nodeHome(), cache?.rootPath ?? null)
    }
  })
  orca.panels.handle('agents.detect', async () => ({ agents: detectAgents() }))
  orca.panels.handle('skill.launch', async (input) => {
    if (!cache || Date.now() - cache.scannedAt > STALE_MS) await rescan()
    return launchSkill(input ?? {})
  })
  disposables.push(orca.events.on('workspace.changed', () => rescan()))
  disposables.push(orca.settings.onDidChange(() => rescan()))
  void rescan()
}

export async function deactivate(): Promise<void> {
  scanEpoch += 1
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  while (disposables.length) disposables.pop()?.dispose()
  watch?.dispose()
  watch = null
  watchedPath = null
  cache = null
}

/** Runs a scan, serialized behind any running one; concurrent callers all wait their turn. */
function rescan(): Promise<void> {
  const run = queue.then(doScan)
  queue = run.catch(() => undefined)
  return run
}

async function doScan(): Promise<void> {
  const epoch = scanEpoch
  try {
    const { path, workspaceId, warningCode, warningDetail } = await resolveWorkspacePath(orca)
    if (epoch !== scanEpoch) return
    const fs = nodeMiniFs()
    let scanned: Scanned = { initiatives: [], backlog: [], problems: [], artifacts: [] }
    let outputPath: string | null = null
    let outputRel: string | null = null
    let active: string | null = null
    if (path) {
      const setting = await orca.settings.get('outputFolder')
      const output = resolveOutputFolder(path, fs, typeof setting === 'string' ? setting : '_bmad-output')
      outputPath = output.abs
      outputRel = output.rel
      scanned = scanAll(fs, outputPath)
      active = readActiveInitiative(fs, path)
    }
    if (epoch !== scanEpoch) return
    const totals = workspaceTotals(scanned)
    const fingerprint = JSON.stringify({ warningCode, warningDetail, scanned, active, totals })
    const changed = cache === null || cache.fingerprint !== fingerprint
    // Re-check right before the side effects: deactivate may have happened during the awaits
    // above — watchers and cached state must not outlive this worker generation.
    if (epoch !== scanEpoch) return
    rewatch(path, outputPath)
    cache = {
      scannedAt: Date.now(),
      workspaceId,
      rootPath: path,
      outputPath,
      outputRel,
      warningCode,
      warningDetail,
      scanned,
      activeInitiative: active,
      fingerprint
    }
    if (changed) {
      await orca.storage.set('bmad:rev', { at: Date.now() })
      orca.panels.post('tree.changed', { reason: 'scan' })
    }
    await updateStatusBar(totals)
  } catch (error) {
    orca.log(`BMAD rescan failed: ${String((error as Error).message)}`)
  }
}

function rewatch(rootPath: string | null, outputPath: string | null): void {
  const fs = nodeMiniFs()
  const targets =
    rootPath && outputPath
      ? [outputPath, `${rootPath}/_bmad/custom`].filter(
          (target) => fs.listDirs(target).length > 0 || fs.listFiles(target).length > 0
        )
      : []
  const key = targets.join('|')
  if (watchedPath === key) return
  watch?.dispose()
  watch = null
  watchedPath = key
  if (targets.length === 0) return
  watch = watchDirs(
    targets,
    () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void rescan()
      }, DEBOUNCE_MS)
    },
    (message) => orca.log(message)
  )
}

function snapshot(requested?: string): Snapshot {
  if (!cache) {
    return {
      generatedAt: new Date().toISOString(),
      warning: null,
      problems: [],
      initiatives: [],
      activeInitiative: null,
      totals: { open: 0, blocked: 0 },
      tree: null,
      artifacts: []
    }
  }
  const warning = cache.warningCode
    ? { code: cache.warningCode, ...(cache.warningDetail ? { detail: cache.warningDetail } : {}) }
    : null
  return snapshotFor(cache.scanned, requested, new Date().toISOString(), warning, cache.activeInitiative)
}

// ---------------------------------------------------------------- opening files (workspace:write)

/** `editor.open` takes a workspace-relative path and only opens a tab; nothing is written. */
async function openPath(file: string | null): Promise<{ opened: boolean }> {
  if (!file || !cache?.workspaceId) return { opened: false }
  try {
    await orca.host.call('editor.open', { workspaceId: cache.workspaceId, path: file })
    return { opened: true }
  } catch (error) {
    orca.log(`cannot open ${file}: ${String((error as Error).message)}`)
    return { opened: false }
  }
}

/** The initiative's breakdown, which the Board view toggle offers beside Source. */
function boardFile(initiative?: string): string | null {
  if (!cache || !cache.outputRel) return null
  const slug = initiative ?? snapshot().tree?.initiative.slug
  if (!slug) return null
  const model = cache.scanned.initiatives.find((m) => m.slug === slug)
  if (!model) return null
  return `${cache.outputRel}/${slug}/tickets.toml`
}

/** A ticket's best file: the leaf .md, else its plan, else its epic's breakdown. */
function ticketFile(key?: string, initiative?: string): string | null {
  if (!cache || !cache.outputRel || !key) return null
  if (key.startsWith('epic:')) {
    const slug = key.slice('epic:'.length)
    const model =
      cache.scanned.initiatives.find((m) => m.epics.some((e) => e.slug === slug)) ??
      (initiative ? cache.scanned.initiatives.find((m) => m.slug === initiative) : undefined)
    return model ? `${cache.outputRel}/${model.slug}/${slug}/tickets.toml` : null
  }
  const slash = key.indexOf('/')
  if (slash <= 0) return null
  const folder = key.slice(0, slash)
  const idOrFile = key.slice(slash + 1)
  const model = cache.scanned.initiatives.find((m) => m.epics.some((e) => e.slug === folder))
  const rows = model
    ? model.epics.filter((e) => e.slug === folder).flatMap((e) => e.rows)
    : folder === 'backlog'
      ? cache.scanned.backlog
      : []
  const row = rows.find((r) => r.id !== null && String(r.id) === idOrFile) ?? rows.find((r) => r.file === idOrFile)
  if (!row) return null
  // Epic tickets live inside their initiative's folder; backlog rows sit directly in backlog/.
  const initiativePart = model ? `${model.slug}/` : ''
  if (row.file) return `${cache.outputRel}/${initiativePart}${row.epic}/${row.file}`
  if (row.plan) return `${cache.outputRel}/${initiativePart}${row.epic}/${row.plan}`
  return `${cache.outputRel}/${initiativePart}${row.epic}/tickets.toml`
}

/**
 * A scanned artifact's workspace-relative file, resolved through the whitelist instead of path
 * math: only paths the artifact scan itself produced open, so nothing outside the output folder
 * is reachable (the `..` guard below is belt and braces on top of that).
 */
function docFile(path?: string): string | null {
  if (!cache || !cache.outputRel || !path) return null
  const clean = path.replaceAll('\\', '/')
  if (clean.includes('..') || clean.startsWith('/') || /^[A-Za-z]:/.test(clean)) return null
  if (!cache.scanned.artifacts.some((artifact) => artifact.path === clean)) return null
  return `${cache.outputRel}/${clean}`
}

// ---------------------------------------------------------------- BMAD skills (agent:launch)

function nodeHome(): string {
  return homedir()
}

/** ref/title/epic of a ticket or an epic node, for the skill prompt. */
function ticketInfo(key: string): { ref: string; title: string; epic: string } | null {
  if (!cache) return null
  if (key.startsWith('epic:')) {
    const slug = key.slice('epic:'.length)
    const model = cache.scanned.initiatives.find((m) => m.epics.some((e) => e.slug === slug))
    if (!model) return null
    return { ref: slug, title: model.epics.find((e) => e.slug === slug)?.title ?? slug, epic: model.slug }
  }
  const slash = key.indexOf('/')
  if (slash <= 0) return null
  const folder = key.slice(0, slash)
  const idOrFile = key.slice(slash + 1)
  const model = cache.scanned.initiatives.find((m) => m.epics.some((e) => e.slug === folder))
  const rows = model
    ? model.epics.filter((e) => e.slug === folder).flatMap((e) => e.rows)
    : folder === 'backlog'
      ? cache.scanned.backlog
      : []
  const row = rows.find((r) => r.id !== null && String(r.id) === idOrFile) ?? rows.find((r) => r.file === idOrFile)
  if (!row || !model) return null
  const { byKey, epicById } = epicIndex(model)
  const view = ticketView(row, model, byKey, epicById)
  return { ref: view.ref, title: view.title, epic: view.epic }
}

async function resolveAgent(): Promise<string> {
  const stored = await orca.storage.get('bmad:agent')
  if (typeof stored === 'string' && stored) return stored
  const setting = await orca.settings.get('agent')
  if (typeof setting === 'string' && setting.trim()) return setting.trim()
  return detectAgents()[0] ?? 'claude'
}

async function launchSkill(input: { skill?: string; prompt?: string; key?: string; initiative?: string }): Promise<{
  launched: boolean
  agent?: string
  error?: string
}> {
  const skill = input.skill?.trim()
  if (!skill || !cache?.workspaceId) return { launched: false, error: 'no workspace or skill' }
  const ctx: SkillContext = { userPrompt: input.prompt, initiative: input.initiative }
  if (input.key) {
    ctx.path = ticketFile(input.key, input.initiative) ?? undefined
    const info = ticketInfo(input.key)
    if (info) {
      ctx.ref = info.ref
      ctx.title = info.title
      ctx.epic = info.epic
    }
  }
  const agent = await resolveAgent()
    try {
      const { terminalId } = await orca.host.call('agent.launch', {
        workspaceId: cache.workspaceId,
        agent,
        prompt: buildPrompt(skill, ctx)
      })
      if (orca.host.has('terminal.focus')) {
        try {
          await orca.host.call('terminal.focus', { terminalId })
        } catch {
          // the terminal opened in the background; focusing is best-effort
        }
      }
      return { launched: true, agent }
  } catch (error) {
    const message = String((error as Error).message)
    orca.log(`skill.launch failed: ${message}`)
    return { launched: false, error: message }
  }
}

async function updateStatusBar(totals: { open: number; blocked: number }): Promise<void> {
  if (!orca.host.has('statusBar.update')) return
  const { open, blocked } = totals
  // The panel publishes its language into storage (the worker has no locale of its own).
  let lang: 'en' | 'ru' = 'en'
  try {
    if ((await orca.storage.get('bmad:lang')) === 'ru') lang = 'ru'
  } catch {
    // default English
  }
  const t = strings(lang)
  try {
    await orca.host.call('statusBar.update', {
      id: 'bmad-status',
      text: `BMAD: ${open} ${t.sbOpen}${blocked > 0 ? ` · ${blocked} ${t.sbBlocked}` : ''}`,
      tone: blocked > 0 ? 'danger' : 'neutral',
      tooltip: `BMAD: ${open} ${t.sbOpen} / ${blocked} ${t.sbBlocked}`
    })
  } catch (error) {
    orca.log(`statusBar.update failed: ${String((error as Error).message)}`)
  }
}
