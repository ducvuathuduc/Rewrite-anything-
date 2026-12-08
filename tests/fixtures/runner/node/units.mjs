// Fixture Units for tests/harness/runner.test.ts (task 4.4).
console.log("import-time output goes to stderr");

export function add(a, b) {
  return a + b;
}

export function fail(message) {
  throw new RangeError(message);
}

export function shout(s) {
  console.log(`hi ${s}`);
  process.stdout.write("raw\n");
  return s.toUpperCase();
}

export function push(xs) {
  xs.push(4);
  return xs.length;
}

export function stamp() {
  return [Date.now(), Math.random()];
}

export function echo(x) {
  return x;
}

export async function later(x) {
  await new Promise((r) => setTimeout(r, 20));
  console.log("after await");
  return x * 2;
}

export async function rejectLater(message) {
  await new Promise((r) => setTimeout(r, 5));
  throw new TypeError(message);
}

export function never() {
  return new Promise(() => {});
}

export const Box = {
  scale: 3,
  times(x) {
    return x * this.scale;
  },
};
