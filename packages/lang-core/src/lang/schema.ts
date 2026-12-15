/**
 * Un validador de JSON Schema (draft 2020-12) pequeño y sin dependencias, sin `eval` ni `new Function` (corre en
 * Hermes). Reproduce `jsonschema.Draft202012Validator(esquema).iter_errors(dato)` de Python (4.x) en lo que usa el
 * esquema de `pacai.ui/1` y los esquemas de props de los componentes propios: el orden de los errores sigue el orden
 * de las claves del esquema, como en Python, y los mensajes son los de jsonschema (con `repr` de Python).
 *
 * Palabras clave: type, $ref (local, `#/…`), required, properties, additionalProperties, patternProperties, anyOf,
 * oneOf, allOf, not, if/then/else, enum, const, items, prefixItems, minItems, maxItems, uniqueItems, contains,
 * minContains, maxContains, propertyNames, pattern, minLength, maxLength, minimum, maximum, exclusiveMinimum,
 * exclusiveMaximum, multipleOf, minProperties, maxProperties, dependentRequired, dependentSchemas. `format` no valida
 * (como Python sin `format_checker`); `unevaluated*` y `$dynamicRef` no están.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { ESP, cmpStr, cpLen, isObj, pyRepr } from './py.ts';

type Esquema = any;
const OPTION_TYPE_KEYWORDS = new Set(['$ref', 'type', 'enum', 'properties', 'patternProperties',
  'additionalProperties', 'items', 'prefixItems', 'allOf', 'anyOf', 'oneOf']);

/** `equal` de jsonschema: True no es 1, y las listas y los objetos se comparan por dentro. */
export function igual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => igual(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && igual(a[k], b[k]));
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  return false;
}

function esTipo(dato: any, tipo: string): boolean {
  switch (tipo) {
    case 'array': return Array.isArray(dato);
    case 'boolean': return typeof dato === 'boolean';
    case 'integer': return typeof dato === 'number' && Number.isInteger(dato);
    case 'null': return dato === null;
    case 'number': return typeof dato === 'number';
    case 'object': return isObj(dato);
    case 'string': return typeof dato === 'string';
    default: return false;
  }
}

const CACHE_RE = new Map<string, RegExp>();

/** Un patrón de Python (`re.search`) como RegExp de JS: `\d`, `\w` y `\s` en Unicode, y `$` también antes de un salto
 * de línea final, como en Python. */
export function regexDePython(patron: string): RegExp {
  const hecho = CACHE_RE.get(patron);
  if (hecho) return hecho;
  let salida = '';
  let enClase = false;
  for (let i = 0; i < patron.length; i++) {
    const c = patron[i];
    if (c === '\\' && i + 1 < patron.length) {
      const e = patron[++i];
      const W = '\\p{L}\\p{N}_';
      if (e === 'd') salida += enClase ? '\\p{Nd}' : '\\p{Nd}';
      else if (e === 'D') salida += '\\P{Nd}';
      else if (e === 'w') salida += enClase ? W : `[${W}]`;
      else if (e === 'W') salida += enClase ? '\\W' : `[^${W}]`;
      else if (e === 's') salida += enClase ? ESP : `[${ESP}]`;
      else if (e === 'S') salida += enClase ? '\\S' : `[^${ESP}]`;
      else if (e === 'A' && !enClase) salida += '^';
      else if (e === 'Z' && !enClase) salida += '$';
      else salida += '\\' + e;
      continue;
    }
    if (enClase) {
      if (c === ']') enClase = false;
      salida += c;
    } else if (c === '[') {
      enClase = true;
      salida += c;
      if (patron[i + 1] === '^') salida += patron[++i];
      if (patron[i + 1] === ']') salida += '\\' + patron[++i];
    } else if (c === '$') salida += '(?=\\n?$)';
    else salida += c;
  }
  let re: RegExp;
  try {
    re = new RegExp(salida, 'u');
  } catch {
    re = new RegExp(patron);
  }
  CACHE_RE.set(patron, re);
  return re;
}

function unicos(lista: any[]): boolean {
  for (let i = 0; i < lista.length; i++) for (let j = i + 1; j < lista.length; j++) if (igual(lista[i], lista[j])) return false;
  return true;
}

function multiploDe(dato: number, divisor: number): boolean {
  if (Number.isInteger(divisor)) return dato % divisor === 0;
  const cociente = dato / divisor;
  return Number.isFinite(cociente) && Math.trunc(cociente) === cociente;
}

export class Validador {
  private readonly destinos = new Map<string, Esquema>();
  private mudo = 0;                             // dentro de `valido` sólo importa si hay error: no se escribe el mensaje

  constructor(readonly raiz: Esquema, private readonly unknownValue?: (value: unknown) => boolean,
    private readonly optionTypesOnly = false) {}

  private hasUnknown(value: unknown): boolean {
    return Boolean(this.unknownValue?.(value)) || (!!value && typeof value === 'object' &&
      Object.values(value).some((part) => this.hasUnknown(part)));
  }

  private readonly repr = (valor: unknown): string => (this.mudo ? '' : pyRepr(valor));

  /** Los mensajes de error de `dato`, en el orden de `iter_errors`. */
  errores(dato: any, esquema: Esquema = this.raiz): string[] {
    return Array.from(this.iterar(esquema, dato));
  }

  valido(dato: any, esquema: Esquema = this.raiz): boolean {
    this.mudo++;
    try {
      return this.iterar(esquema, dato).next().done === true;
    } finally {
      this.mudo--;
    }
  }

  private resolver(ref: string): Esquema {
    let destino = this.destinos.get(ref);
    if (destino === undefined) this.destinos.set(ref, (destino = this.buscar(ref)));
    return destino;
  }

  private buscar(ref: string): Esquema {
    if (!ref.startsWith('#')) throw new Error(`$ref no local: ${ref}`);
    let actual = this.raiz;
    const puntero = decodeURIComponent(ref.slice(1));
    if (!puntero) return actual;
    for (const trozo of puntero.split('/').slice(1)) {
      const clave = trozo.replace(/~1/g, '/').replace(/~0/g, '~');
      if (Array.isArray(actual)) actual = actual[Number(clave)];
      else if (isObj(actual) && Object.prototype.hasOwnProperty.call(actual, clave)) actual = actual[clave];
      else throw new Error(`$ref sin destino: ${ref}`);
    }
    return actual;
  }

  private *iterar(esquema: Esquema, dato: any): Generator<string> {
    if (this.unknownValue?.(dato)) return;
    const parcial = this.unknownValue !== undefined && this.hasUnknown(dato);
    if (esquema === true) return;
    if (esquema === false) {
      yield `False schema does not allow ${this.repr(dato)}`;
      return;
    }
    if (!isObj(esquema)) return;
    for (const clave of Object.keys(esquema)) {
      if (this.optionTypesOnly && !OPTION_TYPE_KEYWORDS.has(clave)) continue;
      const v = esquema[clave];
      if (parcial && ['enum', 'const', 'not', 'if', 'contains', 'uniqueItems'].includes(clave)) continue;
      switch (clave) {
        case '$ref':
          yield* this.iterar(this.resolver(v), dato);
          break;
        case 'type': {
          const tipos: string[] = Array.isArray(v) ? v : [v];
          if (!tipos.some((t) => esTipo(dato, t))) yield `${this.repr(dato)} is not of type ${tipos.map(this.repr).join(', ')}`;
          break;
        }
        case 'properties':
          if (isObj(dato)) {
            for (const prop of Object.keys(v)) {
              if (Object.prototype.hasOwnProperty.call(dato, prop)) yield* this.iterar(v[prop], dato[prop]);
            }
          }
          break;
        case 'patternProperties':
          if (isObj(dato)) {
            for (const patron of Object.keys(v)) {
              for (const k of Object.keys(dato)) if (regexDePython(patron).test(k)) yield* this.iterar(v[patron], dato[k]);
            }
          }
          break;
        case 'additionalProperties':
          if (isObj(dato)) {
            const props = isObj(esquema.properties) ? esquema.properties : {};
            const patrones = isObj(esquema.patternProperties) ? Object.keys(esquema.patternProperties) : [];
            const extras = Object.keys(dato).filter((k) => !Object.prototype.hasOwnProperty.call(props, k)
              && !(patrones.length && regexDePython(patrones.join('|')).test(k)));
            if (isObj(v)) {
              for (const k of extras) yield* this.iterar(v, dato[k]);
            } else if (v === false && extras.length) {
              const orden = [...extras].sort(cmpStr);
              if (patrones.length) {
                yield `${orden.map(this.repr).join(', ')} ${orden.length === 1 ? 'does' : 'do'} not match any of the regexes: `
                  + [...patrones].sort(cmpStr).map(this.repr).join(', ');
              } else {
                yield `Additional properties are not allowed (${orden.map(this.repr).join(', ')} ${orden.length === 1 ? 'was' : 'were'} unexpected)`;
              }
            }
          }
          break;
        case 'required':
          if (isObj(dato)) {
            for (const prop of v) if (!Object.prototype.hasOwnProperty.call(dato, prop)) yield `${this.repr(prop)} is a required property`;
          }
          break;
        case 'propertyNames':
          if (isObj(dato)) for (const k of Object.keys(dato)) yield* this.iterar(v, k);
          break;
        case 'allOf':
          for (const sub of v) yield* this.iterar(sub, dato);
          break;
        case 'anyOf': {
          let alguno = false;
          for (const sub of v) {
            if (this.valido(dato, sub)) {
              alguno = true;
              break;
            }
          }
          if (!alguno) yield `${this.repr(dato)} is not valid under any of the given schemas`;
          break;
        }
        case 'oneOf': {
          // Al proyectar sólo tipos y enum, varias ramas pueden admitir la misma opción.
          if (this.optionTypesOnly) {
            if (!v.some((sub: Esquema) => this.valido(dato, sub))) yield `${this.repr(dato)} is not valid under any of the given schemas`;
            break;
          }
          if (parcial) break;
          let primero = -1;
          for (let i = 0; i < v.length; i++) {
            if (this.valido(dato, v[i])) {
              primero = i;
              break;
            }
          }
          if (primero < 0) {
            yield `${this.repr(dato)} is not valid under any of the given schemas`;
            break;
          }
          const mas = v.slice(primero + 1).filter((s: Esquema) => this.valido(dato, s));
          if (mas.length) yield `${this.repr(dato)} is valid under each of ${[...mas, v[primero]].map(this.repr).join(', ')}`;
          break;
        }
        case 'not':
          if (this.valido(dato, v)) yield `${this.repr(dato)} should not be valid under ${this.repr(v)}`;
          break;
        case 'if':
          if (this.valido(dato, v)) {
            if ('then' in esquema) yield* this.iterar(esquema.then, dato);
          } else if ('else' in esquema) yield* this.iterar(esquema.else, dato);
          break;
        case 'enum':
          if (!v.some((x: any) => igual(x, dato))) yield `${this.repr(dato)} is not one of ${this.repr(v)}`;
          break;
        case 'const':
          if (!igual(dato, v)) yield `${this.repr(v)} was expected`;
          break;
        case 'prefixItems':
          if (Array.isArray(dato)) {
            for (let i = 0; i < Math.min(dato.length, v.length); i++) yield* this.iterar(v[i], dato[i]);
          }
          break;
        case 'items':
          if (Array.isArray(dato)) {
            const prefijo = Array.isArray(esquema.prefixItems) ? esquema.prefixItems.length : 0;
            const extra = dato.length - prefijo;
            if (extra <= 0) break;
            if (v === false) {
              const resto = extra !== 1 ? dato.slice(prefijo) : dato[prefijo];
              yield `Expected at most ${prefijo} ${prefijo !== 1 ? 'items' : 'item'} but found ${extra} extra: ${this.repr(resto)}`;
            } else {
              for (let i = prefijo; i < dato.length; i++) yield* this.iterar(v, dato[i]);
            }
          }
          break;
        case 'minItems':
          if (Array.isArray(dato) && dato.length < v) yield `${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'is too short'}`;
          break;
        case 'maxItems':
          if (Array.isArray(dato) && dato.length > v) yield `${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`;
          break;
        case 'uniqueItems':
          if (v && Array.isArray(dato) && !unicos(dato)) yield `${this.repr(dato)} has non-unique elements`;
          break;
        case 'contains':
          if (Array.isArray(dato)) {
            const minimo = 'minContains' in esquema ? esquema.minContains : 1;
            const maximo = 'maxContains' in esquema ? esquema.maxContains : dato.length;
            let casan = 0;
            let demasiados = false;
            for (const x of dato) {
              if (this.valido(x, v)) {
                casan++;
                if (casan > maximo) {
                  yield `Too many items match the given schema (expected at most ${maximo})`;
                  demasiados = true;
                  break;
                }
              }
            }
            if (demasiados) break;
            if (casan < minimo) {
              if (!casan) yield `${this.repr(dato)} does not contain items matching the given schema`;
              else yield `Too few items match the given schema (expected at least ${minimo} but only ${casan} matched)`;
            }
          }
          break;
        case 'pattern':
          if (typeof dato === 'string' && !regexDePython(v).test(dato)) yield `${this.repr(dato)} does not match ${this.repr(v)}`;
          break;
        case 'minLength':
          if (typeof dato === 'string' && cpLen(dato) < v) yield `${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'is too short'}`;
          break;
        case 'maxLength':
          if (typeof dato === 'string' && cpLen(dato) > v) yield `${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`;
          break;
        case 'minimum':
          if (typeof dato === 'number' && dato < v) yield `${this.repr(dato)} is less than the minimum of ${this.repr(v)}`;
          break;
        case 'maximum':
          if (typeof dato === 'number' && dato > v) yield `${this.repr(dato)} is greater than the maximum of ${this.repr(v)}`;
          break;
        case 'exclusiveMinimum':
          if (typeof dato === 'number' && dato <= v) yield `${this.repr(dato)} is less than or equal to the minimum of ${this.repr(v)}`;
          break;
        case 'exclusiveMaximum':
          if (typeof dato === 'number' && dato >= v) yield `${this.repr(dato)} is greater than or equal to the maximum of ${this.repr(v)}`;
          break;
        case 'multipleOf':
          if (typeof dato === 'number' && !multiploDe(dato, v)) yield `${this.repr(dato)} is not a multiple of ${v}`;
          break;
        case 'minProperties':
          if (isObj(dato) && Object.keys(dato).length < v) {
            yield `${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'does not have enough properties'}`;
          }
          break;
        case 'maxProperties':
          if (isObj(dato) && Object.keys(dato).length > v) {
            yield `${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'has too many properties'}`;
          }
          break;
        case 'dependentRequired':
          if (isObj(dato)) {
            for (const prop of Object.keys(v)) {
              if (!(prop in dato)) continue;
              for (const otra of v[prop]) if (!(otra in dato)) yield `${this.repr(otra)} is a dependency of ${this.repr(prop)}`;
            }
          }
          break;
        case 'dependentSchemas':
          if (isObj(dato)) for (const prop of Object.keys(v)) if (prop in dato) yield* this.iterar(v[prop], dato);
          break;
        default:
          break;
      }
    }
  }
}
