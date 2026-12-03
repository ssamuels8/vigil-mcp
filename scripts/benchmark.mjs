// Separate from concurrent unit tests so scheduler contention is not measured as hook work.
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  openSync,
  ftruncateSync,
  writeSync,
  closeSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
const temporary = mkdtempSync(join(tmpdir(), 'vigil-benchmark-'));
const transcript = join(temporary, 'large.jsonl');
const descriptor = openSync(transcript, 'w');
ftruncateSync(descriptor, 50 * 1024 * 1024);
writeSync(
  descriptor,
  '\n' +
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(Date.now() - 70 * 60000).toISOString(),
      message: { id: 'benchmark', usage: { cache_read_input_tokens: 250000 } },
    }) +
    '\n',
  50 * 1024 * 1024 - 512,
  'utf8',
);
closeSync(descriptor);
writeFileSync(join(temporary, 'config.json'), JSON.stringify({ meter: true, cold: true }));
writeFileSync(
  join(temporary, 'analysis.json'),
  JSON.stringify({ recordedAt: new Date().toISOString(), thresholdMs: 3600000 }),
);
const samples = {};
try {
  for (const event of ['SessionStart', 'Stop', 'PreToolUse', 'PostToolUse', 'UserPromptSubmit']) {
    const times = [];
    for (let repeat = 0; repeat < 5; repeat++) {
      const start = performance.now();
      const result = spawnSync(
        process.execPath,
        [resolve(process.env.VIGIL_HOOK ?? 'src/hook.ts')],
        {
          encoding: 'utf8',
          env: { ...process.env, VIGIL_MCP_HOME: temporary },
          input: JSON.stringify({
            hook_event_name: event,
            session_id: `bench-${repeat}`,
            transcript_path: transcript,
          }),
        },
      );
      times.push(performance.now() - start);
      if (result.status !== 0 || result.stderr) throw Error('Hook benchmark failed');
    }
    times.sort((a, b) => a - b);
    samples[event] = {
      medianMs: Math.round(times[2] * 10) / 10,
      maxMs: Math.round(times[4] * 10) / 10,
    };
    // The 100 ms budget is for the shipped bundle, which is what people run. TypeScript source is
    // slower to start and swings with machine load, so it gets more room.
    const budget = process.env.VIGIL_HOOK ? 100 : 250;
    if (times[2] >= budget) {
      const message = `${event} median exceeded the ${budget} ms budget`;
      // Shared CI machines vary too much to time anything: there it is reported, not failed.
      if (process.env.CI) console.warn(`warning: ${message} (not enforced on CI)`);
      else throw Error(message);
    }
  }
  console.log(
    JSON.stringify({ transcriptMB: 50, startupIncluded: true, meterAndColdEnabled: true, samples }),
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
