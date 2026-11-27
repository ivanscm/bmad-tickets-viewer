// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh
// host. The loaded scenario points the mock host at the demo fixture under test/fixtures/.
import { defineCheck } from 'orca/testing'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../test/fixtures/demo', import.meta.url)).replace(/[\\/]+$/, '')

export default defineCheck({
  empty: {
    results: { 'workspace.readContext': null }
  },
  loaded: {
    settings: { outputFolder: '_bmad-output' },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'w1', kind: 'folder', name: 'demo', project: null, projectId: null, path: root, branch: null, hostId: null }
        ],
        truncated: false
      }
    }
  }
})
