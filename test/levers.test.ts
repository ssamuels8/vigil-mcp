import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scanHistory, type Turn } from '../src/usage.ts';
import { analyzeLevers, gapEvidence, coldShare } from '../src/levers.ts';
import { coldMessage, coldState, saveAnalysis } from '../src/cold.ts';
import { contextMessage } from '../src/context.ts';
import { DEFAULTS } from '../src/config.ts';
import { asksAboutOutput, rememberOutputIntent, preserveRequestedOutput } from '../src/intent.ts';
const turn = (gap: number, rewrite = false): Turn => ({
  input: 0,
  cacheWrite: rewrite ? 200000 : 0,
  cacheRead: rewrite ? 0 : 200000,
  output: 100,
  context: 200000,
  time: Date.now(),
  session: 1,
  index: 1,
  subagent: false,
  gap,
});
test('cold evidence requires a local transition bin, not merely a distant expensive tail', () => {
  const turns = [
    ...Array.from({ length: 100 }, () => turn(10000)),
    ...Array.from({ length: 20 }, () => turn(20 * 60000)),
    ...Array.from({ length: 20 }, () => turn(70 * 60000, true)),
  ];
  assert.equal(gapEvidence(turns).thresholdMs, 3600000);
  assert.equal(gapEvidence(turns.slice(0, 100)).thresholdMs, null);
  const share = coldShare(turns, 3600000);
  assert.equal(share.requests, 20);
  assert.ok(share.perfectWarmRewriteCeilingPct! < share.rewriteWeightedSharePct!);
});
test('cold warning is opt-in, conditional, once per session, and suppresses a second Stop notice', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-cold-'));
  process.env.VIGIL_MCP_HOME = temporary;
  try {
    const history = await scanHistory(join(temporary, 'empty'));
    history.turns = [
      ...Array.from({ length: 100 }, () => turn(10000)),
      ...Array.from({ length: 20 }, () => turn(70 * 60000, true)),
    ];
    saveAnalysis(analyzeLevers(history));
    const path = join(temporary, 'transcript');
    const write = (minutes: number) =>
      writeFileSync(
        path,
        JSON.stringify({
          type: 'assistant',
          timestamp: new Date(Date.now() - minutes * 60000).toISOString(),
          message: { id: 'a', usage: { cache_read_input_tokens: 250000 } },
        }),
      );
    write(70);
    const input = {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'one',
      transcript_path: path,
      prompt: 'Continue',
    };
    assert.equal(coldMessage(input, DEFAULTS), null);
    assert.match(coldMessage(input, { ...DEFAULTS, cold: true })!, /if cold.*12.5x.*turn proceeds/);
    assert.equal(coldMessage(input, { ...DEFAULTS, cold: true }), null);
    assert.equal(
      contextMessage({ ...input, hook_event_name: 'Stop' }, { ...DEFAULTS, meter: true }),
      null,
    );
    assert.equal(
      contextMessage({ ...input, hook_event_name: 'Stop' }, { ...DEFAULTS, meter: true }),
      null,
      'repeated Stop must not follow the cold notice with a meter notice',
    );
    assert.equal(
      coldMessage({ ...input, session_id: 'two', prompt: '/compact' }, { ...DEFAULTS, cold: true }),
      null,
    );
    write(1);
    assert.equal(coldState(path)?.possibleCold, false);
    assert.equal(coldMessage({ ...input, session_id: 'three' }, { ...DEFAULTS, cold: true }), null);
    writeFileSync(join(temporary, 'analysis.json'), '{bad');
    assert.equal(coldState(path)?.thresholdKnown, false);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(temporary, { recursive: true, force: true });
  }
});
test('reply analysis retains token counters only and keeps missing thinking data unknown', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-output-'));
  try {
    writeFileSync(
      join(temporary, 'fixture.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date().toISOString(),
        message: {
          id: 'one',
          usage: { input_tokens: 100, output_tokens: 20, thinking_tokens: 5 },
          content: [
            { type: 'text', text: 'PRIVATE_REPLY' },
            { type: 'thinking', thinking: 'PRIVATE_THOUGHT' },
          ],
        },
      }),
    );
    const analysis = analyzeLevers(await scanHistory(temporary));
    assert.equal(analysis.replies.thinkingTokens, 5);
    assert.equal(analysis.replies.otherOutputTokens, 15);
    assert.doesNotMatch(JSON.stringify(analysis), /PRIVATE|fixture/);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
test('explicit output inspection is never capped; only a boolean is stored and it resets', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-intent-'));
  process.env.VIGIL_MCP_HOME = temporary;
  try {
    assert.equal(asksAboutOutput('Explain the full test output'), true);
    assert.equal(asksAboutOutput('What does this output mean?'), true);
    assert.equal(asksAboutOutput('Why did the tests fail?'), true);
    assert.equal(asksAboutOutput('Build the feature'), false);
    rememberOutputIntent('s', 'Explain the output PRIVATE_REQUEST');
    assert.equal(preserveRequestedOutput('s'), true);
    rememberOutputIntent('s', 'Build the feature');
    assert.equal(preserveRequestedOutput('s'), false);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(temporary, { recursive: true, force: true });
  }
});
