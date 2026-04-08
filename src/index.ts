import type { SoulDocument } from '@soulid/core'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, resolve } from 'path'
import { homedir } from 'os'

export interface CodexAdapterOptions {
  projectPath?: string
  namespace?: string
  overrides?: Partial<SoulDocument>
}

export interface CodexWorkspace {
  /** ~/.codex/AGENTS.md — global scope */
  globalAgentsMd?: string
  /** <project>/AGENTS.md — repo scope */
  repoAgentsMd?: string
  /** <subdir>/AGENTS.md — directory scope (closest wins) */
  dirAgentsMd?: string
}

/**
 * Codex CLI file cascade (per OpenAI spec):
 *   1. ~/.codex/AGENTS.md  (global)
 *   2. <repo-root>/AGENTS.md  (repo)
 *   3. <cwd>/AGENTS.md  (directory, overrides)
 */
export function readWorkspace(opts: CodexAdapterOptions = {}): CodexWorkspace {
  const cwd  = resolve(opts.projectPath ?? process.cwd())
  const home = homedir()
  const r = (p: string) => existsSync(p) ? readFileSync(p, 'utf8') : undefined

  return {
    globalAgentsMd: r(join(home, '.codex', 'AGENTS.md')) ??
                    r(join(home, '.codex', 'AGENTS.override.md')),
    repoAgentsMd:   r(join(cwd, 'AGENTS.md')),
    dirAgentsMd:    cwd !== resolve(cwd, '..') ? r(join(cwd, '..', 'AGENTS.md')) : undefined,
  }
}

function extractBullets(text: string): string[] {
  return [...text.matchAll(/^\s*[-*]\s+(.+)/gm)]
    .map(m => m[1].replace(/\*\*/g, '').trim()).filter(Boolean)
}

function firstSentence(md: string): string {
  return md.replace(/^#.*$/mg, '').replace(/\n+/g, ' ')
    .match(/[A-Z][^.!?]{10,}[.!?]/)?.[0]?.trim() ?? ''
}

function slugify(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

const CAP_KEYWORDS: Record<string, string[]> = {
  web_search:  ['web search', 'browse', 'search'],
  code:        ['bash', 'shell', 'exec', 'run', 'terminal'],
  testing:     ['test', 'jest', 'pytest', 'vitest'],
  github:      ['github', 'gh ', 'pull request', 'pr'],
  docker:      ['docker', 'container'],
  kubernetes:  ['kubernetes', 'kubectl', 'k8s'],
  typescript:  ['typescript', '.ts', 'tsconfig'],
  python:      ['python', '.py', 'pip'],
  database:    ['postgres', 'mysql', 'sqlite', 'database'],
}

function inferCapabilities(text: string): string[] {
  const lower = text.toLowerCase()
  return Object.entries(CAP_KEYWORDS)
    .filter(([, kws]) => kws.some(k => lower.includes(k)))
    .map(([cap]) => cap)
}

export function fromWorkspace(opts: CodexAdapterOptions = {}): Partial<SoulDocument> {
  const ns  = opts.namespace ?? 'soulid'
  const ws  = readWorkspace(opts)

  // Merge: repo overrides global, dir overrides repo
  const merged = [ws.globalAgentsMd, ws.repoAgentsMd, ws.dirAgentsMd]
    .filter(Boolean).join('\n\n')

  const primary = ws.repoAgentsMd ?? ws.globalAgentsMd ?? ''

  const h1 = primary.match(/^#\s+(.+)/m)?.[1]?.trim()
  const name = h1 ?? 'codex-agent'
  const purpose = firstSentence(primary) || `${name} — Codex CLI agent`

  const valSection = primary.match(/## (?:Values?|Principles?|Guidelines?)[^\n]*\n([\s\S]*?)(?=\n##|$)/i)?.[1] ?? ''
  const values = extractBullets(valSection)
    .map(v => slugify(v.split('.')[0].split(' ').slice(0, 3).join(' ')))
    .filter(Boolean)

  return {
    soul_id:   `${ns}:${slugify(name)}:v1:001` as any,
    name,
    archetype: 'assistant',
    purpose,
    values:    values.length ? values : ['helpfulness', 'precision', 'safety'],
    capabilities: inferCapabilities(merged),
    memory: {
      type: 'ephemeral',
      strategy: 'session-only',
      note: 'Codex CLI does not persist memory across sessions natively',
    } as any,
    lineage: {
      origin: `${ns}:${slugify(name)}:v1`,
      created_at: new Date().toISOString().split('T')[0],
      source: opts.projectPath ?? process.cwd(),
    } as any,
    runtime_hints: {
      preferred_runtime: 'codex',
      soul_file: 'AGENTS.md',
      identity_file: 'AGENTS.md',
      memory_index: 'AGENTS.md',
      memory_strategy: 'session-only',
      capabilities_source: 'AGENTS.md',
      file_cascade: ['~/.codex/AGENTS.md', '<repo>/AGENTS.md', '<dir>/AGENTS.md'],
      lifecycle_hooks: {
        on_session_start: 'load AGENTS.md cascade (global → repo → dir)',
        on_session_end:   'no persistence — context is ephemeral',
        on_migration:     'export soul.json via soulid CLI',
      },
    } as any,
    ...opts.overrides,
  }
}

export function toWorkspace(doc: Partial<SoulDocument>, opts: CodexAdapterOptions = {}): void {
  const base = opts.projectPath ?? process.cwd()
  const path = join(base, 'AGENTS.md')
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const stripped = existing.replace(/<!-- soul:start -->[\s\S]*?<!-- soul:end -->\n*/m, '').trimStart()
  const block = [
    '<!-- soul:start -->',
    `<!-- soul_id: ${doc.soul_id ?? ''} -->`,
    `<!-- adapter: codex | soulid.io -->`,
    '',
    `## Identity`,
    `- **Name:** ${doc.name ?? ''}`,
    `- **Soul ID:** \`${doc.soul_id ?? ''}\``,
    `- **Purpose:** ${doc.purpose ?? ''}`,
    '',
    '<!-- soul:end -->',
    '',
  ].join('\n')
  writeFileSync(path, block + stripped)
}

export { type SoulDocument } from '@soulid/core'
