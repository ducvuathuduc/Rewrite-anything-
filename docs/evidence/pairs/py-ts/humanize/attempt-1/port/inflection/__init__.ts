export function humanize(word: string): string {
  word = word.replace(/_id$/, "");
  word = word.replace(/_/g, " ");
  word = word.replace(/[a-z\d]*/gi, (match) => match.toLowerCase());
  word = word.replace(/^[\p{L}\p{N}_]/u, (match) => match.toUpperCase());
  return word;
}
