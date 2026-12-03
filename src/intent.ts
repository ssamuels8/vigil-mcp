// Persist one boolean, never the submitted prompt. Reset it on every user prompt.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { home, privateDir, privateWrite } from './store.ts';
const key = (session: string) => createHash('sha256').update(session).digest('hex') + '.json';
export const asksAboutOutput = (prompt: string) =>
  // Favor preserving too much over losing the very output the user wants explained.
  /\b(output|logs?|diffs?|traces?|results?|errors?|warnings?|stacktrace|stdout|stderr)\b/i.test(
    prompt,
  ) ||
  (/\b(why|explain|debug|diagnose)\b/i.test(prompt) &&
    /\b(fail|failed|failing|failure)\b/i.test(prompt));
export function rememberOutputIntent(session: string, prompt: string) {
  privateWrite(
    join(privateDir('intent'), key(session)),
    JSON.stringify({ preserve: asksAboutOutput(prompt) }),
  );
}
export function preserveRequestedOutput(session: string): boolean {
  try {
    return JSON.parse(readFileSync(join(home(), 'intent', key(session)), 'utf8')).preserve === true;
  } catch {
    return false;
  }
}
