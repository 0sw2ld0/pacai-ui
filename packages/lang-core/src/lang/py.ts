/**
 * Text, JSON and Unicode operations that keep the Python semantics fixed when 1.0 was defined.
 * The behavior of PACAI UI Lang is checked against the repository's vectors.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The whitespace of `str.isspace()` and of `\s` in a Python `str` pattern (without `﻿`, which JS does count, and
 * with `\x1c`–`\x1f` and `\x85`, which JS does not). Meant to go inside a `[...]` class of a RegExp. */
export const WS = '\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const RE_WS = new RegExp(`^[${WS}]$`);

/** `c.isspace()` for a single character. */
export function isSpace(c: string | undefined): boolean {
  return c !== undefined && c.length > 0 && RE_WS.test(c);
}

/** `str.strip(chars)`; without `chars`, Python's whitespace. */
export function strip(s: string, chars?: string): string {
  return rstrip(lstrip(s, chars), chars);
}

export function lstrip(s: string, chars?: string): string {
  let i = 0;
  while (i < s.length && (chars === undefined ? isSpace(s[i]) : chars.includes(s[i]))) i++;
  return s.slice(i);
}

export function rstrip(s: string, chars?: string): string {
  let j = s.length;
  while (j > 0 && (chars === undefined ? isSpace(s[j - 1]) : chars.includes(s[j - 1]))) j--;
  return s.slice(0, j);
}

/** `str.split()` with no arguments: chunks separated by whitespace, with no empty ones. */
export function splitWs(s: string): string[] {
  const output: string[] = [];
  let current = '';
  for (const c of s) {
    if (isSpace(c)) {
      if (current) output.push(current);
      current = '';
    } else current += c;
  }
  if (current) output.push(current);
  return output;
}

const LINE_ENDS = new Set(['\n', '\r', '\x0b', '\x0c', '\x1c', '\x1d', '\x1e', '\x85', ' ', ' ']);

/** `str.splitlines(keepends)`: cuts at \n, \r, \r\n, \v, \f, \x1c–\x1e, \x85,   and  . */
export function splitlines(s: string, keepends = false): string[] {
  const output: string[] = [];
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (LINE_ENDS.has(c)) {
      let end = i + 1;
      if (c === '\r' && s[i + 1] === '\n') end = i + 2;
      output.push(s.slice(start, keepends ? end : i));
      start = end;
      i = end;
    } else i++;
  }
  if (start < s.length) output.push(s.slice(start));
  return output;
}

/** The first `n` code points of `s` from index `i` (Python slices by code points, not UTF-16). */
export function cpSlice(s: string, i: number, n: number): string {
  return Array.from(s.slice(i)).slice(0, n).join('');
}

/** Python's `len(s)`: code points. */
export function cpLen(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Compares two texts like Python's `sorted`: by code point. */
export function cmpStr(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

export function sorted(xs: Iterable<string>): string[] {
  return Array.from(xs).sort(cmpStr);
}

/** `ui.ascii_de`: NFKD without marks, and anything that is not a letter, digit, `_` or `-` becomes `_` (one code
 * point, one `_`). */
export function asciiOf(text: string, lowercase = false): string {
  const plain = stripMarks(text, 'NFKD').replace(/[^A-Za-z0-9_-]/gu, '_');
  return lowercase ? plain.toLowerCase() : plain;
}

/** Removes combining marks after normalizing. Python uses `unicodedata.combining(c) != 0`; here, `\p{Mn}`
 * (it almost always matches: it only differs on the few Mn marks with combining class 0). */
export function stripMarks(text: string, form: 'NFD' | 'NFKD'): string {
  return text.normalize(form).replace(/\p{Mn}/gu, '');
}

// -- JSON values and Python truthiness -----------------------------------------------------------------------------
export function isObj(x: unknown): x is Record<string, any> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Python truthiness: None, False, 0, '' and empty containers are false. */
export function truthy(x: unknown): boolean {
  if (x === null || x === undefined || x === false || x === 0 || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (isObj(x)) return Object.keys(x).length > 0;
  if (typeof x === 'number' && Number.isNaN(x)) return true;
  return true;
}

/** Python's `a == b` between JSON values: True == 1, 1 == 1.0; dicts regardless of order. */
export function pyEq(a: any, b: any): boolean {
  if (a === b) return true;
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a === null || b === null) return a === b;
  const na = typeof a === 'boolean' ? Number(a) : a;
  const nb = typeof b === 'boolean' ? Number(b) : b;
  if (typeof na === 'number' && typeof nb === 'number') return na === nb;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => pyEq(x, b[i]));
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !pyEq(v, b.get(k))) return false;
    return true;
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && pyEq(a[k], b[k]));
  }
  return false;
}

/** Python's `x in lista`. */
export function pyIn(x: any, xs: Iterable<any>): boolean {
  for (const y of xs) if (pyEq(x, y)) return true;
  return false;
}

/** `copy.deepcopy` of a JSON value. */
export function deepCopy<T>(x: T): T {
  if (Array.isArray(x)) return x.map(deepCopy) as unknown as T;
  if (x instanceof Map) return new Map(Array.from(x, ([k, v]) => [k, deepCopy(v)])) as unknown as T;
  if (isObj(x)) {
    const output: Record<string, any> = {};
    for (const k of Object.keys(x)) setKey(output, k, deepCopy((x as any)[k]));
    return output as T;
  }
  return x;
}

/** Sets a key without touching the prototype (a `__proto__` key in a JSON is just another key). */
export function setKey(o: Record<string, any>, k: string, v: any): void {
  if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else o[k] = v;
}

export function hasKey(o: unknown, k: string): boolean {
  return isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
}

/** Iterates like Python's `for x in valor` over a JSON value: lists, a dict's keys or characters. */
export function* pyIter(x: any): Generator<any> {
  if (Array.isArray(x)) yield* x;
  else if (isObj(x)) yield* Object.keys(x);
  else if (typeof x === 'string') yield* Array.from(x);
  // Python would fail on a number or a boolean (TypeError); here it yields nothing.
}

// -- Numbers as Python writes them ---------------------------------------------------------------------------------
/** Python's `repr(float)` (the shortest that round-trips to the same number): fixed between 1e-4 and 1e16,
 * otherwise scientific. */
export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const exp = x.toExponential(); // minimal digits: "d.ddde±x"
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(exp)!;
  const sign = m[1];
  const digits = m[2] + (m[3] ?? '');
  const e = parseInt(m[4], 10);
  if (e >= -4 && e < 16) {
    let whole: string;
    let frac: string;
    if (e >= 0) {
      const d = digits.padEnd(e + 1, '0');
      whole = d.slice(0, e + 1);
      frac = d.slice(e + 1);
    } else {
      whole = '0';
      frac = '0'.repeat(-e - 1) + digits;
    }
    return sign + whole + '.' + (frac || '0');
  }
  const mantissa = digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits;
  const ee = Math.abs(e) < 10 ? '0' + Math.abs(e) : String(Math.abs(e));
  return sign + mantissa + 'e' + (e < 0 ? '-' : '+') + ee;
}

/** A JSON number as Python would write it. JS does not tell 1 from 1.0: an integer is written as an `int` (JSON with
 * `1.0` writes `1`; it is the only known difference). */
export function numRepr(x: number, isFloat = false): string {
  if (!isFloat && Number.isInteger(x)) return Number.isSafeInteger(x) ? String(x) : BigInt(x).toString();
  return floatRepr(x);
}

// -- json.dumps ----------------------------------------------------------------------------------------------------
export interface DumpsOptions { ensureAscii?: boolean; separators?: [string, string] }

function writeString(s: string, ascii: boolean): string {
  let output = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = c.charCodeAt(0);
    if (c === '"') output += '\\"';
    else if (c === '\\') output += '\\\\';
    else if (c === '\n') output += '\\n';
    else if (c === '\r') output += '\\r';
    else if (c === '\t') output += '\\t';
    else if (c === '\b') output += '\\b';
    else if (c === '\f') output += '\\f';
    else if (n < 0x20 || (ascii && n > 0x7e)) output += '\\u' + n.toString(16).padStart(4, '0');
    else output += c;
  }
  return output + '"';
}

/** `json.dumps(valor, ensure_ascii=…, separators=…)`. Defaults as in Python: ASCII and `(', ', ': ')`. */
export function dumps(value: any, op: DumpsOptions = {}): string {
  const ascii = op.ensureAscii ?? true;
  const [itemSeparator, keySeparator] = op.separators ?? [', ', ': '];
  const ir = (v: any): string => {
    if (v === null || v === undefined) return 'null';
    if (v === true) return 'true';
    if (v === false) return 'false';
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return 'NaN';
      if (v === Infinity) return 'Infinity';
      if (v === -Infinity) return '-Infinity';
      return numRepr(v);
    }
    if (typeof v === 'string') return writeString(v, ascii);
    if (Array.isArray(v)) return '[' + v.map(ir).join(itemSeparator) + ']';
    if (v instanceof Map) return '{' + Array.from(v, ([k, x]) => writeString(String(k), ascii) + keySeparator + ir(x)).join(itemSeparator) + '}';
    return '{' + Object.keys(v).map((k) => writeString(k, ascii) + keySeparator + ir(v[k])).join(itemSeparator) + '}';
  };
  return ir(value);
}

/** Compact `json.dumps` that does not escape non-ASCII: `ensure_ascii=False, separators=(',', ':')`. */
export function dumpsCompact(value: any): string {
  return dumps(value, { ensureAscii: false, separators: [',', ':'] });
}

// -- repr and str --------------------------------------------------------------------------------------------------
const NON_PRINTABLE = /[\p{C}\p{Z}]/u;

function reprString(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let output = quote;
  for (const c of s) {
    const n = c.codePointAt(0)!;
    if (c === quote || c === '\\') output += '\\' + c;
    else if (c === '\n') output += '\\n';
    else if (c === '\r') output += '\\r';
    else if (c === '\t') output += '\\t';
    else if (c !== ' ' && (n < 0x20 || n === 0x7f || NON_PRINTABLE.test(c))) {
      if (n < 0x100) output += '\\x' + n.toString(16).padStart(2, '0');
      else if (n < 0x10000) output += '\\u' + n.toString(16).padStart(4, '0');
      else output += '\\U' + n.toString(16).padStart(8, '0');
    } else output += c;
  }
  return output + quote;
}

/** Python's `repr(valor)` for a JSON value (jsonschema's messages use it). */
export function pyRepr(v: any): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return numRepr(v);
  if (typeof v === 'string') return reprString(v);
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
  if (v instanceof Map) return '{' + Array.from(v, ([k, x]) => pyRepr(k) + ': ' + pyRepr(x)).join(', ') + '}';
  return '{' + Object.keys(v).map((k) => reprString(k) + ': ' + pyRepr(v[k])).join(', ') + '}';
}

/** Python's `str(valor)`. */
export function pyStr(v: any): string {
  return typeof v === 'string' ? v : pyRepr(v);
}

// -- json.JSONDecoder.raw_decode ------------------------------------------------------------------------------------
export class JsonError extends Error {}

const JSON_WHITESPACE = new Set([' ', '\t', '\n', '\r']);

/** `json.JSONDecoder().raw_decode(texto, i)` (CPython's C scanner, `strict=True`): the value that starts exactly
 * at `i` (without skipping whitespace), where it ends, and whether it was a number with decimals or an exponent (a
 * Python `float`). Accepts NaN, Infinity and -Infinity like Python. `JsonError` if it cannot be read. */
export function rawDecode(text: string, i: number): { value: any; end: number; isFloat: boolean } {
  let isFloat = false;
  const skip = (j: number) => {
    while (j < text.length && JSON_WHITESPACE.has(text[j])) j++;
    return j;
  };
  const readString = (j: number): [string, number] => {
    // j points just past the opening quote.
    let output = '';
    for (;;) {
      if (j >= text.length) throw new JsonError('Unterminated string');
      const c = text[j];
      if (c === '"') return [output, j + 1];
      if (c === '\\') {
        const e = text[j + 1];
        if (e === undefined) throw new JsonError('Unterminated string');
        const simpleEscapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (e in simpleEscapes) {
          output += simpleEscapes[e];
          j += 2;
          continue;
        }
        if (e !== 'u') throw new JsonError('Invalid \\escape');
        const hex = text.slice(j + 2, j + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new JsonError('Invalid \\uXXXX escape');
        let n = parseInt(hex, 16);
        j += 6;
        if (n >= 0xd800 && n <= 0xdbff && text[j] === '\\' && text[j + 1] === 'u') {
          const hex2 = text.slice(j + 2, j + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex2)) {
            const m = parseInt(hex2, 16);
            if (m >= 0xdc00 && m <= 0xdfff) {
              n = 0x10000 + ((n - 0xd800) << 10) + (m - 0xdc00);
              j += 6;
            }
          }
        }
        output += String.fromCodePoint(n);
        continue;
      }
      if (c.charCodeAt(0) < 0x20) throw new JsonError('Invalid control character');
      output += c;
      j++;
    }
  };
  const value = (j: number, level: number): [any, number] => {
    const c = text[j];
    if (c === undefined) throw new JsonError('Expecting value');
    if (c === '"') return readString(j + 1);
    if (c === '{') {
      const obj: Record<string, any> = {};
      j = skip(j + 1);
      if (text[j] === '}') return [obj, j + 1];
      for (;;) {
        if (text[j] !== '"') throw new JsonError('Expecting property name enclosed in double quotes');
        const [key, k] = readString(j + 1);
        j = skip(k);
        if (text[j] !== ':') throw new JsonError("Expecting ':' delimiter");
        j = skip(j + 1);
        const [v, k2] = value(j, level + 1);
        setKey(obj, key, v);
        j = skip(k2);
        if (text[j] === '}') return [obj, j + 1];
        if (text[j] !== ',') throw new JsonError("Expecting ',' delimiter");
        j = skip(j + 1);
      }
    }
    if (c === '[') {
      const list: any[] = [];
      j = skip(j + 1);
      if (text[j] === ']') return [list, j + 1];
      for (;;) {
        const [v, k] = value(j, level + 1);
        list.push(v);
        j = skip(k);
        if (text[j] === ']') return [list, j + 1];
        if (text[j] !== ',') throw new JsonError("Expecting ',' delimiter");
        j = skip(j + 1);
      }
    }
    if (text.startsWith('null', j)) return [null, j + 4];
    if (text.startsWith('true', j)) return [true, j + 4];
    if (text.startsWith('false', j)) return [false, j + 5];
    if (text.startsWith('NaN', j)) return [NaN, j + 3];
    if (text.startsWith('Infinity', j)) return [Infinity, j + 8];
    if (text.startsWith('-Infinity', j)) return [-Infinity, j + 9];
    // A number: -?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?, ASCII digits only.
    let k = j;
    const isDigit = (p: number) => p < text.length && text[p] >= '0' && text[p] <= '9';
    if (text[k] === '-') k++;
    if (text[k] === '0') k++;
    else if (text[k] >= '1' && text[k] <= '9') {
      while (isDigit(k)) k++;
    } else throw new JsonError('Expecting value');
    let sawFloat = false;
    if (text[k] === '.' && isDigit(k + 1)) {
      k += 2;
      while (isDigit(k)) k++;
      sawFloat = true;
    }
    if (text[k] === 'e' || text[k] === 'E') {
      let p = k + 1;
      if (text[p] === '+' || text[p] === '-') p++;
      if (isDigit(p)) {
        while (isDigit(p)) p++;
        k = p;
        sawFloat = true;
      }
    }
    if (level === 0) isFloat = sawFloat;
    return [Number(text.slice(j, k)), k];
  };
  const [v, end] = value(i, 0);
  return { value: v, end, isFloat };
}

/** Escapes a text to put it in a RegExp (`re.escape`). */
export function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
