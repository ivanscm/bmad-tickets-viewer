// The panel. Orca strips the types and compiles the JSX when the panel loads: no build step.
// Data comes from the worker (`tree.get` + `tree.changed`); all state lives in atoms.
// The kanban lives in the BMAD Board editor tab; the sidebar stays a compact tree.
import {
  Callout,
  EmptyState,
  List,
  ListItem,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  env,
  plugin,
  read,
  set,
  settings,
  storage,
  type IconName,
  type OrcaNode,
  type PanelContext
} from 'orca'
import type { ArtifactKind, ArtifactView, Snapshot, Warning } from './protocol'
import { resolveLang, strings } from './i18n'
import { openDoc, refresh } from './panel/api'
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
      <Tabs label={t.tree} defaultValue="tickets">
        <Tab value="tickets" label={t.tabTickets} icon="layers">
          {snap.tree ? (
            <TreeView tree={snap.tree} />
          ) : (
            <EmptyState title={t.noTickets} description={t.noTicketsHint} icon="folder" />
          )}
        </Tab>
        <Tab value="artifacts" label={t.tabArtifacts} icon="file-text">
          <ArtifactsList artifacts={snap.artifacts} />
        </Tab>
      </Tabs>
    </Stack>
  )
}

const ARTIFACT_ICON: Record<ArtifactKind, IconName> = {
  initiative: 'star',
  epic: 'layers',
  brief: 'file-text',
  prd: 'book',
  architecture: 'blocks',
  ux: 'lightbulb',
  research: 'search',
  other: 'file'
}

function ArtifactsList(props: { artifacts: ArtifactView[] }): OrcaNode {
  const t = strings(read(lang))
  // `?? []`: an older cached snapshot may predate the field.
  const artifacts = props.artifacts ?? []
  if (artifacts.length === 0) {
    return <EmptyState title={t.noArtifacts} description={t.noArtifactsHint} icon="folder" />
  }
  return (
    <List label={t.tabArtifacts}>
      {artifacts.map((artifact) => (
        <ListItem
          key={artifact.path}
          title={artifact.title}
          description={`${t.artifactKinds[artifact.kind]} · ${t.artifactStatus[artifact.status]}`}
          icon={ARTIFACT_ICON[artifact.kind]}
          onPress={() => void openDoc(artifact.path)}
        />
      ))}
    </List>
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
