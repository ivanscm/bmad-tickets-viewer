// Empty-workspace scenarios, in their own process: repeating mountWorker with different hosts
// in one file shares the worker module's state, so host-profile changes live in separate files.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { fileURLToPath } from 'node:url'
import * as main from '../src/worker/main'

const root = fileURLToPath(new URL('./fixtures/demo', import.meta.url)).replace(/[\\/]+$/, '')

test('a remote workspace answers as a warning, not a scan', async () => {
  const host = mockHost({
    settings: { outputFolder: '_bmad-output' },
    results: {
      'workspace.readContext': { workspaceId: 'w2', branch: 'main', displayName: 'remote', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'w2', kind: 'worktree', name: 'remote', project: null, projectId: null, path: '/x', branch: null, hostId: 'ssh:box' }
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  const snapshot = await worker.request('tree.get', {})
  assert.equal(snapshot.warning?.code, 'remote-host')
  assert.equal(snapshot.initiatives.length, 0)
  assert.equal(snapshot.tree, null)
  await worker.deactivate()
})

test('a missing _bmad-output answers the empty snapshot', async () => {
  const host = mockHost({
    settings: { outputFolder: 'no-such-folder' },
    results: {
      'workspace.readContext': { workspaceId: 'w3', branch: 'main', displayName: 'blank', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w3', kind: 'folder', name: 'blank', project: null, projectId: null, path: root, branch: null, hostId: null }],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  const snapshot = await worker.request('tree.get', {})
  assert.equal(snapshot.warning, null)
  assert.equal(snapshot.initiatives.length, 0)
  assert.equal(snapshot.tree, null)
  await worker.deactivate()
})
