// Outline for TypeScript and JavaScript, built with the TypeScript parser (syntax only, no type check).
import ts from 'typescript';
import type { Item } from './types.ts';

function scriptKind(file: string): ts.ScriptKind {
  if (/\.tsx$/.test(file)) return ts.ScriptKind.TSX;
  if (/\.ts$/.test(file)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JSX; // .js, .jsx, .mjs, .cjs: JSX is a superset of plain JS here
}

export function outlineTs(source: string, file: string): Item[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  // The parser can recover a partial AST; never hide syntax errors behind that outline.
  if (
    (sf as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length
  )
    return [];
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  // Range starts at the JSDoc comment so a body read includes it.
  const range = (n: ts.Node) => ({ start: line(n.getStart(sf, true)), end: line(n.end) });
  const squash = (from: number, to: number) =>
    source
      .slice(from, to)
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s*[{=;]$/, '')
      .trim();
  /** Text of a node up to where its body starts, or the whole node when it has no body. */
  const head = (n: ts.Node, bodyStart?: number) => squash(n.getStart(sf), bodyStart ?? n.end);
  const isFn = (n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression =>
    !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));

  const items: Item[] = [];
  const run = (label: string, n: ts.Node) => {
    const r = range(n);
    const last = items[items.length - 1];
    if (last && last.text === label && !last.children) last.end = r.end;
    else items.push({ ...r, text: label });
  };

  const members = (cls: ts.ClassLikeDeclaration): Item[] => {
    const out: Item[] = [];
    for (const m of cls.members) {
      if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isAccessor(m)) {
        out.push({ ...range(m), text: head(m, m.body?.getStart(sf)) });
      } else if (ts.isPropertyDeclaration(m) && isFn(m.initializer)) {
        out.push({ ...range(m), text: head(m, m.initializer.body.getStart(sf)) });
      }
    }
    return out;
  };

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isImportEqualsDeclaration(st)) {
      run('imports', st);
    } else if (ts.isFunctionDeclaration(st)) {
      items.push({ ...range(st), text: head(st, st.body?.getStart(sf)) });
    } else if (ts.isClassDeclaration(st)) {
      items.push({ ...range(st), text: head(st, st.members.pos), children: members(st) });
    } else if (ts.isInterfaceDeclaration(st) || ts.isEnumDeclaration(st)) {
      items.push({ ...range(st), text: head(st, st.members.pos) });
    } else if (ts.isModuleDeclaration(st)) {
      items.push({ ...range(st), text: head(st, st.body?.getStart(sf)) });
    } else if (ts.isTypeAliasDeclaration(st)) {
      items.push({ ...range(st), text: head(st, st.type.pos) });
    } else if (ts.isVariableStatement(st)) {
      const decls = st.declarationList.declarations;
      const prefix = source.slice(st.getStart(sf), decls[0].getStart(sf)); // "export const "
      for (const d of decls) {
        const stop = isFn(d.initializer)
          ? d.initializer.body.getStart(sf)
          : (d.initializer?.pos ?? d.end);
        const r = decls.length === 1 ? range(st) : range(d);
        items.push({ ...r, text: prefix + squash(d.getStart(sf), stop) });
      }
    } else if (ts.isExportAssignment(st)) {
      const e = st.expression;
      const stop = isFn(e)
        ? e.body.getStart(sf)
        : ts.isClassExpression(e)
          ? e.members.pos
          : undefined;
      items.push({
        ...range(st),
        text: stop ? head(st, stop) : head(st).split(' ').slice(0, 6).join(' '),
        ...(ts.isClassExpression(e) ? { children: members(e) } : {}),
      });
    } else if (ts.isExportDeclaration(st)) {
      run('re-exports', st);
    } else {
      run('top-level code', st);
    }
  }
  return items;
}
