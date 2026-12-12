import type { FileMeta, FileSnapshot, WorkspaceChoice, WorkspaceData } from './contracts.ts'

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly current?: FileSnapshot) {
    super(message)
  }
}

export function workspaceId() {
  return new URLSearchParams(window.location.search).get('workspace') ?? ''
}

export function workspaceUrl(path: string, id = workspaceId()) {
  if (!id) return path
  const url = new URL(path, window.location.origin)
  url.searchParams.set('workspace', id)
  return url.pathname + url.search
}

export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(workspaceUrl(path), body === undefined
    ? { signal }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new RequestError(data.message || response.statusText, response.status, data.current)
  return data as T
}

export function readSetting<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem('openspec-studio:' + key)
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

export function writeSetting(key: string, value: unknown) {
  try {
    localStorage.setItem('openspec-studio:' + key, JSON.stringify(value))
    return true
  } catch {
    // The in-memory draft remains available when browser persistence is unavailable.
    return false
  }
}

export function rememberedWorkspaces() {
  return readSetting<WorkspaceChoice[]>('workspaces', [])
}

export function rememberWorkspaces(workspaces: WorkspaceChoice[]) {
  const saved = new Map(rememberedWorkspaces().map(workspace => [workspace.folder, workspace]))
  for (const workspace of workspaces) {
    if (!workspace.demo) saved.set(workspace.folder, workspace)
  }
  const remembered = [...saved.values()]
  writeSetting('workspaces', remembered)
  return remembered
}

export function labelPath(value: string): string {
  return value.split(/[-_]/g).filter(Boolean).map(word => {
    const upper = word.toUpperCase()
    return ['SSO', 'API', 'CLI', 'SDK', 'MCP', 'HTTP'].includes(upper) ? upper : word[0].toUpperCase() + word.slice(1)
  }).join(' ')
}

export function fileName(path: string) {
  return path.split('/').at(-1) ?? path
}

const capabilityPattern = /^openspec\/specs\/(.+)\/spec\.md$/
const changePattern = /^openspec\/changes\/(?!archive\/)([^/]+)\//

export function capabilityOf(path: string) {
  return path.match(capabilityPattern)?.[1]
}

export function changeOf(path: string) {
  return path.match(changePattern)?.[1]
}

export function titleOf(path: string, source?: string) {
  const top = source?.match(/^#\s+(.+)\s*$/m)?.[1]?.trim()
  const capability = capabilityOf(path)
  if (capability) return top ?? labelPath(fileName(capability))
  const artifact = fileName(path)
  if (artifact === 'spec.md') return labelPath(path.split('/').at(-2) ?? artifact)
  if (/\.ya?ml$/.test(path)) return path.includes('/schemas/') ? labelPath(path.split('/').at(-2) ?? artifact) : labelPath(artifact.replace(/\.ya?ml$/, ''))
  return top ?? labelPath(artifact.replace(/\.md$/, ''))
}

export function changesIn(files: FileMeta[]) {
  const changes = new Map<string, FileMeta[]>()
  for (const file of files) {
    const change = changeOf(file.path)
    if (change) changes.set(change, [...changes.get(change) ?? [], file])
  }
  return changes
}

export function workspaceKey(workspace: WorkspaceData) {
  return JSON.stringify([workspace.worktree ?? workspace.name, workspace.branch ?? workspace.head ?? 'detached'])
}

export function shortDate(date: string | number) {
  const value = new Date(date)
  if (Number.isNaN(value.getTime())) return 'Unknown time'
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(value)
}

export interface Draft {
  base: FileSnapshot
  steps: string[]
  cursor: number
}

export type Drafts = Record<string, Draft>

export function persistDrafts(previous: Drafts, current: Drafts) {
  const changed = new Set([...Object.keys(previous), ...Object.keys(current)].filter(id => previous[id] !== current[id]))
  if (!changed.size) return true
  const stored = readSetting<Drafts>('drafts', {})
  for (const id of changed) {
    const draft = current[id]
    if (draft && draft.steps[draft.cursor] !== draft.base.source) stored[id] = draft
    else delete stored[id]
  }
  return writeSetting('drafts', stored)
}

export function draftId(workspace: WorkspaceData, path: string) {
  return JSON.stringify([workspaceKey(workspace), path])
}
