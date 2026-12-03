// Decides settled versus active from git alone. No AI call, no network.
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';

export type Verdict =
  | { settled: true; blob: string; ref: string }
  | { settled: false; reason: string };

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
  } catch {
    return null;
  }
}

function exists(cwd: string, ref: string): boolean {
  return git(cwd, ['rev-parse', '--verify', '-q', ref]) !== null;
}

/** The default branch to compare against: the remote's if there is one, else local main/master. */
export function defaultRef(cwd: string): string | null {
  const remoteHead = git(cwd, [
    'symbolic-ref',
    '--short',
    '-q',
    'refs/remotes/origin/HEAD',
  ])?.trim();
  if (remoteHead) return remoteHead;
  for (const name of ['main', 'master']) {
    if (exists(cwd, `refs/remotes/origin/${name}`)) return `origin/${name}`;
  }
  for (const name of ['main', 'master']) {
    if (exists(cwd, `refs/heads/${name}`)) return name;
  }
  return null;
}

/**
 * A file is settled when it is tracked, has no uncommitted changes, and is identical to the
 * default branch's version (or to the last commit when working directly on the default branch).
 * `file` must be an absolute, real path.
 */
export function checkSettled(file: string): Verdict {
  const dir = dirname(file);
  if (git(dir, ['rev-parse', '--show-toplevel']) === null)
    return { settled: false, reason: 'not in a git repo' };

  // "<mode> <blob> <stage>\t<path from repo root>\0"
  const entry = git(dir, ['ls-files', '-s', '-z', '--full-name', '--', file]);
  if (!entry) return { settled: false, reason: 'not tracked' };
  const [meta, pathInRepo] = entry.split('\0')[0].split('\t');
  const blob = meta.split(' ')[1];
  if (!blob || !pathInRepo) return { settled: false, reason: 'not tracked' };

  const status = git(dir, ['status', '--porcelain', '--', file]);
  if (status === null || status.trim() !== '')
    return { settled: false, reason: 'uncommitted changes' };

  const ref = defaultRef(dir);
  const branch = git(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])?.trim() ?? null;
  const onDefault =
    ref === null || (branch !== null && (ref === branch || ref === `origin/${branch}`));
  if (onDefault) return { settled: true, blob, ref: 'the last commit' };

  const refBlob = git(dir, ['rev-parse', '--verify', '-q', `${ref}:${pathInRepo}`])?.trim();
  if (refBlob !== blob) return { settled: false, reason: `differs from ${ref}` };
  return { settled: true, blob, ref: ref as string };
}
