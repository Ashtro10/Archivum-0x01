# CLU's calculation engine

Code: `sidecar/calc.mjs`. It uses mathjs 15.3 (Apache-2.0) plus numerical methods written here. Tests:
`test/calc.test.mjs`, against references computed independently with Python's `decimal`, `fractions` and `statistics`
modules, and against closed forms.

## The rule

The model doesn't do arithmetic the engine can do.

- **Plain calculations in chat** are answered by the engine with no model call. For example: "What is 2^64?",
  "Calculate 15% of 240", "Convert 5 miles to km", "Derivative of x^3 + 2x".
- **Everything else:** the model calls the `calculate` tool, whose description tells it to use the tool for any
  arithmetic.

## What each result says

| Kind | When | Precision |
| ---- | ---- | --------- |
| exact | Only integers, fractions and + − × ÷ ^ | Exact; fractions as a ratio and a decimal |
| approximation | Functions, decimals | 64 significant digits (BigNumber) |
| unit conversion | "… to …" | Exact unit definitions, rounded to 64 digits |
| exact (symbolic) | Derivatives | Symbolic |
| numerical | Integration (adaptive Simpson, with an error estimate), ODEs (RK4, with its step), minimisation (golden section) | Double precision |
| statistics | Mean, median, sample standard deviation and variance, sum | 64 digits |

Every result also states the formula it evaluated and how long it took. Where possible, it's checked against a
second, independent double-precision evaluation.

## Safety

- **The parser** runs no JavaScript. `import`, `createUnit`, `evaluate`, `parse` and `compile` are unavailable inside
  expressions.
- **Resources:** every calculation runs in a worker thread with a 3-second limit and a memory cap. A calculation too
  large for that is stopped, and the next one works.

## Measured (this container)

- A simple expression: 1 to 5 ms after the first.
- The first calculation: about 0.4 s, while the engine loads.
- Integration, ODE and minimisation in the tests: 0 to 12 ms.

## Not yet

- Large-dataset analysis, machine learning and simulations beyond ODEs.
- Probability distributions beyond what mathjs provides (combinations, permutations, factorials, gamma).
- Arbitrary-precision numerical integration (the numerical methods are double precision, and say so).
