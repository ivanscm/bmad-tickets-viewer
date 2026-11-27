// The tree: initiative -> epics (with progress) -> tickets, plus the shared backlog of
// standalone tickets. Expansion is a persisted atom; selecting a ticket opens its file.
// Every ticket row carries its state icon (a ready ticket shows the rocket instead).
import { Tree, read, update, type OrcaNode, type TreeItem } from 'orca'
import { STATE_ICON, type Snapshot, type TicketState, type TicketView } from '../protocol'
import { openTicket } from './api'
import { expanded, lang, selected } from './state'
import { strings, type Strings } from '../i18n'

export function TreeView(props: { tree: NonNullable<Snapshot['tree']> }): OrcaNode {
  const t = strings(read(lang))
  const items: TreeItem[] = props.tree.epics.map((epic) => ({
    key: `epic:${epic.slug}`,
    label: epic.id ? `${epic.id} · ${epic.title}` : epic.title,
    description: `${epic.done}/${epic.total} ${t.done}${
      epic.status && epic.status !== 'done' ? ` · ${t.states[epic.status as TicketState] ?? epic.status}` : ''
    }`,
    icon: 'layers',
    children: epic.tickets.map((ticket) => ticketItem(ticket, t))
  }))
  if (props.tree.backlog.length > 0) {
    const done = props.tree.backlog.filter((ticket) => ticket.state === 'done').length
    items.push({
      key: 'epic:__backlog',
      label: t.backlog,
      description: `${done}/${props.tree.backlog.length} ${t.done}`,
      icon: 'file-text',
      children: props.tree.backlog.map((ticket) => ticketItem(ticket, t))
    })
  }
  return (
    <Tree
      label={t.tree}
      items={items}
      expanded={read(expanded)}
      // Full height: the tree scrolls with the panel instead of a capped inner scroll area.
      maxHeight="none"
      onSelect={({ key }) => {
        if (key.startsWith('t:')) void openTicket(key.slice(2), read(selected) || undefined)
      }}
      onToggle={({ key, expanded: open }) =>
        update(expanded, (keys) =>
          open ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((k) => k !== key)
        )
      }
    />
  )
}

function ticketItem(ticket: TicketView, t: Strings): TreeItem {
  const marks = [
    ticket.ready ? t.ready : null,
    ticket.blocked ? t.blocked : null,
    ticket.hitl ? t.hitl : null,
    ticket.unknown ? t.unknown : null,
    ticket.drift ? t.drift : null
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    key: `t:${ticket.key}`,
    icon: ticket.ready ? 'rocket' : STATE_ICON[ticket.state],
    label: `${ticket.ref} ${ticket.title}`.trim(),
    description: `${t.states[ticket.state]}${ticket.assignee ? ` · ${ticket.assignee}` : ''}${marks ? ` · ${marks}` : ''}`
  }
}
