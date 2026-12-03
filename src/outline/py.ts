// Outline for Python, built with Python's own `ast` parser. Needs python3 (3.9+) on PATH;
// when it is missing or the file does not parse, this throws and the read passes through.
import { execFileSync } from 'node:child_process';
import type { Item } from './types.ts';

const SCRIPT = `
import ast, json, sys
tree = ast.parse(sys.stdin.read())
DEFS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)

def item(n):
    start = min([d.lineno for d in n.decorator_list] + [n.lineno])
    deco = ''.join('@' + ast.unparse(d) + ' ' for d in n.decorator_list)
    if isinstance(n, ast.ClassDef):
        args = [ast.unparse(b) for b in n.bases] + [ast.unparse(k) for k in n.keywords]
        text = deco + 'class ' + n.name + ('(' + ', '.join(args) + ')' if args else '')
        kids = [item(c) for c in n.body if isinstance(c, DEFS)]
        return {'start': start, 'end': n.end_lineno, 'text': text, 'children': kids}
    kw = 'async def ' if isinstance(n, ast.AsyncFunctionDef) else 'def '
    ret = ' -> ' + ast.unparse(n.returns) if n.returns else ''
    return {'start': start, 'end': n.end_lineno, 'text': deco + kw + n.name + '(' + ast.unparse(n.args) + ')' + ret}

out = []
for n in tree.body:
    if isinstance(n, DEFS):
        out.append(item(n))
        continue
    if isinstance(n, (ast.Import, ast.ImportFrom)):
        label = 'imports'
    elif isinstance(n, ast.Assign):
        label = ', '.join(ast.unparse(t) for t in n.targets)
    elif isinstance(n, ast.AnnAssign):
        label = ast.unparse(n.target) + ': ' + ast.unparse(n.annotation)
    else:
        label = 'top-level code'
    if out and out[-1]['text'] == label and label in ('imports', 'top-level code'):
        out[-1]['end'] = n.end_lineno
    else:
        out.append({'start': n.lineno, 'end': n.end_lineno, 'text': label})
print(json.dumps(out))
`;

export function outlinePy(source: string): Item[] {
  const out = execFileSync('python3', ['-I', '-c', SCRIPT], {
    input: source,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 5000,
  });
  return JSON.parse(out) as Item[];
}
