import{createRequire as __cr}from'node:module';import{fileURLToPath as __fu}from'node:url';import{dirname as __dn}from'node:path';const require=__cr(import.meta.url),__filename=__fu(import.meta.url),__dirname=__dn(__filename);
import"./chunk-IU7V3DXA.js";import{execFileSync as t}from"node:child_process";var s=`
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
`;function a(n){let e=t("python3",["-I","-c",s],{input:n,encoding:"utf8",stdio:["pipe","pipe","ignore"],timeout:5e3});return JSON.parse(e)}export{a as outlinePy};
