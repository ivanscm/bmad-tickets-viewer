// Pure-model tests: the BMAD repo-store semantics the bmad-ticket skill's tickets.py implements.
import { assert, test } from 'orca/testing'
import { matchBoard, scanAll, snapshotFor, workspaceTotals, type MiniFs } from '../src/worker/model'

/** An in-memory MiniFs from a `path -> content` map. */
function memFs(files: Record<string, string>): MiniFs {
  const dirs = new Set<string>()
  for (const path of Object.keys(files)) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  const under = (dir: string, path: string): boolean =>
    path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/')
  return {
    isFile: (path) => path in files,
    listFiles: (dir) => Object.keys(files).filter((path) => under(dir, path)).map((path) => path.slice(dir.length + 1)),
    listDirs: (dir) => [...dirs].filter((path) => under(dir, path)).map((path) => path.slice(dir.length + 1)),
    readFile: (path) => files[path] ?? null
  }
}

function write(files: Record<string, string>, path: string, content: string): Record<string, string> {
  return { ...files, [path]: content }
}

test('states follow plan files, leaf files, then planned', () => {
  const scanned = scanAll(
    memFs({
      '_bmad-output/init-a/init-a.md': '---\ntype: initiative\ntitle: "A"\n---\n# A',
      '_bmad-output/init-a/tickets.toml': '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n',
      '_bmad-output/init-b/init-b.md': '---\ntype: initiative\ntitle: "B"\n---\n# B',
      '_bmad-output/init-b/tickets.toml': '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n'
    }),
    '_bmad-output'
  )
  const snap = snapshotFor(scanned, 'init-a', 'now', null)
  assert.equal(snap.initiatives.length, 2)
  const tree = snap.tree
  assert.ok(tree)
  // entry with no file and no plan: planned
  assert.equal(tree.epics[0].tickets[0].state, 'planned')
})

test('a plan joins its ticket by id and drives the state', () => {
  const files = write(
    {},
    '_bmad-output/init-a/init-a.md',
    '---\ntype: initiative\ntitle: "A"\n---\n# A'
  )
  files['_bmad-output/init-a/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n'
  files['_bmad-output/init-a/story-one-plan.md'] = '---\nticket: 1\nstatus: built\nassignee: dev\n---\n# plan'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  const ticket = tree.epics[0].tickets[0]
  assert.equal(ticket.state, 'review')
  assert.equal(ticket.status, 'built')
  assert.equal(ticket.assignee, 'dev')
  assert.equal(ticket.ref, '1')
  assert.ok(!ticket.blocked)
})

test('an entry in review satisfies an after; an epic gate waits for done', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[epic]]\nid = 1\nslug = "epic-one"\ntitle = "One"\n\n[[epic]]\nid = 2\nslug = "epic-two"\ntitle = "Two"\n'
  files['_bmad-output/init-a/epic-one/epic-one.md'] = '---\ntype: epic\ntitle: "One"\n---\n# One'
  files['_bmad-output/init-a/epic-one/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n'
  files['_bmad-output/init-a/epic-one/story-base-plan.md'] = '---\nticket: 1\nstatus: in-review\n---\n# plan'
  files['_bmad-output/init-a/epic-two/epic-two.md'] =
    '---\ntype: epic\ntitle: "Two"\nstatus: in-progress\nafter: ["epic-one"]\n---\n# Two'
  files['_bmad-output/init-a/epic-two/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Waits on review"\nafter = ["1.1"]\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Gated"\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  const waits = tree.epics[1].tickets[0]
  // review counts as met for an entry's after; the epic gate is separate and still open
  assert.deepEqual(
    waits.deps.map((d) => [d.ref, d.kind, d.open]),
    [
      ['1.1', 'entry', false],
      ['epic-one', 'epic', true]
    ]
  )
  assert.ok(waits.blocked)
  const gated = tree.epics[1].tickets[1]
  // only the epic gate, open: the container is in-progress, not done
  assert.deepEqual(gated.deps.map((d) => [d.ref, d.kind, d.open]), [['epic-one', 'epic', true]])
  assert.ok(gated.blocked)
})

test('a done epic closes its gate; a dropped ticket still blocks', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[epic]]\nid = 1\nslug = "epic-one"\ntitle = "One"\n\n[[epic]]\nid = 2\nslug = "epic-two"\ntitle = "Two"\n'
  files['_bmad-output/init-a/epic-one/epic-one.md'] = '---\ntype: epic\ntitle: "One"\nstatus: done\n---\n# One'
  files['_bmad-output/init-a/epic-one/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Dropped"\n'
  files['_bmad-output/init-a/epic-one/story-dropped-plan.md'] = '---\nticket: 1\nstatus: dropped\n---\n# plan'
  files['_bmad-output/init-a/epic-two/epic-two.md'] =
    '---\ntype: epic\ntitle: "Two"\nafter: ["epic-one"]\n---\n# Two'
  files['_bmad-output/init-a/epic-two/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Waits on dropped"\nafter = [1]\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  // epic-one is done: its gate closes even though its own ticket dropped
  const waits = tree.epics[1].tickets[0]
  // ...but the entry after [1] names the dropped ticket, which still blocks
  assert.deepEqual(waits.deps.map((d) => [d.ref, d.kind, d.open]), [['1', 'entry', true], ['epic-one', 'epic', false]])
  assert.ok(waits.blocked)
})

test('backlog tickets join the view; plans beside them count', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = ''
  files['_bmad-output/backlog/bug-late.md'] =
    '---\nid: 9\ntype: bug\ntitle: "Late"\nparent: none\n---\n# Late\n\n## Notes\n\n- Unknown: which build ships it'
  files['_bmad-output/backlog/bug-late-plan.md'] = '---\nticket: 9\nstatus: ready-for-dev\n---\n# plan'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  assert.equal(tree.backlog.length, 1)
  const bug = tree.backlog[0]
  assert.equal(bug.state, 'backlog')
  assert.equal(bug.type, 'bug')
  assert.ok(bug.unknown.includes('which build ships it'))
})

test('a broken tickets.toml becomes a problem, not a crash', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = '[[entry]]\nid = '
  files['_bmad-output/init-b/init-b.md'] = '---\ntype: initiative\ntitle: "B"\n---\n# B'
  files['_bmad-output/init-b/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Fine"\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  assert.ok(scanned.problems.some((p) => p.where.includes('init-a/tickets.toml')))
  assert.equal(scanned.initiatives.length, 2)
  const b = scanned.initiatives.find((m) => m.slug === 'init-b')
  assert.ok(b)
  assert.equal(b.epics[0].rows.length, 1)
})

test('drift between the leaf file and its entry is reported', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\nafter = []\n'
  files['_bmad-output/init-a/story-one.md'] =
    '---\nid: 1\ntype: story\ntitle: "One"\nafter: [2]\n---\n# One'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\nafter = []\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Two"\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  assert.ok(tree.epics[0].tickets[0].drift?.includes('after'))
})

test('a dependency cycle is a problem, not a hang', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\nafter = [2]\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Two"\nafter = [1]\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  assert.ok(scanned.problems.some((p) => p.message.includes('cycle')))
})

test('the TZ aliases dependOn and an entry status still read', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Two"\ndependsOn = [1]\nstatus = "ready-for-dev"\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  const two = tree.epics[0].tickets[1]
  assert.equal(two.state, 'backlog')
  assert.deepEqual(two.deps.map((d) => [d.ref, d.open]), [['1', true]])
  assert.ok(two.blocked)
})

test('an unknown plan status reads as blocked with a problem', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n'
  files['_bmad-output/init-a/story-one-plan.md'] = '---\nticket: 1\nstatus: wat\n---\n# plan'
  const scanned = scanAll(memFs(files), '_bmad-output')
  assert.ok(scanned.problems.some((p) => p.message.includes('not one of')))
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  const ticket = tree.epics[0].tickets[0]
  assert.equal(ticket.state, 'in-progress')
  assert.ok(ticket.blocked)
  assert.ok(ticket.blockedReason.includes('unknown status'))
})

test('progress counts exclude dropped tickets', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "One"\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Two"\n'
  files['_bmad-output/init-a/story-one-plan.md'] = '---\nticket: 1\nstatus: done\n---\n# plan'
  files['_bmad-output/init-a/story-two-plan.md'] = '---\nticket: 2\nstatus: dropped\n---\n# plan'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  assert.equal(tree.epics[0].done, 1)
  assert.equal(tree.epics[0].total, 1)
  assert.equal(tree.initiative.counts.dropped, 1)
})

test('matchBoard finds an initiative by its epic slugs', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[epic]]\nid = 1\nslug = "epic-one"\ntitle = "One"\n\n[[epic]]\nid = 2\nslug = "epic-two"\ntitle = "Two"\n'
  files['_bmad-output/init-a/epic-one/epic-one.md'] = '---\ntype: epic\ntitle: "One"\n---\n# One'
  files['_bmad-output/init-a/epic-one/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const text = '[[epic]]\nid = 1\nslug = "epic-one"\n\n[[epic]]\nid = 2\nslug = "epic-two"\n'
  assert.deepEqual(matchBoard(scanned, text), { initiative: 'init-a', epic: null })
  // a subset or an unknown slug is not a match
  assert.deepEqual(matchBoard(scanned, '[[epic]]\nid = 1\nslug = "epic-one"\n'), { initiative: null, epic: null })
  assert.deepEqual(matchBoard(scanned, '[[epic]]\nid = 9\nslug = "epic-none"\n'), { initiative: null, epic: null })
  assert.deepEqual(matchBoard(scanned, 'not toml at all [['), { initiative: null, epic: null })
})

test('matchBoard finds an epic by its entry sequence, ignoring unlisted files', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = '[[epic]]\nid = 1\nslug = "epic-one"\ntitle = "One"\n'
  files['_bmad-output/init-a/epic-one/epic-one.md'] = '---\ntype: epic\ntitle: "One"\n---\n# One'
  files['_bmad-output/init-a/epic-one/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n\n[[entry]]\nid = 2\ntype = "bug"\ntitle = "Broken"\n'
  // a leaf file the breakdown does not list must not break the match
  files['_bmad-output/init-a/epic-one/story-extra.md'] = '---\nid: 9\ntype: story\ntitle: "Extra"\n---\n# Extra'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const text =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n\n[[entry]]\nid = 2\ntype = "bug"\ntitle = "Broken"\n'
  assert.deepEqual(matchBoard(scanned, text), { initiative: 'init-a', epic: 'epic-one' })
  assert.deepEqual(matchBoard(scanned, '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n'), {
    initiative: null,
    epic: null
  })
})

test('ready marks startable tickets only', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Free"\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Waits"\nafter = [1]\n\n[[entry]]\nid = 3\ntype = "story"\ntitle = "Askew"\nunknown = "which schema"\n\n[[entry]]\nid = 4\ntype = "bug"\ntitle = "Bug"\nrefine = true\n'
  files['_bmad-output/init-a/story-free-plan.md'] = '---\nticket: 1\nstatus: ready-for-dev\n---\n# plan'
  files['_bmad-output/init-a/story-waits-plan.md'] = '---\nticket: 2\nstatus: ready-for-dev\n---\n# plan'
  files['_bmad-output/init-a/story-askew-plan.md'] = '---\nticket: 3\nstatus: ready-for-dev\n---\n# plan'
  files['_bmad-output/init-a/bug-plan.md'] = '---\nticket: 4\nstatus: ready-for-dev\n---\n# plan'
  const scanned = scanAll(memFs(files), '_bmad-output')
  const tree = snapshotFor(scanned, undefined, 'now', null).tree
  assert.ok(tree)
  const [free, waits, askew, bug] = tree.epics[0].tickets
  assert.equal(free.ready, true)
  assert.equal(waits.ready, false) // dep on a backlog ticket is open
  assert.equal(askew.ready, false) // an Unknown gates the start
  assert.equal(bug.ready, false) // refine = true and not refined yet
})

test('totals are workspace-wide and count blocked tickets', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] =
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Done"\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Waits"\nafter = [1]\n\n[[entry]]\nid = 3\ntype = "story"\ntitle = "Open"\n'
  files['_bmad-output/init-a/story-done-plan.md'] = '---\nticket: 1\nstatus: done\n---\n# plan'
  files['_bmad-output/init-b/init-b.md'] = '---\ntype: initiative\ntitle: "B"\n---\n# B'
  files['_bmad-output/init-b/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Stuck"\n'
  files['_bmad-output/init-b/story-stuck-plan.md'] =
    '---\nticket: 1\nstatus: in-progress\nblocked_at: 2026-11-01\nblocked_reason: "waiting"\n---\n# plan'
  files['_bmad-output/backlog/bug-late.md'] = '---\nid: 7\ntype: bug\ntitle: "Late"\n---\n# Late'
  const scanned = scanAll(memFs(files), '_bmad-output')
  assert.deepEqual(workspaceTotals(scanned), { open: 4, blocked: 1 })
  const snapshot = snapshotFor(scanned, 'init-a', 'now', null, 'init-b')
  assert.equal(snapshot.activeInitiative, 'init-b')
  assert.deepEqual(snapshot.totals, { open: 4, blocked: 1 })
})

test('500 tickets scan and snapshot well under the 300ms budget', () => {
  const files: Record<string, string> = {}
  const statuses = ['draft', 'in-progress', 'built', 'done', '']
  for (let i = 0; i < 10; i++) {
    const slug = `init-${i}`
    files[`_bmad-output/${slug}/${slug}.md`] = `---\ntype: initiative\ntitle: "Initiative ${i}"\n---\n# Initiative ${i}`
    let toml = ''
    for (let e = 0; e < 5; e++) {
      toml += `[[epic]]\nid = ${e + 1}\nslug = "epic-${e + 1}"\ntitle = "Epic ${e + 1}"\n\n`
    }
    files[`_bmad-output/${slug}/tickets.toml`] = toml
    for (let e = 0; e < 5; e++) {
      const epicSlug = `epic-${e + 1}`
      let epicToml = ''
      for (let s = 0; s < 10; s++) {
        const id = e * 10 + s + 1
        epicToml += `[[entry]]\nid = ${id}\ntype = "story"\ntitle = "Story ${i}/${e}/${s}"\ndescription = "Does the thing for story ${id}."\nafter = ${s > 0 ? `[${id - 1}]` : '[]'}\n\n`
        files[`_bmad-output/${slug}/${epicSlug}/story-${id}-plan.md`] =
          `---\nticket: ${id}\nstatus: ${statuses[(id + i) % statuses.length]}\nassignee: dev-${s}\n---\n# plan`
      }
      files[`_bmad-output/${slug}/${epicSlug}/${epicSlug}.md`] =
        `---\ntype: epic\ntitle: "Epic ${e + 1}"\nstatus: in-progress\n---\n# Epic ${e + 1}`
      files[`_bmad-output/${slug}/${epicSlug}/tickets.toml`] = epicToml
    }
  }
  const started = performance.now()
  const scanned = scanAll(memFs(files), '_bmad-output')
  const snapshot = snapshotFor(scanned, 'init-0', 'now', null)
  const elapsed = performance.now() - started
  assert.equal(scanned.initiatives.length, 10)
  assert.ok(snapshot.tree)
  assert.equal(snapshot.tree.epics.length, 5)
  assert.ok(elapsed < 300, `scan+snapshot took ${elapsed.toFixed(1)}ms, budget is 300ms`)
})

test('artifacts list container docs and planning docs, not tickets', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/init-a/tickets.toml'] = '[[epic]]\nid = 1\nslug = "epic-one"\ntitle = "One"\n'
  files['_bmad-output/init-a/epic-one/epic-one.md'] = '---\ntype: epic\ntitle: "One"\nstatus: done\n---\n# One'
  files['_bmad-output/init-a/epic-one/tickets.toml'] = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Base"\n'
  files['_bmad-output/init-a/epic-one/story-base.md'] = '# leaf ticket'
  files['_bmad-output/init-a/epic-one/story-base-plan.md'] = '---\nticket: 1\nstatus: in-review\n---\n# plan'
  files['_bmad-output/init-a/prd-checkout.md'] = '---\ntitle: "Checkout PRD"\nstatus: approved\n---\n# PRD'
  files['_bmad-output/notes.md'] = '# misc'
  const scanned = scanAll(memFs(files), '_bmad-output')
  assert.deepEqual(
    scanned.artifacts.map((a) => [a.kind, a.title, a.status]),
    [
      ['initiative', 'A', 'in-progress'],
      ['prd', 'Checkout PRD', 'complete'],
      ['epic', 'One', 'complete'],
      ['other', 'notes', 'in-progress']
    ]
  )
})

test('an empty output folder yields no artifacts', () => {
  const scanned = scanAll(memFs({ 'other/file.txt': 'x' }), '_bmad-output')
  assert.deepEqual(scanned.artifacts, [])
})

test('the snapshot carries the scanned artifacts with their output-relative paths', () => {
  const files: Record<string, string> = {}
  files['_bmad-output/init-a/init-a.md'] = '---\ntype: initiative\ntitle: "A"\n---\n# A'
  files['_bmad-output/architecture-notes.md'] = '---\nstatus: done\n---\n# arch'
  const snap = snapshotFor(scanAll(memFs(files), '_bmad-output'), undefined, 'now', null)
  assert.deepEqual(
    snap.artifacts.map((a) => [a.path, a.kind, a.status]),
    [
      ['init-a/init-a.md', 'initiative', 'in-progress'],
      ['architecture-notes.md', 'architecture', 'complete']
    ]
  )
})
