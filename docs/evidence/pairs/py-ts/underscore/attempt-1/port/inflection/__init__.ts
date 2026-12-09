export function underscore(word: string): string {
    if (typeof word !== "string") {
        throw new TypeError("expected string");
    }
    word = word.replace(/([A-Z])(?=[A-Z][a-z])/g, "$1_");
    word = word.replace(/([a-z\d])([A-Z])/g, "$1_$2");
    word = word.replace(/-/g, "_");
    return word.toLowerCase();
}
