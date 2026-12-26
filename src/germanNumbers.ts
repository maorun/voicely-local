/** Converts spoken German number words to digits. Pure and local; it never calls a model or service. */

const ones = new Map<string, number>(
  Object.entries({
    ein: 1,
    eins: 1,
    zwei: 2,
    zwo: 2,
    drei: 3,
    vier: 4,
    fünf: 5,
    sechs: 6,
    sieben: 7,
    acht: 8,
    neun: 9,
  }),
);

const teens = new Map<string, number>(
  Object.entries({
    zehn: 10,
    elf: 11,
    zwölf: 12,
    dreizehn: 13,
    vierzehn: 14,
    fünfzehn: 15,
    sechzehn: 16,
    siebzehn: 17,
    achtzehn: 18,
    neunzehn: 19,
  }),
);

const tens = new Map<string, number>(
  Object.entries({
    zwanzig: 20,
    dreißig: 30,
    dreissig: 30,
    vierzig: 40,
    fünfzig: 50,
    sechzig: 60,
    siebzig: 70,
    achtzig: 80,
    neunzig: 90,
  }),
);

/** Units, times and currencies that make a number from 1 to 12 stand as a digit. */
const unitWords = [
  "uhr",
  "euro",
  "cent",
  "dollar",
  "prozent",
  "grad",
  "kilometer",
  "meter",
  "zentimeter",
  "kilogramm",
  "kilo",
  "gramm",
  "liter",
  "minuten",
  "sekunden",
  "stunden",
  "tage",
  "tagen",
  "wochen",
  "monate",
  "monaten",
  "jahre",
  "jahren",
];

const word = "[\\p{L}]+";
const boundaryBefore = "(?<![\\p{L}\\p{N}_-])";
const boundaryAfter = "(?![\\p{L}\\p{N}_])";

/** Parses 1 to 99 from one lowercase word, or returns null. */
function parseBelow100(value: string): number | null {
  const direct = teens.get(value) ?? tens.get(value) ?? ones.get(value);
  if (direct !== undefined) return direct;
  const split = value.indexOf("und");
  if (split <= 0) return null;
  const unit = ones.get(value.slice(0, split));
  const ten = tens.get(value.slice(split + 3));
  // "einsund..." is no German number; "eins" appears only alone.
  if (unit === undefined || ten === undefined || value.startsWith("eins")) return null;
  return ten + unit;
}

/** Parses 1 to 999 from one lowercase word, or returns null. */
function parseBelow1000(value: string): number | null {
  const split = value.indexOf("hundert");
  if (split < 0) return parseBelow100(value);
  const head = value.slice(0, split);
  const rest = value.slice(split + "hundert".length);
  let hundreds = 1;
  if (head) {
    const unit = ones.get(head);
    if (unit === undefined || head === "eins") return null;
    hundreds = unit;
  }
  if (!rest) return hundreds * 100;
  const below = parseBelow100(rest);
  return below === null ? null : hundreds * 100 + below;
}

/** Parses one German number word from 1 to 999 999, for example "dreiundzwanzig", or returns null. */
export function parseGermanNumber(input: string): number | null {
  const value = input.toLowerCase();
  const split = value.indexOf("tausend");
  if (split < 0) return parseBelow1000(value);
  const head = value.slice(0, split);
  const rest = value.slice(split + "tausend".length);
  let thousands = 1;
  if (head) {
    const parsed = parseBelow1000(head);
    if (parsed === null || head === "eins") return null;
    thousands = parsed;
  }
  if (!rest) return thousands * 1000;
  const below = parseBelow1000(rest);
  return below === null ? null : thousands * 1000 + below;
}

const germanMonths = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

const ordinalDayStems = new Map<string, number>(
  Object.entries({
    erst: 1,
    zweit: 2,
    zwot: 2,
    dritt: 3,
    viert: 4,
    fünft: 5,
    sechst: 6,
    siebt: 7,
    siebent: 7,
    acht: 8,
    neunt: 9,
    zehnt: 10,
    elft: 11,
    zwölft: 12,
    dreizehnt: 13,
    vierzehnt: 14,
    fünfzehnt: 15,
    sechzehnt: 16,
    siebzehnt: 17,
    achtzehnt: 18,
    neunzehnt: 19,
  }),
);

/** Parses a spoken German ordinal day (1st to 31st), for example "fünfzehnten" or "erster", or returns null. */
function parseGermanOrdinalDay(input: string): number | null {
  const match = /^(.*)(?:e[rnms]?)$/u.exec(input.toLowerCase());
  if (!match) return null;
  const stem = match[1];
  const low = ordinalDayStems.get(stem);
  if (low !== undefined) return low;
  if (!stem.endsWith("st")) return null;
  const high = parseBelow100(stem.slice(0, -2));
  return high !== null && high >= 20 && high <= 31 ? high : null;
}

const unitPattern = unitWords.join("|");
const monthPattern = germanMonths.join("|");

const timePattern = new RegExp(
  `${boundaryBefore}(${word})(\\s+)(uhr)${boundaryAfter}(\\s+${word}${boundaryAfter}(?!\\s+(?:${unitWords.join("|")})${boundaryAfter}))?`,
  "giu",
);

const datePattern = new RegExp(
  `${boundaryBefore}(${word})([ \\t]+)(${monthPattern})${boundaryAfter}`,
  "giu",
);

const numberPattern = new RegExp(
  `${boundaryBefore}(${word})${boundaryAfter}(\\s+(?:${unitPattern})${boundaryAfter})?`,
  "giu",
);

const percentPattern = new RegExp(
  `${boundaryBefore}(null|\\d+(?:[.,]\\d+)?)[ \\t]+prozent${boundaryAfter}`,
  "giu",
);

/**
 * Replaces German number words with digits. A number from 13 to 999 999 always becomes digits. A number from 1 to
 * 12 becomes digits only before a unit, a time or a currency. "zwölf Uhr dreißig" becomes "12:30 Uhr",
 * "am fünfzehnten März" becomes "am 15. März", and "zwanzig Prozent" becomes "20 %".
 */
export function convertGermanNumbers(text: string): string {
  const withTimes = text.replace(
    timePattern,
    (match, hourWord: string, space: string, uhr: string, tail: string | undefined) => {
      const hour = parseGermanNumber(hourWord);
      if (hour === null || hour > 24) return match;
      const minutes = tail ? parseGermanNumber(tail.trim()) : null;
      if (minutes !== null && minutes >= 10 && minutes <= 59) {
        return `${hour}:${String(minutes).padStart(2, "0")} ${uhr}`;
      }
      return `${hour}${space}${uhr}${tail ?? ""}`;
    },
  );
  const withDates = withTimes.replace(
    datePattern,
    (match, ordinalWord: string, space: string, month: string) => {
      const day = parseGermanOrdinalDay(ordinalWord);
      return day === null ? match : `${day}.${space}${month}`;
    },
  );
  const withNumbers = withDates.replace(
    numberPattern,
    (match, candidate: string, unit: string | undefined) => {
      const value = parseGermanNumber(candidate);
      if (value === null) return match;
      if (value < 13 && !unit) return match;
      // A bare "hundert" or "tausend" is often idiomatic, as in "tausend Dank". It needs a unit like 1 to 12.
      const lower = candidate.toLowerCase();
      if ((lower === "hundert" || lower === "tausend") && !unit) return match;
      return `${value}${unit ?? ""}`;
    },
  );
  return withNumbers.replace(
    percentPattern,
    (_match, amount: string) => `${amount.toLowerCase() === "null" ? "0" : amount} %`,
  );
}
