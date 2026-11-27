// Runs src/worker/main.ts's activate(orca) with the orca object Orca passes, over a mock host
// pointed at the demo fixture on disk.
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as main from '../src/worker/main'

const root = fileURLToPath(new URL('./fixtures/demo', import.meta.url)).replace(/[\\/]+$/, '')

function demoHost(): ReturnType<typeof mockHost> {
  return mockHost({
    settings: { outputFolder: '_bmad-output' },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [
          {
            id: 'w1',
            kind: 'folder',
            name: 'demo',
            project: null,
            projectId: null,
            path: root,
            branch: null,
            hostId: null
          }
        ],
        truncated: false
      },
      'editor.open': { opened: true },
      'statusBar.update': { ok: true }
    }
  })
}

test('scans the workspace, answers tree.get, and posts once', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  const snapshot = await worker.request('tree.get', {})
  assert.equal(snapshot.warning, null)
  assert.deepEqual(snapshot.problems, [])
  assert.equal(snapshot.initiatives.length, 1)
  assert.equal(snapshot.initiatives[0].slug, 'initiative-checkout')
  assert.ok(snapshot.tree)
  assert.equal(snapshot.tree.epics.length, 2)

  const cart = snapshot.tree.epics[1]
  assert.equal(cart.slug, 'epic-cart-rules')
  const scaffold = cart.tickets[0]
  assert.equal(scaffold.state, 'in-progress')
  assert.ok(!scaffold.blocked)
  assert.deepEqual(
    scaffold.deps.map((dep) => [dep.ref, dep.kind, dep.open]),
    [
      ['1.1', 'entry', false],
      ['epic-pricing-rules', 'epic', false]
    ]
  )
  const codes = cart.tickets[1]
  assert.equal(codes.state, 'planned')
  assert.ok(codes.blocked)
  const probe = cart.tickets[2]
  assert.equal(probe.state, 'in-progress')
  assert.ok(probe.blocked)
  assert.ok(probe.blockedReason.includes('product decision'))

  assert.equal(snapshot.tree.backlog.length, 1)
  assert.equal(snapshot.tree.backlog[0].state, 'backlog')

  assert.deepEqual(worker.posts.map((post) => post.event), ['tree.changed'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a workspace.changed rescan posts only when content moved', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  await worker.request('tree.get', {})
  const before = worker.posts.length

  await worker.emit('workspace.changed', {
    context: { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] }
  })
  assert.equal(worker.posts.length, before)

  const planPath = `${root}/_bmad-output/initiative-checkout/epic-cart-rules/story-cart-service-scaffold-plan.md`
  const original = readFileSync(planPath, 'utf8')
  writeFileSync(planPath, original.replace('status: in-progress', 'status: done'))
  try {
    await worker.emit('workspace.changed', {
      context: { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] }
    })
    assert.equal(worker.posts.length, before + 1)
    const snapshot = await worker.request('tree.get', {})
    assert.ok(snapshot.tree)
    const cart = snapshot.tree.epics[1]
    assert.equal(cart.tickets[0].state, 'done')
    assert.equal(cart.done, 1)
  } finally {
    writeFileSync(planPath, original)
  }
  await worker.deactivate()
})


test('skills.list discovers installed skills from the agents skill folders', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  for (const dir of [`${root}/.zcode/skills/bmad-build`, `${root}/.claude/skills/legacy-dev`, `${root}/.claude/skills/broken`]) {
    mkdirSync(dir, { recursive: true })
  }
  writeFileSync(
    `${root}/.zcode/skills/bmad-build/SKILL.md`,
    ['---', 'name: bmad-build', 'description: "Builds tickets"', '---', '# bmad-build'].join('\n')
  )
  writeFileSync(
    `${root}/.claude/skills/legacy-dev/SKILL.md`,
    ['---', 'name: legacy-dev', 'description: "Older name for build"', '---', '# legacy-dev'].join('\n')
  )
  writeFileSync(`${root}/.claude/skills/broken/SKILL.md`, 'no frontmatter here')
  const { skills } = await worker.request('skills.list')
  const names = skills.map((s) => s.name)
  assert.ok(names.includes('bmad-build'))
  assert.ok(names.includes('legacy-dev'))
  assert.ok(!names.includes('broken'))
  await worker.deactivate()
})



test('board.match resolves the initiative from the open file text', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  const text = readFileSync(`${root}/_bmad-output/initiative-checkout/tickets.toml`, 'utf8')
  assert.deepEqual(await worker.request('board.match', { text }), { initiative: 'initiative-checkout', epic: null })
  const epicText = readFileSync(
    `${root}/_bmad-output/initiative-checkout/epic-pricing-rules/tickets.toml`,
    'utf8'
  )
  assert.deepEqual(await worker.request('board.match', { text: epicText }), {
    initiative: 'initiative-checkout',
    epic: 'epic-pricing-rules'
  })
  assert.deepEqual(await worker.request('board.match', { text: '[[entry]]\nid = 99' }), {
    initiative: null,
    epic: null
  })
  await worker.deactivate()
})

test('ticket.open and board.open open the right files in editor tabs', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('ticket.open', { key: 'epic-cart-rules/1' }), { opened: true })
  assert.deepEqual(await worker.request('ticket.open', { key: 'epic:epic-pricing-rules' }), { opened: true })
  assert.deepEqual(await worker.request('board.open', {}), { opened: true })
  assert.deepEqual(await worker.request('ticket.open', { key: 'no-such-key' }), { opened: false })
  const opens = host.callsOf('editor.open') as { path: string }[]
  assert.equal(opens.length, 3)
  const paths = opens.map((call) => call.path.replaceAll('\\', '/'))
  // epic tickets must resolve through their initiative's folder
  assert.ok(
    paths[0].endsWith('_bmad-output/initiative-checkout/epic-cart-rules/story-cart-service-scaffold.md'),
    paths[0]
  )
  assert.ok(paths[1].endsWith('_bmad-output/initiative-checkout/epic-pricing-rules/tickets.toml'), paths[1])
  assert.ok(paths[2].endsWith('_bmad-output/initiative-checkout/tickets.toml'), paths[2])
  await worker.deactivate()
})

test('the worker feeds the status bar and bumps the storage rev on change', async () => {
  const host = demoHost()
  const worker = await mountWorker(main, { host })
  await worker.request('tree.get', {})
  const updates = host.callsOf('statusBar.update') as { text: string; tone: string }[]
  assert.ok(updates.length >= 1)
  const last = updates.at(-1)!
  assert.match(last.text, /BMAD: \d+ open/)
  assert.ok(host.data().storage['bmad:rev'])
  // an unchanged rescan does not bump the rev again
  const rev = (host.data().storage['bmad:rev'] as { at: number }).at
  await worker.emit('workspace.changed', {
    context: { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] }
  })
  assert.equal((host.data().storage['bmad:rev'] as { at: number }).at, rev)
  await worker.deactivate()
})






