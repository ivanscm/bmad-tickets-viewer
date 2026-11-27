// The worker's filesystem side: a MiniFs over Node's fs, the workspace path through the host
// API, and the output-folder lookup (the setting first; at the default, core.output_folder from
// _bmad/custom/config.user.toml as the fallback).
import * as fsNode from 'node:fs'
import type { HostResult } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { parse as parseToml } from '../vendor/smol-toml.mjs'
import type { MiniFs } from './model'
import type { WarningCode } from '../protocol'

export function nodeMiniFs(): MiniFs {
  return {
    isFile(path) {
      try {
        return fsNode.statSync(path).isFile()
      } catch {
        return false
      }
    },
    listFiles(dir) {
      try {
        return fsNode
          .readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
      } catch {
        return []
      }
    },
    listDirs(dir) {
      try {
        return fsNode
          .readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      } catch {
        return []
      }
    },
    // utf-8-sig: Windows editors can save a byte-order mark, which would hide the frontmatter.
    readFile(path) {
      try {
        return fsNode.readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
      } catch {
        return null
      }
    }
  }
}

export type ResolvedWorkspace = {
  path: string | null
  workspaceId: string | null
  warningCode: WarningCode | null
  warningDetail: string | null
}

/**
 * The focused workspace's path on this machine: `workspace.readContext` names the id,
 * `workspace.list` carries the path. The worker always runs on the desktop, so remote
 * (SSH/runtime) and WSL workspaces come back as warnings instead of paths.
 */
export async function resolveWorkspacePath(orca: OrcaWorkerApi): Promise<ResolvedWorkspace> {
  let context: Awaited<HostResult<'workspace.readContext'>> | null = null
  try {
    context = await orca.host.call('workspace.readContext', undefined)
  } catch (error) {
    return { path: null, workspaceId: null, warningCode: 'unresolved-workspace', warningDetail: String((error as Error).message) }
  }
  if (!context) return { path: null, workspaceId: null, warningCode: null, warningDetail: null }
  let list: Awaited<HostResult<'workspace.list'>> | null = null
  try {
    list = await orca.host.call('workspace.list', undefined)
  } catch (error) {
    return { path: null, workspaceId: context.workspaceId ?? null, warningCode: 'unresolved-workspace', warningDetail: String((error as Error).message) }
  }
  const row = context.workspaceId ? list.workspaces.find((w) => w.id === context.workspaceId) : undefined
  if (!row) return { path: null, workspaceId: context.workspaceId ?? null, warningCode: 'unresolved-workspace', warningDetail: null }
  if (row.hostId !== null && row.hostId !== 'local') {
    return { path: null, workspaceId: context.workspaceId ?? null, warningCode: 'remote-host', warningDetail: row.hostId }
  }
  if (/^\\\\wsl/i.test(row.path) || row.path.includes('\\wsl$') || row.path.includes('\\wsl.localhost')) {
    return { path: null, workspaceId: context.workspaceId ?? null, warningCode: 'wsl', warningDetail: row.path }
  }
  return { path: row.path, workspaceId: context.workspaceId ?? null, warningCode: null, warningDetail: null }
}

/** `core.active_initiative` from `_bmad/custom/config.user.toml`, when present. */
export function readActiveInitiative(fs: MiniFs, root: string): string | null {
  const text = fs.readFile(`${root}/_bmad/custom/config.user.toml`)
  if (!text) return null
  try {
    const data = parseToml(text) as { core?: { active_initiative?: string } }
    const value = data.core?.active_initiative
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch {
    return null
  }
}

function joinRoot(root: string, relative: string): string {
  if (/^([A-Za-z]:)?\//.test(relative)) return relative
  const clean = relative.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')
  return /[\\/]$/.test(root) ? root + clean : `${root}/${clean}`
}

/** The folder that holds the ticket tree: `abs` on disk, `rel` relative to the workspace root
 *  (what `editor.open` takes). */
export function resolveOutputFolder(root: string, fs: MiniFs, setting: string): { abs: string; rel: string } {
  const configured = setting && setting.trim() ? setting.trim() : '_bmad-output'
  if (configured !== '_bmad-output') {
    return { abs: joinRoot(root, configured), rel: normalizeRel(configured) }
  }
  const text = fs.readFile(joinRoot(root, '_bmad/custom/config.user.toml'))
  if (text) {
    try {
      const data = parseToml(text) as { core?: { output_folder?: string } }
      const fromConfig = data.core?.output_folder
      if (typeof fromConfig === 'string' && fromConfig.trim()) {
        return { abs: joinRoot(root, fromConfig.trim()), rel: normalizeRel(fromConfig.trim()) }
      }
    } catch {
      // An unreadable config keeps the default; the TOML problem is not the panel's concern.
    }
  }
  return { abs: joinRoot(root, configured), rel: normalizeRel(configured) }
}

function normalizeRel(relative: string): string {
  return relative.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')
}
