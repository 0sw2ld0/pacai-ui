/**
 * Operaciones de texto, JSON y Unicode que conservan la semántica de Python fijada al definir la 1.0.
 * El comportamiento de PACAI UI Lang se verifica con los vectores del repositorio.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Los blancos de `str.isspace()` y de `\s` en un patrón `str` de Python (sin `﻿`, que JS sí cuenta, y con
 * `\x1c`–`\x1f` y `\x85`, que JS no cuenta). Para meter dentro de una clase `[...]` de una RegExp. */
export const ESP = '\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const RE_ESP = new RegExp(`^[${ESP}]$`);

/** `c.isspace()` de un solo carácter. */
export function isSpace(c: string | undefined): boolean {
  return c !== undefined && c.length > 0 && RE_ESP.test(c);
}

/** `str.strip(chars)`; sin `chars`, los blancos de Python. */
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

/** `str.split()` sin argumentos: trozos separados por blancos, sin vacíos. */
export function splitWs(s: string): string[] {
  const salida: string[] = [];
  let actual = '';
  for (const c of s) {
    if (isSpace(c)) {
      if (actual) salida.push(actual);
      actual = '';
    } else actual += c;
  }
  if (actual) salida.push(actual);
  return salida;
}

const FINES = new Set(['\n', '\r', '\x0b', '\x0c', '\x1c', '\x1d', '\x1e', '\x85', ' ', ' ']);

/** `str.splitlines(keepends)`: corta en \n, \r, \r\n, \v, \f, \x1c–\x1e, \x85,   y  . */
export function splitlines(s: string, keepends = false): string[] {
  const salida: string[] = [];
  let inicio = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (FINES.has(c)) {
      let fin = i + 1;
      if (c === '\r' && s[i + 1] === '\n') fin = i + 2;
      salida.push(s.slice(inicio, keepends ? fin : i));
      inicio = fin;
      i = fin;
    } else i++;
  }
  if (inicio < s.length) salida.push(s.slice(inicio));
  return salida;
}

/** Los `n` primeros puntos de código de `s` desde el índice `i` (Python corta por puntos de código, no UTF-16). */
export function cpSlice(s: string, i: number, n: number): string {
  return Array.from(s.slice(i)).slice(0, n).join('');
}

/** `len(s)` de Python: puntos de código. */
export function cpLen(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Compara dos textos como `sorted` de Python: por punto de código. */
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

/** `ui.ascii_de`: NFKD sin marcas y lo que no es letra, cifra, `_` o `-` pasa a `_` (un punto de código, un `_`). */
export function asciiDe(texto: string, minusculas = false): string {
  const plano = sinMarcas(texto, 'NFKD').replace(/[^A-Za-z0-9_-]/gu, '_');
  return minusculas ? plano.toLowerCase() : plano;
}

/** Quita las marcas combinantes tras normalizar. Python usa `unicodedata.combining(c) != 0`; aquí, `\p{Mn}`
 * (casi siempre coincide: sólo difiere en las pocas marcas Mn con clase combinante 0). */
export function sinMarcas(texto: string, forma: 'NFD' | 'NFKD'): string {
  return texto.normalize(forma).replace(/\p{Mn}/gu, '');
}

// -- Valores JSON y verdad de Python -------------------------------------------------------------------------------
export function isObj(x: unknown): x is Record<string, any> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** La verdad de Python: None, False, 0, '' y los contenedores vacíos son falsos. */
export function truthy(x: unknown): boolean {
  if (x === null || x === undefined || x === false || x === 0 || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (isObj(x)) return Object.keys(x).length > 0;
  if (typeof x === 'number' && Number.isNaN(x)) return true;
  return true;
}

/** `a == b` de Python entre valores JSON: True == 1, 1 == 1.0; dicts sin mirar el orden. */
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

/** `x in lista` de Python. */
export function pyIn(x: any, xs: Iterable<any>): boolean {
  for (const y of xs) if (pyEq(x, y)) return true;
  return false;
}

/** `copy.deepcopy` de un valor JSON. */
export function deepCopy<T>(x: T): T {
  if (Array.isArray(x)) return x.map(deepCopy) as unknown as T;
  if (x instanceof Map) return new Map(Array.from(x, ([k, v]) => [k, deepCopy(v)])) as unknown as T;
  if (isObj(x)) {
    const salida: Record<string, any> = {};
    for (const k of Object.keys(x)) setKey(salida, k, deepCopy((x as any)[k]));
    return salida as T;
  }
  return x;
}

/** Asigna una clave sin tocar el prototipo (una clave `__proto__` de un JSON es una clave más). */
export function setKey(o: Record<string, any>, k: string, v: any): void {
  if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else o[k] = v;
}

export function hasKey(o: unknown, k: string): boolean {
  return isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
}

/** Iterar como `for x in valor` de Python sobre un valor JSON: listas, claves de un dict o caracteres. */
export function* pyIter(x: any): Generator<any> {
  if (Array.isArray(x)) yield* x;
  else if (isObj(x)) yield* Object.keys(x);
  else if (typeof x === 'string') yield* Array.from(x);
  // Python fallaría con un número o un booleano (TypeError); aquí no da nada.
}

// -- Números como los escribe Python -------------------------------------------------------------------------------
/** `repr(float)` de Python (el más corto que vuelve al mismo número): fijo entre 1e-4 y 1e16, si no científico. */
export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const exp = x.toExponential(); // dígitos mínimos: "d.ddde±x"
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(exp)!;
  const signo = m[1];
  const digitos = m[2] + (m[3] ?? '');
  const e = parseInt(m[4], 10);
  if (e >= -4 && e < 16) {
    let entero: string;
    let frac: string;
    if (e >= 0) {
      const d = digitos.padEnd(e + 1, '0');
      entero = d.slice(0, e + 1);
      frac = d.slice(e + 1);
    } else {
      entero = '0';
      frac = '0'.repeat(-e - 1) + digitos;
    }
    return signo + entero + '.' + (frac || '0');
  }
  const mant = digitos.length > 1 ? digitos[0] + '.' + digitos.slice(1) : digitos;
  const ee = Math.abs(e) < 10 ? '0' + Math.abs(e) : String(Math.abs(e));
  return signo + mant + 'e' + (e < 0 ? '-' : '+') + ee;
}

/** Un número JSON como lo escribiría Python. JS no distingue 1 de 1.0: un entero se escribe como `int` (los JSON con
 * `1.0` escriben `1`; es la única diferencia conocida). */
export function numRepr(x: number, flotante = false): string {
  if (!flotante && Number.isInteger(x)) return Number.isSafeInteger(x) ? String(x) : BigInt(x).toString();
  return floatRepr(x);
}

// -- json.dumps ----------------------------------------------------------------------------------------------------
export interface OpcionesDumps { ensureAscii?: boolean; separators?: [string, string] }

function escribirCadena(s: string, ascii: boolean): string {
  let salida = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = c.charCodeAt(0);
    if (c === '"') salida += '\\"';
    else if (c === '\\') salida += '\\\\';
    else if (c === '\n') salida += '\\n';
    else if (c === '\r') salida += '\\r';
    else if (c === '\t') salida += '\\t';
    else if (c === '\b') salida += '\\b';
    else if (c === '\f') salida += '\\f';
    else if (n < 0x20 || (ascii && n > 0x7e)) salida += '\\u' + n.toString(16).padStart(4, '0');
    else salida += c;
  }
  return salida + '"';
}

/** `json.dumps(valor, ensure_ascii=…, separators=…)`. Por defecto como Python: ASCII y `(', ', ': ')`. */
export function dumps(valor: any, op: OpcionesDumps = {}): string {
  const ascii = op.ensureAscii ?? true;
  const [coma, dos] = op.separators ?? [', ', ': '];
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
    if (typeof v === 'string') return escribirCadena(v, ascii);
    if (Array.isArray(v)) return '[' + v.map(ir).join(coma) + ']';
    if (v instanceof Map) return '{' + Array.from(v, ([k, x]) => escribirCadena(String(k), ascii) + dos + ir(x)).join(coma) + '}';
    return '{' + Object.keys(v).map((k) => escribirCadena(k, ascii) + dos + ir(v[k])).join(coma) + '}';
  };
  return ir(valor);
}

/** `json.dumps` compacto y sin escapar lo que no es ASCII: `ensure_ascii=False, separators=(',', ':')`. */
export function dumpsCompacto(valor: any): string {
  return dumps(valor, { ensureAscii: false, separators: [',', ':'] });
}

// -- repr y str ----------------------------------------------------------------------------------------------------
const NO_IMPRIMIBLE = /[\p{C}\p{Z}]/u;

function reprCadena(s: string): string {
  const comilla = s.includes("'") && !s.includes('"') ? '"' : "'";
  let salida = comilla;
  for (const c of s) {
    const n = c.codePointAt(0)!;
    if (c === comilla || c === '\\') salida += '\\' + c;
    else if (c === '\n') salida += '\\n';
    else if (c === '\r') salida += '\\r';
    else if (c === '\t') salida += '\\t';
    else if (c !== ' ' && (n < 0x20 || n === 0x7f || NO_IMPRIMIBLE.test(c))) {
      if (n < 0x100) salida += '\\x' + n.toString(16).padStart(2, '0');
      else if (n < 0x10000) salida += '\\u' + n.toString(16).padStart(4, '0');
      else salida += '\\U' + n.toString(16).padStart(8, '0');
    } else salida += c;
  }
  return salida + comilla;
}

/** `repr(valor)` de Python para un valor JSON (los mensajes de jsonschema lo usan). */
export function pyRepr(v: any): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return numRepr(v);
  if (typeof v === 'string') return reprCadena(v);
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
  if (v instanceof Map) return '{' + Array.from(v, ([k, x]) => pyRepr(k) + ': ' + pyRepr(x)).join(', ') + '}';
  return '{' + Object.keys(v).map((k) => reprCadena(k) + ': ' + pyRepr(v[k])).join(', ') + '}';
}

/** `str(valor)` de Python. */
export function pyStr(v: any): string {
  return typeof v === 'string' ? v : pyRepr(v);
}

// -- json.JSONDecoder.raw_decode ------------------------------------------------------------------------------------
export class ErrorJson extends Error {}

const BLANCO_JSON = new Set([' ', '\t', '\n', '\r']);

/** `json.JSONDecoder().raw_decode(texto, i)` (el escáner en C de CPython, `strict=True`): el valor que empieza justo
 * en `i` (sin saltar blancos), dónde acaba y si era un número con decimales o exponente (un `float` de Python).
 * Acepta NaN, Infinity y -Infinity como Python. `ErrorJson` si no se puede leer. */
export function rawDecode(texto: string, i: number): { valor: any; fin: number; flotante: boolean } {
  let flotante = false;
  const saltar = (j: number) => {
    while (j < texto.length && BLANCO_JSON.has(texto[j])) j++;
    return j;
  };
  const cadena = (j: number): [string, number] => {
    // j apunta justo después de la comilla de apertura.
    let salida = '';
    for (;;) {
      if (j >= texto.length) throw new ErrorJson('Unterminated string');
      const c = texto[j];
      if (c === '"') return [salida, j + 1];
      if (c === '\\') {
        const e = texto[j + 1];
        if (e === undefined) throw new ErrorJson('Unterminated string');
        const simples: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (e in simples) {
          salida += simples[e];
          j += 2;
          continue;
        }
        if (e !== 'u') throw new ErrorJson('Invalid \\escape');
        const hex = texto.slice(j + 2, j + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new ErrorJson('Invalid \\uXXXX escape');
        let n = parseInt(hex, 16);
        j += 6;
        if (n >= 0xd800 && n <= 0xdbff && texto[j] === '\\' && texto[j + 1] === 'u') {
          const hex2 = texto.slice(j + 2, j + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex2)) {
            const m = parseInt(hex2, 16);
            if (m >= 0xdc00 && m <= 0xdfff) {
              n = 0x10000 + ((n - 0xd800) << 10) + (m - 0xdc00);
              j += 6;
            }
          }
        }
        salida += String.fromCodePoint(n);
        continue;
      }
      if (c.charCodeAt(0) < 0x20) throw new ErrorJson('Invalid control character');
      salida += c;
      j++;
    }
  };
  const valor = (j: number, nivel: number): [any, number] => {
    const c = texto[j];
    if (c === undefined) throw new ErrorJson('Expecting value');
    if (c === '"') return cadena(j + 1);
    if (c === '{') {
      const obj: Record<string, any> = {};
      j = saltar(j + 1);
      if (texto[j] === '}') return [obj, j + 1];
      for (;;) {
        if (texto[j] !== '"') throw new ErrorJson('Expecting property name enclosed in double quotes');
        const [clave, k] = cadena(j + 1);
        j = saltar(k);
        if (texto[j] !== ':') throw new ErrorJson("Expecting ':' delimiter");
        j = saltar(j + 1);
        const [v, k2] = valor(j, nivel + 1);
        setKey(obj, clave, v);
        j = saltar(k2);
        if (texto[j] === '}') return [obj, j + 1];
        if (texto[j] !== ',') throw new ErrorJson("Expecting ',' delimiter");
        j = saltar(j + 1);
      }
    }
    if (c === '[') {
      const lista: any[] = [];
      j = saltar(j + 1);
      if (texto[j] === ']') return [lista, j + 1];
      for (;;) {
        const [v, k] = valor(j, nivel + 1);
        lista.push(v);
        j = saltar(k);
        if (texto[j] === ']') return [lista, j + 1];
        if (texto[j] !== ',') throw new ErrorJson("Expecting ',' delimiter");
        j = saltar(j + 1);
      }
    }
    if (texto.startsWith('null', j)) return [null, j + 4];
    if (texto.startsWith('true', j)) return [true, j + 4];
    if (texto.startsWith('false', j)) return [false, j + 5];
    if (texto.startsWith('NaN', j)) return [NaN, j + 3];
    if (texto.startsWith('Infinity', j)) return [Infinity, j + 8];
    if (texto.startsWith('-Infinity', j)) return [-Infinity, j + 9];
    // Un número: -?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?, sólo cifras ASCII.
    let k = j;
    const cifra = (p: number) => p < texto.length && texto[p] >= '0' && texto[p] <= '9';
    if (texto[k] === '-') k++;
    if (texto[k] === '0') k++;
    else if (texto[k] >= '1' && texto[k] <= '9') {
      while (cifra(k)) k++;
    } else throw new ErrorJson('Expecting value');
    let esFlotante = false;
    if (texto[k] === '.' && cifra(k + 1)) {
      k += 2;
      while (cifra(k)) k++;
      esFlotante = true;
    }
    if (texto[k] === 'e' || texto[k] === 'E') {
      let p = k + 1;
      if (texto[p] === '+' || texto[p] === '-') p++;
      if (cifra(p)) {
        while (cifra(p)) p++;
        k = p;
        esFlotante = true;
      }
    }
    if (nivel === 0) flotante = esFlotante;
    return [Number(texto.slice(j, k)), k];
  };
  const [v, fin] = valor(i, 0);
  return { valor: v, fin, flotante };
}

/** Escapa un texto para meterlo en una RegExp (`re.escape`). */
export function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}
