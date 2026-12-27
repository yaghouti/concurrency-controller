# Concurrency Controller
Invokes functions concurrently with a given degree of concurrency.

It puts given functions in a queue and keeps a specific number of them (concurrencyLimit) running simultaneously. By the time a function's execution gets done (resolves/rejects), another function from the queue is invoked.


Node.js 20 or later is required. TypeScript types are included.

**To install:**
> npm install concurrency-controller

# Usage
## JavaScript
```javascript
const ConcurrencyController = require('concurrency-controller');

const controller = new ConcurrencyController(2);

function double(n) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (n > 3) {
        reject(new Error('too big'));
      } else {
        resolve(n * 2);
      }
    }, n * 50);
  });
}

// Put functions and their arguments into the queue and get each result by promise
for (const n of [1, 2, 3]) {
  controller.add(double, n).then((result) => console.log('Promise:', result));
}

// Or by callback
controller.add(double, 4, (error, result) => {
  console.log('Callback:', error ? error.message : result);
});

// You can change the concurrency limit during execution
controller.setConcurrencyLimit(3);

// Get all results when all functions are done
controller.finish().then((results) => {
  for (const { error, result } of results) {
    console.log('Error:', error, '- Result:', String(result));
  }
});
```

It prints:
```
Promise: 2
Promise: 4
Promise: 6
Callback: too big
Error: false - Result: 2
Error: false - Result: 4
Error: false - Result: 6
Error: true - Result: Error: too big
```

ES modules can use `import ConcurrencyController from 'concurrency-controller'`.

## TypeScript
```typescript
import ConcurrencyController from 'concurrency-controller';

const controller = new ConcurrencyController(2);

async function repeat(text: string, times: number): Promise<string> {
  return text.repeat(times);
}

// The arguments are checked, and the result has the type of the function's result
const repeated: Promise<string> = controller.add(repeat, 'ab', 2);
repeated.then((text) => console.log(text.toUpperCase()));

controller.add(repeat, 'cd', 3, (error, text) => {
  console.log(error ?? text?.toUpperCase());
});

controller.finish((results) => {
  for (const { error, result } of results) {
    console.log(error, result);
  }
});
```

# API
## `new ConcurrencyController(limit)`
`limit` is an integer greater than zero, or `Infinity`.

## `add(func, ...args)`
Puts `func` in the queue and returns a promise of its result. Functions start in the order added, never inside `add` itself.

If the last argument is a function, it is always taken as the callback: `add` then returns `undefined` and calls it with `(error)` or `(null, result)`. To pass a function as the last argument of `func`, wrap the call: `add(() => func(otherFunction))`.

If the callback throws, its error surfaces as an unhandled rejection.

## `finish(callback?)`
Gives a list with one `{ error, result }` entry per function, in the order they started. `error` is `true` if the function failed, and `result` is then its error. Without a callback, `finish` returns a promise.

- It settles once, when no function runs or waits. It also waits for functions added in the same synchronous code after `finish`, and for those added in the `then`, `finally` or callback of the last function. If there is nothing to wait for, it settles right away.
- The results are cleared when it settles: the next `finish` gives only the results since then. All `finish` calls that wait at the same time get the same list.
- If its callback throws, the error surfaces as an uncaught exception.

## `setConcurrencyLimit(limit)`
Changes the limit. Functions that already run are not stopped when it is lowered.

## Memory
The queue and the results have no size limit. The results stay in memory until `finish` settles or the controller is released.

# Changes in 1.0.0
The package is now written in TypeScript. These are the differences from 0.0.2:

- Node.js 20 or later is required, instead of 4.3.2.
- `finish` settles with the results not handed out yet, or `[]`, when nothing runs or waits. It used to stay pending. If you call `finish` first and add functions only later, not in the same synchronous code, you now get `[]`.
- `finish` clears the results when it settles. Each list used to contain all results since the controller was created, and a list already handed out kept growing.
- Every `finish` call settles, and only once. Only the last call used to settle, or only the callback if there was one, and a callback was called again after each later batch. Call `finish` again for each batch.
- A `finish` callback that throws does not stop the other `finish` calls.
- An `add` callback that throws is called only once. It used to be called again with its own error. The error is now an unhandled rejection, which ends the process unless you handle it.
- After an `add` callback throws, the entry in `finish` keeps the outcome of the function, and the limit still holds. The entry used to contain the error of the callback, more functions than the limit could run, and `finish` could settle too early or never.
- `setConcurrencyLimit` works with `Infinity` and very large numbers. It used to run out of memory.
- The package no longer contains `test/test.js`.

# Development
`npm install` compiles the package, and `npm test` compiles and tests it.

After `npm test`, this runs the tests of the behaviour kept from 0.0.2 against 0.0.2 itself:
```
npm install --prefix build/0.0.2 concurrency-controller@0.0.2
MODULE_UNDER_TEST=build/0.0.2/node_modules/concurrency-controller node --test build/kept.test.js
```
The tests in `build/corrected.test.js` fail there.

# License
MIT License

Copyright (c) 2019 Majid Yaghouti

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.