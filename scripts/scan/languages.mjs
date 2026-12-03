import privacy from './privacy.cjs';
// Read-only language counts. Never print filenames, paths, prompts, commands or message text.
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join, extname } from 'node:path';
import { parseCat } from '../../src/cat.ts';
const counts = Object.fromEntries(
  ['typescript', 'javascript', 'python', 'go', 'rust', 'java', 'ruby', 'other', 'mixed'].map(
    (n) => [n, { calls: 0, characters: 0, bigCalls: 0, bigCharacters: 0 }],
  ),
);
const language = (f) =>
  ({
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.py': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.java': 'java',
    '.rb': 'ruby',
  })[extname(f)] ?? 'other';
const calls = new Map(),
  seenResults = new Set();
let files = 0,
  unreadable = 0;
async function walk(dir) {
  let es;
  try {
    es = await readdir(dir, { withFileTypes: true });
  } catch {
    unreadable++;
    return;
  }
  for (const e of es) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      await walk(p);
      continue;
    }
    if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
    files++;
    try {
      for await (const line of createInterface({
        input: createReadStream(p),
        crlfDelay: Infinity,
      })) {
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        for (const c of Array.isArray(m?.message?.content) ? m.message.content : []) {
          if (c.type === 'tool_use') {
            let names = [];
            if (c.name === 'Read' && typeof c.input?.file_path === 'string')
              names = [c.input.file_path];
            else if (c.name === 'Bash' && typeof c.input?.command === 'string')
              names = parseCat(c.input.command)?.files ?? [];
            if (names.length) {
              const langs = new Set(names.map(language));
              calls.set(c.id, langs.size === 1 ? [...langs][0] : 'mixed');
            }
          } else if (
            c.type === 'tool_result' &&
            calls.has(c.tool_use_id) &&
            !seenResults.has(c.tool_use_id)
          ) {
            seenResults.add(c.tool_use_id);
            const n = counts[calls.get(c.tool_use_id)];
            const text =
              typeof c.content === 'string'
                ? c.content
                : Array.isArray(c.content)
                  ? c.content.map((x) => (typeof x.text === 'string' ? x.text : '')).join('')
                  : '';
            n.calls++;
            n.characters += text.length;
            if (text.split('\n').length > 150) {
              n.bigCalls++;
              n.bigCharacters += text.length;
            }
          }
        }
      }
    } catch {
      unreadable++;
    }
  }
}
try {
  await walk(process.env.VIGIL_SCAN_ROOT || join(homedir(), '.claude', 'projects'));
  console.log(
    JSON.stringify(
      {
        files,
        unreadable,
        coverage:
          'Read and recognized plain cat only; output size is not settled eligibility or savings',
        counts,
      },
      null,
      2,
    ),
  );
} catch {
  console.error('Language scan unavailable. No private content printed.');
  process.exitCode = 1;
}
