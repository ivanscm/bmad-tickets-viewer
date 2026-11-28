// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses: the panel
// renders against a mock worker that answers `tree.get` from the in-memory demo tree.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from '../src/panel'
import { demoSnapshot, memFs } from './helpers'
import { scanAll, snapshotFor } from '../src/worker/model'

test('shows the tree and opens tickets and the board', async () => {
  const opened: string[] = []
  const host = mockHost({
    settings: { language: 'en' },
    requests: {
      'tree.get': (input) => demoSnapshot(input?.initiative),
      'board.open': (input) => {
        opened.push(`board:${input?.initiative ?? ''}`)
        return { opened: true }
      },
      'ticket.open': (input) => {
        opened.push(`ticket:${input?.key ?? ''}`)
        return { opened: true }
      }
    }
  })
  const view = await mount(panel, { host, locale: 'en-US' })
  await view.settled()

  // Header: the picked initiative and the state counts.
  assert.equal(view.valueOf({ label: 'Initiative' }), 'init-a')
  assert.ok(view.find({ text: /1 done/ }))

  // The Open board icon asks the worker to open the initiative's breakdown.
  await view.press({ label: 'Open board' })
  assert.deepEqual(opened, ['board:init-a'])

  // Expanding an epic shows its tickets; the backlog node carries the ready mark.
  await view.expand({ type: 'Tree' }, 'epic:epic-pricing')
  await view.expand({ type: 'Tree' }, 'epic:epic-cart')
  await view.expand({ type: 'Tree' }, 'epic:__backlog')
  await view.settled()
  assert.ok(view.find({ text: /1 Pricing contract/ }))
  assert.ok(view.find({ text: /1 Cart service scaffold/ }))
  const tree = view.find({ type: 'Tree' })
  assert.ok(tree)
  assert.match(JSON.stringify(tree.props.items), /backlog · ready/)
  // state icons: the done pricing contract shows a check, the ready backlog bug a rocket
  assert.match(JSON.stringify(tree.props.items), /"icon":"check"/)
  assert.match(JSON.stringify(tree.props.items), /"icon":"rocket"/)

  // Selecting a tree row opens the ticket's file.
  await view.selectItem({ type: 'Tree' }, 't:epic-cart/1')
  assert.ok(opened.includes('ticket:epic-cart/1'))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('a tree.changed post refreshes the snapshot', async () => {
  let requests = 0
  const host = mockHost({
    settings: { language: 'en' },
    requests: {
      'tree.get': (input) => {
        requests += 1
        return demoSnapshot(input?.initiative)
      }
    }
  })
  const view = await mount(panel, { host, locale: 'en-US' })
  await view.settled()
  const before = requests
  await view.post('tree.changed', { reason: 'scan' })
  await view.settled()
  assert.ok(requests > before)
  await view.unmount()
})

test('an empty workspace renders the placeholder', async () => {
  const host = mockHost({
    settings: { language: 'en' },
    requests: {
      'tree.get': {
        generatedAt: 'now',
        warning: null,
        problems: [],
        initiatives: [],
        activeInitiative: null,
        totals: { open: 0, blocked: 0 },
        tree: null,
        artifacts: []
      }
    }
  })
  const view = await mount(panel, { host, locale: 'en-US' })
  await view.settled()
  assert.ok(view.find({ label: 'No BMAD tickets found' }))
  await view.unmount()
})

test('a remote workspace renders the warning and problems are listed', async () => {
  const scanned = scanAll(
    memFs({
      '_bmad-output/init-a/init-a.md': '---\ntype: initiative\ntitle: "A"\n---\n# A',
      '_bmad-output/init-a/tickets.toml': '[[entry]]\nid = '
    }),
    '_bmad-output'
  )
  const host = mockHost({
    settings: { language: 'en' },
    requests: {
      'tree.get': (input) => snapshotFor(scanned, input?.initiative, 'now', { code: 'remote-host', detail: 'ssh:box' })
    }
  })
  const view = await mount(panel, { host, locale: 'en-US' })
  await view.settled()
  assert.ok(view.find({ text: /remote host/ }))
  assert.ok(view.find({ label: /Problems/ }))
  await view.unmount()
})

// Keep the demo tree honest: the assertions above rely on it.
test('the demo tree has the expected states', () => {
  const snapshot = demoSnapshot()
  assert.ok(snapshot.tree)
  const states = snapshot.tree.epics[1].tickets.map((ticket) => ticket.state)
  assert.deepEqual(states, ['in-progress', 'planned'])
  assert.ok(snapshot.tree.epics[1].tickets[1].blocked)
  assert.ok(snapshot.tree.backlog[0].ready)
})
