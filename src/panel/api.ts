// The panel's worker calls, kept out of the components so the root and the header can trigger
// them without module cycles.
import { plugin, read, set } from 'orca'
import { loadError, selected, snapshot } from './state'

/** Pulls a fresh snapshot for one initiative (or the worker's pick) into the atoms. */
export async function refresh(initiative?: string): Promise<void> {
  try {
    const next = await plugin.request('tree.get', initiative ? { initiative } : {})
    set(snapshot, next)
    if (next.tree && read(selected) !== next.tree.initiative.slug) {
      set(selected, next.tree.initiative.slug)
    }
    set(loadError, null)
  } catch (error) {
    set(loadError, error instanceof Error ? error.message : String(error))
  }
}

/** Opens the initiative's breakdown in an editor tab (the BMAD Board toggle is beside Source). */
export async function openBoard(initiative?: string): Promise<void> {
  await plugin.request('board.open', initiative ? { initiative } : {})
}

/** Opens a ticket's file (or, for `epic:<slug>`, its breakdown) in an editor tab. */
export async function openTicket(key: string, initiative?: string): Promise<void> {
  await plugin.request('ticket.open', { key, initiative: initiative || undefined })
}

/** Opens a scanned artifact doc (output-folder-relative path) in an editor tab. */
export async function openDoc(path: string): Promise<void> {
  await plugin.request('doc.open', { path })
}
