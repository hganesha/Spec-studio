import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { applyProjectionDelta } from './delta.ts';
import { parseProjection } from './parse.ts';
import type { EffectiveSpec, SpecDocument } from './types.ts';

export * from './types.ts';
export { editSpec, patchSource } from './edit.ts';
export { semanticDiff } from './diff.ts';

export function parseSpec(source: string, path: string): SpecDocument {
  return parseProjection(source, path, bytesToHex(sha256(new TextEncoder().encode(source))));
}

export function applyDelta(base: SpecDocument | null, delta: SpecDocument): EffectiveSpec {
  return applyProjectionDelta(base, delta, parseSpec);
}
export { archiveRevisions, archiveRevisionsMatch } from './archive-plan.ts';
export type { ArchiveRevision } from './archive-plan.ts';
