import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveHandoff } from '../src/handoff.ts';
import { audit, renderAudit } from '../src/audit.ts';
import { preserveFullOutput } from '../src/cap.ts';

test('handoff: validates explicit notes, stores privately, and returns a usable restart instruction', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil handoff '));
  process.env.VIGIL_MCP_HOME = home;
  try {
    assert.throws(() => saveHandoff({ goal: 'g' }));
    const h = saveHandoff({
      goal: 'fix a bug',
      decisions: ['keep API'],
      files: ['src/a.ts'],
      next: ['run tests'],
      unverified: ['integration'],
    });
    assert.match(
      readFileSync(h.path, 'utf8'),
      /## Not verified\nintegration|## Not verified\n- integration/,
    );
    assert.ok(h.path.startsWith(home));
    assert.equal(statSync(h.path).mode & 0o777, 0o600);
    assert.ok(h.restart.includes('fix a bug'));
    assert.ok(!h.restart.includes(h.path));
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('audit: reports unknown attribution and never executes settings commands or leaks transcript text', async () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil-audit-'));
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(
    join(home, '.claude', 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'demo@market': true } }),
  );
  writeFileSync(join(home, 'CLAUDE.md'), 'abcd'.repeat(100));
  const a = await audit(home, home);
  assert.equal(a.rows[0].estimatedTokens, 100);
  assert.equal(a.rows.find((r) => r.kind === 'plugin')?.observedCalls, null);
  assert.match(renderAudit(a), /cost unknown/);
  assert.match(renderAudit(a), /--plan/);
  assert.doesNotMatch(renderAudit(a), /abcd/);
});
test('cap: never cuts deliberate full-content inspection', () => {
  for (const c of [
    'git diff',
    'git show HEAD',
    'cd app && git diff --stat',
    'git --no-pager show HEAD',
    'git -C app diff',
    'git -c color.ui=false show HEAD',
    'cat file',
    'cat file | sort',
  ])
    assert.equal(preserveFullOutput(c), true, c);
  assert.equal(preserveFullOutput('npm test'), false);
});
