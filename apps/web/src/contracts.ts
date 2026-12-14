export interface Diagnostic {
  severity: string
  code?: string
  message: string
  line?: number
  path?: string
}

export interface FileMeta {
  path: string
  revision: string
  valid: boolean
  diagnostics?: Diagnostic[]
}

export interface FileSnapshot {
  path: string
  source: string
  revision: string
  valid?: boolean
  diagnostics?: Diagnostic[]
  lastValid?: string | { source: string; revision?: string }
}

export interface Activity {
  kind: string
  message: string
  time: string | number
  path?: string
  branch?: string | null
}

export interface WorkspaceData {
  name: string
  branch: string | null
  head: string | null
  worktree?: string
  cliVersion?: string
  demo?: boolean
  overlaps?: { capability: string; requirement: string; changes: { id: string; path: string; operation: string }[] }[]
  files: FileMeta[]
  activity: Activity[]
}

export interface WorkspaceChoice {
  folder: string
  name: string
  demo: boolean
}

export type EditorMode = 'structured' | 'source' | 'canvas'

export interface EditorProps {
  file: FileSnapshot
  source: string
  onChange: (source: string) => void
  mode: EditorMode
  onOpen: (path: string) => void
  files: FileMeta[]
}

export interface Commit {
  hash: string
  shortHash: string
  author: string
  date: string
  subject: string
}

export interface HistoryData {
  commits: Commit[]
  hasMore: boolean
  archived: { id: string; path: string }[]
}

export interface TraceLink {
  path: string
  line: number
  label: string
  target: string
  resolvedPath?: string
  kind: string
}

export interface SearchResult {
  path: string
  line: number
  text: string
}

export interface NativeResult {
  ok: boolean
  output: string
}
