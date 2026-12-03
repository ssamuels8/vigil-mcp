import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { privateDir, privateWrite } from './store.ts';
const text = (v: unknown, max = 2000): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('Invalid handoff text');
  return v;
};
const array = (v: unknown) => {
  if (!Array.isArray(v) || v.length > 30) throw new Error('Invalid handoff list');
  return v;
};
/** Explicit current-conversation facts only. Both old simple notes and detailed notes are readable. */
export function saveHandoff(value: unknown): {
  path: string;
  restart: string;
  paste: string;
  characters: number;
} {
  if (!value || typeof value !== 'object') throw new Error('Expected handoff JSON');
  const v = value as Record<string, unknown>;
  const decisions = array(v.decisions).map((x) =>
    typeof x === 'string' ? text(x) : `${text(x?.decision)} — reason: ${text(x?.reason)}`,
  );
  const files = array(v.files).map((x) => {
    if (typeof x === 'string') return text(x);
    if (!Number.isInteger(x?.from) || !Number.isInteger(x?.to) || x.from < 1 || x.to < x.from)
      throw new Error('Invalid file range');
    return `${text(x.path)}:${x.from}-${x.to} — ${text(x.change)}`;
  });
  const verification = array(v.verification ?? []).map(
    (x) => `${text(x?.command, 3000)} => ${text(x?.result)}`,
  );
  const sections = [
    ['Goal', [text(v.goal)]],
    ['Decisions and reasons', decisions],
    ['Files and line ranges', files],
    ['Verification commands and outcomes', verification],
    ['Ruled out', array(v.ruledOut ?? []).map((x) => text(x))],
    ['Next', array(v.next).map((x) => text(x))],
    ['Not verified', array(v.unverified).map((x) => text(x))],
  ] as [string, string[]][];
  const note =
    '# Work handoff\n\n' +
    sections
      .map(
        ([key, values]) =>
          `## ${key}\n${values.length ? values.map((x) => '- ' + x).join('\n') : '- Not recorded'}`,
      )
      .join('\n\n') +
    '\n';
  if (note.length > 3000) throw new Error('Handoff too long');

  // No outside-project read is required to restart; embedded line breaks are represented literally.
  const paste =
    'Continue from this handoff. Verify it against current files before editing.\n' +
    sections
      .map(
        ([k, a]) =>
          `${k}: ${a.length ? a.map((x) => JSON.stringify(x)).join('; ') : 'Not recorded'}`,
      )
      .join('\n');
  if (paste.length > 3000) throw new Error('Handoff too long');
  const path = join(privateDir('handoffs'), `${randomUUID()}.md`);
  privateWrite(path, note, true);
  return { path, restart: paste, paste, characters: note.length };
}
