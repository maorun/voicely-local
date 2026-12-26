/** Converts spoken English number words to digits. Pure and local; it never calls a model or service. */

const ones = new Map<string, number>(
  Object.entries({
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
  }),
);

const teens = new Map<string, number>(
  Object.entries({
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18,
    nineteen: 19,
  }),
);

const tens = new Map<string, number>(
  Object.entries({
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    sixty: 60,
    seventy: 70,
    eighty: 80,
    ninety: 90,
  }),
);

/** Units, times and currencies that make a number from 1 to 12 stand as a digit. */
const unitWords = [
  "o['’]clock",
  "a\\.m\\.",
  "p\\.m\\.",
  "am",
  "pm",
  "dollars?",
  "cents?",
  "euros?",
  "pounds?",
  "pence",
  "percent",
  "per[ \\t]+cent",
  "degrees?",
  "kilomet(?:er|re)s?",
  "met(?:er|re)s?",
  "centimet(?:er|re)s?",
  "millimet(?:er|re)s?",
  "miles?",
  "foot",
  "feet",
  "inch(?:es)?",
  "yards?",
  "kilograms?",
  "kilos?",
  "grams?",
  "milligrams?",
  "ounces?",
  "lit(?:er|re)s?",
  "millilit(?:er|re)s?",
  "gallons?",
  "seconds",
  "minutes",
  "hours",
  "days",
  "weeks",
  "months",
  "years",
];

type Token = {
  lower: string;
  start: number;
  end: number;
};

type Parsed = {
  value: number;
  next: number;
};

const wordPattern = /[\p{L}\p{N}_]+/gu;
const boundaryChar = /[\p{L}\p{N}_-]/u;
const unitAfterPattern = new RegExp(`^[ \\t]+(?:${unitWords.join("|")})(?![\\p{L}\\p{N}_])`, "iu");
const meridiemAfterPattern = /^[ \t]+(?:a\.m\.|p\.m\.|am|pm)(?![\p{L}\p{N}_])/iu;
const percentPattern =
  /(?<![\p{L}\p{N}_-])(zero|\d+(?:\.\d+)?)[ \t]+(?:percent|per[ \t]+cent)(?![\p{L}\p{N}_])/giu;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(wordPattern)) {
    const start = match.index;
    tokens.push({
      lower: match[0].toLowerCase(),
      start,
      end: start + match[0].length,
    });
  }
  return tokens;
}

function isSpace(text: string, a: Token, b: Token): boolean {
  return /^[ \t]+$/.test(text.slice(a.end, b.start));
}

function isSpaceOrHyphen(text: string, a: Token, b: Token): boolean {
  return /^(?:[ \t]+|-)$/.test(text.slice(a.end, b.start));
}

function startsHundred(text: string, tokens: Token[], index: number): boolean {
  return (
    index + 1 < tokens.length &&
    ones.has(tokens[index].lower) &&
    isSpace(text, tokens[index], tokens[index + 1]) &&
    tokens[index + 1].lower === "hundred"
  );
}

/** Parses 1 to 99 starting at `index`, or returns null. */
function parseBelow100At(text: string, tokens: Token[], index: number): Parsed | null {
  if (index >= tokens.length) return null;
  const word = tokens[index].lower;
  const ten = tens.get(word);
  if (ten !== undefined) {
    if (index + 1 < tokens.length && isSpaceOrHyphen(text, tokens[index], tokens[index + 1])) {
      const unit = ones.get(tokens[index + 1].lower);
      if (unit !== undefined && !startsHundred(text, tokens, index + 1)) {
        return { value: ten + unit, next: index + 2 };
      }
    }
    return { value: ten, next: index + 1 };
  }
  const direct = teens.get(word) ?? ones.get(word);
  return direct === undefined ? null : { value: direct, next: index + 1 };
}

/** Parses 1 to 999 starting at `index`, or returns null. */
function parseBelow1000At(text: string, tokens: Token[], index: number): Parsed | null {
  if (index >= tokens.length) return null;
  if (startsHundred(text, tokens, index)) {
    const hundreds = ones.get(tokens[index].lower)! * 100;
    const afterHundred = index + 2;
    if (afterHundred < tokens.length && isSpace(text, tokens[index + 1], tokens[afterHundred])) {
      let remStart = afterHundred;
      if (
        tokens[remStart].lower === "and" &&
        remStart + 1 < tokens.length &&
        isSpace(text, tokens[remStart], tokens[remStart + 1])
      ) {
        remStart += 1;
      }
      if (!startsHundred(text, tokens, remStart)) {
        const below = parseBelow100At(text, tokens, remStart);
        if (below !== null) return { value: hundreds + below.value, next: below.next };
      }
    }
    return { value: hundreds, next: afterHundred };
  }
  return parseBelow100At(text, tokens, index);
}

/** Parses 1 to 999 999 starting at `index`, or returns null. */
function parseNumberAt(text: string, tokens: Token[], index: number): Parsed | null {
  const head = parseBelow1000At(text, tokens, index);
  if (head === null) return null;
  const thousandIndex = head.next;
  if (
    thousandIndex < tokens.length &&
    isSpace(text, tokens[thousandIndex - 1], tokens[thousandIndex]) &&
    tokens[thousandIndex].lower === "thousand"
  ) {
    const thousands = head.value * 1000;
    const afterThousand = thousandIndex + 1;
    if (
      afterThousand < tokens.length &&
      isSpace(text, tokens[thousandIndex], tokens[afterThousand])
    ) {
      let remStart = afterThousand;
      if (
        tokens[remStart].lower === "and" &&
        remStart + 1 < tokens.length &&
        isSpace(text, tokens[remStart], tokens[remStart + 1])
      ) {
        remStart += 1;
      }
      const below = parseBelow1000At(text, tokens, remStart);
      if (below !== null) {
        const followedByThousand =
          below.next < tokens.length &&
          isSpace(text, tokens[below.next - 1], tokens[below.next]) &&
          tokens[below.next].lower === "thousand";
        if (!followedByThousand) return { value: thousands + below.value, next: below.next };
      }
    }
    return { value: thousands, next: afterThousand };
  }
  return head;
}

function hasBoundaries(text: string, start: number, end: number): boolean {
  const beforeOk = start === 0 || !boundaryChar.test(text[start - 1]);
  const afterOk = end === text.length || !boundaryChar.test(text[end]);
  return beforeOk && afterOk;
}

/** Parses one English number phrase from 1 to 999 999, for example "twenty-three", or returns null. */
export function parseEnglishNumber(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const tokens = tokenize(trimmed);
  if (tokens.length === 0) return null;
  if (tokens[0].start !== 0 || tokens[tokens.length - 1].end !== trimmed.length) return null;
  const parsed = parseNumberAt(trimmed, tokens, 0);
  return parsed && parsed.next === tokens.length ? parsed.value : null;
}

/**
 * Replaces English number words with digits. A number from 13 to 999 999 always becomes digits. A number from 1 to
 * 12 becomes digits only before a unit, a time or a currency. "three thirty pm" becomes "3:30 pm" and
 * "twenty five percent" becomes "25%".
 */
export function convertEnglishNumbers(text: string): string {
  const tokens = tokenize(text);
  if (tokens.length === 0) return text;
  let result = "";
  let cursor = 0;
  let index = 0;

  while (index < tokens.length) {
    const start = tokens[index].start;
    const parsed = parseNumberAt(text, tokens, index);
    if (parsed === null) {
      index += 1;
      continue;
    }

    // Handle spoken clock times with minutes before am/pm, such as "three thirty pm" -> "3:30 pm".
    if (
      parsed.value >= 1 &&
      parsed.value <= 12 &&
      parsed.next < tokens.length &&
      isSpace(text, tokens[parsed.next - 1], tokens[parsed.next])
    ) {
      const minutes = parseBelow100At(text, tokens, parsed.next);
      if (minutes !== null && minutes.value >= 10 && minutes.value <= 59) {
        const timeEnd = tokens[minutes.next - 1].end;
        if (hasBoundaries(text, start, timeEnd) && meridiemAfterPattern.test(text.slice(timeEnd))) {
          result += text.slice(cursor, start) + `${parsed.value}:${minutes.value}`;
          cursor = timeEnd;
          index = minutes.next;
          continue;
        }
      }
    }

    const end = tokens[parsed.next - 1].end;
    if (!hasBoundaries(text, start, end)) {
      index += 1;
      continue;
    }

    const hasUnit = unitAfterPattern.test(text.slice(end));
    if (parsed.value < 13 && !hasUnit) {
      index = parsed.next;
      continue;
    }

    result += text.slice(cursor, start) + String(parsed.value);
    cursor = end;
    index = parsed.next;
  }

  const converted = result + text.slice(cursor);
  return converted.replace(
    percentPattern,
    (_match, amount: string) => `${amount.toLowerCase() === "zero" ? "0" : amount}%`,
  );
}
