// Skill discovery vocabulary shared by the worker and the editor: roles resolve against the
// skills actually installed on this machine, because BMAD versions name their skills
// differently (bmad-*, bmod-*, …). No Node imports here — the editor imports this module too.
import type { TicketState } from './protocol'

export type DiscoveredSkill = { name: string; description: string }

export type SkillRole =
  | 'build'
  | 'review'
  | 'walkthrough'
  | 'ticket'
  | 'spec'
  | 'prd'
  | 'architect'
  | 'correct-course'
  | 'retro'

/** Role → name pattern; the first matching installed skill wins. */
const ROLE_PATTERNS: [SkillRole, RegExp][] = [
  ['review', /code-review|(^|[-_])review([-_]|$)/],
  ['walkthrough', /walkthrough/],
  ['correct-course', /correct-course/],
  ['retro', /retro/],
  ['architect', /architect/],
  ['prd', /(^|[-_])prd([-_]|$)|product/],
  ['spec', /spec/],
  ['ticket', /ticket/],
  ['build', /(^|[-_])(build|dev)([-_]|$)/]
]

export function roleFor(skillName: string): SkillRole | null {
  const name = skillName.toLowerCase()
  for (const [role, pattern] of ROLE_PATTERNS) {
    if (pattern.test(name)) return role
  }
  return null
}

export function skillForRole(skills: readonly DiscoveredSkill[], role: SkillRole): DiscoveredSkill | null {
  return skills.find((skill) => roleFor(skill.name) === role) ?? null
}

/** Roles that make sense on a single ticket's card (document-level roles live elsewhere). */
export const TICKET_ROLES: readonly SkillRole[] = ['build', 'review', 'walkthrough']

/** Only the ticket-scoped skills, in discovery order. */
export function ticketSkills(skills: readonly DiscoveredSkill[]): DiscoveredSkill[] {
  return skills.filter((skill) => {
    const role = roleFor(skill.name)
    return role !== null && TICKET_ROLES.includes(role)
  })
}

/** Which role a ticket's state needs (the editor uses it to preselect the card's menu). */
export function roleForState(state: TicketState): SkillRole {
  if (state === 'review') return 'review'
  if (state === 'done') return 'walkthrough'
  return 'build'
}

export type SkillContext = {
  ref?: string
  title?: string
  epic?: string
  initiative?: string
  path?: string
  userPrompt?: string
}

/** The prompt sent to the agent: the skill invocation plus whatever context we know. */
export function buildPrompt(skill: string, ctx: SkillContext): string {
  const parts: string[] = []
  if (ctx.ref) {
    parts.push(
      `Вызови скилл ${skill}. Тикет ${ctx.ref}${ctx.title ? ` «${ctx.title}»` : ''}${
        ctx.epic ? ` (${ctx.epic})` : ''
      }${ctx.path ? `; файл: ${ctx.path}` : ''}.`
    )
  } else if (ctx.epic) {
    parts.push(
      `Вызови скилл ${skill}. ${ctx.initiative ? `Инициатива ${ctx.initiative}, ` : ''}эпик ${ctx.epic}${
        ctx.path ? `; файл: ${ctx.path}` : ''
      }.`
    )
  } else {
    parts.push(`Вызови скилл ${skill}.`)
  }
  if (ctx.userPrompt && ctx.userPrompt.trim()) parts.push(ctx.userPrompt.trim())
  return parts.join('\n\n')
}

/** Agent kinds Orca can launch → the CLI binary to look for on PATH. */
export const AGENT_CLIS: Record<string, string> = {
  claude: 'claude',
  codex: 'codex',
  opencode: 'opencode',
  zcode: 'zcode',
  droid: 'droid',
  'qwen-code': 'qwen',
  cursor: 'cursor-agent',
  kimi: 'kimi',
  grok: 'grok',
  copilot: 'copilot',
  hermes: 'hermes',
  devin: 'devin',
  kiro: 'kiro',
  codebuddy: 'codebuddy',
  qoder: 'qoder',
  antigravity: 'antigravity',
  omp: 'omp',
  pi: 'pi',
  jcode: 'jcode',
  muse: 'muse',
  'prime-agent': 'prime-agent',
  'mimo-code': 'mimo',
  dsh: 'dsh'
}
