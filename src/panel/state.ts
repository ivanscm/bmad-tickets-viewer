// Panel state as plain-data atoms: a components panel has no hooks, so every component reads
// atoms. The keyed atoms persist across panel runs and hot reloads.
import { atom } from 'orca'
import type { Snapshot } from '../protocol'

/** What the worker last answered with; null until the first `tree.get` lands. */
export const snapshot = atom<Snapshot | null>(null)
/** The request itself failed (worker unreachable, timeout, ...). */
export const loadError = atom<string | null>(null)
/** The selected initiative's slug. */
export const selected = atom('bmad.initiative', '', { persist: 'plugin' })
/** Expanded Tree nodes (epics and the backlog node). */
export const expanded = atom('bmad.expanded', [] as string[], { persist: 'plugin' })
/** Resolved panel language (`language` setting + Orca's locale). */
export const lang = atom<'en' | 'ru'>('en')
