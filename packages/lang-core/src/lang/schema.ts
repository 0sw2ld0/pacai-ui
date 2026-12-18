/**
 * A small, dependency-free JSON Schema (draft 2020-12) validator, with no `eval` or `new Function` (it runs on
 * Hermes). It reproduces Python's `jsonschema.Draft202012Validator(esquema).iter_errors(dato)` (4.x) for what the
 * `pacai.ui/1` schema and the props schemas of custom components use: errors follow the order of the schema's keys,
 * as in Python, and the messages are jsonschema's (with Python's `repr`).
 *
 * Keywords: type, $ref (local, `#/…`), required, properties, additionalProperties, patternProperties, anyOf,
 * oneOf, allOf, not, if/then/else, enum, const, items, prefixItems, minItems, maxItems, uniqueItems, contains,
 * minContains, maxContains, propertyNames, pattern, minLength, maxLength, minimum, maximum, exclusiveMinimum,
 * exclusiveMaximum, multipleOf, minProperties, maxProperties, dependentRequired, dependentSchemas. `format` does not
 * validate (like Python without `format_checker`); `unevaluated*` and `$dynamicRef` are not supported.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { WS, cmpStr, cpLen, isObj, pyRepr } from './py.ts';

type Schema = any;
const OPTION_TYPE_KEYWORDS = new Set(['$ref', 'type', 'enum', 'properties', 'patternProperties',
  'additionalProperties', 'items', 'prefixItems', 'allOf', 'anyOf', 'oneOf']);
const NO_PARTIAL = new Set(['enum', 'const', 'not', 'if', 'contains', 'uniqueItems']);

/** jsonschema's `equal`: True is not 1, and lists and objects are compared by their contents. */
export function equals(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equals(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equals(a[k], b[k]));
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  return false;
}

function isType(value: any, type: string): boolean {
  switch (type) {
    case 'array': return Array.isArray(value);
    case 'boolean': return typeof value === 'boolean';
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'null': return value === null;
    case 'number': return typeof value === 'number';
    case 'object': return isObj(value);
    case 'string': return typeof value === 'string';
    default: return false;
  }
}

const CACHE_RE = new Map<string, RegExp>();

/** A Python pattern (`re.search`) as a JS RegExp: `\d`, `\w` and `\s` in Unicode, and `$` also before a final line
 * break, as in Python. */
export function regexFromPython(pattern: string): RegExp {
  const cached = CACHE_RE.get(pattern);
  if (cached) return cached;
  let output = '';
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) {
      const e = pattern[++i];
      const W = '\\p{L}\\p{N}_';
      if (e === 'd') output += inClass ? '\\p{Nd}' : '\\p{Nd}';
      else if (e === 'D') output += '\\P{Nd}';
      else if (e === 'w') output += inClass ? W : `[${W}]`;
      else if (e === 'W') output += inClass ? '\\W' : `[^${W}]`;
      else if (e === 's') output += inClass ? WS : `[${WS}]`;
      else if (e === 'S') output += inClass ? '\\S' : `[^${WS}]`;
      else if (e === 'A' && !inClass) output += '^';
      else if (e === 'Z' && !inClass) output += '$';
      else output += '\\' + e;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      output += c;
    } else if (c === '[') {
      inClass = true;
      output += c;
      if (pattern[i + 1] === '^') output += pattern[++i];
      if (pattern[i + 1] === ']') output += '\\' + pattern[++i];
    } else if (c === '$') output += '(?=\\n?$)';
    else output += c;
  }
  let re: RegExp;
  try {
    re = new RegExp(output, 'u');
  } catch {
    re = new RegExp(pattern);
  }
  CACHE_RE.set(pattern, re);
  return re;
}

function unique(list: any[]): boolean {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (equals(list[i], list[j])) return false;
  return true;
}

function isMultipleOf(value: number, divisor: number): boolean {
  if (Number.isInteger(divisor)) return value % divisor === 0;
  const quotient = value / divisor;
  return Number.isFinite(quotient) && Math.trunc(quotient) === quotient;
}

export class Validator {
  private readonly targets = new Map<string, Schema>();

  constructor(readonly root: Schema, private readonly unknownValue?: (value: unknown) => boolean,
    private readonly optionTypesOnly = false) {}

  private hasUnknown(value: unknown): boolean {
    return Boolean(this.unknownValue?.(value)) || (!!value && typeof value === 'object' &&
      Object.values(value).some((part) => this.hasUnknown(part)));
  }

  private readonly repr = (value: unknown): string => pyRepr(value);

  /** The error messages for `value`, in `iter_errors` order. */
  errors(value: any, schema: Schema = this.root): string[] {
    const output: string[] = [];
    this.walk(schema, value, output);
    return output;
  }

  /** Whether `value` has no errors: stops at the first one and writes no messages. */
  isValid(value: any, schema: Schema = this.root): boolean {
    return this.walk(schema, value, undefined);
  }

  private resolver(ref: string): Schema {
    let target = this.targets.get(ref);
    if (target === undefined) this.targets.set(ref, (target = this.lookup(ref)));
    return target;
  }

  private lookup(ref: string): Schema {
    if (!ref.startsWith('#')) throw new Error(`$ref no local: ${ref}`);
    let current = this.root;
    const pointer = decodeURIComponent(ref.slice(1));
    if (!pointer) return current;
    for (const chunk of pointer.split('/').slice(1)) {
      const key = chunk.replace(/~1/g, '/').replace(/~0/g, '~');
      if (Array.isArray(current)) current = current[Number(key)];
      else if (isObj(current) && Object.prototype.hasOwnProperty.call(current, key)) current = current[key];
      else throw new Error(`$ref sin destino: ${ref}`);
    }
    return current;
  }

  /** Walks `schema` over `value` in `iter_errors` order. With `output`, records each error and goes on; without it
   * (from `isValid`), stops at the first one. Returns `false` if it must stop. No generators: the apps' Babel wraps
   * them in more generators, one per keyword. */
  private walk(schema: Schema, value: any, output: string[] | undefined): boolean {
    if (this.unknownValue?.(value)) return true;
    const partial = this.unknownValue !== undefined && this.hasUnknown(value);
    if (schema === true) return true;
    if (schema === false) {
      if (!output) return false;
      output.push(`False schema does not allow ${this.repr(value)}`);
      return true;
    }
    if (!isObj(schema)) return true;
    for (const key of Object.keys(schema)) {
      if (this.optionTypesOnly && !OPTION_TYPE_KEYWORDS.has(key)) continue;
      if (partial && NO_PARTIAL.has(key)) continue;
      if (!this.word(schema, key, schema[key], value, output, partial)) return false;
    }
    return true;
  }

  /** One keyword of `schema` (`key`, with value `v`) over `value`. It is separate from `walk` so the apps' Babel does
   * not wrap each loop iteration in a function. */
  private word(schema: Schema, key: string, v: any, value: any, output: string[] | undefined, partial: boolean): boolean {
    switch (key) {
      case '$ref':
        if (!this.walk(this.resolver(v), value, output)) return false;
        break;
      case 'type': {
        const types: string[] = Array.isArray(v) ? v : [v];
        if (!types.some((t) => isType(value, t))) {
          if (!output) return false;
          output.push(`${this.repr(value)} is not of type ${types.map(this.repr).join(', ')}`);
        }
        break;
      }
      case 'properties':
        if (isObj(value)) {
          for (const prop of Object.keys(v)) {
            if (Object.prototype.hasOwnProperty.call(value, prop) && !this.walk(v[prop], value[prop], output)) return false;
          }
        }
        break;
      case 'patternProperties':
        if (isObj(value)) {
          for (const pattern of Object.keys(v)) {
            for (const k of Object.keys(value)) {
              if (regexFromPython(pattern).test(k) && !this.walk(v[pattern], value[k], output)) return false;
            }
          }
        }
        break;
      case 'additionalProperties':
        if (isObj(value)) {
          const props = isObj(schema.properties) ? schema.properties : {};
          const patterns = isObj(schema.patternProperties) ? Object.keys(schema.patternProperties) : [];
          const extras = Object.keys(value).filter((k) => !Object.prototype.hasOwnProperty.call(props, k)
            && !(patterns.length && regexFromPython(patterns.join('|')).test(k)));
          if (isObj(v)) {
            for (const k of extras) if (!this.walk(v, value[k], output)) return false;
          } else if (v === false && extras.length) {
            if (!output) return false;
            const order = [...extras].sort(cmpStr);
            output.push(patterns.length
              ? `${order.map(this.repr).join(', ')} ${order.length === 1 ? 'does' : 'do'} not match any of the regexes: `
                + [...patterns].sort(cmpStr).map(this.repr).join(', ')
              : `Additional properties are not allowed (${order.map(this.repr).join(', ')} ${order.length === 1 ? 'was' : 'were'} unexpected)`);
          }
        }
        break;
      case 'required':
        if (isObj(value)) {
          for (const prop of v) {
            if (!Object.prototype.hasOwnProperty.call(value, prop)) {
              if (!output) return false;
              output.push(`${this.repr(prop)} is a required property`);
            }
          }
        }
        break;
      case 'propertyNames':
        if (isObj(value)) for (const k of Object.keys(value)) if (!this.walk(v, k, output)) return false;
        break;
      case 'allOf':
        for (const sub of v) if (!this.walk(sub, value, output)) return false;
        break;
      case 'anyOf':
        if (!v.some((sub: Schema) => this.isValid(value, sub))) {
          if (!output) return false;
          output.push(`${this.repr(value)} is not valid under any of the given schemas`);
        }
        break;
      case 'oneOf': {
        // When projecting only types and enum, several branches may accept the same option.
        if (this.optionTypesOnly) {
          if (!v.some((sub: Schema) => this.isValid(value, sub))) {
            if (!output) return false;
            output.push(`${this.repr(value)} is not valid under any of the given schemas`);
          }
          break;
        }
        if (partial) break;
        const first = v.findIndex((sub: Schema) => this.isValid(value, sub));
        if (first < 0) {
          if (!output) return false;
          output.push(`${this.repr(value)} is not valid under any of the given schemas`);
          break;
        }
        const more = v.slice(first + 1).filter((sub: Schema) => this.isValid(value, sub));
        if (more.length) {
          if (!output) return false;
          output.push(`${this.repr(value)} is valid under each of ${[...more, v[first]].map(this.repr).join(', ')}`);
        }
        break;
      }
      case 'not':
        if (this.isValid(value, v)) {
          if (!output) return false;
          output.push(`${this.repr(value)} should not be valid under ${this.repr(v)}`);
        }
        break;
      case 'if':
        if (this.isValid(value, v)) {
          if ('then' in schema && !this.walk(schema.then, value, output)) return false;
        } else if ('else' in schema && !this.walk(schema.else, value, output)) return false;
        break;
      case 'enum':
        if (!v.some((x: any) => equals(x, value))) {
          if (!output) return false;
          output.push(`${this.repr(value)} is not one of ${this.repr(v)}`);
        }
        break;
      case 'const':
        if (!equals(value, v)) {
          if (!output) return false;
          output.push(`${this.repr(v)} was expected`);
        }
        break;
      case 'prefixItems':
        if (Array.isArray(value)) {
          for (let i = 0; i < Math.min(value.length, v.length); i++) if (!this.walk(v[i], value[i], output)) return false;
        }
        break;
      case 'items':
        if (Array.isArray(value)) {
          const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
          const extra = value.length - prefix;
          if (extra <= 0) break;
          if (v === false) {
            const rest = extra !== 1 ? value.slice(prefix) : value[prefix];
            if (!output) return false;
            output.push(`Expected at most ${prefix} ${prefix !== 1 ? 'items' : 'item'} but found ${extra} extra: ${this.repr(rest)}`);
          } else {
            for (let i = prefix; i < value.length; i++) if (!this.walk(v, value[i], output)) return false;
          }
        }
        break;
      case 'minItems':
        if (Array.isArray(value) && value.length < v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 1 ? 'should be non-empty' : 'is too short'}`);
        }
        break;
      case 'maxItems':
        if (Array.isArray(value) && value.length > v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`);
        }
        break;
      case 'uniqueItems':
        if (v && Array.isArray(value) && !unique(value)) {
          if (!output) return false;
          output.push(`${this.repr(value)} has non-unique elements`);
        }
        break;
      case 'contains':
        if (Array.isArray(value)) {
          const min = 'minContains' in schema ? schema.minContains : 1;
          const max = 'maxContains' in schema ? schema.maxContains : value.length;
          let matches = 0;
          let tooMany = false;
          for (const x of value) {
            if (this.isValid(x, v) && ++matches > max) {
              if (!output) return false;
              output.push(`Too many items match the given schema (expected at most ${max})`);
              tooMany = true;
              break;
            }
          }
          if (tooMany || matches >= min) break;
          if (!output) return false;
          output.push(matches
            ? `Too few items match the given schema (expected at least ${min} but only ${matches} matched)`
            : `${this.repr(value)} does not contain items matching the given schema`);
        }
        break;
      case 'pattern':
        if (typeof value === 'string' && !regexFromPython(v).test(value)) {
          if (!output) return false;
          output.push(`${this.repr(value)} does not match ${this.repr(v)}`);
        }
        break;
      case 'minLength':
        if (typeof value === 'string' && cpLen(value) < v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 1 ? 'should be non-empty' : 'is too short'}`);
        }
        break;
      case 'maxLength':
        if (typeof value === 'string' && cpLen(value) > v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`);
        }
        break;
      case 'minimum':
        if (typeof value === 'number' && value < v) {
          if (!output) return false;
          output.push(`${this.repr(value)} is less than the minimum of ${this.repr(v)}`);
        }
        break;
      case 'maximum':
        if (typeof value === 'number' && value > v) {
          if (!output) return false;
          output.push(`${this.repr(value)} is greater than the maximum of ${this.repr(v)}`);
        }
        break;
      case 'exclusiveMinimum':
        if (typeof value === 'number' && value <= v) {
          if (!output) return false;
          output.push(`${this.repr(value)} is less than or equal to the minimum of ${this.repr(v)}`);
        }
        break;
      case 'exclusiveMaximum':
        if (typeof value === 'number' && value >= v) {
          if (!output) return false;
          output.push(`${this.repr(value)} is greater than or equal to the maximum of ${this.repr(v)}`);
        }
        break;
      case 'multipleOf':
        if (typeof value === 'number' && !isMultipleOf(value, v)) {
          if (!output) return false;
          output.push(`${this.repr(value)} is not a multiple of ${v}`);
        }
        break;
      case 'minProperties':
        if (isObj(value) && Object.keys(value).length < v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 1 ? 'should be non-empty' : 'does not have enough properties'}`);
        }
        break;
      case 'maxProperties':
        if (isObj(value) && Object.keys(value).length > v) {
          if (!output) return false;
          output.push(`${this.repr(value)} ${v === 0 ? 'is expected to be empty' : 'has too many properties'}`);
        }
        break;
      case 'dependentRequired':
        if (isObj(value)) {
          for (const prop of Object.keys(v)) {
            if (!(prop in value)) continue;
            for (const other of v[prop]) {
              if (!(other in value)) {
                if (!output) return false;
                output.push(`${this.repr(other)} is a dependency of ${this.repr(prop)}`);
              }
            }
          }
        }
        break;
      case 'dependentSchemas':
        if (isObj(value)) for (const prop of Object.keys(v)) if (prop in value && !this.walk(v[prop], value, output)) return false;
        break;
      default:
        break;
    }
    return true;
  }
}
