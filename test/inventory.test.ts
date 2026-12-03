import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { definitions } from '../src/inventory.ts';

const agent = (name: string) =>
  `---\nname: ${name}\ndescription: Does a thing when asked\n---\nBody\n`;

test('agents whose names contain spaces are listed, and a backup copy is listed once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vigil-inventory-'));
  try {
    mkdirSync(join(dir, '_backup'));
    writeFileSync(join(dir, 'ai-engineer.md'), agent('AI Engineer'));
    writeFileSync(join(dir, 'helper.md'), agent('helper'));
    writeFileSync(join(dir, '_backup', 'helper.md'), agent('helper'));
    const rows = definitions(dir, 'agent', 'user');
    assert.deepEqual(rows.map((r) => r.name).sort(), ['AI Engineer', 'helper']);
    assert.ok(rows.every((r) => r.valid && (r.estimatedTokens ?? 0) > 0));
    assert.equal(rows.find((r) => r.name === 'helper')?.path, join(dir, 'helper.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('backup copies stay visible to planning and can be included explicitly', async () => {
  const { audit } = await import('../src/audit.ts');
  const { createPlan } = await import('../src/plans.ts');
  const { readFileSync, existsSync, realpathSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'vigil-copies-')));
  process.env.VIGIL_MCP_HOME = join(temporary, 'vigil');
  try {
    const user = join(temporary, 'user'),
      project = join(temporary, 'project');
    const agents = join(user, '.claude', 'agents');
    mkdirSync(join(agents, 'backup'), { recursive: true });
    mkdirSync(project);
    writeFileSync(join(agents, 'helper.md'), agent('helper'));
    writeFileSync(join(agents, 'backup', 'helper.md'), agent('helper'));
    mkdirSync(join(user, '.claude', 'projects', 'fixture'), { recursive: true });
    writeFileSync(
      join(user, '.claude', 'projects', 'fixture', 'one.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date().toISOString(),
        message: { id: 'one', usage: { input_tokens: 100 }, content: [] },
      }),
    );
    const report = await audit(project, user);
    assert.equal(report.rows[0].alternates?.length, 1);
    const primary = createPlan(report);
    assert.equal(primary.items, 1);
    assert.equal(primary.afterMove[0].remainingCopies, 1);
    const all = createPlan(report, false, true);
    assert.equal(all.items, 2);
    assert.equal(all.afterMove[0].remainingCopies, 0);
    assert.equal(spawnSync('sh', [all.apply], { encoding: 'utf8' }).status, 0);
    assert.equal(existsSync(join(agents, 'backup', 'helper.md')), false);
    assert.equal(spawnSync('sh', [all.undo], { encoding: 'utf8' }).status, 0);
    assert.equal(readFileSync(join(agents, 'backup', 'helper.md'), 'utf8'), agent('helper'));
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(temporary, { recursive: true, force: true });
  }
});
test('measured component deltas override estimates and skill budgets keep all names', async () => {
  const { readAblations, skillBudget, AGENT_CALIBRATION } =
    await import('../src/audit-evidence.ts');
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-measured-'));
  try {
    const file = join(temporary, 'ablation.json');
    writeFileSync(
      file,
      JSON.stringify([
        { arm: 'normal', context: 57540 },
        { arm: 'without demo@market', context: 57000 },
      ]),
    );
    assert.equal(readAblations(file).get('without demo@market'), 540);
    assert.equal(Math.round(19268 * AGENT_CALIBRATION), 15663);
    const rows = [
      {
        kind: 'skill',
        scope: 'user',
        name: 'example',
        estimatedTokens: 200,
        aliases: [],
        valid: true,
      },
    ] as any;
    assert.equal(skillBudget(rows, 100).estimatedLoadedTokens, 25);
    assert.equal(skillBudget(rows).estimatedLoadedTokens, null);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
