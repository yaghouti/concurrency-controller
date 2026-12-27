import assert = require('node:assert/strict');
import { test } from 'node:test';
import { Controller, deferred, idle, runInChild, settled } from './helpers';

type Entries = { error: boolean; result: unknown }[];

const success = (result: unknown) => ({ error: false, result });

test('finish with nothing added gives an empty list', async () => {
  assert.deepEqual(await settled(new Controller(1).finish()), []);
  assert.deepEqual(
    await settled(new Promise<Entries>((resolve) => new Controller(1).finish(resolve))),
    []
  );
});

test('finish after all functions are done gives their results', async () => {
  const controller = new Controller(1);
  await controller.add(() => 1);
  await controller.add(() => 2);
  await idle();
  assert.deepEqual(await settled(controller.finish()), [success(1), success(2)]);
});

test('a second batch gives only its own entries in start order', async () => {
  const controller = new Controller(2);
  controller.add(() => 1);
  controller.add(() => 2);
  await settled(controller.finish());
  const slow = deferred<number>();
  controller.add(() => slow.promise);
  controller.add(() => slow.resolve(3));
  assert.deepEqual(await settled(controller.finish()), [success(3), success(undefined)]);
});

test('a further finish without new functions gives an empty list', async () => {
  const controller = new Controller(1);
  controller.add(() => 1);
  assert.deepEqual(await settled(controller.finish()), [success(1)]);
  assert.deepEqual(await settled(controller.finish()), []);
});

test('finish calls that settle together get the same entries', async () => {
  const controller = new Controller(1);
  controller.add(() => 1);
  const promises = [controller.finish(), controller.finish()];
  const callback = new Promise<Entries>((resolve) => controller.finish(resolve));
  for (const entries of await settled(Promise.all([...promises, callback]))) {
    assert.deepEqual(entries, [success(1)]);
  }
});

test('a list already handed out does not change later', async () => {
  const controller = new Controller(1);
  controller.add(() => 1);
  const entries = await settled(controller.finish());
  await controller.add(() => 2);
  await idle();
  assert.deepEqual(entries, [success(1)]);
});

test('every finish call settles once, when no function runs or waits', async () => {
  const controller = new Controller(1);
  const gates = [deferred(), deferred()];
  const settledCalls: string[] = [];
  gates.forEach((gate) => controller.add(() => gate.promise));
  controller.finish(() => settledCalls.push('callback 1'));
  controller.finish(() => settledCalls.push('callback 2'));
  controller.finish().then(() => settledCalls.push('promise 1'));
  controller.finish().then(() => settledCalls.push('promise 2'));
  gates[0].resolve();
  await idle();
  assert.deepEqual(settledCalls, []);
  gates[1].resolve();
  await idle();
  controller.add(() => 'next batch');
  await idle();
  assert.deepEqual(settledCalls.sort(), ['callback 1', 'callback 2', 'promise 1', 'promise 2']);
});

test('finish waits for functions added after it in the same synchronous code', async () => {
  const controller = new Controller(1);
  const calls = [controller.finish(), controller.finish()];
  controller.add(() => 1);
  controller.add(() => 2);
  for (const entries of await settled(Promise.all(calls))) {
    assert.deepEqual(entries, [success(1), success(2)]);
  }
});

test('functions added in a finish callback belong to the next batch', async () => {
  const controller = new Controller(1);
  controller.add(() => 1);
  const next = new Promise<Entries>((resolve) => {
    controller.finish(() => {
      controller.add(() => 2);
      controller.finish(resolve);
    });
  });
  assert.deepEqual(await settled(next), [success(2)]);
});

test('a finish callback that throws does not stop the others and its error surfaces', async () => {
  const log = await runInChild(`
    const log = [];
    process.on('uncaughtException', (error) => log.push('uncaught ' + error.message));
    process.on('exit', () => console.log(JSON.stringify(log.sort())));
    const controller = new Controller(1);
    controller.add(() => 1);
    controller.finish(() => { throw new Error('boom'); });
    controller.finish((entries) => log.push('callback ' + entries.length));
    controller.finish().then((entries) => log.push('promise ' + entries.length));
  `);
  assert.deepEqual(log, ['callback 1', 'promise 1', 'uncaught boom']);
});

test('an add callback that throws is called once and its error is an unhandled rejection', async () => {
  const log = await runInChild(`
    const log = [];
    process.on('unhandledRejection', (error) => log.push('unhandled ' + error.message));
    process.on('exit', () => console.log(JSON.stringify(log)));
    new Controller(1).add(() => 1, (error, result) => {
      log.push([error, result]);
      throw new Error('boom');
    });
  `);
  assert.deepEqual(log, [[null, 1], 'unhandled boom']);
});

test('an add callback that throws leaves the entry of its function unchanged', async () => {
  const entries = await runInChild(`
    process.on('unhandledRejection', () => {});
    const controller = new Controller(2);
    controller.add(() => 1, () => { throw new Error('boom'); });
    controller.add(() => new Promise((resolve) => setTimeout(resolve, 20, 2)));
    let printed = false;
    controller.finish((entries) => {
      if (!printed) console.log(JSON.stringify(entries));
      printed = true;
    });
  `);
  assert.deepEqual(entries, [success(1), success(2)]);
});

test('the limit still holds after an add callback that throws', async () => {
  const most = await runInChild(`
    process.on('unhandledRejection', () => {});
    process.on('exit', () => console.log(most));
    const controller = new Controller(1);
    let running = 0;
    let most = 0;
    const work = () => new Promise((resolve) => {
      most = Math.max(most, ++running);
      setTimeout(() => { running--; resolve(); }, 5);
    });
    controller.add(() => 1, () => { throw new Error('boom'); });
    setTimeout(() => { for (let i = 0; i < 4; i++) controller.add(work); }, 5);
  `);
  assert.equal(most, 1);
});

for (const limit of ['Infinity', '1e9']) {
  test(`setConcurrencyLimit(${limit}) lifts the limit without running out of memory`, async () => {
    const started = await runInChild(
      `
      process.on('exit', () => console.log(started));
      const controller = new Controller(1);
      let started = 0;
      for (let i = 0; i < 50; i++) controller.add(() => { started++; return new Promise(() => {}); });
      controller.setConcurrencyLimit(${limit});
    `,
      ['--max-old-space-size=64']
    );
    assert.equal(started, 50);
  });
}
