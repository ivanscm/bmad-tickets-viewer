// The panel. Orca strips the types and compiles the JSX when the panel loads: no build step.
// Data comes from the worker (`tree.get` + `tree.changed`); all state lives in atoms.
// The kanban lives in the BMAD Board editor tab; the sidebar stays a compact tree.
import {
  Callout,
  EmptyState,
  Spinner,
  Stack,
  Text,
  env,
  plugin,
  read,
  set,
  settings,
  storage,
  type OrcaNode,
  type PanelContext
} from 'orca'
import type { Snapshot, Warning } from './protocol'
import { resolveLang, strings } from './i18n'
import { refresh } from './panel/api'
import { Header } from './panel/Header'
import { TreeView } from './panel/TreeView'
import { lang, loadError, selected, snapshot } from './panel/state'

async function applyLanguage(): Promise<void> {
  const setting = await settings.get('language')
  const resolved = resolveLang(setting, env.locale)
  set(lang, resolved)
  // The worker has no locale; it reads the status-bar language from the shared storage.
  await storage.set('bmad:lang', resolved)
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('tree.changed', () => void refresh(read(selected))))
  ctx.subscriptions.push(settings.onDidChange(() => void applyLanguage()))
  void applyLanguage()
  void refresh(read(selected))
}

export default function Panel(): OrcaNode {
  const snap = read(snapshot)
  const error = read(loadError)
  const t = strings(read(lang))
  if (error) {
    return (
      <Callout tone="danger" title={t.errorTitle}>
        <Text>{error}</Text>
      </Callout>
    )
  }
  if (!snap) return <Spinner label={t.loading} />
  return (
    <Stack gap="md">
      <Header snapshot={snap} />
      {snap.warning ? <WarningCallout warning={snap.warning} /> : null}
      {snap.problems.length > 0 ? <ProblemsCallout snapshot={snap} /> : null}
      {snap.tree ? (
        <TreeView tree={snap.tree} />
      ) : (
        <EmptyState title={t.noTickets} description={t.noTicketsHint} icon="folder" />
      )}
    </Stack>
  )
}

function WarningCallout(props: { warning: Warning }): OrcaNode {
  const t = strings(read(lang))
  const remote = props.warning.code === 'remote-host' || props.warning.code === 'wsl'
  const message = remote
    ? t.remoteWorkspace
    : props.warning.code === 'no-workspace'
      ? t.noWorkspace
      : (props.warning.detail ?? t.noWorkspace)
  const text = remote && props.warning.detail ? `${message} (${props.warning.detail})` : message
  return (
    <Callout tone="warning" title={t.warning}>
      <Text size="xs">{text}</Text>
    </Callout>
  )
}

function ProblemsCallout(props: { snapshot: Snapshot }): OrcaNode {
  const t = strings(read(lang))
  const problems = props.snapshot.problems
  return (
    <Callout tone="warning" title={`${t.problems} (${problems.length})`}>
      <Stack gap="xs">
        {problems.slice(0, 20).map((problem, index) => (
          <Text key={`${problem.where}:${index}`} size="xs" truncate>
            {`${problem.where}: ${problem.message}`}
          </Text>
        ))}
        {problems.length > 20 ? <Text muted size="xs">{`+${problems.length - 20}…`}</Text> : null}
      </Stack>
    </Callout>
  )
}
