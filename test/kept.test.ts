import assert = require('node:assert/strict');
import { test } from 'node:test';
import { Controller, deferred, idle, settled } from './helpers';

const invalidLimit = {
  message: 'Invalid concurrencyLimit! It must be integer and greater than zero.'
};
const invalidFunction = { message: 'Invalid function! `func` must be a function.' };
const invalidCallback = {
  message: 'Invalid callback! `cb` must be either `undefined` or a function.'
};

test('the promise form resolves with the result of the function', async () => {
  const controller = new Controller(2);
  assert.equal(await controller.add((a: number, b: string) => a + b.length, 1, 'xy'), 3);
  assert.equal(await controller.add(async (a: string) => a + '!', 'x'), 'x!');
});

test('the promise form rejects with the error of the function', async () => {
  const controller = new Controller(2);
  const rejected = new Error('rejected');
  const thrown = new Error('thrown');
  await assert.rejects(
    controller.add(() => Promise.reject(rejected)),
    (error) => error === rejected
  );
  await assert.rejects(
    controller.add(() => {
      throw thrown;
    }),
    (error) => error === thrown
  );
});

test('the callback form returns undefined and passes the result', async () => {
  const controller = new Controller(2);
  const calls: unknown[][] = [];
  const returned = controller.add(
    (a: number, b: number) => a + b,
    1,
    2,
    (...args) => calls.push(args)
  );
  controller.add(async () => 'later', (...args) => calls.push(args));
  assert.equal(returned, undefined);
  await idle();
  assert.deepEqual(calls, [
    [null, 3],
    [null, 'later']
  ]);
});

test('the callback form passes the error of the function', async () => {
  const controller = new Controller(2);
  const calls: unknown[][] = [];
  controller.add(() => Promise.reject('rejected'), (...args) => calls.push(args));
  controller.add(
    () => {
      throw 'thrown';
    },
    (...args) => calls.push(args)
  );
  await idle();
  assert.deepEqual(calls, [['rejected'], ['thrown']]);
});

test('invalid input is refused with the same messages', () => {
  const controller = new Controller(1);
  for (const limit of [0, -1, 1.5, NaN, '2', undefined, null]) {
    assert.throws(() => new Controller(limit as number), invalidLimit);
    assert.throws(() => controller.setConcurrencyLimit(limit as number), invalidLimit);
  }
  assert.throws(() => controller.add('func' as never), invalidFunction);
  assert.throws(() => controller.finish('cb' as never), invalidCallback);
  assert.throws(() => controller.finish(null as never), invalidCallback);
});

test('functions start in the order added and never inside add', async () => {
  const controller = new Controller(3);
  const started: number[] = [];
  for (let i = 0; i < 5; i++) {
    controller.add((n: number) => started.push(n), i);
    assert.deepEqual(started, []);
  }
  await idle();
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
});

test('no more functions than the limit run at once', async () => {
  const controller = new Controller(2);
  const gates = Array.from({ length: 5 }, () => deferred());
  const started: number[] = [];
  gates.forEach((gate, i) => {
    controller.add(() => {
      started.push(i);
      return gate.promise;
    });
  });
  await idle();
  assert.deepEqual(started, [0, 1]);
  gates[1].resolve();
  await idle();
  assert.deepEqual(started, [0, 1, 2]);
  gates[0].resolve();
  gates[2].resolve();
  await idle();
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
});

test('a raised limit starts waiting functions', async () => {
  const controller = new Controller(1);
  const gate = deferred();
  let running = 0;
  for (let i = 0; i < 5; i++) {
    controller.add(() => {
      running++;
      return gate.promise;
    });
  }
  await idle();
  assert.equal(running, 1);
  controller.setConcurrencyLimit(3);
  await idle();
  assert.equal(running, 3);
});

for (const [from, to] of [
  [1, 3],
  [3, 1]
]) {
  test(`a limit changed from ${from} to ${to} while idle holds for later functions`, async () => {
    const controller = new Controller(from);
    let running = 0;
    controller.setConcurrencyLimit(to);
    await idle();
    for (let i = 0; i < 5; i++) {
      controller.add(() => {
        running++;
        return new Promise(() => {});
      });
    }
    await idle();
    assert.equal(running, to);
  });
}

test('a lowered limit applies once running functions are done', async () => {
  const controller = new Controller(3);
  const gates = Array.from({ length: 6 }, () => deferred());
  const started: number[] = [];
  gates.forEach((gate, i) => {
    controller.add(() => {
      started.push(i);
      return gate.promise;
    });
  });
  await idle();
  controller.setConcurrencyLimit(1);
  gates[0].resolve();
  gates[1].resolve();
  await idle();
  assert.deepEqual(started, [0, 1, 2]);
  gates[2].resolve();
  await idle();
  assert.deepEqual(started, [0, 1, 2, 3]);
});

for (const form of ['promise', 'callback'] as const) {
  const finish = (controller: InstanceType<typeof Controller>) =>
    settled(
      form === 'promise'
        ? controller.finish()
        : new Promise<{ error: boolean; result: unknown }[]>((resolve) =>
            controller.finish(resolve)
          )
    );

  test(`the ${form} form of finish gives the entries in start order`, async () => {
    const controller = new Controller(3);
    const first = deferred<string>();
    controller.add(() => first.promise);
    controller.add(() => Promise.reject('failed')).catch(() => {});
    controller.add(() => first.resolve('first'));
    assert.deepEqual(await finish(controller), [
      { error: false, result: 'first' },
      { error: true, result: 'failed' },
      { error: false, result: undefined }
    ]);
  });

  test(`the ${form} form of finish waits for functions added in then`, async () => {
    const controller = new Controller(1);
    controller
      .add(() => 1)
      .then(() => controller.add(() => 2))
      .then(() => controller.add(() => 3));
    assert.deepEqual(
      (await finish(controller)).map((entry) => entry.result),
      [1, 2, 3]
    );
  });

  test(`the ${form} form of finish waits for functions added in finally`, async () => {
    const controller = new Controller(1);
    controller
      .add(() => Promise.reject(1))
      .then(() => {})
      .catch(() => {})
      .finally(() => controller.add(() => 2));
    assert.deepEqual(
      (await finish(controller)).map((entry) => entry.result),
      [1, 2]
    );
  });

  test(`the ${form} form of finish waits for functions added in a callback`, async () => {
    const controller = new Controller(1);
    controller.add(
      () => 1,
      () => {
        controller.add(
          () => 2,
          () => {
            controller.add(() => 3);
          }
        );
      }
    );
    assert.deepEqual(
      (await finish(controller)).map((entry) => entry.result),
      [1, 2, 3]
    );
  });
}
