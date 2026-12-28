import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type ConcurrencyController = require('..');

const modulePath = process.env.MODULE_UNDER_TEST
  ? resolve(process.env.MODULE_UNDER_TEST)
  : resolve(__dirname, '..');

export const Controller: typeof ConcurrencyController = require(modulePath);

export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function idle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export function settled<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('still pending after 500 ms')), 500);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function runInChild(script: string, nodeOptions: string[] = []): Promise<unknown> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [...nodeOptions, '-e', `const Controller = require(process.argv[1]);${script}`, modulePath],
    { timeout: 20000, env: { ...process.env, FORCE_COLOR: '0' } }
  );
  return JSON.parse(stdout);
}
