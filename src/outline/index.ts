import { shellQuote } from '../cap.ts';
import type { Item } from './types.ts';

/** Bump when outline content changes, so cached outlines are rebuilt. */
export const OUTLINER_VERSION = 2;
export const SUPPORTED = /\.(ts|tsx|js|jsx|mjs|cjs|py)$/;
const MAX_TEXT = 160;

export async function buildOutline(file: string, source: string): Promise<Item[]> {
  if (file.endsWith('.py')) return (await import('./py.ts')).outlinePy(source);
  // Loaded on demand: the TypeScript parser is large and only needed on a cache miss.
  return (await import('./ts.ts')).outlineTs(source, file);
}

function lines(items: Item[], indent: string): string[] {
  return items.flatMap((it) => {
    const text = it.text.length > MAX_TEXT ? it.text.slice(0, MAX_TEXT) + '…' : it.text;
    const span = it.start === it.end ? `L${it.start}` : `L${it.start}-${it.end}`;
    return [`${indent}${span}  ${text}`, ...lines(it.children ?? [], indent + '  ')];
  });
}

/** The self-contained text the agent receives in place of the file. */
export function render(
  file: string,
  totalLines: number,
  ref: string,
  items: Item[],
  via: 'read' | 'cat' = 'read',
): string {
  const example = items.find((it) => it.end > it.start) ?? items[0];
  const hint = example
    ? ` (for example offset=${example.start}, limit=${example.end - example.start + 1})`
    : '';
  return [
    `Vigil outline of ${file} (${totalLines} lines).`,
    `This file is settled: it is committed and identical to ${ref}. Its text was not delivered; this outline lists what it declares and where.`,
    '',
    ...lines(items, ''),
    '',
    via === 'cat'
      ? `To see a body, print just those lines${example ? ` (for example: sed -n '${example.start},${example.end}p' ${shellQuote(file)})` : ''}.`
      : `To see a body, Read this file with offset and limit covering those lines${hint}.`,
  ].join('\n');
}
