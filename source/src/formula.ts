// formula.ts — refs de celda, lexer, parser, AST, traducción para `copy` y extracción de deps.
// Tablero: columnas A..ZZ (702), filas 1..100000. Clave interna: key = col0*100000 + row0 (0-based).
export const MAX_COL = 702;
export const MAX_ROW = 100000;
const KEYROW = 100000;
export function keyOf(col0: number, row0: number): number { return col0 * KEYROW + row0; }
export function colValue(letters: string): number {
  let v = 0;
  for (let i = 0; i < letters.length; i++) v = v * 26 + (letters.charCodeAt(i) & 31);
  return v;
}
export function colName(col0: number): string {
  let s = '';
  let n = col0 + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; }
  return s;
}
export function refText(col0: number, row0: number): string { return colName(col0) + (row0 + 1); }
export interface Ref { col0: number; row0: number; key: number; }
// Referencia usada en comandos: [$]COL[$]FILA, insensible a caso, debe caer dentro del tablero.
export function parseCmdRef(tok: string): Ref | null {
  const m = /^\$?([A-Za-z]{1,2})\$?([0-9]+)$/.exec(tok);
  if (!m) return null;
  const cv = colValue(m[1].toUpperCase());
  if (cv < 1 || cv > MAX_COL) return null;
  const row = parseInt(m[2], 10);
  if (!(row >= 1 && row <= MAX_ROW)) return null;
  return { col0: cv - 1, row0: row - 1, key: keyOf(cv - 1, row - 1) };
}
export type Node =
  | { k: 'int'; v: bigint }
  | { k: 'text'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'err'; e: string }
  | { k: 'ref'; key: number; col0: number; row0: number; absCol: boolean; absRow: boolean }
  | { k: 'range'; a: RefNode; b: RefNode; c1: number; r1: number; c2: number; r2: number }
  | { k: 'neg'; n: number; op: Node }
  | { k: 'add'; t: { neg: boolean; n: Node }[] }
  | { k: 'mul'; t: { op: string; n: Node }[] }
  | { k: 'cat'; t: Node[] }
  | { k: 'cmp'; op: string; l: Node; r: Node }
  | { k: 'call'; name: string; args: Node[] };
export type RefNode = Extract<Node, { k: 'ref' }>;
function mkRange(a: RefNode, b: RefNode): Node {
  return {
    k: 'range', a, b,
    c1: Math.min(a.col0, b.col0), r1: Math.min(a.row0, b.row0),
    c2: Math.max(a.col0, b.col0), r2: Math.max(a.row0, b.row0),
  };
}
type Tok =
  | { t: 'int'; v: bigint }
  | { t: 'str'; v: string }
  | { t: 'ref'; col0: number; row0: number; absCol: boolean; absRow: boolean }
  | { t: 'refbad' }
  | { t: 'name'; v: string }
  | { t: 'op'; v: string };
const isDig = (c: string) => c >= '0' && c <= '9';
const isLet = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
function lex(src: string): Tok[] | null {
  const toks: Tok[] = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '"') {
      const j = src.indexOf('"', i + 1);
      if (j < 0) return null;
      toks.push({ t: 'str', v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (isDig(c)) {
      let j = i;
      while (j < n && isDig(src[j])) j++;
      const d = src.slice(i, j);
      if (d.length > 1 && d[0] === '0') return null; // ceros a la izquierda
      toks.push({ t: 'int', v: BigInt(d) });
      i = j;
      continue;
    }
    if (c === '$' || isLet(c)) {
      let absCol = false;
      if (c === '$') { absCol = true; i++; }
      let letters = '';
      while (i < n && isLet(src[i])) { letters += src[i]; i++; }
      let absRow = false;
      if (i < n && src[i] === '$') { absRow = true; i++; }
      let digits = '';
      while (i < n && isDig(src[i])) { digits += src[i]; i++; }
      if (digits.length > 0) {
        const cv = letters.length >= 1 && letters.length <= 2 ? colValue(letters.toUpperCase()) : -1;
        const row = parseInt(digits, 10);
        if (cv >= 1 && cv <= MAX_COL && row >= 1 && row <= MAX_ROW) {
          toks.push({ t: 'ref', col0: cv - 1, row0: row - 1, absCol, absRow });
        } else {
          toks.push({ t: 'refbad' }); // ref con forma pero fuera de rango → #REF!
        }
      } else {
        if (absCol || absRow || letters.length === 0) return null; // '$' suelto
        toks.push({ t: 'name', v: letters });
      }
      continue;
    }
    if (c === '<' || c === '>') {
      const c2 = i + 1 < n ? src[i + 1] : '';
      if (c2 === '>' || c2 === '=') { toks.push({ t: 'op', v: c + c2 }); i += 2; }
      else { toks.push({ t: 'op', v: c }); i++; }
      continue;
    }
    if (c === '=' || '()+-*/%&,:'.indexOf(c) >= 0) { toks.push({ t: 'op', v: c }); i++; continue; }
    return null;
  }
  return toks;
}
class P {
  toks: Tok[];
  i = 0;
  constructor(toks: Tok[]) { this.toks = toks; }
  peek(): Tok | null { return this.i < this.toks.length ? this.toks[this.i] : null; }
  next(): Tok | null { return this.i < this.toks.length ? this.toks[this.i++] : null; }
  isOp(v: string): boolean { const t = this.peek(); return t !== null && t.t === 'op' && t.v === v; }
}
const CMPS = ['=', '<>', '<', '<=', '>', '>='];
const isCmp = (t: Tok | null): boolean => t !== null && t.t === 'op' && CMPS.indexOf(t.v) >= 0;
export function parseFormula(src: string): Node | null {
  const toks = lex(src);
  if (toks === null) return null;
  const p = new P(toks);
  const node = parseExpr(p);
  if (node === null) return null;
  if (p.peek() !== null) return null; // tokens sobrantes
  return node;
}
function parseExpr(p: P): Node | null { return parseCmp(p); }
function parseCmp(p: P): Node | null {
  const l = parseCat(p);
  if (l === null) return null;
  const t = p.peek();
  if (isCmp(t)) {
    p.next();
    const r = parseCat(p);
    if (r === null) return null;
    if (isCmp(p.peek())) return null; // no asociativo: a=b=c es #SYNTAX!
    return { k: 'cmp', op: (t as { v: string }).v, l, r };
  }
  return l;
}
function parseCat(p: P): Node | null {
  const terms: Node[] = [];
  let n = parseAdd(p);
  if (n === null) return null;
  terms.push(n);
  while (p.isOp('&')) { p.next(); n = parseAdd(p); if (n === null) return null; terms.push(n); }
  return terms.length === 1 ? terms[0] : { k: 'cat', t: terms };
}
function parseAdd(p: P): Node | null {
  const terms: { neg: boolean; n: Node }[] = [];
  let n = parseMul(p);
  if (n === null) return null;
  terms.push({ neg: false, n });
  for (;;) {
    if (p.isOp('+')) { p.next(); n = parseMul(p); if (n === null) return null; terms.push({ neg: false, n }); }
    else if (p.isOp('-')) { p.next(); n = parseMul(p); if (n === null) return null; terms.push({ neg: true, n }); }
    else break;
  }
  return terms.length === 1 ? terms[0].n : { k: 'add', t: terms };
}
function parseMul(p: P): Node | null {
  const terms: { op: string; n: Node }[] = [];
  let n = parseUnary(p);
  if (n === null) return null;
  terms.push({ op: '*', n });
  for (;;) {
    if (p.isOp('*') || p.isOp('/') || p.isOp('%')) {
      const op = (p.next() as { v: string }).v;
      n = parseUnary(p);
      if (n === null) return null;
      terms.push({ op, n });
    } else break;
  }
  return terms.length === 1 ? terms[0].n : { k: 'mul', t: terms };
}
const TWO63 = 2n ** 63n;
const IMAX = TWO63 - 1n;
const IMIN = -TWO63;
function parseUnary(p: P): Node | null {
  let count = 0;
  while (p.isOp('-')) { p.next(); count++; }
  const prim = parsePrimary(p);
  if (prim === null) return null;
  if (count === 0) return prim;
  if (prim.k === 'int') {
    // pliega el signo sobre el literal (así -9223372036854775808 es el mínimo válido)
    if (count % 2 === 1) return prim.v > TWO63 ? { k: 'err', e: '#NUM!' } : { k: 'int', v: -prim.v };
    return prim.v > IMAX ? { k: 'err', e: '#NUM!' } : { k: 'int', v: prim.v };
  }
  return { k: 'neg', n: count, op: prim };
}
function parsePrimary(p: P): Node | null {
  const t = p.next();
  if (t === null) return null;
  if (t.t === 'int') return { k: 'int', v: t.v };
  if (t.t === 'str') return { k: 'text', v: t.v };
  if (t.t === 'ref') {
    const rn: RefNode = { k: 'ref', key: keyOf(t.col0, t.row0), col0: t.col0, row0: t.row0, absCol: t.absCol, absRow: t.absRow };
    if (p.isOp(':')) {
      p.next();
      const t2 = p.next();
      if (t2 === null) return null;
      if (t2.t === 'refbad') return { k: 'err', e: '#REF!' };
      if (t2.t !== 'ref') return null;
      return mkRange(rn, { k: 'ref', key: keyOf(t2.col0, t2.row0), col0: t2.col0, row0: t2.row0, absCol: t2.absCol, absRow: t2.absRow });
    }
    return rn;
  }
  if (t.t === 'refbad') {
    if (p.isOp(':')) { p.next(); const t2 = p.next(); if (t2 !== null && (t2.t === 'ref' || t2.t === 'refbad')) return { k: 'err', e: '#REF!' }; return null; }
    return { k: 'err', e: '#REF!' };
  }
  if (t.t === 'name') {
    const up = t.v.toUpperCase();
    if (up === 'TRUE') return { k: 'bool', v: true };
    if (up === 'FALSE') return { k: 'bool', v: false };
    if (p.isOp('(')) {
      p.next();
      const args: Node[] = [];
      if (!p.isOp(')')) {
        for (;;) {
          const a = parseExpr(p);
          if (a === null) return null;
          args.push(a);
          if (p.isOp(',')) { p.next(); continue; }
          break;
        }
      }
      if (!p.isOp(')')) return null;
      p.next();
      return { k: 'call', name: up, args };
    }
    return null; // nombre suelto no es producción válida → #SYNTAX!
  }
  if (t.t === 'op' && t.v === '(') {
    const e = parseExpr(p);
    if (e === null) return null;
    if (!p.isOp(')')) return null;
    p.next();
    return e;
  }
  return null;
}
// deps: claves de celdas referenciadas (rangos expandidos celda por celda)
export function depKeys(n: Node, out: Set<number>): void {
  switch (n.k) {
    case 'ref': out.add(n.key); break;
    case 'range':
      for (let c = n.c1; c <= n.c2; c++) for (let r = n.r1; r <= n.r2; r++) out.add(keyOf(c, r));
      break;
    case 'neg': depKeys(n.op, out); break;
    case 'add': case 'mul': for (const t of n.t) depKeys(t.n, out); break;
    case 'cat': for (const t of n.t) depKeys(t, out); break;
    case 'cmp': depKeys(n.l, out); depKeys(n.r, out); break;
    case 'call': for (const a of n.args) depKeys(a, out); break;
    default: break;
  }
}
// traducción de referencias relativas al hacer `copy` (las partes con $ no se mueven)
export function translate(n: Node, dc: number, dr: number): Node {
  switch (n.k) {
    case 'ref': {
      const c = n.absCol ? n.col0 : n.col0 + dc;
      const r = n.absRow ? n.row0 : n.row0 + dr;
      if (c < 0 || c >= MAX_COL || r < 0 || r >= MAX_ROW) return { k: 'err', e: '#REF!' };
      return { k: 'ref', key: keyOf(c, r), col0: c, row0: r, absCol: n.absCol, absRow: n.absRow };
    }
    case 'range': {
      const a = translate(n.a, dc, dr);
      const b = translate(n.b, dc, dr);
      if (a.k === 'err' || b.k === 'err') return { k: 'err', e: '#REF!' };
      return mkRange(a as RefNode, b as RefNode);
    }
    case 'neg': return { k: 'neg', n: n.n, op: translate(n.op, dc, dr) };
    case 'add': return { k: 'add', t: n.t.map(x => ({ neg: x.neg, n: translate(x.n, dc, dr) })) };
    case 'mul': return { k: 'mul', t: n.t.map(x => ({ op: x.op, n: translate(x.n, dc, dr) })) };
    case 'cat': return { k: 'cat', t: n.t.map(x => translate(x, dc, dr)) };
    case 'cmp': return { k: 'cmp', op: n.op, l: translate(n.l, dc, dr), r: translate(n.r, dc, dr) };
    case 'call': return { k: 'call', name: n.name, args: n.args.map(a => translate(a, dc, dr)) };
    default: return n; // int, text, bool, err
  }
}
