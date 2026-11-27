// Shared test helpers: an in-memory MiniFs and a small BMAD tree for the panel tests.
import { scanAll, snapshotFor, type MiniFs, type Scanned } from '../src/worker/model'

export function memFs(files: Record<string, string>): MiniFs {
  const dirs = new Set<string>()
  for (const path of Object.keys(files)) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  const under = (dir: string, path: string): boolean =>
    path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/')
  return {
    isFile: (path) => path in files,
    listFiles: (dir) =>
      Object.keys(files)
        .filter((path) => under(dir, path))
        .map((path) => path.slice(dir.length + 1)),
    listDirs: (dir) =>
      [...dirs].filter((path) => under(dir, path)).map((path) => path.slice(dir.length + 1)),
    readFile: (path) => files[path] ?? null
  }
}

/** One initiative, two epics, three tickets in different states, one backlog bug. */
export const DEMO_FILES: Record<string, string> = {
  '_bmad-output/init-a/init-a.md': '---\ntype: initiative\ntitle: "Shoppers check out"\n---\n# Shoppers check out',
  '_bmad-output/init-a/tickets.toml':
    '[[epic]]\nid = 1\nslug = "epic-pricing"\ntitle = "Pricing rules"\n\n[[epic]]\nid = 2\nslug = "epic-cart"\ntitle = "Cart rules"\n',
  '_bmad-output/init-a/epic-pricing/epic-pricing.md': '---\ntype: epic\ntitle: "Pricing rules"\nstatus: done\n---\n# Pricing rules',
  '_bmad-output/init-a/epic-pricing/tickets.toml':
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Pricing contract"\ndescription = "One pricing function."\n',
  '_bmad-output/init-a/epic-pricing/story-pricing-contract-plan.md': '---\nticket: 1\nstatus: done\nassignee: dev-ada\n---\n# plan',
  '_bmad-output/init-a/epic-cart/epic-cart.md': '---\ntype: epic\ntitle: "Cart rules"\nstatus: in-progress\n---\n# Cart rules',
  '_bmad-output/init-a/epic-cart/tickets.toml':
    '[[entry]]\nid = 1\ntype = "story"\ntitle = "Cart service scaffold"\ndescription = "Stands up the cart service."\nafter = ["1.1"]\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Discount codes"\nafter = [1]\n',
  '_bmad-output/init-a/epic-cart/story-cart-scaffold-plan.md': '---\nticket: 1\nstatus: in-progress\nassignee: dev-lin\n---\n# plan',
  '_bmad-output/backlog/bug-late.md': '---\nid: 7\ntype: bug\ntitle: "Late total"\nparent: none\nrefined: true\n---\n# Late total'
}

export function demoScanned(): Scanned {
  return scanAll(memFs(DEMO_FILES), '_bmad-output')
}

export function demoSnapshot(initiative?: string) {
  return snapshotFor(demoScanned(), initiative, 'now', null)
}
