export function ordinal(number: number | bigint): string {
    let value: bigint;
    if (typeof number === "bigint") {
        value = number;
    } else if (typeof number === "number") {
        if (Number.isNaN(number)) {
            const error = new Error("cannot convert NaN to integer");
            error.name = "ValueError";
            throw error;
        }
        if (!Number.isFinite(number)) {
            const error = new Error("cannot convert infinity to integer");
            error.name = "OverflowError";
            throw error;
        }
        value = BigInt(Math.trunc(number));
    } else {
        throw new TypeError("number must be an integer");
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
