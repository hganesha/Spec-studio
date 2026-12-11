import { describe, expect, it } from 'vitest';
import { artifactStates, editWorkflowSchema, parseWorkflowSchema } from '../packages/schema/index.ts';

const yaml = `# top-level comment
name: two-stage
version: 1
artifacts:
  - id: 'intent' # id comment
    generates: intent.md
    description: | # block comment
      Describe goals.
    template: intent.md
    requires: []
    x-unknown: { owner: "product" }
  - id: requirements
    generates: specs/**/*.md
    description: Define requirements.
    template: spec.md
    requires: # List comment
      # Dependency rationale
      - intent # Item comment
apply:
  requires: [requirements, intent] # apply comment
  tracks: tasks.md
`;

describe('native workflow schema SDK', () => {
  it('uses native declaration-order tie breaking and reports unknown apply artifacts', () => {
    const { schema, order, diagnostics } = parseWorkflowSchema(yaml);
    expect(order).toEqual(['intent', 'requirements']);
    expect(diagnostics).toEqual([{ severity: 'warning', message: 'OpenSpec progress cannot identify an artifact that generates tasks.md', path: 'apply.tracks' }]);
    expect(artifactStates(schema!, new Set()).map(artifact => artifact.state)).toEqual(['ready', 'blocked']);
    expect(parseWorkflowSchema(yaml.replace('[requirements, intent]', '[missing]')).diagnostics[0].severity).toBe('error');
  });

  it('renames an artifact, patching only its ID and references', () => {
    const updated = editWorkflowSchema(yaml, { type: 'set-artifact-field', id: 'intent', field: 'id', value: 'goal' });
    expect(updated).toBe(yaml.replace("'intent'", "'goal'").replace('- intent # Item', '- goal # Item').replace('requirements, intent', 'requirements, goal'));
    expect(editWorkflowSchema(yaml, { type: 'set-artifact-field', id: 'intent', field: 'id', value: 'intent' })).toBe(yaml);
  });

  it('changes a block description in place and preserves its comment', () => {
    const updated = editWorkflowSchema(yaml, { type: 'set-artifact-field', id: 'intent', field: 'description', value: 'A new description' });
    expect(updated).toBe(yaml.replace('| # block comment\n      Describe goals.', 'A new description # block comment'));
  });

  it('removes a block dependency while preserving inline, heading and standalone comments', () => {
    const result = editWorkflowSchema(yaml, { type: 'set-dependency', prerequisite: 'intent', artifact: 'requirements', enabled: false });
    expect(result).toBe(yaml.replace('requires: # List', 'requires: [] # List').replace('- intent # Item', '# Item'));
    expect(parseWorkflowSchema(result).schema!.artifacts[1].requires).toEqual([]);
  });

  it('adds an artifact and dependency in place without changing CRLF', () => {
    const original = yaml.replaceAll('\n', '\r\n');
    const added = editWorkflowSchema(original, { type: 'add-artifact', artifact: { id: 'implementation', description: 'Build', template: 'intent.md', generates: 'work.md', requires: [] } });
    const result = editWorkflowSchema(added, { type: 'set-dependency', prerequisite: 'intent', artifact: 'implementation', enabled: true });
    expect(result.replaceAll('\r\n', '')).not.toContain('\n');
    expect(parseWorkflowSchema(result).schema!.artifacts[2].requires).toEqual(['intent']);
    const removed = editWorkflowSchema(result, { type: 'remove-artifact', id: 'implementation' });
    expect(removed).toBe(original);
  });

  it('supports inline collections and preserves their comments', () => {
    const original = yaml.replace('requires: # List comment\n      # Dependency rationale\n      - intent # Item comment', 'requires: [ intent, ] # flow comment');
    const result = editWorkflowSchema(original, { type: 'set-dependency', prerequisite: 'intent', artifact: 'requirements', enabled: false });
    expect(result.replace('requires: [ ] # flow comment', 'requires: [ intent, ] # flow comment')).toBe(original);
    expect(parseWorkflowSchema(result).schema!.artifacts[1].requires).toEqual([]);
  });

  it('inserts a previously absent requires key and rejects dependency cycles', () => {
    const original = yaml.replace('    requires: []\n', '');
    expect(() => editWorkflowSchema(original, { type: 'set-dependency', prerequisite: 'requirements', artifact: 'intent', enabled: true })).toThrow(/cycle/);
    const added = editWorkflowSchema(original, { type: 'add-artifact', artifact: { id: 'new', generates: 'new.md', template: 'intent.md', description: '', requires: [] } });
    const result = editWorkflowSchema(added, { type: 'set-dependency', prerequisite: 'new', artifact: 'intent', enabled: true });
    expect(parseWorkflowSchema(result).schema!.artifacts[0].requires).toEqual(['new']);
  });
});
