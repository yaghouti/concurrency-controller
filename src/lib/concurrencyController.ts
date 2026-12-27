/**
 * Created by Majid Yaghouti on 4/4/2019.
 */
import Queue = require('./queue');

type AnyFunction = (...args: any[]) => unknown;

type FunctionResult = { error: boolean; result: unknown };

type FinishHandler = (functionsResult: FunctionResult[]) => void;

type AddCallback<R> = (error: unknown, result?: R) => void;

type LastOf<T extends unknown[]> = T extends [...unknown[], infer Last] ? Last : T[number];

type PromiseFormArgs<A extends unknown[], Passed extends A> =
  Extract<LastOf<Passed>, Function> extends never ? A : Passed & never[];

type WaitingFunction = {
  func: AnyFunction;
  args: unknown[];
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
};

class ConcurrencyController {
  private functionsList: Queue<WaitingFunction>;
  private runIndex: number;
  private runningFunctionsNo: number;
  private allFunctionsResult: FunctionResult[];
  private concurrencyLimit: number;
  private finishHandlers: FinishHandler[];

  constructor(concurrencyLimit: number) {
    validateConcurrencyLimit(concurrencyLimit);
    this.functionsList = new Queue();
    this.runIndex = 0;
    this.runningFunctionsNo = 0;
    this.allFunctionsResult = [];
    this.concurrencyLimit = concurrencyLimit;
    this.finishHandlers = [];
  }

  finish(cb?: undefined): Promise<FunctionResult[]>;
  finish(cb: FinishHandler): void;
  finish(cb?: FinishHandler): Promise<FunctionResult[]> | void {
    if (cb === undefined) {
      return new Promise((resolve) => this.addFinishHandler(resolve));
    }
    if (typeof cb !== 'function') {
      throw new Error('Invalid callback! `cb` must be either `undefined` or a function.');
    }
    this.addFinishHandler(cb);
  }

  setConcurrencyLimit(concurrencyLimit: number): void {
    validateConcurrencyLimit(concurrencyLimit);

    setImmediate(() => {
      const startable = Math.min(
        concurrencyLimit - this.concurrencyLimit,
        this.functionsList.list.length
      );
      this.concurrencyLimit = concurrencyLimit;
      for (let i = 0; i < startable; i++) {
        this.scheduleNextFunction();
      }
    });
  }

  add<A extends unknown[], R>(
    func: (...args: A) => R,
    ...args: [...A, AddCallback<Awaited<R>>]
  ): void;
  add<A extends unknown[], R, Passed extends A>(
    func: (...args: A) => R,
    ...args: PromiseFormArgs<A, Passed>
  ): Promise<Awaited<R>>;
  add(func: AnyFunction, ...args: unknown[]): Promise<unknown> | void {
    if (typeof func !== 'function') {
      throw new Error('Invalid function! `func` must be a function.');
    }

    const cb = args[args.length - 1];
    if (typeof cb === 'function') {
      this.enqueue({
        func,
        args: args.slice(0, -1),
        resolve: (result) => cb(null, result),
        reject: (error) => cb(error)
      });
      return;
    }

    return new Promise((resolve, reject) => {
      this.enqueue({ func, args, resolve, reject });
    });
  }

  private enqueue(waitingFunction: WaitingFunction): void {
    this.functionsList.push(waitingFunction);
    this.scheduleNextFunction();
  }

  private scheduleNextFunction(): void {
    setImmediate(() => {
      if (this.runningFunctionsNo < this.concurrencyLimit) {
        this.runNextFunction();
      }
      this.settleFinishIfIdle();
    });
  }

  private runNextFunction(): void {
    const next = this.functionsList.pop();
    if (!next) {
      return;
    }

    const { func, args, resolve, reject } = next;
    const index = this.runIndex++;
    this.runningFunctionsNo++;

    const functionDone = (functionResult: FunctionResult) => {
      this.runningFunctionsNo--;
      this.allFunctionsResult[index] = functionResult;
      this.scheduleNextFunction();
    };

    new Promise((settle) => settle(func(...args))).then(
      (result) => {
        functionDone({ error: false, result });
        resolve(result);
      },
      (error) => {
        functionDone({ error: true, result: error });
        reject(error);
      }
    );
  }

  private addFinishHandler(handler: FinishHandler): void {
    this.finishHandlers.push(handler);
    setImmediate(() => this.settleFinishIfIdle());
  }

  private settleFinishIfIdle(): void {
    if (
      this.runningFunctionsNo > 0 ||
      this.functionsList.list.length > 0 ||
      this.finishHandlers.length === 0
    ) {
      return;
    }

    const functionsResult = this.allFunctionsResult;
    const handlers = this.finishHandlers;
    this.allFunctionsResult = [];
    this.runIndex = 0;
    this.finishHandlers = [];

    for (const handler of handlers) {
      try {
        handler(functionsResult);
      } catch (error) {
        setImmediate(() => {
          throw error;
        });
      }
    }
  }
}

function validateConcurrencyLimit(concurrencyLimit: number): void {
  if (
    typeof concurrencyLimit !== 'number' ||
    concurrencyLimit < 1 ||
    Math.floor(concurrencyLimit) !== concurrencyLimit
  ) {
    throw new Error('Invalid concurrencyLimit! It must be integer and greater than zero.');
  }
}

export = ConcurrencyController;
