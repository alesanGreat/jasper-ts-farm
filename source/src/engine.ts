// engine.ts — valores, evaluación de fórmulas, grafo de dependencias con recálculo perezoso
// (iterativo, sin recursión profunda) y ejecución de comandos del script.
import { Node, Ref, parseFormula, parseCmdRef, depKeys, translate, keyOf, refText } from './formula';
export type Value =
  | { t: 'int'; v: bigint }
  | { t: 'text'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'empty' }
  | { t: 'err'; v: string };
export const EMPTY: Value = { t: 'empty' };
export const err = (e: string): Value => ({ t: 'err', v: e });
const TWO63 = 2n ** 63n;
const IMAX = TWO63 - 1n;
const IMIN = -TWO63;
const inRange = (v: bigint) => v >= IMIN && v <= IMAX;
export function formatValue(v: Value): string {
  return v.t === 'int' ? v.v.toString() : v.t === 'text' ? v.v : v.t === 'bool' ? (v.v ? 'TRUE' : 'FALSE') : v.t === 'empty' ? '' : v.v;
}
export function equalValue(a: Value, b: Value): boolean {
  if (a.t !== b.t) return false;
  return a.t === 'empty' || a.v === (b as { v: unknown }).v;
}
// conversión aritmética: vacío→0, booleano→1/0, texto→#VALUE!, error→se propaga
function arith(v: Value): Value {
  if (v.t === 'int' || v.t === 'err') return v;
  if (v.t === 'empty') return { t: 'int', v: 0n };
  if (v.t === 'bool') return { t: 'int', v: v.v ? 1n : 0n };
  return err('#VALUE!');
}
// división y módulo truncados hacia cero (como C); % conserva el signo del dividendo
function arithBin(op: string, l: bigint, r: bigint): Value {
  let v: bigint;
  switch (op) {
    case '+': v = l + r; break;
    case '-': v = l - r; break;
    case '*': v = l * r; break;
    case '/': if (r === 0n) return err('#DIV/0!'); v = l / r; break;
    case '%': if (r === 0n) return err('#DIV/0!'); v = l % r; break;
    default: return err('#VALUE!');
  }
  return inRange(v) ? { t: 'int', v } : err('#NUM!');
}
function arithNeg(x: bigint): Value {
  const v = -x;
  return inRange(v) ? { t: 'int', v } : err('#NUM!');
}
function catOne(v: Value): string {
  return v.t === 'int' ? v.v.toString() : v.t === 'text' ? v.v : v.t === 'bool' ? (v.v ? 'TRUE' : 'FALSE') : '';
}
function cmpBig(op: string, l: bigint, r: bigint): boolean {
  return op === '=' ? l === r : op === '<>' ? l !== r : op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
}
function cmpStr(op: string, l: string, r: string): boolean { // JS compara strings por unidades de código UTF-16
  return op === '=' ? l === r : op === '<>' ? l !== r : op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
}
const numOf = (v: Value): bigint => v.t === 'int' ? v.v : v.t === 'bool' ? (v.v ? 1n : 0n) : 0n;
const isNumLike = (v: Value): boolean => v.t === 'int' || v.t === 'bool' || v.t === 'empty';
export function evalNode(n: Node, lk: (key: number) => Value): Value {
  switch (n.k) {
    case 'int': return inRange(n.v) ? { t: 'int', v: n.v } : err('#NUM!');
    case 'text': return { t: 'text', v: n.v };
    case 'bool': return { t: 'bool', v: n.v };
    case 'err': return err(n.e);
    case 'ref': return lk(n.key);
    case 'range': return err('#VALUE!'); // rango fuera de argumento de función
    case 'neg': {
      const v = arith(evalNode(n.op, lk));
      if (v.t !== 'int') return v;
      if (n.n % 2 === 1) return arithNeg(v.v);
      return v.v === IMIN ? err('#NUM!') : v; // negación par: sólo desborda si x = -2^63
    }
    case 'add': {
      let acc = arith(evalNode(n.t[0].n, lk));
      if (acc.t !== 'int') return acc;
      for (let i = 1; i < n.t.length; i++) {
        const v = arith(evalNode(n.t[i].n, lk));
        if (v.t !== 'int') return v;
        acc = arithBin(n.t[i].neg ? '-' : '+', acc.v, v.v);
        if (acc.t !== 'int') return acc;
      }
      return acc;
    }
    case 'mul': {
      let acc = arith(evalNode(n.t[0].n, lk));
      if (acc.t !== 'int') return acc;
      for (let i = 1; i < n.t.length; i++) {
        const v = arith(evalNode(n.t[i].n, lk));
        if (v.t !== 'int') return v;
        acc = arithBin(n.t[i].op, acc.v, v.v);
        if (acc.t !== 'int') return acc;
      }
      return acc;
    }
    case 'cat': {
      let s = '';
      for (const t of n.t) {
        const v = evalNode(t, lk);
        if (v.t === 'err') return v;
        s += catOne(v);
      }
      return { t: 'text', v: s };
    }
    case 'cmp': {
      const l = evalNode(n.l, lk);
      if (l.t === 'err') return l;
      const r = evalNode(n.r, lk);
      if (r.t === 'err') return r;
      if (isNumLike(l) && isNumLike(r)) return { t: 'bool', v: cmpBig(n.op, numOf(l), numOf(r)) };
      if (l.t === 'text' && r.t === 'text') return { t: 'bool', v: cmpStr(n.op, l.v, r.v) };
      return err('#VALUE!');
    }
    case 'call': {
      const name = n.name;
      if (name === 'SUM' || name === 'MIN' || name === 'MAX' || name === 'COUNT') {
        if (n.args.length < 1) return err('#ARGS!');
        const vals: bigint[] = [];
        for (const a of n.args) {
          if (a.k === 'range') {
            for (let r = a.r1; r <= a.r2; r++) {
              for (let c = a.c1; c <= a.c2; c++) {
                const v = lk(keyOf(c, r));
                if (v.t === 'err') return v; // error en el rango se propaga (orden fila por fila)
                if (v.t === 'int') vals.push(v.v); // vacío/texto/booleano se ignoran
              }
            }
          } else {
            const v = arith(evalNode(a, lk)); // escalar: conversión aritmética (texto→#VALUE!)
            if (v.t !== 'int') return v;
            vals.push(v.v);
          }
        }
        if (name === 'COUNT') return { t: 'int', v: BigInt(vals.length) };
        if (vals.length === 0) return { t: 'int', v: 0n }; // SUM/MIN/MAX sin numéricos = 0
        let acc = vals[0];
        for (let i = 1; i < vals.length; i++) {
          if (name === 'SUM') acc = acc + vals[i];
          else if (name === 'MIN') { if (vals[i] < acc) acc = vals[i]; }
          else { if (vals[i] > acc) acc = vals[i]; }
        }
        if (name === 'SUM' && !inRange(acc)) return err('#NUM!');
        return { t: 'int', v: acc };
      }
      if (name === 'IF') {
        if (n.args.length < 2 || n.args.length > 3) return err('#ARGS!');
        const c = arith(evalNode(n.args[0], lk));
        if (c.t !== 'int') return c; // error (incluye #VALUE! de texto) se propaga
        if (c.v !== 0n) return evalNode(n.args[1], lk); // perezoso: sólo la rama elegida
        return n.args.length === 3 ? evalNode(n.args[2], lk) : EMPTY;
      }
      if (name === 'ABS') {
        if (n.args.length !== 1) return err('#ARGS!');
        const v = arith(evalNode(n.args[0], lk));
        if (v.t !== 'int') return v;
        if (v.v === IMIN) return err('#NUM!');
        return { t: 'int', v: v.v < 0n ? -v.v : v.v };
      }
      return err('#NAME?');
    }
  }
}
export type Content =
  | { kind: 'empty' }
  | { kind: 'int'; v: bigint }
  | { kind: 'text'; v: string }
  | { kind: 'bool'; v: boolean }
  | { kind: 'err'; e: string }
  | { kind: 'formula'; src: string };
interface Cell {
  content: Content;
  value: Value;
  hasValue: boolean;
  contentStamp: number; // reloj del último cambio de contenido
  valueStamp: number;   // reloj de la última evaluación (0 = nunca); sólo sube si el valor cambió
  ast: Node | null;
  parsed: boolean;
  deps: number[] | null;
  depStamps: number[] | null;
}
function contentValue(c: Content): Value {
  if (c.kind === 'empty' || c.kind === 'formula') return EMPTY;
  if (c.kind === 'err') return err(c.e);
  return { t: c.kind, v: c.v } as Value;
}
interface Frame {
  key: number;
  c: Cell;
  deps: number[];
  stamps: number[];
  i: number;
  done: boolean;
}
export class Sheet {
  private cells = new Map<number, Cell>();
  private clock = 0;
  private cell(key: number): Cell {
    let c = this.cells.get(key);
    if (!c) {
      c = {
        content: { kind: 'empty' }, value: EMPTY, hasValue: true,
        contentStamp: 0, valueStamp: 0, ast: null, parsed: true, deps: null, depStamps: null,
      };
      this.cells.set(key, c);
    }
    return c;
  }
  private astOf(c: Cell): Node | null {
    if (!c.parsed) {
      c.ast = c.content.kind === 'formula' ? parseFormula(c.content.src) : null;
      c.parsed = true;
    }
    return c.ast;
  }
  private ensureDeps(c: Cell): number[] {
    if (!c.deps) {
      const ast = this.astOf(c);
      const s = new Set<number>();
      if (ast) depKeys(ast, s);
      c.deps = Array.from(s).sort((a, b) => a - b); // key = col*100000+row → ordena por col y fila
    }
    return c.deps;
  }
  private isFresh(c: Cell): boolean {
    if (c.content.kind !== 'formula') return true;
    if (!c.hasValue || !c.depStamps) return false;
    if (c.contentStamp > c.valueStamp) return false;
    const deps = this.ensureDeps(c);
    const ds = c.depStamps;
    if (deps.length !== ds.length) return false;
    for (let i = 0; i < deps.length; i++) {
      const d = this.cells.get(deps[i]);
      if ((d ? d.valueStamp : 0) !== ds[i]) return false;
    }
    return true;
  }
  private commit(c: Cell, v: Value, deps: number[], stamps: number[]): void {
    const changed = !c.hasValue || !equalValue(c.value, v);
    c.value = v;
    c.hasValue = true;
    c.deps = deps;
    c.depStamps = stamps;
    if (changed) c.valueStamp = ++this.clock; // si el valor no cambió, los dependientes siguen vigentes
  }
  private lookup = (key: number): Value => {
    const c = this.cells.get(key);
    return c && c.hasValue ? c.value : EMPTY;
  };
  // valor de una celda, calculándola si está obsoleta; DFS iterativo (la pila es un array, no la pila de llamadas)
  valueOf(key: number): Value {
    const c0 = this.cells.get(key);
    if (!c0) return EMPTY;
    if (c0.content.kind !== 'formula') return c0.value;
    if (this.isFresh(c0)) return c0.value;
    const stack: Frame[] = [];
    const visiting = new Set<number>();
    const push = (k: number) => {
      const c = this.cell(k);
      const deps = this.ensureDeps(c);
      stack.push({ key: k, c, deps, stamps: new Array<number>(deps.length).fill(0), i: 0, done: false });
    };
    push(key);
    while (stack.length > 0) {
      const f = stack[stack.length - 1];
      const c = f.c;
      if (f.done || this.isFresh(c)) { visiting.delete(f.key); stack.pop(); continue; }
      if (!visiting.has(f.key)) visiting.add(f.key);
      if (f.i < f.deps.length) {
        const d = f.deps[f.i];
        const dc = this.cells.get(d);
        if (!dc || this.isFresh(dc)) {
          f.stamps[f.i] = dc ? dc.valueStamp : 0;
          f.i++;
          continue;
        }
        if (visiting.has(d)) {
          // ciclo: las celdas del tramo d..tope valen #CYCLE!
          const idx = stack.findIndex(fr => fr.key === d);
          for (let k = idx; k < stack.length; k++) {
            const fr = stack[k];
            const cur = fr.deps.map(dep => { const x = this.cells.get(dep); return x ? x.valueStamp : 0; });
            this.commit(fr.c, err('#CYCLE!'), fr.deps, cur);
            fr.done = true;
            visiting.delete(fr.key);
          }
          for (let k = idx; k < stack.length; k++) { // re-estampa con los valores ya fijados
            const fr = stack[k];
            fr.c.depStamps = fr.deps.map(dep => { const x = this.cells.get(dep); return x ? x.valueStamp : 0; });
          }
          f.stamps[f.i] = this.cell(d).valueStamp;
          f.i++;
          continue;
        }
        push(d);
        continue;
      }
      visiting.delete(f.key);
      const ast = this.astOf(c);
      const v = ast ? evalNode(ast, this.lookup) : err('#SYNTAX!');
      this.commit(c, v, f.deps, f.stamps);
      stack.pop();
    }
    return this.cell(key).value;
  }
  setContent(key: number, content: Content, ast: Node | null, parsed: boolean): void {
    const c = this.cell(key);
    c.content = content;
    c.contentStamp = ++this.clock;
    c.ast = ast;
    c.parsed = parsed;
    c.deps = null;
    c.depStamps = null;
    if (content.kind === 'formula') {
      c.hasValue = false;
      c.valueStamp = 0;
    } else {
      c.value = contentValue(content);
      c.hasValue = true;
      c.valueStamp = c.contentStamp;
    }
  }
  copyCell(a: Ref, b: Ref): void {
    const sc = this.cells.get(a.key);
    const content: Content = sc ? sc.content : { kind: 'empty' };
    if (content.kind === 'formula') {
      const ast = sc ? this.astOf(sc) : null;
      const tr = ast ? translate(ast, b.col0 - a.col0, b.row0 - a.row0) : null;
      this.setContent(b.key, { kind: 'formula', src: content.src }, tr, true);
    } else {
      this.setContent(b.key, content, null, true);
    }
  }
  getSpec(spec: { key: number } | { c1: number; r1: number; c2: number; r2: number }): string {
    if ('key' in spec) return formatValue(this.valueOf(spec.key));
    const vals: string[] = [];
    for (let r = spec.r1; r <= spec.r2; r++)
      for (let c = spec.c1; c <= spec.c2; c++)
        vals.push(formatValue(this.valueOf(keyOf(c, r))));
    return vals.join(',');
  }
  depsOf(key: number): string {
    const c = this.cells.get(key);
    if (!c || c.content.kind !== 'formula') return '-';
    const deps = this.ensureDeps(c);
    if (deps.length === 0) return '-';
    return deps.map(k => refText(Math.floor(k / 100000), k % 100000)).join(' ');
  }
  evalFormula(src: string): Value {
    const ast = parseFormula(src);
    if (!ast) return err('#SYNTAX!');
    const s = new Set<number>();
    depKeys(ast, s);
    for (const k of s) this.valueOf(k); // asegura valores frescos de todas las deps
    return evalNode(ast, this.lookup);
  }
}
// contenido de `set`: entero | TRUE/FALSE | "texto" | fórmula (=resto)
export function parseContent(s: string): { content: Content; ast: Node | null; parsed: boolean } | null {
  if (s.startsWith('=')) return { content: { kind: 'formula', src: s.slice(1) }, ast: null, parsed: false };
  if (/^-?(0|[1-9][0-9]*)$/.test(s)) {
    const v = BigInt(s);
    if (inRange(v)) return { content: { kind: 'int', v }, ast: null, parsed: true };
    return { content: { kind: 'err', e: '#NUM!' }, ast: null, parsed: true }; // entero léxico fuera de int64
  }
  const up = s.toUpperCase();
  if (up === 'TRUE') return { content: { kind: 'bool', v: true }, ast: null, parsed: true };
  if (up === 'FALSE') return { content: { kind: 'bool', v: false }, ast: null, parsed: true };
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"' && s.slice(1, -1).indexOf('"') < 0) {
    return { content: { kind: 'text', v: s.slice(1, -1) }, ast: null, parsed: true };
  }
  return null;
}
function parseGetSpec(rest: string): { key: number } | { c1: number; r1: number; c2: number; r2: number } | null {
  if (rest.indexOf(':') >= 0) {
    const parts = rest.split(':');
    if (parts.length !== 2) return null;
    const a = parseCmdRef(parts[0]);
    const b = parseCmdRef(parts[1]);
    if (!a || !b) return null;
    return {
      c1: Math.min(a.col0, b.col0), r1: Math.min(a.row0, b.row0),
      c2: Math.max(a.col0, b.col0), r2: Math.max(a.row0, b.row0),
    };
  }
  const a = parseCmdRef(rest);
  return a ? { key: a.key } : null;
}
function runLine(sh: Sheet, line: string): string[] | null {
  const m = /^(\S+)(?:[ \t]+(.*))?$/.exec(line);
  if (!m) return null;
  const cmd = m[1];
  const rest = m[2] === undefined ? '' : m[2];
  switch (cmd) {
    case 'set': {
      const rm = /^(\S+)(?:[ \t]+(.*))?$/.exec(rest);
      if (!rm) return null;
      const ref = parseCmdRef(rm[1]);
      if (!ref) return null;
      const content = rm[2] === undefined ? '' : rm[2];
      if (content === '') return null;
      const pc = parseContent(content);
      if (!pc) return null;
      sh.setContent(ref.key, pc.content, pc.ast, pc.parsed);
      return [];
    }
    case 'clear': {
      const ref = parseCmdRef(rest);
      if (!ref) return null;
      sh.setContent(ref.key, { kind: 'empty' }, null, true);
      return [];
    }
    case 'copy': {
      const parts = rest.split(/[ \t]+/).filter(x => x !== '');
      if (parts.length !== 2) return null;
      const a = parseCmdRef(parts[0]);
      const b = parseCmdRef(parts[1]);
      if (!a || !b) return null;
      sh.copyCell(a, b);
      return [];
    }
    case 'get': {
      const spec = parseGetSpec(rest);
      if (!spec) return null;
      return [sh.getSpec(spec)];
    }
    case 'deps': {
      const ref = parseCmdRef(rest);
      if (!ref) return null;
      return [sh.depsOf(ref.key)];
    }
    case 'eval': {
      if (rest === '') return null;
      const src = rest.startsWith('=') ? rest.slice(1) : rest;
      return [formatValue(sh.evalFormula(src))];
    }
    default: return null;
  }
}
export function runScript(text: string): string[] {
  const sh = new Sheet();
  const out: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.endsWith('\r')) line = line.slice(0, -1);
    line = line.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
    if (line === '' || line[0] === '#') continue;
    const r = runLine(sh, line);
    if (r === null) out.push('#ERROR ' + (i + 1) + ' comando invalido');
    else for (const l of r) out.push(l);
  }
  return out;
}
