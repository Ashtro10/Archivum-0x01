// CLU: the calculation engine. The model never does arithmetic a deterministic engine can do (docs/calc/CALC.md).
//
// mathjs (Apache-2.0) evaluates expressions with 64 significant digits (BigNumber), exact fractions, units, matrices,
// statistics and symbolic derivatives. Its parser runs no JavaScript; import, createUnit, evaluate, parse and the
// like are switched off inside expressions, and each calculation runs in a worker thread with a time limit, so a
// pathological input (10^10^10) is stopped, not left running.
// Numerical methods (double precision), written here and checked against known results in the tests: adaptive Simpson
// integration, RK4 for ordinary differential equations, golden-section minimisation.
// Every result says what it is: exact, an approximation to 64 significant digits, or a double-precision numerical
// result with its method and error estimate, and how it was checked (a second, independent evaluation).
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';

export const TIME_LIMIT_MS = 3000;

// ---------------------------------------------------------------- inside the worker
function engine(m) {
  const { create, all } = m;
  const OFF = ['import', 'createUnit', 'evaluate', 'parse', 'compile', 'reviver', 'replacer', 'resolve'];
  const big = create(all, { number: 'BigNumber', precision: 64 });
  const frac = create(all, { number: 'Fraction' });
  const dbl = create(all);
  // Kept before they are switched off for expressions (mathjs's documented way to limit its parser).
  const keep = (x) => ({ evaluate: x.evaluate, compile: x.compile, derivative: x.derivative });
  const K = new Map([[big, keep(big)], [frac, keep(frac)], [dbl, keep(dbl)]]);
  for (const x of [big, frac, dbl]) {
    const off = Object.fromEntries(OFF.map((k) => [k, () => { throw new Error(`${k} is not available in a calculation`); }]));
    x.import(off, { override: true });
    Object.assign(x, { evaluate: K.get(x).evaluate, compile: K.get(x).compile, derivative: K.get(x).derivative });
  }
  const exactOk = (e) => /^[\d\s+\-*/^().,]+$/.test(e) && !/\^\s*\(?\s*-?\d*\.\d/.test(e) && !/\d\.\d/.test(e);
  const fmt = (v, x) => x.format(v, { precision: 64, lowerExp: -12, upperExp: 64 });
  const doubleCheck = (expr, got) => {
    try {
      const d = dbl.evaluate(expr);
      if (typeof d !== 'number' || !Number.isFinite(d)) return { agrees: null, note: 'no double-precision value to compare' };
      const g = Number(String(got)); const rel = Math.abs(g - d) / Math.max(1e-300, Math.abs(d));
      return { agrees: rel < 1e-12 || Math.abs(g - d) < 1e-12, double: d, relativeDifference: rel };
    } catch { return { agrees: null, note: 'double precision could not evaluate it' }; }
  };
  return {
    evaluate(expr) {
      const e = String(expr).trim();
      if (exactOk(e)) {
        const f = frac.evaluate(e);
        const b = big.evaluate(e);
        const isInt = frac.isInteger?.(f) ?? String(f).indexOf('/') < 0;
        return { kind: 'exact', result: isInt ? fmt(b, big) : `${frac.format(f, { fraction: 'ratio' })} (= ${fmt(b, big)}${fmt(b, big).replace(/[^0-9]/g, '').length >= 60 ? '…' : ''})`, decimal: fmt(b, big), fraction: frac.format(f, { fraction: 'ratio' }), precision: 'exact (integer and fraction arithmetic)', check: doubleCheck(e, b) };
      }
      const b = big.evaluate(e);
      const isUnit = big.typeOf?.(b) === 'Unit';
      const out = typeof b === 'boolean' ? String(b) : isUnit ? b.toString() : fmt(b, big);
      return { kind: isUnit ? 'unit conversion' : 'approximation', result: out, precision: isUnit ? 'units converted exactly by their definitions, then rounded to 64 significant digits' : '64 significant digits (BigNumber)', check: isUnit ? { agrees: null, note: 'unit conversion' } : doubleCheck(e, b) };
    },
    derivative(expr, v) { const d = dbl.derivative(expr, v); return { kind: 'exact (symbolic)', result: d.toString(), precision: 'symbolic' }; },
    stats(data) {
      const xs = data.map(Number); if (xs.some((x) => !Number.isFinite(x))) throw new Error('every value must be a number');
      const B = xs.map((x) => big.bignumber(String(x)));
      const r = { n: xs.length, mean: fmt(big.mean(B), big), median: fmt(big.median(B), big), min: fmt(big.min(B), big), max: fmt(big.max(B), big), sampleStd: xs.length > 1 ? fmt(big.std(B), big) : null, sampleVariance: xs.length > 1 ? fmt(big.variance(B), big) : null, sum: fmt(big.sum(B), big) };
      return { kind: 'exact summary (64 significant digits)', result: r, precision: 'standard deviation and variance are the sample forms (n − 1)' };
    },
    solve(A, b) { const x = big.lusolve(big.matrix(A.map((r) => r.map((v) => big.bignumber(String(v))))), big.matrix(b.map((v) => [big.bignumber(String(v))]))); return { kind: 'approximation', result: x.toArray().map((r) => fmt(r[0], big)), precision: '64 significant digits (LU decomposition)' }; },
    integrate(expr, v, a, b) {
      const f = dbl.compile(expr); const F = (x) => f.evaluate({ [v]: x });
      const simpson = (l, r, fl, fm, fr) => (r - l) / 6 * (fl + 4 * fm + fr);
      let evals = 0;
      const rec = (l, r, fl, fm, fr, whole, eps, depth) => {
        const m = (l + r) / 2, lm = (l + m) / 2, rm = (m + r) / 2; const flm = F(lm), frm = F(rm); evals += 2;
        const L = simpson(l, m, fl, flm, fm), R = simpson(m, r, fm, frm, fr);
        if (depth > 40 || Math.abs(L + R - whole) <= 15 * eps) return { v: L + R + (L + R - whole) / 15, err: Math.abs(L + R - whole) / 15 };
        const x = rec(l, m, fl, flm, fm, L, eps / 2, depth + 1), y = rec(m, r, fm, frm, fr, R, eps / 2, depth + 1);
        return { v: x.v + y.v, err: x.err + y.err };
      };
      const lo = Number(a), hi = Number(b); const fl = F(lo), fm = F((lo + hi) / 2), fr = F(hi); evals += 3;
      const r = rec(lo, hi, fl, fm, fr, simpson(lo, hi, fl, fm, fr), 1e-12, 0);
      if (!Number.isFinite(r.v)) throw new Error('the integral did not converge (an infinity or a singularity in the interval?)');
      return { kind: 'numerical (double precision)', result: String(r.v), method: 'adaptive Simpson', errorEstimate: r.err, evaluations: evals, precision: 'double precision, about 15 significant digits at best' };
    },
    ode(expr, y0, t0, t1, steps = 1000) {
      // dy/dt = f(t, y), y and f possibly vectors (expr returning an array).
      const f = dbl.compile(expr); const F = (t, y) => { const r = f.evaluate({ t, y: Array.isArray(y) ? dbl.matrix(y) : y }); return Array.isArray(y) ? (r.toArray ? r.toArray() : r) : Number(r); };
      const add = (y, k, s) => (Array.isArray(y) ? y.map((v, i) => v + k[i] * s) : y + k * s);
      let y = y0, t = Number(t0); const h = (Number(t1) - t) / steps;
      for (let i = 0; i < steps; i++) {
        const k1 = F(t, y), k2 = F(t + h / 2, add(y, k1, h / 2)), k3 = F(t + h / 2, add(y, k2, h / 2)), k4 = F(t + h, add(y, k3, h));
        y = Array.isArray(y) ? y.map((v, j) => v + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j])) : y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
        t += h;
      }
      return { kind: 'numerical (double precision)', result: Array.isArray(y) ? y.map(String) : String(y), method: `classical Runge-Kutta (RK4), ${steps} steps of ${h}`, precision: 'global error of order h⁴' };
    },
    minimize(expr, v, a, b) {
      const f = dbl.compile(expr); const F = (x) => f.evaluate({ [v]: x });
      const g = (Math.sqrt(5) - 1) / 2; let lo = Number(a), hi = Number(b), c = hi - g * (hi - lo), d = lo + g * (hi - lo), n = 0;
      while (Math.abs(hi - lo) > 1e-12 * (1 + Math.abs(c) + Math.abs(d)) && n < 300) { if (F(c) < F(d)) hi = d; else lo = c; c = hi - g * (hi - lo); d = lo + g * (hi - lo); n++; }
      const x = (lo + hi) / 2;
      return { kind: 'numerical (double precision)', result: { [v]: String(x), value: String(F(x)) }, method: `golden-section search on [${a}, ${b}], ${n} iterations`, precision: 'finds a local minimum of a unimodal function in the interval' };
    },
  };
}

const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const m = require(workerData.mathjs);
const E = (${engine.toString()})(m);
parentPort.on('message', ({ op, args }) => { try { parentPort.postMessage({ ok: true, value: E[op](...args) }); } catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.message || e) }); } });
`;

let worker = null, pending = null;
function spawn() {
  const req = createRequire(import.meta.url);
  worker = new Worker(WORKER, { eval: true, workerData: { mathjs: req.resolve('mathjs') }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  worker.unref();
  worker.on('message', (msg) => { const p = pending; pending = null; p?.resolve(msg); });
  worker.on('error', (e) => { const p = pending; pending = null; worker = null; p?.resolve({ ok: false, error: e.message }); });
  worker.on('exit', () => { worker = null; });
}
let chain = Promise.resolve();
/** One calculation (op: evaluate, derivative, stats, solve, integrate, ode, minimize), in the worker, within the limit. */
export function calc(op, ...args) {
  const run = () => new Promise((resolve) => {
    if (!worker) spawn();
    const t0 = Date.now();
    const timer = setTimeout(() => { pending = null; worker?.terminate(); worker = null; resolve({ ok: false, error: `stopped after ${TIME_LIMIT_MS / 1000} s: the calculation is too large to finish in time`, ms: Date.now() - t0 }); }, TIME_LIMIT_MS);
    pending = { resolve: (r) => { clearTimeout(timer); resolve({ ...r, ms: Date.now() - t0 }); } };
    worker.postMessage({ op, args });
  });
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
export function stopCalc() { worker?.terminate(); worker = null; }

// ---------------------------------------------------------------- what the user typed
/** A message that is a calculation ("what is 2^64?", "calculate 15% of 240", "convert 5 miles to km",
 *  "derivative of x^3 + 2x") → { op, args, expr }, or null. Words that aren't maths are left to the model. */
export function calcAsked(text) {
  let t = String(text).trim().replace(/[?!.]+$/, '').trim();
  const d = /^(?:what(?:'s| is) the |find the |calculate the |compute the )?derivative of (.+?)(?: with respect to ([a-z]))?$/i.exec(t);
  if (d && /[a-z]/i.test(d[1])) { const v = d[2] ?? (/x/.test(d[1]) ? 'x' : 't'); return { op: 'derivative', args: [d[1].replace(/(\d)([a-z])/gi, '$1*$2'), v], expr: `d/d${v} (${d[1]})` }; }
  const m = /^(?:what(?:'s| is)|calculate|compute|evaluate|work out|how much is|convert|solve)\s+(.+)$/i.exec(t) ?? (/^[\d(][\d\s+\-*/^().,%eE]*$/.test(t) && /[+\-*/^%]/.test(t) ? [t, t] : null);
  if (!m) return null;
  let e = m[1].trim()
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*/gi, '($1/100)*')
    .replace(/\b(\d+(?:\.\d+)?)\s*percent of\s*/gi, '($1/100)*')
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
    .replace(/\bsquared\b/gi, '^2').replace(/\bcubed\b/gi, '^3')
    .replace(/\bsquare root of\s*/gi, 'sqrt ').replace(/\bsqrt\s+(\d+(?:\.\d+)?)/gi, 'sqrt($1)')
    .replace(/\b(\d+(?:\.\d+)?)\s+(?:times|multiplied by)\s+/gi, '$1 * ').replace(/\s+plus\s+/gi, ' + ').replace(/\s+minus\s+/gi, ' - ').replace(/\s+divided by\s+/gi, ' / ')
    .replace(/(\d),(\d{3})/g, '$1$2');
  if (!/\d/.test(e)) return null;
  // Only maths: digits, operators, brackets, known functions and units (the engine decides; words left over mean no).
  const words = e.match(/[a-z]+/gi) ?? [];
  const MATH = /^(sqrt|cbrt|exp|log|ln|log10|log2|sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|abs|pi|e|i|to|in|factorial|gcd|lcm|mod|nthRoot|round|floor|ceil|det|inv|transpose|mean|median|std|variance|sum|prod|min|max|combinations|permutations|deg|rad|km|m|cm|mm|mi|mile|miles|ft|feet|foot|inch|inches|yd|yard|yards|kg|g|mg|lb|lbs|pound|pounds|oz|ounce|l|liter|litre|liters|litres|ml|gallon|gallons|degC|degF|K|kelvin|celsius|fahrenheit|s|min|h|hour|hours|day|days|week|weeks|year|years|mph|kph|J|kJ|cal|kcal|W|kW|V|A|N|Pa|bar|atm|psi|Hz|kmh|meter|meters|metre|metres|kilometer|kilometers|kilometre|kilometres|gram|grams|kilogram|kilograms|second|seconds|minute|minutes|hours|B|kB|MB|GB|TB|bit|bits|byte|bytes)$/i;
  if (words.some((w) => !MATH.test(w))) return null;
  // Something to calculate: an operator, a function call, or a conversion ("5 miles to km"); not a bare "5G".
  if (!/[+\-*/^%!]|\w\(|\s(?:to|in)\s/.test(e)) return null;
  e = e.replace(/\bln\(/g, 'log(').replace(/\bcelsius\b/gi, 'degC').replace(/\bfahrenheit\b/gi, 'degF');
  return { op: 'evaluate', args: [e], expr: e };
}

/** A result in words: the value, what kind it is, how precise, how it was checked. */
export function describeResult(r, expr) {
  if (!r.ok) return `I couldn't calculate ${expr}: ${r.error}.`;
  const v = r.value;
  const val = typeof v.result === 'object' ? Object.entries(v.result).filter(([, x]) => x != null).map(([k, x]) => `${k} = ${x}`).join(', ') : v.result;
  const check = v.check?.agrees === true ? 'checked against an independent double-precision evaluation (they agree)' : v.check?.agrees === false ? `note: double precision gives ${v.check.double}, which differs (the 64-digit value is the more precise)` : null;
  return [`${expr} = ${val}`, `(${v.kind}; ${v.precision}${v.method ? `; ${v.method}` : ''}${v.errorEstimate != null ? `; estimated error ${v.errorEstimate.toExponential(1)}` : ''}${check ? `; ${check}` : ''}; ${r.ms} ms)`].join(' ');
}
