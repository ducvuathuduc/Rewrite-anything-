// Twinport Node harness preamble: the Pinned_Environment for one Case (Requirement 6.3).
//
// The runner imports this module before it imports the Unit, then calls
// applyPinned(env) at the start of every Case. After that call, inside the Unit:
//   - Date.now(), new Date() and Date() return the pinned instant;
//   - performance.now() returns 0 and performance.timeOrigin the pinned instant;
//   - local-time conversion uses the pinned IANA zone (process.env.TZ);
//   - Intl constructors and toLocale*/localeCompare calls made without a locale
//     argument use the pinned BCP 47 locale, and the zone name at the end of
//     Date#toString/#toTimeString is written in that locale, not the host's;
//   - Math.random() replays a mulberry32 sequence that starts from the pinned seed.
// Calling applyPinned again resets every value, the random sequence included, so a
// Case's Observation does not depend on the Cases that ran before it.
//
// applyPinned throws a RangeError naming the field when a value is invalid or
// cannot be applied here (Requirement 6.8). Diagnostics never go to stdout.

/** Requirement 6.2 defaults, used for any field the caller leaves undefined. */
export const PINNED_DEFAULTS = Object.freeze({
  instant: "2026-01-15T12:00:00.000Z",
  zone: "UTC",
  locale: "en-US",
  seed: 1,
});

const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_INSTANT_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const MAX_SEED = 4_294_967_295;

// Originals, captured once at import time before anything is replaced.
const RealDate = globalThis.Date;
const realIntl = {};
const INTL_CTORS = [
  "DateTimeFormat",
  "NumberFormat",
  "Collator",
  "PluralRules",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
  "Segmenter",
];
for (const name of INTL_CTORS) {
  if (typeof Intl[name] === "function") realIntl[name] = Intl[name];
}

/** Locale-sensitive prototype methods whose locale is their first argument. */
const LOCALE_METHODS = [
  [RealDate.prototype, "toLocaleString"],
  [RealDate.prototype, "toLocaleDateString"],
  [RealDate.prototype, "toLocaleTimeString"],
  [Number.prototype, "toLocaleString"],
  [BigInt.prototype, "toLocaleString"],
  [String.prototype, "toLocaleUpperCase"],
  [String.prototype, "toLocaleLowerCase"],
];
const realLocaleMethods = LOCALE_METHODS.map(([proto, name]) => proto[name]);
const realLocaleCompare = String.prototype.localeCompare;
// Date#toString and #toTimeString end in a zone name ("(Indochina Time)") that V8
// takes from the host's ICU default locale, not from any argument.
const ZONE_NAME_METHODS = ["toString", "toTimeString"];
const realZoneNameMethods = ZONE_NAME_METHODS.map((name) => RealDate.prototype[name]);
const TRAILING_ZONE_NAME_RE = / \([^()]*\)$/;

const state = {
  ms: Date.parse(PINNED_DEFAULTS.instant),
  locale: PINNED_DEFAULTS.locale,
  random: mulberry32(PINNED_DEFAULTS.seed),
};
let installed = false;

/** mulberry32: a small 32-bit seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function fail(field, value, why) {
  return new RangeError(`Pinned_Environment ${field} ${JSON.stringify(value)} rejected: ${why}`);
}

function parseInstant(instant) {
  if (typeof instant !== "string" || !INSTANT_RE.test(instant)) {
    throw fail("instant", instant, "expected ISO 8601 UTC with milliseconds, e.g. 2026-01-15T12:00:00.000Z");
  }
  const ms = RealDate.parse(instant);
  // Date.parse accepts out-of-range days such as 02-30; the round trip catches them.
  if (!Number.isFinite(ms) || new RealDate(ms).toISOString() !== instant) {
    throw fail("instant", instant, "not a real calendar instant");
  }
  if (ms < 0 || ms > MAX_INSTANT_MS) {
    throw fail("instant", instant, "outside 1970-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z");
  }
  return ms;
}

function checkZone(zone) {
  if (typeof zone !== "string" || zone.length === 0) throw fail("zone", zone, "expected an IANA zone name");
  try {
    new realIntl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    throw fail("zone", zone, "unknown IANA zone in this Node build");
  }
  return zone;
}

function checkLocale(locale) {
  let canonical;
  try {
    [canonical] = Intl.getCanonicalLocales(locale);
  } catch {
    throw fail("locale", locale, "not a well-formed BCP 47 tag");
  }
  if (typeof locale !== "string" || !canonical) throw fail("locale", locale, "expected one BCP 47 tag");
  if (realIntl.DateTimeFormat.supportedLocalesOf([canonical], { localeMatcher: "lookup" }).length === 0) {
    throw fail("locale", locale, "not supported by this Node build's ICU data");
  }
  return canonical;
}

function checkSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
    throw fail("seed", seed, "expected an integer from 0 to 4294967295");
  }
  return seed;
}

function setMethod(target, name, fn) {
  Object.defineProperty(target, name, { value: fn, writable: true, configurable: true, enumerable: false });
}

function install() {
  // Date: the no-argument forms read the pinned instant; every other form is unchanged.
  function PinnedDate(...args) {
    if (new.target === undefined) return new RealDate(state.ms).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [state.ms] : args, new.target);
  }
  Object.setPrototypeOf(PinnedDate, RealDate); // static parse, UTC
  Object.defineProperty(PinnedDate, "prototype", { value: RealDate.prototype, writable: false });
  Object.defineProperty(PinnedDate, "name", { value: "Date" });
  Object.defineProperty(PinnedDate, "length", { value: 7 });
  setMethod(PinnedDate, "now", function now() {
    return state.ms;
  });
  // `new someDate.constructor()` must not reach the real clock either.
  setMethod(RealDate.prototype, "constructor", PinnedDate);
  setMethod(globalThis, "Date", PinnedDate);

  // performance: a frozen monotonic clock whose origin is the pinned instant.
  const perf = globalThis.performance;
  if (perf) {
    setMethod(perf, "now", function now() {
      return 0;
    });
    Object.defineProperty(perf, "timeOrigin", { get: () => state.ms, configurable: true, enumerable: true });
  }

  // Intl: an omitted (undefined) locale argument becomes the pinned locale.
  for (const [name, Real] of Object.entries(realIntl)) {
    const Pinned = function (locales, ...rest) {
      const effective = locales === undefined ? state.locale : locales;
      return new.target === undefined
        ? Real.call(this, effective, ...rest)
        : Reflect.construct(Real, [effective, ...rest], new.target);
    };
    Object.setPrototypeOf(Pinned, Real); // supportedLocalesOf
    Object.defineProperty(Pinned, "prototype", { value: Real.prototype, writable: false });
    Object.defineProperty(Pinned, "name", { value: name });
    Object.defineProperty(Pinned, "length", { value: Real.length });
    setMethod(Intl, name, Pinned);
  }
  LOCALE_METHODS.forEach(([proto, name], i) => {
    const real = realLocaleMethods[i];
    setMethod(proto, name, {
      [name](locales, ...rest) {
        return real.call(this, locales === undefined ? state.locale : locales, ...rest);
      },
    }[name]);
  });
  setMethod(String.prototype, "localeCompare", function localeCompare(that, locales, ...rest) {
    return realLocaleCompare.call(this, that, locales === undefined ? state.locale : locales, ...rest);
  });
  // Rewrite that trailing zone name in the pinned locale so the host locale cannot leak.
  ZONE_NAME_METHODS.forEach((name, i) => {
    const real = realZoneNameMethods[i];
    setMethod(RealDate.prototype, name, {
      [name]() {
        const text = real.call(this);
        if (!TRAILING_ZONE_NAME_RE.test(text)) return text; // "Invalid Date"
        const part = new realIntl.DateTimeFormat(state.locale, { timeZoneName: "long" })
          .formatToParts(this)
          .find((p) => p.type === "timeZoneName");
        return part ? text.replace(TRAILING_ZONE_NAME_RE, ` (${part.value})`) : text;
      },
    }[name]);
  });

  // Math.random: the pinned PRNG; state.random is swapped on every applyPinned.
  setMethod(Math, "random", function random() {
    return state.random();
  });

  installed = true;
}

/**
 * Apply the Pinned_Environment for one Case. Call it at the start of every Case.
 * @param {{instant?: string, zone?: string, locale?: string, seed?: number}} [env]
 * @returns {{instant: string, zone: string, locale: string, seed: number}} the values applied
 */
export function applyPinned(env = {}) {
  const pick = (field) => (env[field] === undefined ? PINNED_DEFAULTS[field] : env[field]);
  // Validate everything before changing anything, so a rejected env leaves no partial state.
  const instant = pick("instant");
  const ms = parseInstant(instant);
  const zone = checkZone(pick("zone"));
  const locale = checkLocale(pick("locale"));
  const seed = checkSeed(pick("seed"));

  if (!installed) install();
  // Node resets its time zone cache (Date and Intl) when TZ is assigned at runtime.
  process.env.TZ = zone;
  state.ms = ms;
  state.locale = locale;
  state.random = mulberry32(seed);
  return { instant, zone, locale, seed };
}
