export interface ArchiveRevision {
  path: string;
  revision: string;
}

export function archiveRevisions(change: string, files: ArchiveRevision[]): ArchiveRevision[] {
  const prefix = `openspec/changes/${change}/`;
  const artifacts = files.filter(file => file.path.startsWith(prefix));
  if (!artifacts.length) return [];
  const basePaths = new Set(artifacts.filter(file => file.path.startsWith(prefix + 'specs/') && file.path.endsWith('/spec.md'))
    .map(file => 'openspec/' + file.path.slice(prefix.length)));
  return files.filter(file => file.path.startsWith(prefix) || basePaths.has(file.path) ||
    file.path === 'openspec/config.yaml' || file.path.startsWith('openspec/schemas/'))
    .map(({ path, revision }) => ({ path, revision }))
    .sort((left, right) => left.path < right.path ? -1 : left.path === right.path ? 0 : 1);
}

export function archiveRevisionsMatch(change: string, files: ArchiveRevision[], expected: ArchiveRevision[]): boolean {
  const current = archiveRevisions(change, files);
  const index = new Map(expected.map(file => [file.path, file.revision]));
  return current.length > 0 && current.length === expected.length && current.length === index.size &&
    current.every(file => index.get(file.path) === file.revision);
}
