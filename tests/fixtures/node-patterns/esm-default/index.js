export default function twice(n) {
  return typeof n === 'bigint' ? n * 2n : n * 2;
}
