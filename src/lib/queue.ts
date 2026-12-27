/**
 * Created by Majid Yaghouti on 4/4/2019.
 */
class Queue<T> {
  list: T[];

  constructor(items?: T[]) {
    this.list = items || [];
  }

  push(item: T): void {
    this.list.push(item);
  }

  pop(): T | undefined {
    return this.list.shift();
  }
}

export = Queue;
