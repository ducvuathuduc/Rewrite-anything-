export default function label(n, options) {
  options = { ...options };
  return options.plus && n > 0 ? '+' + n : String(n);
}
