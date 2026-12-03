import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { usageOf, type Usage } from './usage.ts';

export const TAIL_BYTES = 64 * 1024;
export type Snapshot = { usage: Usage; time: number | null; request: string | null };

/** Never read a whole transcript. An oversized final record yields unknown, not a guess. */
export function transcriptTail(path: string): string[] {
  const descriptor = openSync(path, 'r');
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) return [];
    const length = Math.min(stat.size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(descriptor, buffer, 0, length, stat.size - length);
    const lines = buffer.toString('utf8').split('\n');
    if (stat.size > length) lines.shift();
    return lines;
  } finally {
    closeSync(descriptor);
  }
}

export function latestSnapshot(path: string): Snapshot | null {
  try {
    for (const line of transcriptTail(path).reverse()) {
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      // A pre-compaction request cannot describe the newly compacted context.
      if (record?.type === 'system' && record.subtype === 'compact_boundary') return null;
      if (record?.type !== 'assistant' || record.parent_tool_use_id || record.isSidechain) continue;
      const usage = usageOf(record.message?.usage);
      if (!usage || usage.context <= 0) continue;
      const time = Date.parse(record.timestamp);
      return {
        usage,
        time: Number.isFinite(time) ? time : null,
        request: typeof record.message?.id === 'string' ? record.message.id : null,
      };
    }
  } catch {
    /* Missing, unreadable and changing transcripts are unknown. */
  }
  return null;
}
