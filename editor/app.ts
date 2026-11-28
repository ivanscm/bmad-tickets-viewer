// The BMAD Board: the custom editor Orca offers beside Source for any tickets.toml.
// Read-only by construction — it never calls doc.change; everything it shows comes from the
// worker (board.match + tree.get), and navigation goes back through ticket.open/board.open.
import {
  STATE_GLYPH,
  TICKET_STATES,
  type Snapshot,
  type StateCounts,
  type TicketState,
  type TicketType,
  type TicketView
} from '../src/protocol'
import { resolveLang, strings, type Strings } from '../src/i18n'
import { roleForState, skillForRole, ticketSkills, type DiscoveredSkill } from '../src/skills'
import type { OrcaFrameApi } from './orca-frame'

const orca: OrcaFrameApi = window.orca
const root = document.getElementById('root') as HTMLElement

type Match = { initiative: string | null; epic: string | null }

let match: Match = { initiative: null, epic: null }
let snapshot: Snapshot | null = null
let lastRev = ''
let skillsCache: DiscoveredSkill[] | null = null
let lang: 'en' | 'ru' = 'en'
const filters = { epic: '', type: '', query: '', hideClosed: false }

async function detectLang(): Promise<void> {
  try {
    const out = (await orca.host.call('settings.get', {})) as { settings?: Record<string, unknown> } | null
    lang = resolveLang(out?.settings?.language, orca.locale ?? 'en')
  } catch {
    lang = resolveLang(undefined, orca.locale ?? 'en')
  }
}

/** Renders whatever the current state says; every event path funnels here. */
function render(): void {
  try {
    if (!match.initiative) return renderHint()
    if (!snapshot || !snapshot.tree) return renderLoading()
    root.replaceChildren(buildBoard(snapshot))
  } catch (error) {
    console.error('BMAD Board render failed', error)
  }
}

function renderHint(): void {
  const t = strings(lang)
  root.replaceChildren(
    el('div', { class: 'hint' },
      el('h2', {}, t.noMatchTitle),
      el('p', {}, t.noMatchHint)
    )
  )
}

function renderLoading(): void {
  root.replaceChildren(el('div', { class: 'loading' }, strings(lang).loadingBoard))
}

async function refresh(): Promise<void> {
  await detectLang()
  if (!match.initiative) return renderHint()
  snapshot = await orca.plugin.request<Snapshot>('tree.get', { initiative: match.initiative })
  render()
}

async function rematch(): Promise<void> {
  const doc = await orca.document.get()
  const text = doc.content.kind === 'text' ? (doc.content.text ?? '') : ''
  match = await orca.plugin.request<Match>('board.match', { text })
  if (skillsCache === null) {
    try {
      skillsCache = (await orca.plugin.request<{ skills: DiscoveredSkill[] }>('skills.list', {})).skills
    } catch {
      skillsCache = []
    }
  }
  await refresh()
}

// ---- data plumbing: worker posts, a storage rev poll (in case posts skip editors), file edits

try {
  orca.plugin.on('tree.changed', () => void refresh())
} catch (error) {
  console.warn('plugin.on unavailable', error)
}

async function pollRev(): Promise<void> {
  try {
    const out = (await orca.host.call('storage.get', { key: 'bmad:rev' })) as { value?: { at?: number } } | null
    const rev = String(out?.value?.at ?? '')
    if (rev && rev !== lastRev) {
      lastRev = rev
      await refresh()
    }
  } catch {
    // the storage call failing is not worth surfacing; the next poll retries
  }
}
setInterval(() => void pollRev(), 2000)

try {
  orca.document.onDidChange(() => void rematch())
} catch (error) {
  console.warn('document.onDidChange unavailable', error)
}

// Native dropdown popups paint with system colors: follow Orca's color scheme or the dark
// theme shows a white popup with light text.
function applyColorScheme(): void {
  const bg = getComputedStyle(document.body).backgroundColor // the resolved --orca-background
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(bg)
  const luminance = match ? (0.2126 * Number(match[1]) + 0.7152 * Number(match[2]) + 0.0722 * Number(match[3])) / 255 : 0
  document.documentElement.style.colorScheme = luminance < 0.5 ? 'dark' : 'light'
}
try {
  orca.on('theme', () => applyColorScheme())
} catch (error) {
  console.warn('theme events unavailable', error)
}

void rematch()
applyColorScheme()

// ---- navigation

async function openTicket(key: string): Promise<void> {
  await orca.plugin.request('ticket.open', { key, initiative: match.initiative ?? undefined })
}

function navigate(targetKey: string): void {
  const card = root.querySelector<HTMLElement>(`[data-key="${cssEscape(targetKey)}"]`)
  if (!card) {
    void openTicket(targetKey)
    return
  }
  card.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  card.classList.add('flash')
  window.setTimeout(() => card.classList.remove('flash'), 1600)
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

// ---- dom builders

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value
    else node.setAttribute(key, value)
  }
  for (const child of children) {
    if (child === null || child === undefined) continue
    node.append(child instanceof Node ? child : document.createTextNode(child))
  }
  return node
}

/** Ribbon order: finished work first, the dropped tail last. */
const RIBBON_ORDER: readonly TicketState[] = ['done', 'review', 'in-progress', 'planned', 'backlog', 'dropped']

/** The state's ticket refs, up to ten, for a segment/legend tooltip. */
function stateTooltip(state: TicketState, tickets: TicketView[], t: Strings): string {
  const refs = tickets.filter((ticket) => ticket.state === state).map((ticket) => ticket.ref)
  const shown = refs.slice(0, 10).join(', ')
  const more = refs.length > 10 ? ` +${refs.length - 10}` : ''
  return `${t.states[state]}: ${shown}${more}`
}

function buildRibbon(counts: StateCounts, tickets: TicketView[], t: Strings): HTMLElement {
  const total = RIBBON_ORDER.reduce((sum, state) => sum + (counts[state] ?? 0), 0)
  const ribbon = el('div', {
    class: 'ribbon',
    role: 'img',
    'aria-label': RIBBON_ORDER.filter((state) => (counts[state] ?? 0) > 0)
      .map((state) => `${counts[state]} ${t.states[state]}`)
      .join(', ')
  })
  for (const state of RIBBON_ORDER) {
    const n = counts[state] ?? 0
    if (n === 0) continue
    ribbon.append(
      el('div', {
        class: `ribbon-seg state-${state}`,
        title: stateTooltip(state, tickets, t),
        style: `width:${((n / total) * 100).toFixed(2)}%`
      })
    )
  }
  return ribbon
}

function buildLegend(counts: StateCounts, tickets: TicketView[], t: Strings): HTMLElement {
  const legend = el('div', { class: 'legend' })
  for (const state of RIBBON_ORDER) {
    const n = counts[state] ?? 0
    if (n === 0) continue
    legend.append(
      el('span', { class: 'legend-item', title: stateTooltip(state, tickets, t) },
        el('span', { class: `legend-dot state-${state}` }),
        el('span', {}, `${n} ${t.states[state]}`)
      )
    )
  }
  return legend
}

/** «5m» / «5 мин» — the board redraws on every change, so no self-updating clock is needed. */
function fmtAgo(iso: string, t: Strings): string {
  const ms = Date.now() - Date.parse(iso)
  if (!(ms >= 0)) return t.justNow
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return t.justNow
  if (mins < 60) return `${mins}${t.agoUnits.m}`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}${t.agoUnits.h}`
  return `${Math.floor(hours / 24)}${t.agoUnits.d}`
}

function buildBoard(snapshot: Snapshot): DocumentFragment {
  const t = strings(lang)
  const frag = document.createDocumentFragment()
  const tree = snapshot.tree!
  const live = tree.epics.reduce((sum, epic) => sum + epic.total, 0)
  const done = tree.epics.reduce((sum, epic) => sum + epic.done, 0)
  const allTickets = [...tree.epics.flatMap((epic) => epic.tickets), ...tree.backlog]

  const header = el('div', { class: 'head' },
    el('div', { class: 'head-row' },
      el('h1', {}, tree.initiative.title),
      el('span', {
        class: 'updated',
        title: new Date(snapshot.generatedAt).toLocaleString()
      }, `${t.updated}: ${fmtAgo(snapshot.generatedAt, t)}`)
    )
  )
  if (live > 0) {
    header.append(
      buildRibbon(tree.initiative.counts, allTickets, t),
      buildLegend(tree.initiative.counts, allTickets, t)
    )
  }
  if (snapshot.problems.length > 0) {
    const details = el('details', { class: 'problems' })
    details.append(el('summary', {}, `${t.problems} (${snapshot.problems.length})`))
    const list = el('ul', {})
    for (const problem of snapshot.problems.slice(0, 30)) {
      list.append(el('li', {}, `${problem.where}: ${problem.message}`))
    }
    details.append(list)
    header.append(details)
  }
  frag.append(header)

  const toolbar = el('div', { class: 'toolbar' })
  const epicSelect = el('select', { title: t.initiatives },
    el('option', { value: '' }, t.allEpics),
    ...tree.epics.map((epic) => el('option', { value: epic.slug }, epic.title))
  )
  epicSelect.addEventListener('change', () => {
    filters.epic = epicSelect.value
    render()
  })
  if (filters.epic) epicSelect.value = filters.epic
  toolbar.append(epicSelect)

  const typeSelect = el('select', { title: t.allTypes },
    el('option', { value: '' }, t.allTypes),
    ...(['story', 'spike', 'bug'] as const).map((kind) => el('option', { value: kind }, t.types[kind]))
  )
  typeSelect.addEventListener('change', () => {
    filters.type = typeSelect.value
    render()
  })
  if (filters.type) typeSelect.value = filters.type
  toolbar.append(typeSelect)

  const search = el('input', { type: 'search', placeholder: t.searchTitle, title: t.searchTitle })
  search.addEventListener('input', () => {
    filters.query = search.value.trim().toLowerCase()
    render()
  })
  if (filters.query) search.value = filters.query
  toolbar.append(search)

  const hideLabel = el('label', { class: 'hide' })
  const hideBox = el('input', { type: 'checkbox' })
  // The toolbar rebuilds on every render; restore the checked state or the toggle looks stuck.
  hideBox.checked = filters.hideClosed
  hideBox.addEventListener('change', () => {
    filters.hideClosed = hideBox.checked
    render()
  })
  hideLabel.append(hideBox, t.hideClosed)
  toolbar.append(hideLabel)
  frag.append(toolbar)

  const tickets: TicketView[] = [
    ...tree.epics.filter((epic) => !filters.epic || epic.slug === filters.epic).flatMap((epic) => epic.tickets),
    ...tree.backlog
  ]
  const visible = tickets.filter((ticket) => {
    if (filters.type && ticket.type !== filters.type) return false
    if (filters.hideClosed && (ticket.state === 'done' || ticket.state === 'dropped')) return false
    if (filters.query && !`${ticket.ref} ${ticket.title} ${ticket.description}`.toLowerCase().includes(filters.query)) return false
    return true
  })
  const columns = TICKET_STATES.map((state) => ({
    key: state,
    label: `${STATE_GLYPH[state]} ${t.states[state]}`,
    tickets: visible.filter((ticket) => ticket.state === state)
  }))
  const other = visible.filter((ticket) => !TICKET_STATES.includes(ticket.state))
  if (other.length > 0) columns.push({ key: '__other', label: t.other, tickets: other })

  const board = el('div', { class: 'board' })
  for (const column of columns) {
    if (column.tickets.length === 0) continue
    const col = el('div', { class: 'col' })
    col.append(el('h2', {}, `${column.label} `, el('span', { class: 'n' }, `${column.tickets.length}`)))
    for (const ticket of column.tickets) col.append(buildCard(ticket))
    board.append(col)
  }
  if (visible.length === 0) board.append(el('div', { class: 'hint' }, el('p', {}, t.noTicketsMatch)))
  frag.append(board)
  return frag
}

/** The card's ⋮ button: opens a themed menu of the ticket-scoped skills, state-mapped first. */
function buildSkillButton(ticket: TicketView, t: Strings, card: HTMLElement): HTMLButtonElement | null {
  const skills = ticketSkills(skillsCache ?? [])
  if (skills.length === 0) return null
  const primary = skillForRole(skills, roleForState(ticket.state))
  const others = skills.filter((skill) => skill !== primary)
  const dots = el('button', { class: 'card-dots', type: 'button', title: t.skillMenu }, '⋮')
  dots.addEventListener('click', (event) => {
    event.stopPropagation()
    const open = card.querySelector('.card-menu')
    if (open) {
      open.remove()
      return
    }
    closeCardMenus()
    const menu = el('div', { class: 'card-menu' })
    for (const skill of primary ? [primary, ...others] : others) {
      const item = el('button', {
        class: 'card-menu-item',
        type: 'button',
        title: skill.description || undefined
      }, skill === primary ? `▶ ${skill.name}` : skill.name)
      item.addEventListener('click', (e) => {
        e.stopPropagation()
        menu.remove()
        void launchBoardSkill(skill.name, ticket.key)
      })
      menu.append(item)
    }
    card.append(menu)
    window.setTimeout(() => {
      document.addEventListener('click', closeCardMenus, { once: true })
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeCardMenus()
      }, { once: true })
    }, 0)
  })
  return dots
}

function closeCardMenus(): void {
  for (const menu of root.querySelectorAll('.card-menu')) menu.remove()
}

let errorTimer: number | undefined

function showBoardError(message: string): void {
  const t = strings(lang)
  let box = root.querySelector<HTMLElement>('.board-error')
  if (!box) {
    box = el('div', { class: 'board-error' })
    const toolbar = root.querySelector('.toolbar')
    toolbar?.insertAdjacentElement('afterend', box)
  }
  box.textContent = `${t.launchFailed}: ${message}`
  window.clearTimeout(errorTimer)
  errorTimer = window.setTimeout(() => box?.remove(), 4000)
}

async function launchBoardSkill(skill: string, key: string): Promise<void> {
  try {
    const answer = await orca.plugin.request<{ launched: boolean; error?: string }>('skill.launch', {
      skill,
      key,
      initiative: match.initiative ?? undefined
    })
    if (!answer.launched) showBoardError(answer.error ?? 'unknown')
  } catch (error) {
    showBoardError(error instanceof Error ? error.message : String(error))
  }
}

function buildCard(ticket: TicketView): HTMLElement {
  const t = strings(lang)
  const card = el(
    'article',
    {
      class: `card${ticket.blocked ? ' blocked' : ''}${ticket.state === 'done' ? ' done' : ''}${
        ticket.state === 'dropped' ? ' dropped' : ''
      }`,
      'data-key': ticket.key,
      tabindex: '0'
    }
  )
  card.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('.dep, .desc')) return
    void openTicket(ticket.key)
  })
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    void openTicket(ticket.key)
  })

  const badges = el('div', { class: 'badges' })
  badges.append(
    el('span', { class: `badge state-${ticket.state}` }, `${STATE_GLYPH[ticket.state]} ${t.states[ticket.state]}`)
  )
  if (ticket.ready) {
    badges.append(el('span', { class: 'badge ready', title: t.ready }, `🚀 ${t.ready}`))
  }
  if (ticket.blocked) badges.append(el('span', { class: 'badge danger', title: ticket.blockedReason || t.blocked }, `🔒 ${t.blocked}`))
  if (ticket.hitl) badges.append(el('span', { class: 'badge', title: t.hitl }, t.hitl))
  badges.append(el('span', { class: 'badge', title: `${t.epic}: ${ticket.epic}` }, ticket.epic))

  const deps = el('div', { class: 'deps' })
  if (ticket.deps.length > 0) {
    deps.append(el('span', { class: 'label' }, t.deps))
    for (const dep of ticket.deps) {
      const depEl = el('button', {
        class: `dep${dep.open ? ' open' : ''}`,
        type: 'button',
        title: `${dep.title} — ${t.states[dep.state]} · ${dep.open ? t.depOpen : t.depClosed}`
      }, dep.kind === 'epic' ? `${dep.ref} (${t.epicGate})` : dep.ref)
      depEl.addEventListener('click', (event) => {
        event.stopPropagation()
        navigate(dep.targetKey)
      })
      deps.append(depEl)
    }
  }

  const descText = ticket.description || ticket.verify
  const desc = descText ? el('div', { class: 'desc', title: t.searchTitle }, descText) : null
  desc?.addEventListener('click', (event) => {
    event.stopPropagation()
    desc.classList.toggle('open')
  })

  const foot = el('div', { class: 'foot' })
  if (ticket.assignee) foot.append(el('span', {}, `${t.assignee}: ${ticket.assignee}`))
  if (ticket.risk) foot.append(el('span', {}, `${t.risk}: ${t.risks[ticket.risk as 'low' | 'medium' | 'high'] ?? ticket.risk}`))
  if (ticket.unknown) foot.append(el('span', { title: ticket.unknown }, `⚠ ${t.unknown}`))
  if (ticket.drift) foot.append(el('span', { title: ticket.drift }, `⚠ ${t.drift}`))

  const dots = buildSkillButton(ticket, t, card)
  const titleRow = el('div', { class: 'title' },
    el('span', { class: 'ref' }, ticket.ref),
    el('span', {}, ticket.title || '(untitled)'),
    ...(dots ? [dots] : [])
  )

  card.append(
    titleRow,
    badges,
    ...(desc ? [desc] : []),
    ...(ticket.deps.length > 0 ? [deps] : []),
    ...(foot.childNodes.length > 0 ? [foot] : [])
  )
  return card
}
