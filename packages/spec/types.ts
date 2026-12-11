/** Half-open UTF-16 offsets into the original, unnormalized source. */
export interface Span { start: number; end: number }
export interface Patch extends Span { text: string }
export interface Diagnostic { severity: 'error' | 'warning'; message: string; line?: number; code: string }
export type RequirementOperation = 'BASE' | 'ADDED' | 'MODIFIED' | 'REMOVED';
export type SpecKind = 'spec' | 'delta' | 'markdown';

export interface Scenario {
  id: string;
  name: string;
  nameSpan: Span;
  bodySpan: Span;
  span: Span;
  text: string;
  line: number;
}

export interface Requirement {
  id: string;
  name: string;
  operation: RequirementOperation;
  canonical: boolean;
  headerSpan: Span;
  nameSpan: Span;
  bodySpan: Span;
  span: Span;
  text: string;
  scenarios: Scenario[];
  line: number;
  /** Non-requirement heading absorbed by native delta parsing. */
  foreignTail?: Span;
}

export interface Rename {
  id: string;
  from: string;
  to: string;
  fromSpan: Span;
  toSpan: Span;
  fromLineSpan: Span;
  toLineSpan: Span;
  span: Span;
  line: number;
}

export interface Section {
  name: string;
  headerSpan: Span;
  span: Span;
}

export interface SpecDocument {
  source: string;
  path: string;
  kind: SpecKind;
  /** SHA-256 of the original UTF-8 document. */
  revision: string;
  title: string;
  purpose: string;
  purposeSpan?: Span;
  requirements: Requirement[];
  renames: Rename[];
  sections: Section[];
  diagnostics: Diagnostic[];
  /** Unprojected fragments, including positioning whitespace. */
  unknown: Span[];
  newline: string;
}

export interface ScenarioInput { name: string; text: string }

export type SpecCommand =
  | { type: 'set-purpose'; text: string }
  | { type: 'rename-requirement'; id: string; name: string }
  | { type: 'set-requirement-body'; id: string; text: string }
  | { type: 'remove-requirement'; id: string }
  | { type: 'add-requirement'; name: string; text: string; operation?: RequirementOperation; scenarios?: ScenarioInput[] }
  | { type: 'rename-scenario'; id: string; scenarioId: string; name: string }
  | { type: 'set-scenario-body'; id: string; scenarioId: string; text: string }
  | { type: 'remove-scenario'; id: string; scenarioId: string }
  | ({ type: 'add-scenario'; id: string } & ScenarioInput)
  | { type: 'add-rename'; from: string; to: string }
  | { type: 'remove-rename'; id: string };

export interface EffectiveSpec {
  source: string;
  document: SpecDocument | null;
  requirements: Requirement[];
  diagnostics: Diagnostic[];
  renames: Rename[];
}

export interface DiffItem {
  type: 'added' | 'removed' | 'modified' | 'renamed';
  name: string;
  before?: Requirement;
  after?: Requirement;
  scenarios?: { added: string[]; removed: string[]; modified: string[] };
}
