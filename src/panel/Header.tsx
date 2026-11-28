// The header: initiative picker with progress, state counts, and the icon that opens the big
// kanban board in an editor tab.
import { Badge, IconButton, Progress, Row, Select, Stack, read, set } from 'orca'
import { TICKET_STATES, type Snapshot, type TicketState } from '../protocol'
import { openBoard, refresh } from './api'
import { lang, selected } from './state'
import { strings } from '../i18n'

const COUNT_TONE: Record<TicketState, 'neutral' | 'accent' | 'warning' | 'success'> = {
  planned: 'neutral',
  backlog: 'neutral',
  'in-progress': 'accent',
  review: 'warning',
  done: 'success',
  dropped: 'neutral'
}

export function Header(props: { snapshot: Snapshot }) {
  const t = strings(read(lang))
  const current = read(selected)
  const value = props.snapshot.tree?.initiative.slug ?? current
  const tree = props.snapshot.tree
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Select
          label={t.initiatives}
          labelHidden
          value={value}
          placeholder={props.snapshot.initiatives.length === 0 ? t.noTickets : undefined}
          options={props.snapshot.initiatives.map((initiative) => ({
            value: initiative.slug,
            label: `${initiative.title} — ${initiative.done}/${initiative.total} ${t.done}`
          }))}
          disabled={props.snapshot.initiatives.length === 0}
          onChange={(slug) => {
            set(selected, slug)
            void refresh(slug)
          }}
        />
        <IconButton
          icon="open-external"
          label={t.openBoard}
          variant="outline"
          disabled={props.snapshot.initiatives.length === 0}
          onPress={() => void openBoard(read(selected) || undefined)}
        />
      </Row>
      {props.snapshot.initiatives.length > 0 ? (
        <Stack gap="xs">
          {tree && tree.initiative.total > 0 ? (
            // Orca's Progress takes percent: 0-100, not a fraction.
            <Progress
              label={t.progressLabel}
              labelHidden
              value={Math.round((tree.initiative.done / tree.initiative.total) * 100)}
            />
          ) : null}
          <Row gap="xs" wrap>
            {TICKET_STATES.filter((state) => value && countOf(props.snapshot, state) > 0).map((state) => (
              <Badge key={state} tone={COUNT_TONE[state]}>
                {`${countOf(props.snapshot, state)} ${t.states[state]}`}
              </Badge>
            ))}
          </Row>
        </Stack>
      ) : null}
    </Stack>
  )
}

function countOf(snapshot: Snapshot, state: TicketState): number {
  return snapshot.tree?.initiative.counts[state] ?? 0
}
