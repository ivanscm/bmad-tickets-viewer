// The pure model: parses the BMAD repo store (tickets.toml, leaf files, plans, container files)
// the way the bmad-ticket skill's tickets.py does, resolves `after` dependencies and epic gates,
// derives states, and builds the panel's snapshot.
//
// No Node imports: everything reads through a MiniFs, so tests drive it from plain data and
// scan.ts supplies the real filesystem.

import { parse as parseToml, type TomlTable, type TomlValue } from '../vendor/smol-toml.mjs'
import {
  TICKET_STATES,
  type ArtifactKind,
  type ArtifactView,
  type BoardMatch,
  type DepView,
  type EpicView,
  type InitiativeSummary,
  type Problem,
  type Snapshot,
  type TicketState,
  type TicketType,
  type TicketView,
  type StateCounts,
  type Warning
} from '../protocol'

// ---------------------------------------------------------------- filesystem seam

export interface MiniFs {
  isFile(path: string): boolean
  listFiles(dir: string): string[]
  listDirs(dir: string): string[]
  readFile(path: string): string | null
}

// ---------------------------------------------------------------- constants (tickets.py)

const STATUSES = ['draft', 'ready-for-dev', 'in-progress', 'in-review', 'built', 'done', 'blocked', 'dropped']
const CONTAINER_STATUSES = ['in-progress', 'done', 'dropped']
/** Raw status -> state; `''` reads as backlog once a file or plan exists. */
const STATE_OF: Record<string, TicketState> = {
  '': 'backlog',
  draft: 'backlog',
  'ready-for-dev': 'backlog',
  'in-progress': 'in-progress',
  blocked: 'in-progress',
  'in-review': 'review',
  built: 'review',
  done: 'done',
  dropped: 'dropped'
}
const LEAF_TYPES = ['story', 'spike', 'bug']
const CONTAINER_TYPES = ['initiative', 'epic']
const BREAKDOWN = 'tickets.toml'
const LEAF_NAME_RE = /^(story|spike|bug)-(.+)\.md$/
const CROSS_RE = /^([0-9A-Za-z]+)\.([0-9A-Za-z]+)$/
const EPIC_RE = /^epic-[^/]+$/
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const QUOTED_COMMENT_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*#.*$/
const COMMENT_RE = /<!--[\s\S]*?-->/g
const UNKNOWN_RE = /^[ \t]*(?:[-*][ \t]+)?Unknown:[ \t]*(\S.*)$/gm
/** The TZ's field names, accepted as aliases of `after`. */
const AFTER_ALIASES = ['after', 'dependsOn', 'depends_on', 'blocked_by'] as const

// ---------------------------------------------------------------- frontmatter (the YAML subset tickets.py reads)

function scalar(value: string): TomlValue {
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    if (!inner) return []
    return inner.split(',').map((part) => scalar(part.trim()))
  }
  const last = value[value.length - 1]
  if (value.length >= 2 && value[0] === last && (value[0] === '"' || value[0] === "'")) {
    if (value[0] === '"') {
      try {
        return JSON.parse(value) as string
      } catch {
        // fall through to the manual strip
      }
    }
    return value[0] === '"' ? value.slice(1, -1) : value.slice(1, -1).replaceAll("''", "'")
  }
  if (value === 'true' || value === 'false') return value === 'true'
  if (/^-?\d+$/.test(value)) return parseInt(value, 10)
  return value
}

function parseFrontmatter(
  text: string,
  lenient: boolean,
  where: string,
  problems: Problem[]
): Record<string, TomlValue> | null {
  const match = FRONTMATTER_RE.exec(text)
  if (!match) return null
  const data: Record<string, TomlValue> = {}
  for (const line of match[1].split(/\r?\n/)) {
    if (lenient && (line[0] === ' ' || line[0] === '\t' || line.startsWith('- '))) continue
    if (line.trimStart().startsWith('- ')) {
      problems.push({ where, message: 'frontmatter lists must be inline: `key: [a, b]`' })
      continue
    }
    if (!line.trim() || line.trimStart().startsWith('#') || !line.includes(':')) continue
    const colon = line.indexOf(':')
    const key = line.slice(0, colon).trim()
    let value = line.slice(colon + 1).split('   #')[0].trim()
    const quoted = QUOTED_COMMENT_RE.exec(value)
    if (quoted) value = quoted[1]
    data[key] = scalar(value)
  }
  return data
}

function fileUnknown(text: string): string {
  const body = text.replace(FRONTMATTER_RE, '').replace(COMMENT_RE, '')
  const found = [...body.matchAll(UNKNOWN_RE)].map((m) => m[1].trim())
  return found.join('; ')
}

// ---------------------------------------------------------------- small helpers

function asId(value: unknown): string | number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^[0-9A-Za-z]+$/.test(value) && value !== 'true' && value !== 'false') {
    return /^\d+$/.test(value) ? parseInt(value, 10) : value
  }
  return null
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)
}

function flag(value: unknown): boolean {
  return str(value).toLowerCase() === 'true'
}

function asList(value: unknown): TomlValue[] | null {
  if (value === null || value === undefined || value === '') return []
  return Array.isArray(value) ? value : null
}

function afterList(source: Record<string, TomlValue>): TomlValue[] | null {
  for (const key of AFTER_ALIASES) {
    if (key in source) return asList(source[key])
  }
  return []
}

function sameId(a: string | number | null, b: string | number | null): boolean {
  return a !== null && b !== null && a === b
}

function stateCounts(rows: readonly RawRow[]): StateCounts {
  const counts = Object.fromEntries(TICKET_STATES.map((s) => [s, 0])) as StateCounts
  for (const row of rows) counts[row.state] += 1
  return counts
}

function progress(rows: readonly RawRow[]): { done: number; total: number } {
  const live = rows.filter((row) => row.state !== 'dropped')
  return { done: live.filter((row) => row.state === 'done').length, total: live.length }
}

// ---------------------------------------------------------------- rows (one folder: breakdown + files + plans)

type RawRow = {
  /** `<epic folder>/<id or file>`, set when the initiative resolves. */
  key: string
  epic: string
  id: string | number | null
  file: string | null
  plan: string | null
  fromEntry: boolean
  type: string | null
  title: string
  status: string
  trackerStatus: string
  state: TicketState
  description: string
  verify: string
  unknown: string
  risk: string
  hitl: boolean
  refined: boolean
  refine: boolean
  assignee: string
  blockedAt: string
  blockedReason: string
  covers: string[]
  afterRaw: TomlValue[]
  entryAfterRaw: TomlValue[] | null
  entryHitl: boolean | null
  /** Resolved below: `after` keys and the epic gates. */
  after: string[]
  gatedBy: string[]
  drift: string | null
}

type EpicModel = {
  slug: string
  id: string | number | null
  title: string
  status: string
  order: number
  folder: string
  rows: RawRow[]
  /** The epic container's own `after`, resolved into keys in resolveAll. */
  afterRaw: TomlValue[]
  gateKeys: string[]
}

type InitiativeModel = {
  slug: string
  title: string
  status: string
  /** `[[epic]]` tables, in build order: the epic ids refs resolve through. */
  epicIds: Map<string, string | number | null>
  epics: EpicModel[]
  backlog: RawRow[]
}

function newRow(epic: string, id: string | number | null): RawRow {
  return {
    key: '',
    epic,
    id,
    file: null,
    plan: null,
    fromEntry: false,
    type: null,
    title: '',
    status: '',
    trackerStatus: '',
    state: 'planned',
    description: '',
    verify: '',
    unknown: '',
    risk: '',
    hitl: false,
    refined: false,
    refine: false,
    assignee: '',
    blockedAt: '',
    blockedReason: '',
    covers: [],
    afterRaw: [],
    entryAfterRaw: null,
    entryHitl: null,
    after: [],
    gatedBy: [],
    drift: null
  }
}

function loadBreakdown(
  fs: MiniFs,
  folder: string,
  where: string,
  problems: Problem[]
): { entries: Record<string, TomlValue>[]; epics: Record<string, TomlValue>[]; hasEpics: boolean } | null {
  const path = `${folder}/${BREAKDOWN}`
  const text = fs.readFile(path)
  if (text === null) return null
  let data: TomlTable
  try {
    data = parseToml(text)
  } catch (error) {
    problems.push({ where: `${where}/${BREAKDOWN}`, message: str((error as Error).message) })
    return null
  }
  const out = { entries: [] as Record<string, TomlValue>[], epics: [] as Record<string, TomlValue>[], hasEpics: false }
  if ('next_id' in data && (typeof data.next_id !== 'number' || !Number.isInteger(data.next_id))) {
    problems.push({ where: `${where}/${BREAKDOWN}`, message: '`next_id` must be a whole number' })
  }
  for (const table of ['entry', 'epic'] as const) {
    const rows = data[table]
    if (rows === undefined) continue
    if (!Array.isArray(rows) || !rows.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r))) {
      problems.push({ where: `${where}/${BREAKDOWN}`, message: `write \`[[${table}]]\` tables, one per ${table}` })
      continue
    }
    for (const raw of rows as Record<string, TomlValue>[]) {
      if (asId(raw.id) === null) {
        problems.push({
          where: `${where}/${BREAKDOWN}`,
          message: `every ${table} needs an \`id\`: a number, or letters and digits`
        })
        continue
      }
      if (table === 'epic') {
        if (!raw.slug || typeof raw.slug !== 'string') {
          problems.push({ where: `${where}/${BREAKDOWN}`, message: `epic ${str(raw.id)} needs a \`slug\`` })
          continue
        }
        const after = asList(raw.after)
        if (after && after.some((a) => typeof a !== 'object' || a === null || Array.isArray(a))) {
          problems.push({
            where: `${where}/${BREAKDOWN}`,
            message: "an epic's `after` takes tables: [{ epic = <id or slug>, needs = \"...\" }]"
          })
        }
        out.epics.push(raw)
        out.hasEpics = true
      } else {
        out.entries.push(raw)
      }
    }
  }
  return out
}

/** The status/dependsOn fields the TZ names, tolerated when a tickets.toml carries them. */
function entryStatusOverride(entry: Record<string, TomlValue>): string {
  const status = str(entry.status)
  return status && (STATUSES as string[]).includes(status) ? status : ''
}

function loadFolder(fs: MiniFs, folder: string, epic: string, where: string, problems: Problem[]): RawRow[] {
  const rows: RawRow[] = []
  const byId = new Map<string | number, RawRow>()
  const unlisted = new Map<string | number, RawRow>()
  const stray: RawRow[] = []
  const plans: { name: string; fm: Record<string, TomlValue> }[] = []
  const breakdown = loadBreakdown(fs, folder, where, problems)

  for (const entry of breakdown?.entries ?? []) {
    const id = asId(entry.id)
    if (id === null) continue
    if (byId.has(id)) {
      problems.push({ where: `${where}/${BREAKDOWN}`, message: `two entries with id ${str(id)}` })
      continue
    }
    const type = str(entry.type)
    if (!LEAF_TYPES.includes(type)) {
      problems.push({
        where: `${where}/${BREAKDOWN}`,
        message: `entry ${str(id)} type ${JSON.stringify(type)} is not one of ${LEAF_TYPES.join(', ')}`
      })
      continue
    }
    const afterRaw = afterList(entry)
    if (afterRaw === null) {
      problems.push({ where: `${where}/${BREAKDOWN}`, message: `entry ${str(id)}: \`after\` must be a list` })
      continue
    }
    const row = newRow(epic, id)
    row.fromEntry = true
    row.type = type
    row.title = str(entry.title)
    row.description = str(entry.description)
    row.verify = str(entry.verify)
    row.unknown = str(entry.unknown)
    row.risk = str(entry.risk)
    row.hitl = flag(entry.hitl)
    row.refine = type === 'bug' || flag(entry.refine)
    row.covers = (asList(entry.covers) ?? []).map((c) => str(c))
    row.afterRaw = afterRaw
    const status = entryStatusOverride(entry)
    if (status) {
      row.status = status
      row.state = STATE_OF[status]
    }
    byId.set(id, row)
    rows.push(row)
  }

  const seen = new Set<string>()
  for (const name of fs.listFiles(folder).filter((n) => n.endsWith('.md')).sort()) {
    const text = fs.readFile(`${folder}/${name}`)
    if (text === null) continue
    const whereFile = `${where}/${name}`
    let fm = parseFrontmatter(text, true, whereFile, problems)
    if (!fm && text.startsWith('---') && LEAF_NAME_RE.test(name)) {
      problems.push({ where: whereFile, message: 'frontmatter does not close' })
      continue
    }
    if (!fm || !LEAF_TYPES.includes(str(fm.type))) {
      if (fm && 'ticket' in fm) plans.push({ name, fm })
      continue
    }
    fm = parseFrontmatter(text, false, whereFile, problems) ?? {}
    let status = str(fm.status)
    if (status && !(STATUSES as string[]).includes(status)) {
      problems.push({ where: whereFile, message: `status ${JSON.stringify(status)} is not one of ${STATUSES.join(', ')}` })
      status = ''
    }
    let trackerStatus = str(fm.tracker_status)
    if (trackerStatus && !['backlog', 'in-progress', 'review', 'done', 'dropped'].includes(trackerStatus)) {
      problems.push({
        where: whereFile,
        message: `tracker_status ${JSON.stringify(trackerStatus)} is not one of backlog, in-progress, review, done, dropped`
      })
      trackerStatus = ''
    }
    const id = asId(fm.id)
    if (id !== null) {
      if (seen.has(String(id))) {
        problems.push({ where: whereFile, message: `two leaf files share the id ${str(id)}` })
      }
      seen.add(String(id))
    }
    let row = (id !== null ? byId.get(id) : undefined) ?? undefined
    if (row === undefined) {
      row = newRow(epic, id)
      row.refine = true
      if (id === null) {
        stray.push(row)
      } else {
        unlisted.set(id, row)
      }
    } else {
      row.entryAfterRaw = row.afterRaw
      row.entryHitl = row.hitl
    }
    const afterRaw = afterList(fm)
    if (afterRaw === null) {
      problems.push({ where: whereFile, message: '`after` must be a list' })
    } else {
      row.afterRaw = afterRaw
    }
    row.file = name
    row.type = str(fm.type)
    row.title = str(fm.title) || row.title
    row.status = status
    row.trackerStatus = trackerStatus
    // tracker_status is itself a state; the leaf's own status maps through STATE_OF.
    row.state = trackerStatus ? (trackerStatus as TicketState) : STATE_OF[status]
    row.assignee = str(fm.assignee)
    row.refined = flag(fm.refined)
    row.refine = row.refine || str(fm.type) === 'bug'
    row.hitl = flag(fm.hitl)
    row.covers = Array.isArray(fm.covers) ? fm.covers.map((c) => str(c)) : row.covers
    row.risk = typeof fm.risk === 'string' ? fm.risk : row.risk
    row.blockedAt = str(fm.blocked_at)
    row.blockedReason = str(fm.blocked_reason)
    row.unknown = fileUnknown(text)
  }

  // Files the breakdown does not list follow it: ids sorted numbers-first, then strays by file name.
  const unlistedIds = [...unlisted.keys()].sort((a, b) => {
    const rank = (v: string | number) => (typeof v === 'number' ? 0 : 1)
    return rank(a) - rank(b) || (typeof a === 'number' && typeof b === 'number' ? a - b : str(a).localeCompare(str(b)))
  })
  for (const id of unlistedIds) {
    const row = unlisted.get(id)
    if (row) rows.push(row)
  }
  for (const row of stray.sort((a, b) => str(a.file).localeCompare(str(b.file)))) rows.push(row)
  joinPlans(rows, plans, where, problems)
  return rows
}

function joinPlans(
  rows: RawRow[],
  plans: { name: string; fm: Record<string, TomlValue> }[],
  where: string,
  problems: Problem[]
): void {
  for (const { name, fm } of plans) {
    const ticket = fm.ticket
    let row: RawRow | undefined
    const id = asId(ticket)
    if (id !== null) row = rows.find((r) => sameId(r.id, id))
    if (!row && typeof ticket === 'string' && ticket) {
      row = rows.find((r) => r.file === `${ticket}.md`)
    }
    if (!row) {
      problems.push({
        where: `${where}/${name}`,
        message: `ticket ${JSON.stringify(str(ticket))} names no entry or leaf file in ${where}; skipped`
      })
      continue
    }
    if (row.plan) {
      problems.push({
        where: `${where}/${name}`,
        message: `${row.plan} and ${name} are both plans for the same ticket; skipped`
      })
      continue
    }
    const fields = {
      status: str(fm.status),
      assignee: 'assignee' in fm ? str(fm.assignee) : row.assignee,
      blockedAt: str(fm.blocked_at),
      blockedReason: str(fm.blocked_reason)
    }
    if (fields.status && !(STATUSES as string[]).includes(fields.status)) {
      problems.push({
        where: `${where}/${name}`,
        message: `status ${JSON.stringify(fields.status)} is not one of ${STATUSES.join(', ')}; the ticket reads as blocked until the plan is fixed`
      })
      fields.status = 'blocked'
      fields.blockedReason = `${name} has an unknown status`
    }
    row.plan = name
    row.assignee = fields.assignee
    row.blockedAt = fields.blockedAt
    row.blockedReason = fields.blockedReason
    row.status = fields.status
    row.state = row.trackerStatus ? (row.trackerStatus as TicketState) : STATE_OF[fields.status]
  }
}

// ---------------------------------------------------------------- initiatives

function loadContainer(
  fs: MiniFs,
  folder: string,
  where: string,
  problems: Problem[]
): { title: string; status: string; afterRaw: TomlValue[] } | null {
  const path = `${folder}/${folder.split('/').pop()}.md`
  const text = fs.readFile(path)
  if (text === null) {
    problems.push({ where, message: `no ${folder.split('/').pop()}.md beside the folder` })
    return null
  }
  const fm = parseFrontmatter(text, false, `${where}/${folder.split('/').pop()}.md`, problems) ?? {}
  if (!CONTAINER_TYPES.includes(str(fm.type))) {
    problems.push({
      where,
      message: `type ${JSON.stringify(str(fm.type))} is not one of ${CONTAINER_TYPES.join(', ')}`
    })
    return null
  }
  let status = str(fm.status)
  if (status && !CONTAINER_STATUSES.includes(status)) {
    problems.push({
      where,
      message: `status ${JSON.stringify(status)} is not one of ${CONTAINER_STATUSES.join(', ')}`
    })
    status = ''
  }
  const afterRaw = afterList(fm)
  if (afterRaw === null) {
    problems.push({ where, message: '`after` must be a list' })
    return { title: str(fm.title), status, afterRaw: [] }
  }
  return { title: str(fm.title), status, afterRaw }
}

function isInitiativeDir(fs: MiniFs, path: string): boolean {
  const name = path.split('/').pop() ?? path
  if (!fs.isFile(`${path}/${name}.md`)) return false
  const text = fs.readFile(`${path}/${name}.md`)
  if (text === null) return false
  const problems: Problem[] = []
  const fm = parseFrontmatter(text, false, `${name}.md`, problems)
  return fm !== null && str(fm.type) === 'initiative'
}

function loadInitiative(fs: MiniFs, folder: string, problems: Problem[]): InitiativeModel | null {
  const slug = folder.split('/').pop() ?? folder
  const where = slug
  const container = loadContainer(fs, folder, where, problems)
  const breakdown = loadBreakdown(fs, folder, where, problems)

  const epicIds = new Map<string, string | number | null>()
  if (breakdown) {
    for (const epic of breakdown.epics) {
      const id = asId(epic.id)
      const slugName = str(epic.slug)
      if ([...epicIds.values()].some((v) => sameId(v, id))) {
        problems.push({ where: `${where}/${BREAKDOWN}`, message: `two epics with id ${str(id)}` })
        continue
      }
      if (epicIds.has(slugName)) {
        problems.push({ where: `${where}/${BREAKDOWN}`, message: `two epics with slug ${JSON.stringify(slugName)}` })
        continue
      }
      epicIds.set(slugName, id)
    }
  }

  // Epic folders, in build order first, then the rest of the disk's epic-* folders.
  const listed = [...epicIds.keys()]
  const onDisk = fs
    .listDirs(folder)
    .filter((d) => EPIC_RE.test(d))
    .filter((d) => fs.isFile(`${folder}/${d}/${d}.md`) || fs.isFile(`${folder}/${d}/${BREAKDOWN}`))
    .sort()
    .filter((d) => !listed.includes(d))
  const epicSlugs = [...listed.filter((d) => fs.isFile(`${folder}/${d}/${d}.md`) || fs.isFile(`${folder}/${d}/${BREAKDOWN}`)), ...onDisk]
  for (const slugName of listed.filter((d) => !epicSlugs.includes(d))) {
    problems.push({ where: `${where}/${BREAKDOWN}`, message: `epic ${JSON.stringify(slugName)} is listed in ${BREAKDOWN} but its folder is missing` })
  }

  const epics: EpicModel[] = []
  epicSlugs.forEach((epicSlug, index) => {
    const epicFolder = `${folder}/${epicSlug}`
    const epicContainer = loadContainer(fs, epicFolder, `${where}/${epicSlug}`, problems)
    const rows = loadFolder(fs, epicFolder, epicSlug, `${where}/${epicSlug}`, problems)
    const entry = breakdown?.epics.find((e) => str(e.slug) === epicSlug)
    epics.push({
      slug: epicSlug,
      id: epicIds.get(epicSlug) ?? null,
      title: epicContainer?.title ?? (entry ? str(entry.title) : epicSlug),
      status: epicContainer?.status ?? '',
      order: index,
      folder: epicFolder,
      rows,
      afterRaw: epicContainer?.afterRaw ?? [],
      gateKeys: []
    })
  })

  // An initiative without epics keeps [[entry]] tables (and leaf files) in its own folder.
  let ownRows: RawRow[] = []
  if (epics.length === 0) {
    ownRows = loadFolder(fs, folder, slug, where, problems)
  }

  const title = container?.title ?? slug
  const model: InitiativeModel = { slug, title, status: container?.status ?? '', epicIds, epics, backlog: [] }
  if (epics.length === 0 && ownRows.length > 0) {
    model.epics.push({
      slug,
      id: null,
      title,
      status: model.status,
      order: 0,
      folder,
      rows: ownRows,
      afterRaw: [],
      gateKeys: []
    })
  }
  return model
}

export type Scanned = {
  initiatives: InitiativeModel[]
  backlog: RawRow[]
  problems: Problem[]
  artifacts: ArtifactView[]
}

/** Walks the output folder: every initiative plus the shared backlog of standalone tickets. */
export function scanAll(fs: MiniFs, outputPath: string): Scanned {
  const problems: Problem[] = []
  const initiatives: InitiativeModel[] = []
  let backlog: RawRow[] = []
  if (!fs.listFiles(outputPath).length && !fs.listDirs(outputPath).length) {
    return { initiatives, backlog, problems, artifacts: [] }
  }
  for (const name of fs.listDirs(outputPath).sort()) {
    const path = `${outputPath}/${name}`
    if (name === 'backlog') {
      backlog = loadFolder(fs, path, 'backlog', 'backlog', problems)
      continue
    }
    if (isInitiativeDir(fs, path)) {
      const model = loadInitiative(fs, path, problems)
      if (model) initiatives.push(model)
    }
  }
  resolveAll(initiatives, problems)
  const artifacts = scanArtifacts(fs, outputPath, initiatives)
  return { initiatives, backlog, problems, artifacts }
}

// ---------------------------------------------------------------- artifacts (planning docs, not tickets)

/** Doc-name patterns -> kind; the first match wins. Containers are matched by their models, not here. */
const ARTIFACT_RULES: readonly (readonly [ArtifactKind, RegExp])[] = [
  ['brief', /(^|[-_.])brief([-_.]|$)/i],
  ['prd', /(^|[-_.])(prd|requirements)([-_.]|$)/i],
  ['architecture', /(^|[-_.])(architecture|arch|solution)([-_.]|$)/i],
  ['ux', /(^|[-_.])(ux|ui|design)([-_.]|$)/i],
  ['research', /(^|[-_.])(research|discovery)([-_.]|$)/i]
]

/** The panel groups by kind in this order. */
const ARTIFACT_ORDER: readonly ArtifactKind[] = ['initiative', 'brief', 'prd', 'architecture', 'ux', 'research', 'epic', 'other']

function walkMarkdown(fs: MiniFs, dir: string, out: string[]): void {
  for (const name of fs.listFiles(dir)) if (name.toLowerCase().endsWith('.md')) out.push(`${dir}/${name}`)
  for (const sub of fs.listDirs(dir)) walkMarkdown(fs, `${dir}/${sub}`, out)
}

function artifactStatus(fm: Record<string, TomlValue> | null): 'complete' | 'in-progress' {
  const status = str(fm?.status).toLowerCase()
  return status === 'done' || status === 'approved' || status === 'complete' ? 'complete' : 'in-progress'
}

/**
 * Every planning doc in the output folder: the initiative/epic container docs (from the scanned
 * models, so titles are exact) plus docs matching the name patterns. Tickets — leaf files and
 * their plans — are not artifacts. Paths are output-folder-relative, the `doc.open` key.
 */
export function scanArtifacts(fs: MiniFs, outputPath: string, initiatives: InitiativeModel[]): ArtifactView[] {
  const containers = new Map<string, { kind: ArtifactKind; title: string }>()
  for (const model of initiatives) {
    containers.set(`${outputPath}/${model.slug}/${model.slug}.md`, { kind: 'initiative', title: model.title })
    for (const epic of model.epics) {
      containers.set(`${epic.folder}/${epic.slug}.md`, { kind: 'epic', title: epic.title || epic.slug })
    }
  }
  const files: string[] = []
  walkMarkdown(fs, outputPath, files)
  const artifacts: ArtifactView[] = []
  for (const path of files.sort()) {
    const stem = path.slice(path.lastIndexOf('/') + 1, -'.md'.length)
    if (LEAF_NAME_RE.test(`${stem}.md`) || stem.endsWith('-plan')) continue
    const text = fs.readFile(path)
    // Lenient mode: an artifact with unusual frontmatter still lists, without problems.
    const fm = text === null ? null : parseFrontmatter(text, true, path, [])
    const known = containers.get(path)
    artifacts.push({
      path: path.slice(outputPath.length + 1),
      kind: known?.kind ?? ARTIFACT_RULES.find(([, re]) => re.test(stem))?.[0] ?? 'other',
      title: known?.title || str(fm?.title) || stem.replace(/[-_]+/g, ' ').trim(),
      status: artifactStatus(fm)
    })
  }
  return artifacts.sort(
    (a, b) =>
      ARTIFACT_ORDER.indexOf(a.kind) - ARTIFACT_ORDER.indexOf(b.kind) ||
      a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  )
}

// ---------------------------------------------------------------- resolving `after` (tickets.py semantics)

function resolveRefs(
  refs: TomlValue[],
  owner: { epic: string; id: string | number | null } | null,
  where: string,
  model: InitiativeModel,
  byKey: Map<string, RawRow>,
  problems: Problem[]
): string[] {
  const keys: string[] = []
  const epicIdToSlug = new Map<string, string>()
  for (const [slug, id] of model.epicIds) epicIdToSlug.set(String(id), slug)
  for (const ref of refs) {
    const text = str(ref)
    let key: string | null = null
    if (owner !== null && typeof ref === 'number' && Number.isInteger(ref)) {
      const hit = [...byKey.values()].find((r) => r.epic === owner.epic && sameId(r.id, ref))
      if (hit) key = hit.key
      else {
        problems.push({ where, message: `after ${str(ref)} names no entry in ${owner.epic}` })
        continue
      }
    }
    if (key === null && owner !== null && typeof ref === 'string') {
      const hit = [...byKey.values()].find(
        (r) => r.epic === owner.epic && ((r.id !== null && typeof r.id === 'string' && r.id === text) || (r.file !== null && (r.file === text || r.file === `${text}.md`)))
      )
      if (hit) key = hit.key
    }
    const cross = CROSS_RE.exec(text)
    if (key === null && cross) {
      const slug = epicIdToSlug.get(String(asId(cross[1])))
      if (slug) {
        const entryId = asId(cross[2])
        key = entryId !== null ? `${slug}/${entryId}` : null
        if (key !== null && !byKey.has(key)) {
          problems.push({ where, message: `after ${JSON.stringify(text)} names no entry in ${slug}` })
          continue
        }
      }
    }
    if (key === null && EPIC_RE.test(text)) {
      if (model.epics.some((e) => e.slug === text)) key = text
      else {
        problems.push({ where, message: `after ${JSON.stringify(text)} names no epic in this initiative` })
        continue
      }
    }
    if (key !== null && !keys.includes(key)) keys.push(key)
    if (key === null) {
      problems.push({ where, message: `after ${JSON.stringify(text)} matches no ticket` })
    }
  }
  return keys
}

function resolveAll(initiatives: InitiativeModel[], problems: Problem[]): void {
  for (const model of initiatives) {
    const byKey = new Map<string, RawRow>()
    for (const epic of model.epics) {
      for (const row of epic.rows) {
        row.key = `${row.epic}/${row.id ?? row.file}`
        byKey.set(row.key, row)
      }
    }
    const containers = new Map(model.epics.map((e) => [e.slug, e] as const))

    for (const epic of model.epics) {
      for (const row of epic.rows) {
        const where = row.file ? `${row.epic}/${row.file}` : `${row.epic}/${BREAKDOWN} entry ${str(row.id)}`
        row.after = resolveRefs(row.afterRaw, row, where, model, byKey, problems)
        if (row.entryAfterRaw !== null) {
          const entryAfter = resolveRefs(row.entryAfterRaw, row, where, model, byKey, problems)
          const differs =
            entryAfter.length !== row.after.length || [...entryAfter].sort().join('\n') !== [...row.after].sort().join('\n')
          const hitlDiffers = row.entryHitl !== null && row.entryHitl !== row.hitl
          if (differs || hitlDiffers) {
            row.drift = `the leaf file and its breakdown entry disagree (${[
              differs ? 'after' : null,
              hitlDiffers ? 'hitl' : null
            ]
              .filter(Boolean)
              .join(', ')})`
          }
        }
      }
    }

    for (const epic of model.epics) {
      epic.gateKeys = epic.afterRaw.length
        ? resolveRefs(epic.afterRaw, null, `${epic.slug}.md`, model, byKey, problems)
        : []
      for (const row of epic.rows) row.gatedBy = epic.gateKeys.filter((k) => k !== epic.slug)
    }

    checkCycles(model, byKey, problems)
  }
}

function checkCycles(model: InitiativeModel, byKey: Map<string, RawRow>, problems: Problem[]): void {
  const edges = new Map<string, string[]>()
  for (const row of byKey.values()) edges.set(row.key, [...row.after, ...row.gatedBy])
  // An epic node depends on its tickets and on the epics its container names.
  const members = new Map<string, string[]>()
  for (const epic of model.epics) {
    members.set(epic.slug, [...epic.rows.map((r) => r.key), ...epic.gateKeys])
  }
  const state = new Map<string, 'active' | 'done'>()
  const visit = (node: string, path: string[]): void => {
    if (state.get(node) === 'done') return
    if (state.get(node) === 'active') {
      problems.push({ where: model.slug, message: `dependency cycle through ${[...path, node].join(' -> ')}` })
      return
    }
    state.set(node, 'active')
    for (const next of edges.get(node) ?? members.get(node) ?? []) visit(next, [...path, node])
    state.set(node, 'done')
  }
  for (const node of edges.keys()) visit(node, [])
}

// ---------------------------------------------------------------- views

function epicStateOf(status: string): TicketState {
  if (status === 'done') return 'done'
  if (status === 'dropped') return 'dropped'
  if (status === 'in-progress') return 'in-progress'
  return 'planned'
}

function displayRef(fromEpic: string, key: string, model: InitiativeModel): string {
  const slash = key.indexOf('/')
  const slug = key.slice(0, slash)
  const tail = key.slice(slash + 1)
  if (slug === fromEpic) return tail
  const epicId = [...model.epicIds.entries()].find(([s]) => s === slug)?.[1]
  return epicId !== null && epicId !== undefined ? `${str(epicId)}.${tail}` : `${slug}/${tail}`
}

function depsOf(row: RawRow, model: InitiativeModel, byKey: Map<string, RawRow>, epicById: Map<string, EpicModel>): DepView[] {
  const deps: DepView[] = []
  const push = (key: string): void => {
    const container = epicById.get(key)
    if (container) {
      deps.push({
        ref: container.slug,
        kind: 'epic',
        state: epicStateOf(container.status),
        open: container.status !== 'done',
        targetKey: `epic:${container.slug}`,
        title: container.title
      })
      return
    }
    const dep = byKey.get(key)
    if (!dep) return
    deps.push({
      ref: displayRef(row.epic, key, model),
      kind: 'entry',
      state: dep.state,
      open: dep.state !== 'done' && dep.state !== 'review',
      targetKey: dep.key,
      title: dep.title
    })
  }
  for (const key of row.after) push(key)
  for (const key of row.gatedBy) push(key)
  return deps
}

export function ticketView(row: RawRow, model: InitiativeModel, byKey: Map<string, RawRow>, epicById: Map<string, EpicModel>): TicketView {
  const deps = depsOf(row, model, byKey, epicById)
  const unmet = deps.some((dep) => dep.open)
  const blocked = row.status === 'blocked' || row.blockedAt !== '' || (unmet && (row.state === 'backlog' || row.state === 'planned'))
  const ready =
    !blocked &&
    !unmet &&
    !row.unknown &&
    !(row.refine && !row.refined) &&
    (row.state === 'backlog' || row.state === 'planned')
  const epic = epicById.get(row.epic)
  const epicId = epic?.id
  const idPart = row.id !== null ? str(row.id) : (row.file?.replace(/\.md$/, '') ?? str(row.id))
  const ref = epicId !== null && epicId !== undefined && row.id !== null ? `${str(epicId)}.${idPart}` : idPart
  return {
    key: row.key,
    ref,
    epic: row.epic,
    type: (LEAF_TYPES.includes(str(row.type)) ? str(row.type) : 'story') as TicketType,
    title: row.title,
    state: row.state,
    status: row.status,
    description: row.description,
    verify: row.verify,
    assignee: row.assignee,
    risk: row.risk,
    hitl: row.hitl,
    blocked,
    blockedReason: row.blockedReason,
    unknown: row.unknown,
    drift: row.drift,
    deps,
    ready
  }
}

function epicView(epic: EpicModel, model: InitiativeModel, byKey: Map<string, RawRow>, epicById: Map<string, EpicModel>): EpicView {
  const tickets = epic.rows.map((row) => ticketView(row, model, byKey, epicById))
  const { done, total } = progress(epic.rows)
  return {
    slug: epic.slug,
    id: epic.id === null ? '' : str(epic.id),
    title: epic.title,
    status: epic.status,
    done,
    total,
    tickets
  }
}

function summaryOf(model: InitiativeModel, backlog: RawRow[]): InitiativeSummary {
  const rows = [...model.epics.flatMap((e) => e.rows), ...backlog]
  const counts = stateCounts(rows)
  const { done, total } = progress(rows)
  return { slug: model.slug, title: model.title, counts, done, total }
}

export function epicIndex(model: InitiativeModel): { byKey: Map<string, RawRow>; epicById: Map<string, EpicModel> } {
  const byKey = new Map<string, RawRow>()
  for (const epic of model.epics) for (const row of epic.rows) byKey.set(row.key, row)
  return { byKey, epicById: new Map(model.epics.map((e) => [e.slug, e] as const)) }
}

/** Workspace-wide counts over every initiative plus the backlog. */
export function workspaceTotals(scanned: Scanned): { open: number; blocked: number } {
  let open = 0
  let blocked = 0
  const countRows = (rows: RawRow[], model: InitiativeModel | null): void => {
    if (model) {
      const { byKey, epicById } = epicIndex(model)
      for (const row of rows) {
        const view = ticketView(row, model, byKey, epicById)
        if (view.state !== 'done' && view.state !== 'dropped') open += 1
        if (view.blocked) blocked += 1
      }
    } else {
      for (const row of rows) {
        if (row.state !== 'done' && row.state !== 'dropped') open += 1
        if (row.status === 'blocked' || row.blockedAt !== '') blocked += 1
      }
    }
  }
  for (const model of scanned.initiatives) countRows(model.epics.flatMap((e) => e.rows), model)
  countRows(scanned.backlog, null)
  return { open, blocked }
}

/**
 * Which initiative (and epic) an open `tickets.toml` belongs to: an initiative's breakdown is
 * matched by its set of `[[epic]]` slugs; an epic's by the exact `[[entry]]` sequence
 * (id, type, title, in build order).
 */
export function matchBoard(scanned: Scanned, text: string): BoardMatch {
  let data: TomlTable
  try {
    data = parseToml(text)
  } catch {
    return { initiative: null, epic: null }
  }
  const slugs = (Array.isArray(data.epic) ? data.epic : [])
    .map((e) => str((e as TomlTable)?.slug))
    .filter(Boolean)
  if (slugs.length > 0) {
    const unique = new Set(slugs)
    if (unique.size !== slugs.length) return { initiative: null, epic: null }
    const hit = scanned.initiatives.find((model) => {
      const known = [...model.epicIds.keys()]
      return known.length === slugs.length && slugs.every((s) => known.includes(s))
    })
    return hit ? { initiative: hit.slug, epic: null } : { initiative: null, epic: null }
  }
  const entries = Array.isArray(data.entry) ? data.entry : []
  if (entries.length === 0) return { initiative: null, epic: null }
  const signature = (rows: { id: string | number | null; type: string | null; title: string }[]): string =>
    rows.map((r) => `${str(r.id)}\u0000${str(r.type)}\u0000${r.title}`).join('\u0001')
  const wanted = signature(
    entries.map((e) => ({ id: asId((e as TomlTable)?.id), type: str((e as TomlTable)?.type), title: str((e as TomlTable)?.title) }))
  )
  for (const model of scanned.initiatives) {
    for (const epic of model.epics) {
      // Compare against the breakdown's own entries: leaf files beside them may not be listed.
      if (signature(epic.rows.filter((row) => row.fromEntry)) === wanted) {
        return { initiative: model.slug, epic: epic.slug }
      }
    }
  }
  return { initiative: null, epic: null }
}

export function snapshotFor(
  scanned: Scanned,
  requested: string | undefined,
  generatedAt: string,
  warning: Warning | null,
  activeInitiative?: string | null
): Snapshot {
  const initiatives = scanned.initiatives.map((model) => summaryOf(model, scanned.backlog))
  const fallback = activeInitiative && initiatives.some((i) => i.slug === activeInitiative) ? activeInitiative : null
  const pick =
    (requested ? scanned.initiatives.find((m) => m.slug === requested) : undefined) ??
    (fallback ? scanned.initiatives.find((m) => m.slug === fallback) : undefined) ??
    scanned.initiatives[0] ??
    null
  let tree: Snapshot['tree'] = null
  if (pick) {
    const { byKey, epicById } = epicIndex(pick)
    tree = {
      initiative: summaryOf(pick, scanned.backlog),
      epics: [...pick.epics]
        .sort((a, b) => a.order - b.order)
        .map((epic) => epicView(epic, pick, byKey, epicById)),
      backlog: scanned.backlog.map((row) => ticketView(row, pick, byKey, epicById))
    }
  }
  return {
    generatedAt,
    warning,
    problems: scanned.problems,
    initiatives,
    activeInitiative: fallback,
    totals: workspaceTotals(scanned),
    tree,
    artifacts: scanned.artifacts
  }
}
