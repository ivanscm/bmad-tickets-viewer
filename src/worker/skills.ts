// The worker side of skill discovery: scan the skill folders the coding agents read and parse
// each SKILL.md frontmatter, plus PATH-scanning for installed agent CLIs.
import { readdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { MiniFs } from './model'
import { AGENT_CLIS, type DiscoveredSkill } from '../skills'

/** Skill folders: the agents' home dirs plus the workspace's own ones. */
export function skillDirs(home: string, workspace: string | null): string[] {
  const workspaceDirs = workspace
    ? ['.zcode', '.agents', '.claude'].map((dot) => `${workspace}/${dot}/skills`)
    : []
  return [`${home}/.zcode/skills`, `${home}/.agents/skills`, `${home}/.claude/skills`, ...workspaceDirs]
}

/**
 * Every installed skill: one level of skill folders, plus one nested level (collections).
 * Deduped by name — the same skill may be installed for several agents.
 */
export function discoverSkills(fs: MiniFs, home: string, workspace: string | null): DiscoveredSkill[] {
  const byName = new Map<string, DiscoveredSkill>()
  for (const dir of skillDirs(home, workspace)) {
    for (const folder of collectSkillFolders(fs, dir)) {
      const skill = readSkill(fs, folder)
      if (skill && !byName.has(skill.name)) byName.set(skill.name, skill)
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function collectSkillFolders(fs: MiniFs, dir: string): string[] {
  const folders: string[] = []
  for (const name of fs.listDirs(dir)) {
    const nested = `${dir}/${name}`
    if (fs.isFile(`${nested}/SKILL.md`)) folders.push(nested)
    else for (const inner of fs.listDirs(nested)) {
      if (fs.isFile(`${nested}/${inner}/SKILL.md`)) folders.push(`${nested}/${inner}`)
    }
  }
  return folders
}

function readSkill(fs: MiniFs, folder: string): DiscoveredSkill | null {
  const text = fs.readFile(`${folder}/SKILL.md`)
  if (!text) return null
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!match) return null
  let name = ''
  let description = ''
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#') || !line.includes(':')) continue
    const colon = line.indexOf(':')
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim().replace(/^['"]|['"]$/g, '')
    if (key === 'name') name = value
    if (key === 'description') description = value
  }
  if (!name) return null
  return { name, description }
}

/**
 * Agent kinds whose CLI exists on this machine. One `readdirSync` per PATH directory (never
 * per-file `existsSync`: slow or dead directories in PATH would block the worker), UNC paths
 * skipped, every directory guarded — a broken entry must not hang the scan.
 */
export function detectAgents(env: NodeJS.ProcessEnv = process.env): string[] {
  const pathValue = env.PATH ?? env.Path ?? ''
  const exts = process.platform === 'win32' ? ['', '.cmd', '.exe', '.bat'] : ['']
  const dirs = pathValue.split(delimiter).filter((dir) => dir && !dir.startsWith('\\\\') && !dir.startsWith('//'))
  const files = new Set<string>()
  for (const dir of dirs) {
    try {
      for (const entry of readdirSync(join(dir))) files.add(entry.toLowerCase())
    } catch {
      // no such directory / inaccessible: skip
    }
  }
  const found: string[] = []
  for (const [kind, cli] of Object.entries(AGENT_CLIS)) {
    if (exts.some((ext) => files.has((cli + ext).toLowerCase()))) found.push(kind)
  }
  return found
}
