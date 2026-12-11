import type { DiffItem, Rename, Requirement, Scenario, SpecDocument } from './types.ts';

function semanticText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

function byScenarioName(scenarios: readonly Scenario[]): Map<string, Scenario> {
  const counts = new Map<string, number>();
  return new Map(scenarios.map(scenario => {
    const index = counts.get(scenario.name) ?? 0;
    counts.set(scenario.name, index + 1);
    return [JSON.stringify([scenario.name, index]), scenario];
  }));
}

function compareScenarios(before: Requirement, after: Requirement): NonNullable<DiffItem['scenarios']> {
  const previous = byScenarioName(before.scenarios);
  const next = byScenarioName(after.scenarios);
  return {
    added: [...next].filter(([key]) => !previous.has(key)).map(([, value]) => value.name),
    removed: [...previous].filter(([key]) => !next.has(key)).map(([, value]) => value.name),
    modified: [...previous].filter(([key, scenario]) => next.has(key) && semanticText(scenario.text) !== semanticText(next.get(key)!.text)).map(([, value]) => value.name),
  };
}

function changed(before: Requirement, after: Requirement, scenarios: NonNullable<DiffItem['scenarios']>): boolean {
  return before.operation !== after.operation || semanticText(before.text) !== semanticText(after.text) ||
    Boolean(scenarios.added.length || scenarios.removed.length || scenarios.modified.length);
}

export function semanticDiff(before: SpecDocument, after: SpecDocument, renames: readonly Rename[] = []): DiffItem[] {
  const results: DiffItem[] = [];
  const previous = new Set(before.requirements);
  const next = new Set(after.requirements);

  function match(old: Requirement, current: Requirement, rename = false) {
    const scenarios = compareScenarios(old, current);
    if (rename || changed(old, current, scenarios)) {
      results.push({ type: rename ? 'renamed' : 'modified', name: current.name, before: old, after: current, scenarios });
    }
    previous.delete(old);
    next.delete(current);
  }

  // Map explicit rename chains to their final identity before pairing names.
  const forward = new Map(renames.map(pair => [pair.from, pair.to]));
  for (const old of before.requirements) {
    let target = old.name;
    const visited = new Set<string>();
    while (forward.has(target) && !visited.has(target)) {
      visited.add(target);
      target = forward.get(target)!;
    }
    if (target === old.name || visited.has(target)) continue;
    const current = [...next].find(requirement => requirement.name === target);
    if (current) match(old, current, true);
  }

  for (const old of previous) {
    const candidates = [...next].filter(requirement => requirement.name === old.name);
    const current = candidates.find(requirement => requirement.operation === old.operation) ?? candidates[0];
    if (current) match(old, current);
  }

  // Infer a rename only when both sides have a unique identical behavior.
  for (const old of previous) {
    const sameBehavior = (other: Requirement) => Boolean(other.text.trim() || other.scenarios.length) &&
      !changed(old, other, compareScenarios(old, other));
    const candidates = [...next].filter(sameBehavior);
    if (candidates.length !== 1) continue;
    const current = candidates[0];
    const backwards = [...previous].filter(candidate => !changed(candidate, current, compareScenarios(candidate, current)));
    if (backwards.length === 1) match(old, current, true);
  }
  for (const old of previous) results.push({ type: 'removed', name: old.name, before: old });
  for (const current of next) results.push({ type: 'added', name: current.name, after: current });
  return results;
}
