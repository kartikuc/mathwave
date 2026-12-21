/**
 * Safe mathematical expression engine.
 *
 * Tokenizes -> parses (recursive descent) -> compiles AST into a tree of JS
 * closures. Never uses eval/Function. Supports implicit multiplication
 * (`0.5sin(3x)`, `2pi`, `3(x+1)`), right-associative powers, comparisons
 * (returning 1/0), absolute value bars and factorial.
 */

export type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'neg'; a: Node }
  | { k: 'fact'; a: Node };

type Tok = { t: 'num' | 'id' | 'op' | 'eof'; v: string; pos: number };

export class MathError extends Error {
  pos: number;
  constructor(msg: string, pos = -1) {
    super(msg);
    this.pos = pos;
  }
}

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  π: Math.PI,
  tau: Math.PI * 2,
  e: Math.E,
  phi: (1 + Math.sqrt(5)) / 2,
};

// ---------- noise helpers (deterministic) ----------
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function valueNoise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return (hash(i) * (1 - u) + hash(i + 1) * u) * 2 - 1;
}
const logisticCache = new Map<string, Float64Array>();
function logistic(n: number, r: number): number {
  const N = Math.max(0, Math.min(4096, Math.floor(n)));
  const key = r.toFixed(5);
  let arr = logisticCache.get(key);
  if (!arr) {
    arr = new Float64Array(4097);
    let v = 0.5;
    for (let i = 0; i <= 4096; i++) {
      arr[i] = v;
      v = r * v * (1 - v);
      if (!isFinite(v)) v = 0;
    }
    if (logisticCache.size > 64) logisticCache.clear();
    logisticCache.set(key, arr);
  }
  return arr[N];
}
function factorial(n: number): number {
  if (n < 0) return NaN;
  if (n > 170) return Infinity;
  // gamma via Lanczos for non-integers
  if (!Number.isInteger(n)) return gamma(n + 1);
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function gamma(z: number): number {
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const frac = (x: number) => x - Math.floor(x);
const TWO_PI = Math.PI * 2;

type Fn = (...a: number[]) => number;
export const FUNCTIONS: Record<string, { f: Fn; min: number; max: number; doc: string }> = {
  sin: { f: Math.sin, min: 1, max: 1, doc: 'sine' },
  cos: { f: Math.cos, min: 1, max: 1, doc: 'cosine' },
  tan: { f: Math.tan, min: 1, max: 1, doc: 'tangent' },
  asin: { f: Math.asin, min: 1, max: 1, doc: 'arc sine' },
  acos: { f: Math.acos, min: 1, max: 1, doc: 'arc cosine' },
  atan: { f: Math.atan, min: 1, max: 1, doc: 'arc tangent' },
  atan2: { f: Math.atan2, min: 2, max: 2, doc: 'atan2(y, x)' },
  sinh: { f: Math.sinh, min: 1, max: 1, doc: 'hyperbolic sine' },
  cosh: { f: Math.cosh, min: 1, max: 1, doc: 'hyperbolic cosine' },
  tanh: { f: Math.tanh, min: 1, max: 1, doc: 'hyperbolic tangent (soft clip)' },
  exp: { f: Math.exp, min: 1, max: 1, doc: 'e^x' },
  log: { f: Math.log, min: 1, max: 1, doc: 'natural log' },
  ln: { f: Math.log, min: 1, max: 1, doc: 'natural log' },
  log10: { f: Math.log10, min: 1, max: 1, doc: 'base-10 log' },
  log2: { f: Math.log2, min: 1, max: 1, doc: 'base-2 log' },
  sqrt: { f: Math.sqrt, min: 1, max: 1, doc: 'square root' },
  cbrt: { f: Math.cbrt, min: 1, max: 1, doc: 'cube root' },
  abs: { f: Math.abs, min: 1, max: 1, doc: 'absolute value' },
  sign: { f: Math.sign, min: 1, max: 1, doc: 'sign (-1, 0, 1)' },
  floor: { f: Math.floor, min: 1, max: 1, doc: 'round down' },
  ceil: { f: Math.ceil, min: 1, max: 1, doc: 'round up' },
  round: { f: Math.round, min: 1, max: 1, doc: 'round' },
  frac: { f: frac, min: 1, max: 1, doc: 'fractional part' },
  min: { f: Math.min, min: 1, max: 16, doc: 'minimum' },
  max: { f: Math.max, min: 1, max: 16, doc: 'maximum' },
  pow: { f: Math.pow, min: 2, max: 2, doc: 'pow(a, b) = a^b' },
  hypot: { f: Math.hypot, min: 1, max: 16, doc: 'sqrt(a²+b²+…)' },
  mod: { f: (a, b) => a - b * Math.floor(a / b), min: 2, max: 2, doc: 'mod(a, b) (always positive)' },
  clamp: { f: (x, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, x)), min: 1, max: 3, doc: 'clamp(x, lo, hi)' },
  lerp: { f: (a, b, t) => a + (b - a) * t, min: 3, max: 3, doc: 'lerp(a, b, t)' },
  step: { f: (x, edge = 0) => (x >= edge ? 1 : 0), min: 1, max: 2, doc: 'step(x, edge) = 1 if x ≥ edge' },
  smoothstep: {
    f: (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    min: 3, max: 3, doc: 'smoothstep(a, b, x)',
  },
  // periodic waveforms with period 2π (like sin)
  square: { f: (x, w = 0.5) => (frac(x / TWO_PI) < w ? 1 : -1), min: 1, max: 2, doc: 'square wave, period 2π' },
  pulse: { f: (x, w = 0.25) => (frac(x / TWO_PI) < w ? 1 : -1), min: 1, max: 2, doc: 'pulse(x, width)' },
  saw: { f: (x) => 2 * frac(x / TWO_PI + 0.5) - 1, min: 1, max: 1, doc: 'sawtooth wave, period 2π' },
  tri: { f: (x) => 1 - 4 * Math.abs(frac(x / TWO_PI + 0.25) - 0.5), min: 1, max: 1, doc: 'triangle wave, period 2π' },
  triangle: { f: (x) => 1 - 4 * Math.abs(frac(x / TWO_PI + 0.25) - 0.5), min: 1, max: 1, doc: 'triangle wave' },
  sinc: { f: (x) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x), min: 1, max: 1, doc: 'sin(x)/x' },
  gauss: { f: (x, s = 1) => Math.exp(-(x * x) / (2 * s * s)), min: 1, max: 2, doc: 'gaussian bell' },
  noise: { f: valueNoise, min: 1, max: 1, doc: 'smooth value noise in [-1,1]' },
  rand: { f: () => Math.random() * 2 - 1, min: 0, max: 0, doc: 'white noise in [-1,1]' },
  hash: { f: (x) => hash(x) * 2 - 1, min: 1, max: 1, doc: 'deterministic pseudo-random of x' },
  logistic: { f: logistic, min: 2, max: 2, doc: 'logistic(n, r): n-th iterate of the logistic map (chaos for r≈3.57–4)' },
  gamma: { f: gamma, min: 1, max: 1, doc: 'gamma function' },
  fact: { f: factorial, min: 1, max: 1, doc: 'factorial' },
  if: { f: (c, a, b) => (c ? a : b), min: 3, max: 3, doc: 'if(cond, a, b)' },
};

// ---------- tokenizer ----------
function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new MathError(`Bad number at ${i}`, i);
      toks.push({ t: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_π]/.test(c)) {
      const m = /^[A-Za-z_π][A-Za-z0-9_]*/.exec(src.slice(i))!;
      toks.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '**'].includes(two)) {
      toks.push({ t: 'op', v: two === '**' ? '^' : two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/^%(),<>|!·×÷'.includes(c)) {
      const v = c === '·' || c === '×' ? '*' : c === '÷' ? '/' : c;
      toks.push({ t: 'op', v, pos: i });
      i++;
      continue;
    }
    throw new MathError(`Unexpected character '${c}'`, i);
  }
  toks.push({ t: 'eof', v: '', pos: src.length });
  return toks;
}

/**
 * Splits identifiers like "xy" or "pix"? No — we keep identifiers whole, but we
 * do split a leading known function/constant glued to a variable such as
 * "sinx" is NOT supported (ambiguous). Users write sin(x).
 */
class Parser {
  toks: Tok[];
  p = 0;
  absDepth = 0;
  constructor(toks: Tok[]) { this.toks = toks; }
  peek() { return this.toks[this.p]; }
  next() { return this.toks[this.p++]; }
  isOp(v: string) { const t = this.peek(); return t.t === 'op' && t.v === v; }
  expect(v: string) {
    const t = this.next();
    if (t.t !== 'op' || t.v !== v) throw new MathError(`Expected '${v}'${t.t === 'eof' ? ' before end' : ` near position ${t.pos}`}`, t.pos);
  }
  parse(): Node {
    const n = this.cmp();
    const t = this.peek();
    if (t.t !== 'eof') throw new MathError(`Unexpected '${t.v}' at position ${t.pos}`, t.pos);
    return n;
  }
  cmp(): Node {
    let a = this.add();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && ['<', '>', '<=', '>=', '==', '!='].includes(t.v)) {
        this.next();
        a = { k: 'bin', op: t.v, a, b: this.add() };
      } else return a;
    }
  }
  add(): Node {
    let a = this.mul();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.v === '+' || t.v === '-')) {
        this.next();
        a = { k: 'bin', op: t.v, a, b: this.mul() };
      } else return a;
    }
  }
  startsOperand(t: Tok) {
    if (t.t === 'num' || t.t === 'id') return true;
    if (t.t === 'op' && t.v === '(') return true;
    if (t.t === 'op' && t.v === '|' && this.absDepth === 0) return true;
    return false;
  }
  mul(): Node {
    let a = this.unary();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) {
        this.next();
        a = { k: 'bin', op: t.v, a, b: this.unary() };
      } else if (this.startsOperand(t)) {
        // implicit multiplication
        a = { k: 'bin', op: '*', a, b: this.pow() };
      } else return a;
    }
  }
  unary(): Node {
    if (this.isOp('-')) { this.next(); return { k: 'neg', a: this.unary() }; }
    if (this.isOp('+')) { this.next(); return this.unary(); }
    return this.pow();
  }
  pow(): Node {
    const base = this.postfix();
    if (this.isOp('^')) {
      this.next();
      return { k: 'bin', op: '^', a: base, b: this.unary() };
    }
    return base;
  }
  postfix(): Node {
    let a = this.primary();
    while (this.isOp('!')) { this.next(); a = { k: 'fact', a }; }
    return a;
  }
  primary(): Node {
    const t = this.next();
    if (t.t === 'num') return { k: 'num', v: parseFloat(t.v) };
    if (t.t === 'id') {
      const name = t.v;
      if (this.isOp('(') && own(FUNCTIONS, name)) {
        this.next();
        const args: Node[] = [];
        if (!this.isOp(')')) {
          const saved = this.absDepth;
          this.absDepth = 0;
          args.push(this.cmp());
          while (this.isOp(',')) { this.next(); args.push(this.cmp()); }
          this.absDepth = saved;
        }
        this.expect(')');
        const def = FUNCTIONS[name];
        if (args.length < def.min || args.length > def.max)
          throw new MathError(`${name}() takes ${def.min === def.max ? def.min : `${def.min}–${def.max}`} argument(s), got ${args.length}`, t.pos);
        return { k: 'call', name, args };
      }
      if (own(FUNCTIONS, name)) throw new MathError(`Function '${name}' needs parentheses, e.g. ${name}(x)`, t.pos);
      if (this.isOp('(') && name.length > 1 && !own(CONSTANTS, name)) throw new MathError(`Unknown function '${name}'`, t.pos);
      return { k: 'var', name };
    }
    if (t.t === 'op' && t.v === '(') {
      const saved = this.absDepth;
      this.absDepth = 0;
      const n = this.cmp();
      this.absDepth = saved;
      this.expect(')');
      return n;
    }
    if (t.t === 'op' && t.v === '|') {
      this.absDepth++;
      const n = this.cmp();
      this.absDepth--;
      this.expect('|');
      return { k: 'call', name: 'abs', args: [n] };
    }
    if (t.t === 'eof') throw new MathError('Unexpected end of expression', t.pos);
    throw new MathError(`Unexpected '${t.v}' at position ${t.pos}`, t.pos);
  }
}

export function parse(src: string): Node {
  if (!src.trim()) throw new MathError('Empty expression');
  return new Parser(tokenize(src)).parse();
}

/** Collect free identifiers (variables + parameters), excluding constants. */
export function freeVariables(n: Node, out = new Set<string>()): Set<string> {
  switch (n.k) {
    case 'var': if (!own(CONSTANTS, n.name)) out.add(n.name); break;
    case 'call': n.args.forEach((a) => freeVariables(a, out)); break;
    case 'bin': freeVariables(n.a, out); freeVariables(n.b, out); break;
    case 'neg': case 'fact': freeVariables(n.a, out); break;
  }
  return out;
}

type Scope = Float64Array;
type Compiled = (s: Scope) => number;

function compileNode(n: Node, slots: Map<string, number>): Compiled {
  switch (n.k) {
    case 'num': { const v = n.v; return () => v; }
    case 'var': {
      if (own(CONSTANTS, n.name)) { const v = CONSTANTS[n.name]; return () => v; }
      const i = slots.get(n.name);
      if (i === undefined) return () => 0;
      return (s) => s[i];
    }
    case 'neg': { const a = compileNode(n.a, slots); return (s) => -a(s); }
    case 'fact': { const a = compileNode(n.a, slots); return (s) => factorial(a(s)); }
    case 'call': {
      const f = FUNCTIONS[n.name].f;
      const args = n.args.map((a) => compileNode(a, slots));
      if (args.length === 0) return () => f();
      if (args.length === 1) { const a0 = args[0]; return (s) => f(a0(s)); }
      if (args.length === 2) { const a0 = args[0], a1 = args[1]; return (s) => f(a0(s), a1(s)); }
      if (args.length === 3) { const a0 = args[0], a1 = args[1], a2 = args[2]; return (s) => f(a0(s), a1(s), a2(s)); }
      return (s) => f(...args.map((a) => a(s)));
    }
    case 'bin': {
      // constant folding
      const a = compileNode(n.a, slots);
      const b = compileNode(n.b, slots);
      switch (n.op) {
        case '+': return (s) => a(s) + b(s);
        case '-': return (s) => a(s) - b(s);
        case '*': return (s) => a(s) * b(s);
        case '/': return (s) => a(s) / b(s);
        case '%': return (s) => { const bb = b(s); const aa = a(s); return aa - bb * Math.floor(aa / bb); };
        case '^': return (s) => Math.pow(a(s), b(s));
        case '<': return (s) => (a(s) < b(s) ? 1 : 0);
        case '>': return (s) => (a(s) > b(s) ? 1 : 0);
        case '<=': return (s) => (a(s) <= b(s) ? 1 : 0);
        case '>=': return (s) => (a(s) >= b(s) ? 1 : 0);
        case '==': return (s) => (Math.abs(a(s) - b(s)) < 1e-12 ? 1 : 0);
        case '!=': return (s) => (Math.abs(a(s) - b(s)) >= 1e-12 ? 1 : 0);
      }
    }
  }
  throw new MathError('Internal compile error');
}

export interface CompiledExpr {
  src: string;
  /** Names in slot order: first the declared variables, then free parameters. */
  names: string[];
  /** Free identifiers that are not declared variables (shown as sliders). */
  params: string[];
  scope: Float64Array;
  fn: Compiled;
  /** Convenience: set declared var values positionally and evaluate. */
  eval1(a: number): number;
  eval2(a: number, b: number): number;
  setParam(name: string, v: number): void;
  setParams(p: Record<string, number>): void;
}

/**
 * Compile an expression. `vars` are the expected independent variables
 * (e.g. ['x'] or ['t'] or ['n']); any other identifier is a parameter.
 */
export function compile(src: string, vars: string[] = ['x'], params: Record<string, number> = {}): CompiledExpr {
  const ast = parse(src);
  const free = freeVariables(ast);
  const extra = [...free].filter((v) => !vars.includes(v)).sort();
  const names = [...vars, ...extra];
  const slots = new Map<string, number>();
  names.forEach((n, i) => slots.set(n, i));
  const scope = new Float64Array(Math.max(1, names.length));
  const fn = compileNode(ast, slots);
  const ce: CompiledExpr = {
    src,
    names,
    params: extra,
    scope,
    fn,
    eval1(a) { scope[0] = a; return fn(scope); },
    eval2(a, b) { scope[0] = a; scope[1] = b; return fn(scope); },
    setParam(name, v) { const i = slots.get(name); if (i !== undefined) scope[i] = v; },
    setParams(p) { for (const k in p) ce.setParam(k, p[k]); },
  };
  for (const p of extra) ce.setParam(p, params[p] ?? 1);
  return ce;
}

/** Returns an error message or null. */
export function validate(src: string, vars: string[] = ['x']): string | null {
  try {
    compile(src, vars);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Safe compile: returns null on error (caller can fallback). */
export function tryCompile(src: string, vars: string[] = ['x'], params: Record<string, number> = {}): CompiledExpr | null {
  try { return compile(src, vars, params); } catch { return null; }
}
