// Create a disposable second test repository only inside this workspace's ignored results/.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '../..'),
  repo = resolve(root, 'results/python-fixture');
if (existsSync(repo))
  throw new Error('Fixture already exists; choose or remove it manually before preparing again');
mkdirSync(repo, { recursive: true });
cpSync(resolve(import.meta.dirname, 'python-project'), repo, { recursive: true });
execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main']);
execFileSync('git', ['-C', repo, 'add', '.']);
execFileSync('git', [
  '-C',
  repo,
  '-c',
  'user.name=Vigil fixture',
  '-c',
  'user.email=fixture@example.invalid',
  'commit',
  '-qm',
  'Initial synthetic Python fixture',
]);
console.log('Prepared results/python-fixture; no external repository changed.');
