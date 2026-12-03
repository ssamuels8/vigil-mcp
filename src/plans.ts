import { AGENT_CALIBRATION } from './audit-evidence.ts';
import { planBody } from './plan-script.ts';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve, relative, dirname, basename } from 'node:path';
import { privateDir, privateWrite } from './store.ts';
import { within } from './inventory.ts';
import type { audit } from './audit.ts';
export function treeDigest(path: string): string {
  const hash = createHash('sha256');
  const walk = (p: string) => {
    const s = lstatSync(p);
    if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile()))
      throw new Error('Unsupported file');
    hash.update(relative(path, p) + '\0' + (s.mode & 0o777) + '\0');
    if (s.isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n));
    else hash.update(readFileSync(p));
  };
  walk(path);
  return hash.digest('hex');
}
export function createPlan(
  a: Awaited<ReturnType<typeof audit>>,
  includeProject = false,
  includeCopies = false,
) {
  const id = new Date().toISOString().slice(0, 10) + '-' + randomUUID().slice(0, 8),
    dir = privateDir(join('plans', id));
  const candidates = a.rows.flatMap((row) => [
    row,
    ...(includeCopies && row.kind === 'agent'
      ? (row.alternates ?? [])
          .filter((copy) => copy.valid)
          .map((copy) => ({ ...row, path: copy.path, movePath: copy.path, alternates: [] }))
      : []),
  ]);
  const moves = candidates
    .filter((r) => r.eligible && (r.scope === 'user' || (includeProject && r.scope === 'project')))
    .flatMap((r) => {
      if (!r.root || !r.movePath || !within(r.root, r.movePath) || r.root === r.movePath) return [];
      // A parent skill directory must never carry another definition (used or otherwise) with it.
      if (
        a.rows.some((other) => other !== r && other.movePath && within(r.movePath!, other.movePath))
      )
        return [];
      try {
        const archive = resolve(dirname(r.root), `${basename(r.root)}.vigil-disabled-${id}`);
        return [
          {
            name: r.name,
            from: r.movePath,
            to: join(archive, relative(r.root, r.movePath)),
            digest: treeDigest(r.movePath),
            scope: r.scope,
            kind: r.kind,
          },
        ];
      } catch {
        return [];
      }
    });
  if (
    new Set(moves.map((m) => m.from)).size !== moves.length ||
    new Set(moves.map((m) => m.to)).size !== moves.length
  )
    throw new Error('Overlapping move paths');
  const moved = new Set(moves.map((move) => move.from));
  const afterMove = a.rows
    .filter((row) => row.movePath && moved.has(row.movePath))
    .map((row) => {
      const remaining = (row.alternates ?? []).filter((copy) => !moved.has(copy.path));
      return {
        name: row.name,
        remainingCopies: remaining.length,
        nextLoadedPath: remaining[0]?.path ?? null,
        estimatedListingAfter:
          remaining[0]?.estimatedTokens == null
            ? remaining.length
              ? null
              : 0
            : Math.round(
                remaining[0].estimatedTokens * (row.kind === 'agent' ? AGENT_CALIBRATION : 1),
              ),
      };
    });
  const reviewCommands = a.rows
    .filter((row) => row.disableCommand)
    .map(
      (row) =>
        `${row.name}: ${row.observedCalls ?? 'unknown'} observed calls; review before changing\n${row.disableCommand}`,
    );
  privateWrite(join(dir, 'review-commands.txt'), reviewCommands.join('\n\n'), true);
  // The generated scripts are the only component allowed to move definitions, after Sam runs one.
  const payload = Buffer.from(JSON.stringify(moves)).toString('base64');
  const body = planBody(payload);
  const script = (undo: boolean) =>
    `#!/bin/sh\n# Prepared only. Run this yourself after reviewing the plan and listing check.\nset -eu\nVIGIL_PLAN_UNDO=${undo ? '1' : '0'} node <<'VIGIL_PLAN_SCRIPT'\n${body}\nVIGIL_PLAN_SCRIPT\n`;
  const apply = join(dir, 'apply.sh'),
    undo = join(dir, 'undo.sh');
  privateWrite(apply, script(false), true);
  privateWrite(undo, script(true), true);
  privateWrite(
    join(dir, 'manifest.json'),
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        historyDays: a.coverage.days,
        historyFiles: a.coverage.files,
        listingCheck:
          'Sam verified sibling agent archives are not listed; nested copies can take over',
        moves,
        afterMove,
        includeCopies,
      },
      null,
      2,
    ),
    true,
  );
  return {
    items: moves.length,
    afterMove,
    reviewCommands: join(dir, 'review-commands.txt'),
    apply,
    undo,
    command: `sh '${apply.replace(/'/g, "'\\''")}'`,
    undoCommand: `sh '${undo.replace(/'/g, "'\\''")}'`,
    note: `Scripts prepared, not run. ${afterMove.filter((row) => row.remainingCopies > 0).length} names will still load from copies; inspect afterMove or add --include-copies. Empty archive folders remain after undo.`,
  };
}
