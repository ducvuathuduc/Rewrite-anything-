export function ordinal(number: number | bigint): string {
    let value: bigint;

    if (typeof number === "bigint") {
        value = number;
    } else if (typeof number === "number") {
        if (!Number.isFinite(number)) {
            const error = new Error(
                number === Infinity
                    ? "cannot convert float infinity to integer"
                    : number === -Infinity
                      ? "cannot convert float infinity to integer"
                      : "cannot convert float NaN to integer"
            );
            error.name = number > 0 || number === Infinity ? "OverflowError" : "ValueError";
            throw error;
        }
        value = BigInt(Math.trunc(number));
    } else if (typeof number === "string") {
        const text = number.trim();
        if (!/^[+-]?\d+$/.test(text)) {
            const error = new Error(
                `invalid literal for int() with base 10: ${JSON.stringify(number)}`
            );
            error.name = "ValueError";
            throw error;
        }
        value = BigInt(text);
    } else {
        const error = new TypeError(
            `int() argument must be a string, a bytes-like object or a real number, not '${typeof number}'`
        );
        throw error;
    }

    if (value < 0n) {
        value = -value;
    }

    const mod100 = value % 100n;
    if (mod100 === 11n || mod100 === 12n || mod100 === 13n) {
        return "th";
    }

    switch (value % 10n) {
        case 1n:
            return "st";
        case 2n:
            return "nd";
        case 3n:
            return "rd";
        default:
            return "th";
    }
}
