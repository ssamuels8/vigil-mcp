import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { audit, renderAudit } from '../src/audit.ts';
import { metadata } from '../src/inventory.ts';
import { createPlan, treeDigest } from '../src/plans.ts';
import { baselineResult } from '../src/baseline-result.ts';
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vigil audit's "))),
    user = join(root, 'user'),
    project = join(root, 'project');
  mkdirSync(join(user, '.claude', 'agents'), { recursive: true });
  mkdirSync(join(project, '.claude', 'agents'), { recursive: true });
  mkdirSync(join(user, '.claude', 'projects', 'fixture'), { recursive: true });
  const agent = (name: string) =>
    `---\nname: ${name}\ndescription: Reviews source code carefully and reports problems.\n---\nPRIVATE BODY\n`;
  for (const name of ['used', 'unused', 'duplicate'])
    writeFileSync(join(user, '.claude', 'agents', name + '.md'), agent(name));
  writeFileSync(join(project, '.claude', 'agents', 'duplicate.md'), agent('duplicate'));
  mkdirSync(join(user, '.claude', 'skills', 'unused-skill'), { recursive: true });
  writeFileSync(join(user, '.claude', 'skills', 'unused-skill', 'SKILL.md'), agent('unused-skill'));
  writeFileSync(
    join(user, '.claude', 'projects', 'fixture', 'private.jsonl'),
    [0, 1]
      .map((n) =>
        JSON.stringify({
          type: 'assistant',
          timestamp: `2026-12-0${n + 1}T00:00:00Z`,
          message: {
            id: 'm' + n,
            usage: { cache_read_input_tokens: 1000 },
            content: n
              ? []
              : [
                  {
                    type: 'tool_use',
                    id: 't',
                    name: 'Agent',
                    input: { subagent_type: 'used', prompt: 'PRIVATE LOG TEXT' },
                  },
                ],
          },
        }),
      )
      .join('\n'),
  );
  return { root, user, project };
}
test('audit: inventories listings not bodies, counts named uses and protects duplicates', async () => {
  const f = fixture(),
    a = await audit(f.project, f.user);
  assert.equal(a.rows.find((r) => r.name === 'used')?.observedCalls, 1);
  assert.equal(a.rows.find((r) => r.name === 'unused')?.eligible, true);
  assert.ok(a.rows.filter((r) => r.name === 'duplicate').every((r) => !r.eligible));
  assert.doesNotMatch(JSON.stringify(a), /PRIVATE BODY|PRIVATE LOG TEXT/);
  assert.ok(renderAudit(a).split('\n').length <= 12);
});
test('plan: never runs itself; apply and undo preserve exact content; used and project files untouched', async () => {
  const f = fixture();
  process.env.VIGIL_MCP_HOME = join(f.root, 'vigil');
  try {
    const a = await audit(f.project, f.user),
      before = treeDigest(join(f.user, '.claude', 'agents')),
      skills = treeDigest(join(f.user, '.claude', 'skills'));
    const p = createPlan(a);
    assert.equal(p.items, 2);
    assert.ok(existsSync(join(f.user, '.claude', 'agents', 'unused.md')));
    const run = (file: string) => spawnSync('sh', [file], { encoding: 'utf8' });
    assert.equal(run(p.apply).status, 0);
    assert.ok(!existsSync(join(f.user, '.claude', 'agents', 'unused.md')));
    assert.ok(existsSync(join(f.user, '.claude', 'agents', 'used.md')));
    assert.ok(existsSync(join(f.project, '.claude', 'agents', 'duplicate.md')));
    assert.equal(run(p.apply).status, 0);
    assert.equal(run(p.undo).status, 0);
    assert.equal(treeDigest(join(f.user, '.claude', 'agents')), before);
    assert.equal(treeDigest(join(f.user, '.claude', 'skills')), skills);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('plan: refuses changed files and occupied destinations before any move', async () => {
  const f = fixture();
  process.env.VIGIL_MCP_HOME = join(f.root, 'vigil');
  try {
    const p = createPlan(await audit(f.project, f.user));
    writeFileSync(join(f.user, '.claude', 'agents', 'unused.md'), 'changed');
    const r = spawnSync('sh', [p.apply], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.ok(existsSync(join(f.user, '.claude', 'skills', 'unused-skill', 'SKILL.md')));
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('metadata handles folded descriptions; broken metadata is unknown', () => {
  assert.equal(
    metadata('---\nname: a\ndescription: >\n  first\n  second\n---\nbody')?.description,
    'first second',
  );
  assert.equal(metadata('---\ndescription: "unterminated\n---'), null);
});
test('baseline check reads supplied results without model calls', () => {
  const f = fixture(),
    p = join(f.root, 'results.json');
  writeFileSync(
    p,
    JSON.stringify([
      { arm: 'normal', success: true, firstContext: 30000 },
      { arm: 'normal', success: false, firstContext: 1 },
    ]),
  );
  assert.equal(baselineResult(p).changeTokens, -27540);
});

test('project plans require explicit inclusion and preserve nested used definitions', async () => {
  const f = fixture();
  process.env.VIGIL_MCP_HOME = join(f.root, 'vigil');
  try {
    const dir = join(f.project, '.claude', 'agents');
    writeFileSync(
      join(dir, 'project-only.md'),
      '---\nname: project-only\ndescription: A project helper\n---\nbody',
    );
    const parent = join(f.user, '.claude', 'skills', 'parent');
    mkdirSync(join(parent, 'child'), { recursive: true });
    writeFileSync(join(parent, 'SKILL.md'), '---\nname: parent\ndescription: Parent\n---');
    writeFileSync(join(parent, 'child', 'SKILL.md'), '---\nname: child\ndescription: Child\n---');
    const a = await audit(f.project, f.user);
    const child = a.rows.find((r) => r.name === 'child')!;
    child.eligible = false;
    child.observedCalls = 1;
    const implicit = createPlan(a),
      explicit = createPlan(a, true);
    const manifest = (p: any) =>
      JSON.parse(readFileSync(join(p.apply, '..', 'manifest.json'), 'utf8')).moves;
    assert.ok(!manifest(implicit).some((m: any) => m.scope === 'project'));
    assert.ok(manifest(explicit).some((m: any) => m.scope === 'project'));
    assert.ok(!manifest(explicit).some((m: any) => m.from === parent));
    const before = treeDigest(dir);
    assert.equal(spawnSync('sh', [explicit.apply]).status, 0);
    assert.ok(existsSync(join(parent, 'child', 'SKILL.md')));
    assert.ok(!existsSync(join(dir, 'project-only.md')));
    assert.equal(spawnSync('sh', [explicit.undo]).status, 0);
    assert.equal(treeDigest(dir), before);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('plan preflight refuses an occupied destination or symlink before moving other items', async () => {
  for (const link of [false, true]) {
    const f = fixture();
    process.env.VIGIL_MCP_HOME = join(f.root, 'vigil');
    try {
      const p = createPlan(await audit(f.project, f.user)),
        moves = JSON.parse(readFileSync(join(p.apply, '..', 'manifest.json'), 'utf8')).moves;
      const m = moves[0];
      mkdirSync(join(m.to, '..'), { recursive: true });
      if (link) symlinkSync(m.from, m.to);
      else writeFileSync(m.to, 'occupied');
      assert.notEqual(spawnSync('sh', [p.apply], { encoding: 'utf8' }).status, 0);
      assert.ok(moves.every((m: any) => existsSync(m.from)));
    } finally {
      delete process.env.VIGIL_MCP_HOME;
    }
  }
});
