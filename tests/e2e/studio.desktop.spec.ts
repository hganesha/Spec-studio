import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { makeDemo } from '../../apps/server/demo.ts';
import { schemaPath, sessionPath, taskPath, test } from './fixture.ts';

const initialBody = 'The system SHALL issue a secure session after a user successfully authenticates. Each session MUST be scoped to the user and their active organization.';
const revisedBody = 'The system SHALL issue a secure session after sign-in. Each session MUST be scoped to the signed-in user and their active organization.';

async function openSession(page: Page, url: string) {
  await page.goto(url);
  const session = page.getByRole('button', { name: 'Session Management', exact: true });
  await session.click();
  await expect(page.getByRole('heading', { name: 'Session Management', exact: true })).toBeVisible();
}

async function openSource(page: Page) {
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  return page.getByRole('textbox', { name: 'Document source' });
}

async function save(page: Page) {
  const response = page.waitForResponse((value) => value.request().method() === 'POST' && new URL(value.url()).pathname === '/api/save');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await response).ok()).toBe(true);
}

test('opens a different folder, scopes live edits, and restores the original draft', async ({ page, studio }) => {
  const copy = await makeDemo();
  const second = join(dirname(copy), 'second-project');
  try {
    await rename(copy, second);
    await openSession(page, studio.url);
    const original = await studio.read(sessionPath);
    const draft = original.replace(initialBody, revisedBody);
    await (await openSource(page)).fill(draft);
    const otherTab = await page.context().newPage();
    await openSession(otherTab, studio.url);

    await page.getByRole('button', { name: 'Open Folder', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Open Folder' });
    await dialog.getByRole('textbox', { name: 'Folder path' }).fill(dirname(copy));
    await dialog.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('contains an openspec/ directory');

    await dialog.getByRole('button', { name: 'Go', exact: true }).click();
    await dialog.getByRole('button', { name: 'second-project', exact: true }).click();
    await dialog.getByRole('button', { name: 'openspec', exact: true }).click();
    await dialog.getByRole('button', { name: 'Open', exact: true }).click();
    const switcher = page.getByRole('combobox', { name: 'Workspace' });
    await expect(switcher.locator('option:checked')).toHaveText('second-project');
    await expect(otherTab.getByRole('combobox', { name: 'Workspace' }).locator('option:checked')).toHaveText('openops-platform');
    await expect(page.getByText('Live sync', { exact: true })).toBeVisible();

    const secondSource = await openSource(page);
    await expect(secondSource).toHaveValue(original);
    const external = original.replace('30 minutes of inactivity', '45 minutes of inactivity');
    await writeFile(join(second, sessionPath), external);
    await expect(secondSource).toHaveValue(external);
    const editedSecond = external.replace(initialBody, revisedBody);
    await secondSource.fill(editedSecond);
    await save(page);
    expect(await readFile(join(second, sessionPath), 'utf8')).toBe(editedSecond);
    expect(await studio.read(sessionPath)).toBe(original);

    await page.reload();
    await expect(switcher.locator('option:checked')).toHaveText('second-project');
    await page.route(/\/api\/workspaces(?:\?|$)/, route => route.fulfill({ json: { workspaces: [] } }));
    await switcher.selectOption({ label: 'openops-platform' });
    await expect(switcher.locator('option:checked')).toHaveText('openops-platform');
    await expect(switcher.getByRole('option', { name: 'second-project', exact: true })).toHaveCount(1);
    await expect(await openSource(page)).toHaveValue(draft);
    await otherTab.close();
  } finally { await rm(dirname(copy), { recursive: true, force: true }); }
});

test('shows a document’s committed changes and lets the user return to workspace history', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const original = await studio.read(sessionPath);
  await studio.write(sessionPath, original.replace(initialBody, revisedBody));
  await studio.git('add', sessionPath);
  await studio.git('commit', '-m', 'Clarify session requirements');
  await studio.write(taskPath, (await studio.read(taskPath)) + '\n<!-- Track implementation separately. -->\n');
  await studio.git('add', taskPath);
  await studio.git('commit', '-m', 'Track implementation separately');

  await page.getByRole('button', { name: 'View document history' }).click();
  await page.getByRole('button', { name: /Clarify session requirements/ }).click();
  const diff = page.getByLabel('Commit diff');
  await expect(diff).toContainText('-' + initialBody);
  await expect(diff).toContainText('+' + revisedBody);
  await expect(page.getByRole('button', { name: /Track implementation separately/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'All OpenSpec files', exact: true }).click();
  await expect(page.getByRole('button', { name: /Track implementation separately/ })).toBeVisible();
});

test('shows project validation and explains missing Git history for a downloaded workspace', async ({ page, studio }) => {
  const copy = await makeDemo();
  try {
    await rm(join(copy, '.git'), { recursive: true });
    const change = join(copy, 'openspec/changes/missing-delta');
    await mkdir(change);
    await writeFile(join(change, 'proposal.md'), '# Change proposal\n\nThis proposal has no specification delta.\n');
    const response = await page.request.post(studio.url + '/api/workspace/open', { data: { folder: copy } });
    expect(response.ok()).toBe(true);
    const { id } = await response.json();
    await page.goto(studio.url + '/?workspace=' + encodeURIComponent(id));
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('All indexed documents pass Studio checks.')).toBeVisible();
    await page.getByRole('button', { name: 'Run OpenSpec validation' }).click();
    await expect(page.getByText(/1 failed/)).toBeVisible();
    await expect(page.getByText(/Change must have at least one delta/)).toBeVisible();
    await page.getByRole('button', { name: 'Git history', exact: true }).click();
    await expect(page.getByText('Git history is unavailable', { exact: true })).toBeVisible();
  } finally { await rm(dirname(copy), { recursive: true, force: true }); }
});

test('structured edit and source round trip preserve every unrelated byte', async ({ studio, page }) => {
  await openSession(page, studio.url);
  const original = await studio.read(sessionPath);
  expect(await studio.git('status', '--porcelain')).toBe('');
  await page.getByRole('button', { name: 'Edit requirement Create authenticated sessions' }).click();
  await page.getByRole('textbox', { name: 'Requirement description' }).fill(revisedBody);
  await page.getByRole('button', { name: 'Apply to draft' }).click();
  const source = await openSource(page);
  const expected = original.replace(initialBody, revisedBody);
  await expect(source).toHaveValue(expected);
  expect(await studio.read(sessionPath)).toBe(original);

  await save(page);
  expect(await studio.read(sessionPath)).toBe(expected);
  expect(await studio.git('diff', '--name-only')).toBe(sessionPath);
  const native = await studio.cli('validate', 'identity/session-management', '--type', 'spec', '--strict') as {
    summary: { totals: { failed: number } };
  };
  expect(native.summary.totals.failed).toBe(0);
});

test('external CLI creation and source edits appear without reloading', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const source = await openSource(page);
  const updated = (await studio.read(sessionPath)).replace('active organization.', 'active workspace organization.');
  await studio.write(sessionPath, updated);
  await expect(source).toHaveValue(updated);

  await studio.cli('new', 'change', 'review-session-notes');
  await expect(page.getByText(/review.session.notes/i).first()).toBeVisible();

  await page.getByRole('button', { name: 'New change', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New change', exact: true });
  await create.getByRole('textbox', { name: /Change name/ }).fill('review-expiration-policy');
  await create.getByRole('button', { name: 'Create change', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Change studio', exact: true })).toBeVisible();
  await expect(page.getByText('review-expiration-policy', { exact: true })).toBeVisible();
  expect(await studio.read('openspec/changes/review-expiration-policy/.openspec.yaml')).toContain('schema: spec-driven');
});

test('stale source draft waits for explicit merge before saving', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const source = await openSource(page);
  const original = await studio.read(sessionPath);
  await source.fill(original.replace(initialBody, revisedBody));

  const external = original.replace('30 minutes of inactivity', '45 minutes of inactivity');
  await studio.write(sessionPath, external);
  await expect(page.getByText('The file changed on disk while you were editing.')).toBeVisible();
  await expect(source).toHaveValue(original.replace(initialBody, revisedBody));
  expect(await studio.read(sessionPath)).toBe(external);

  await page.getByRole('button', { name: 'Resolve conflict', exact: true }).click();
  await page.getByRole('button', { name: 'Use merged draft', exact: true }).click();
  const combined = external.replace(initialBody, revisedBody);
  await expect(source).toHaveValue(combined);
  expect(await studio.read(sessionPath)).toBe(external);
  await save(page);
  expect(await studio.read(sessionPath)).toBe(combined);
});

async function openSearchResult(page: Page, path: string) {
  await page.getByRole('button', { name: /^Search workspace/ }).click();
  const search = page.getByRole('dialog', { name: 'Search workspace' });
  await search.getByRole('textbox').fill(path);
  await search.getByRole('button').filter({ hasText: path }).first().click();
  await expect(search).not.toBeVisible();
}

test('task completion touches only the native checkbox and updates progress', async ({ page, studio }) => {
  await openSession(page, studio.url);
  await openSearchResult(page, taskPath);
  const original = await studio.read(taskPath);
  const task = page.getByRole('checkbox', { name: /Add the revoke control to session settings/ });
  await expect(task).not.toBeChecked();
  await task.check();
  await expect(page.getByText('2 of 3 tasks completed')).toBeVisible();
  expect(await studio.read(taskPath)).toBe(original);

  await save(page);
  expect(await studio.read(taskPath)).toBe(original.replace('- [ ] 1.2', '- [x] 1.2'));
  expect(await studio.git('diff', '--name-only')).toBe(taskPath);
});

test('effective preview and semantic diff inspect a native multi-operation delta', async ({ page, studio }) => {
  await openSession(page, studio.url);
  await openSearchResult(page, 'openspec/changes/billing-webhook-retry/specs/billing/webhook-delivery/spec.md');
  await page.getByRole('button', { name: 'Effective preview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Current', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Proposed', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Retry transient failures/ })).toBeVisible();
  await page.getByRole('button', { name: 'Semantic diff', exact: true }).click();
  await expect(page.getByText('Retry transient failures', { exact: true })).toBeVisible();
  expect(await studio.git('status', '--porcelain')).toBe('');
});

test('workflow canvas saves an artifact edit in valid native YAML', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const original = await studio.read(schemaPath);
  await page.getByRole('button', { name: 'Workflow schemas', exact: true }).click();
  await page.getByRole('button', { name: /release-gated/ }).click();
  await page.getByRole('button', { name: 'Select release-check', exact: true }).click();
  const description = 'Record release evidence and define when rollout can proceed.';
  await page.getByRole('textbox', { name: 'Artifact description' }).fill(description);
  await page.getByRole('button', { name: 'Apply changes', exact: true }).click();

  expect(await studio.read(schemaPath)).toBe(original);
  await save(page);
  const after = await studio.read(schemaPath);
  expect(after).toContain(description);
  expect(after).toContain('# Release review extends the standard proposal-to-tasks workflow.');
  expect(after.replace(description, 'Record evidence and define the rollout gate.')).toBe(original);
  await studio.cli('schema', 'validate', 'release-gated');

  await page.getByRole('button', { name: 'Select design', exact: true }).click();
  await page.getByRole('combobox', { name: 'Prerequisite', exact: true }).selectOption('specs');
  await page.getByRole('button', { name: 'Add dependency', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove dependency specs', exact: true })).toBeVisible();
  await save(page);
  expect(await studio.read(schemaPath)).toContain('requires: [proposal, specs]');
  await studio.cli('schema', 'validate', 'release-gated');
});

test('external invalid source keeps the last structured projection recoverable', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const original = await studio.read(sessionPath);
  const invalid = original.replace('## Requirements', '## Invalid requirements section');
  await studio.write(sessionPath, invalid);
  await expect(page.getByText('External source has validation issues.', { exact: false })).toBeVisible();
  await expect(page.getByText(initialBody, { exact: true })).toBeVisible();
  expect(await studio.read(sessionPath)).toBe(invalid);

  await page.getByRole('button', { name: 'Review source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Document source' });
  await expect(source).toHaveValue(invalid);
  await source.fill(original);
  await save(page);
  expect(await studio.read(sessionPath)).toBe(original);
});

test('a branch switch keeps its own disk version and preserves the original branch draft', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const source = await openSource(page);
  const original = await studio.read(sessionPath);
  const draft = original.replace(initialBody, revisedBody);
  await source.fill(draft);
  const branch = page.getByRole('button', { name: 'Repository and Git branch' });
  const switched = original.replace('30 minutes of inactivity', '45 minutes of inactivity');

  await studio.git('switch', '-c', 'browser-draft-branch');
  await studio.write(sessionPath, switched);
  await studio.git('add', sessionPath);
  await studio.git('commit', '-m', 'Adjust idle timeout on the alternate branch');
  await expect(branch).toHaveText('browser-draft-branch');
  await expect(source).toHaveValue(switched);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await studio.git('switch', 'main');
  await expect(branch).toHaveText('main');
  await expect(source).toHaveValue(draft);
  expect(await studio.read(sessionPath)).toBe(original);
  await save(page);
  expect(await studio.read(sessionPath)).toBe(draft);
});

test('traceability resolves and opens native links and Git-pinned code evidence', async ({ page, studio }) => {
  await openSession(page, studio.url);
  await page.getByRole('button', { name: 'Traceability', exact: true }).click();
  await page.getByRole('button', { name: '../../../../src/session-policy.mjs', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Tracked source preview', exact: true });
  await expect(preview.getByText(/export function isExpired/)).toBeVisible();
  await expect(preview.getByText((await studio.git('rev-parse', 'HEAD')).slice(0, 12))).toBeVisible();
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
  await expect(preview).not.toBeVisible();

  await page.getByRole('button', { name: '../../../changes/add-session-revocation/tasks.md', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Add Session Revocation Tasks', exact: true, level: 1 })).toBeVisible();
});

test('archive review rejects stale inputs, then applies and records the reviewed native delta', async ({ page, studio }) => {
  await openSession(page, studio.url);
  const currentPath = 'openspec/specs/billing/webhook-delivery/spec.md';
  const deltaPath = 'openspec/changes/billing-webhook-retry/specs/billing/webhook-delivery/spec.md';
  const original = await studio.read(currentPath);
  const delta = await studio.read(deltaPath);
  await openSearchResult(page, 'openspec/changes/billing-webhook-retry/tasks.md');
  await page.getByRole('checkbox', { name: /Exercise the retry schedule/ }).check();
  await save(page);
  await openSearchResult(page, deltaPath);
  const open = page.getByRole('button', { name: 'Archive', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Archive change', exact: true });
  const confirm = dialog.getByRole('button', { name: 'Archive change', exact: true });
  await open.click();
  const external = original.replace('## Purpose', '<!-- Checked by the release team. -->\n\n## Purpose');
  await studio.write(currentPath, external);
  const request = () => page.waitForResponse(value => value.request().method() === 'POST' && new URL(value.url()).pathname === '/api/archive');

  const stale = request();
  await confirm.click();
  expect((await stale).status()).toBe(409);
  expect(await studio.read(currentPath)).toBe(external);
  expect(await studio.read(deltaPath)).toBe(delta);

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(async () => {
    const response = await page.request.get(studio.url + '/api/file', { params: { path: currentPath } });
    return (await response.json()).source as string;
  }).toBe(external);
  await open.click();
  const reviewed = request();
  await confirm.click();
  const response = await reviewed;
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ ok: true });
  await expect(page.getByRole('heading', { name: 'Git history', exact: true })).toBeVisible();
  await expect(page.getByText(/^\d{4}-\d{2}-\d{2}-billing-webhook-retry$/)).toBeVisible();
  const result = await studio.read(currentPath);
  expect(result).toContain('### Requirement: Deliver invoice lifecycle events');
  expect(result).toContain('### Requirement: Retry transient failures');
  expect(result).toContain('<!-- Checked by the release team. -->');
  expect(result).not.toContain('### Requirement: Legacy webhook retry status');
  await expect(studio.read(deltaPath)).rejects.toMatchObject({ code: 'ENOENT' });
});
