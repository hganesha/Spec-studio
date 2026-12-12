export interface WorkspaceContext {
  branch: string;
  head: string | null;
  worktree: string;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  line?: number;
  path?: string;
}

export interface SourceRevision {
  source: string;
  revision: string;
}

export interface FileSnapshot extends SourceRevision {
  path: string;
  valid: boolean;
  diagnostics: Diagnostic[];
  lastValid?: SourceRevision;
}

export interface FileEdit {
  path: string;
  source: string;
  revision: string | null;
}

export interface Activity {
  kind: 'add' | 'change' | 'unlink' | 'context' | 'recovery';
  path?: string;
  branch?: string;
  message: string;
  time: string;
}

export class ConflictError extends Error {
  readonly statusCode = 409;

  readonly current?: FileSnapshot | null;
  readonly context?: WorkspaceContext;

  constructor(message: string, current?: FileSnapshot | null, context?: WorkspaceContext) {
    super(message);
    this.name = 'ConflictError';
    this.current = current;
    this.context = context;
  }
}

export class WorkspaceError extends Error {
  readonly statusCode: number;
  readonly diagnostics?: Diagnostic[];

  constructor(message: string, statusCode: number, diagnostics?: Diagnostic[]) {
    super(message);
    this.name = 'WorkspaceError';
    this.statusCode = statusCode;
    this.diagnostics = diagnostics;
  }
}
