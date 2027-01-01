// CLU's calculation engine (calc.mjs) against reference values computed independently (Python's decimal, fractions
// and statistics modules at 64 digits; closed forms for the numerical methods). Run: npm test
import assert from 'node:assert/strict';
import { calc, calcAsked, describeResult, stopCalc } from '../calc.mjs';

const ok = (m) => console.log(`  ok ${m}`);
const ev = async (e) => { const r = await calc('evaluate', e); assert.ok(r.ok, `${e}: ${r.error}`); return r.value; };
// Exact and 64-digit results (Python decimal, prec 64)
assert.equal((await ev('2^100')).result, '1267650600228229401496703205376');
assert.equal((await ev('2^100')).kind, 'exact');
assert.equal((await ev('1/3 + 1/7')).fraction, '10/21');
assert.equal((await ev('sqrt(2)')).result, '1.414213562373095048801688724209698078569671875376948073176679738');
assert.equal((await ev('1000 * 1.07^30')).result, '7612.255042662029206648128983778031607830320888857736765034249');
assert.equal((await ev('combinations(52, 5)')).result, '2598960');
assert.equal((await ev('0.1 + 0.2')).result, '0.3', 'no binary floating-point error');
assert.equal((await ev('det([1, 2; 3, 4])')).result, '-2');
assert.match((await ev('5 miles to km')).result, /^8\.04672 km$/);
assert.match((await ev('100 degF to degC')).result, /^37\.7777777777777777777777777777777777777777777777777777777777777[78] degC$/);
ok('exact integers and fractions, 64 significant digits elsewhere, units: each as Python decimal gives it');
// Numerical methods against closed forms
const I = await calc('integrate', 'sin(x)', 'x', 0, Math.PI);
assert.ok(Math.abs(Number(I.value.result) - 2) < 1e-12, I.value.result); assert.equal(I.value.method, 'adaptive Simpson');
const G = await calc('integrate', 'exp(-x^2)', 'x', -8, 8);
assert.ok(Math.abs(Number(G.value.result) - Math.sqrt(Math.PI)) < 1e-12);
const O = await calc('ode', '-y', 1, 0, 1, 1000);
assert.ok(Math.abs(Number(O.value.result) - Math.exp(-1)) < 1e-12, 'dy/dt = -y: e^-1');
const H = await calc('ode', '[y[2], -y[1]]', [0, 1], 0, Math.PI / 2, 2000);
assert.ok(Math.abs(Number(H.value.result[0]) - 1) < 1e-10, `harmonic oscillator: sin(pi/2) = 1, got ${H.value.result[0]}`);
const M = await calc('minimize', '(x - 2)^2 + 1', 'x', -10, 10);
assert.ok(Math.abs(Number(M.value.result.x) - 2) < 1e-6 && Number(M.value.result.value) === 1);
ok('integration (sin on [0, pi] = 2; the Gaussian = sqrt(pi)), RK4 (e^-1; an oscillator), minimisation, to their stated precision');
// Statistics and linear algebra
const S = (await calc('stats', [2, 4, 4, 4, 5, 5, 7, 9])).value.result;
assert.equal(S.mean, '5'); assert.equal(S.median, '4.5');
assert.ok(Math.abs(Number(S.sampleStd) - 2.138089935299395) < 1e-15, 'Python statistics.stdev');
assert.deepEqual((await calc('solve', [[2, 1], [1, 3]], [3, 5])).value.result, ['0.8', '1.4']);
const D = await calc('derivative', 'x^3 + 2*x', 'x');
assert.equal(D.value.result, '3 * x ^ 2 + 2');
ok('statistics (sample standard deviation as Python gives it), a linear system, a symbolic derivative');
// Safety and limits
const inner = await calc('evaluate', 'evaluate("1+1")');
assert.ok(!inner.ok && /not available/.test(inner.error), 'evaluate inside an expression is off');
const imp = await calc('evaluate', 'import({ a: 1 })');
assert.ok(!imp.ok);
const t0 = Date.now(); const huge = await calc('evaluate', '10^10^10');
assert.ok(!huge.ok && Date.now() - t0 < 4000, `a calculation too large is stopped: ${huge.error}`);
assert.equal((await ev('2 + 2')).result, '4', 'and the engine works after it');
ok('no evaluate or import inside expressions; a too-large calculation stopped within the time limit, the next one fine');
// What the user typed
const q = (t) => calcAsked(t);
assert.deepEqual(q('what is 2^64?'), { op: 'evaluate', args: ['2^64'], expr: '2^64' });
assert.equal(q('calculate 15% of 240').args[0], '(15/100)*240');
assert.equal(q('convert 5 miles to km').args[0], '5 miles to km');
assert.equal(q('derivative of x^3 + 2x').op, 'derivative');
assert.equal(q('12 * 7').args[0], '12 * 7');
for (const t of ['what is the 2nd world war', 'what is 5G', 'calculate my taxes for 2024', 'what is Apollo 11', 'convert this file to PDF']) assert.equal(q(t), null, t);
const fast = await calc('evaluate', '12*7'); assert.ok(fast.ms < 100, `simple: ${fast.ms} ms`);
assert.match(describeResult(await calc('evaluate', '1/3 + 1/6'), '1/3 + 1/6'), /^1\/3 \+ 1\/6 = 1\/2 \(= 0\.5\) \(exact;/);
ok('calculations in the user\'s words (not ordinary questions with numbers in them); a simple one in well under 100 ms');
stopCalc();
console.log('calculation tests: passed');
