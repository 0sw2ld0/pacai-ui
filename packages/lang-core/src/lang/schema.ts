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
const SIN_PARCIAL = new Set(['enum', 'const', 'not', 'if', 'contains', 'uniqueItems']);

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

  constructor(readonly raiz: Esquema, private readonly unknownValue?: (value: unknown) => boolean,
    private readonly optionTypesOnly = false) {}

  private hasUnknown(value: unknown): boolean {
    return Boolean(this.unknownValue?.(value)) || (!!value && typeof value === 'object' &&
      Object.values(value).some((part) => this.hasUnknown(part)));
  }

  private readonly repr = (valor: unknown): string => pyRepr(valor);

  /** Los mensajes de error de `dato`, en el orden de `iter_errors`. */
  errores(dato: any, esquema: Esquema = this.raiz): string[] {
    const salida: string[] = [];
    this.recorrer(esquema, dato, salida);
    return salida;
  }

  /** Si `dato` no tiene ningún error: para en el primero y no escribe mensajes. */
  valido(dato: any, esquema: Esquema = this.raiz): boolean {
    return this.recorrer(esquema, dato, undefined);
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

  /** Recorre `esquema` sobre `dato` en el orden de `iter_errors`. Con `salida`, apunta cada error y sigue; sin ella
   * (desde `valido`), para en el primero. Devuelve `false` si hay que parar. Sin generadores: el Babel de las apps los
   * envuelve en más generadores, uno por palabra clave. */
  private recorrer(esquema: Esquema, dato: any, salida: string[] | undefined): boolean {
    if (this.unknownValue?.(dato)) return true;
    const parcial = this.unknownValue !== undefined && this.hasUnknown(dato);
    if (esquema === true) return true;
    if (esquema === false) {
      if (!salida) return false;
      salida.push(`False schema does not allow ${this.repr(dato)}`);
      return true;
    }
    if (!isObj(esquema)) return true;
    for (const clave of Object.keys(esquema)) {
      if (this.optionTypesOnly && !OPTION_TYPE_KEYWORDS.has(clave)) continue;
      if (parcial && SIN_PARCIAL.has(clave)) continue;
      if (!this.palabra(esquema, clave, esquema[clave], dato, salida, parcial)) return false;
    }
    return true;
  }

  /** Una palabra clave de `esquema` (`clave`, con valor `v`) sobre `dato`. Va aparte de `recorrer` para que el Babel de
   * las apps no envuelva cada vuelta del bucle en una función. */
  private palabra(esquema: Esquema, clave: string, v: any, dato: any, salida: string[] | undefined, parcial: boolean): boolean {
    switch (clave) {
      case '$ref':
        if (!this.recorrer(this.resolver(v), dato, salida)) return false;
        break;
      case 'type': {
        const tipos: string[] = Array.isArray(v) ? v : [v];
        if (!tipos.some((t) => esTipo(dato, t))) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is not of type ${tipos.map(this.repr).join(', ')}`);
        }
        break;
      }
      case 'properties':
        if (isObj(dato)) {
          for (const prop of Object.keys(v)) {
            if (Object.prototype.hasOwnProperty.call(dato, prop) && !this.recorrer(v[prop], dato[prop], salida)) return false;
          }
        }
        break;
      case 'patternProperties':
        if (isObj(dato)) {
          for (const patron of Object.keys(v)) {
            for (const k of Object.keys(dato)) {
              if (regexDePython(patron).test(k) && !this.recorrer(v[patron], dato[k], salida)) return false;
            }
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
            for (const k of extras) if (!this.recorrer(v, dato[k], salida)) return false;
          } else if (v === false && extras.length) {
            if (!salida) return false;
            const orden = [...extras].sort(cmpStr);
            salida.push(patrones.length
              ? `${orden.map(this.repr).join(', ')} ${orden.length === 1 ? 'does' : 'do'} not match any of the regexes: `
                + [...patrones].sort(cmpStr).map(this.repr).join(', ')
              : `Additional properties are not allowed (${orden.map(this.repr).join(', ')} ${orden.length === 1 ? 'was' : 'were'} unexpected)`);
          }
        }
        break;
      case 'required':
        if (isObj(dato)) {
          for (const prop of v) {
            if (!Object.prototype.hasOwnProperty.call(dato, prop)) {
              if (!salida) return false;
              salida.push(`${this.repr(prop)} is a required property`);
            }
          }
        }
        break;
      case 'propertyNames':
        if (isObj(dato)) for (const k of Object.keys(dato)) if (!this.recorrer(v, k, salida)) return false;
        break;
      case 'allOf':
        for (const sub of v) if (!this.recorrer(sub, dato, salida)) return false;
        break;
      case 'anyOf':
        if (!v.some((sub: Esquema) => this.valido(dato, sub))) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is not valid under any of the given schemas`);
        }
        break;
      case 'oneOf': {
        // Al proyectar sólo tipos y enum, varias ramas pueden admitir la misma opción.
        if (this.optionTypesOnly) {
          if (!v.some((sub: Esquema) => this.valido(dato, sub))) {
            if (!salida) return false;
            salida.push(`${this.repr(dato)} is not valid under any of the given schemas`);
          }
          break;
        }
        if (parcial) break;
        const primero = v.findIndex((sub: Esquema) => this.valido(dato, sub));
        if (primero < 0) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is not valid under any of the given schemas`);
          break;
        }
        const mas = v.slice(primero + 1).filter((sub: Esquema) => this.valido(dato, sub));
        if (mas.length) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is valid under each of ${[...mas, v[primero]].map(this.repr).join(', ')}`);
        }
        break;
      }
      case 'not':
        if (this.valido(dato, v)) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} should not be valid under ${this.repr(v)}`);
        }
        break;
      case 'if':
        if (this.valido(dato, v)) {
          if ('then' in esquema && !this.recorrer(esquema.then, dato, salida)) return false;
        } else if ('else' in esquema && !this.recorrer(esquema.else, dato, salida)) return false;
        break;
      case 'enum':
        if (!v.some((x: any) => igual(x, dato))) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is not one of ${this.repr(v)}`);
        }
        break;
      case 'const':
        if (!igual(dato, v)) {
          if (!salida) return false;
          salida.push(`${this.repr(v)} was expected`);
        }
        break;
      case 'prefixItems':
        if (Array.isArray(dato)) {
          for (let i = 0; i < Math.min(dato.length, v.length); i++) if (!this.recorrer(v[i], dato[i], salida)) return false;
        }
        break;
      case 'items':
        if (Array.isArray(dato)) {
          const prefijo = Array.isArray(esquema.prefixItems) ? esquema.prefixItems.length : 0;
          const extra = dato.length - prefijo;
          if (extra <= 0) break;
          if (v === false) {
            const resto = extra !== 1 ? dato.slice(prefijo) : dato[prefijo];
            if (!salida) return false;
            salida.push(`Expected at most ${prefijo} ${prefijo !== 1 ? 'items' : 'item'} but found ${extra} extra: ${this.repr(resto)}`);
          } else {
            for (let i = prefijo; i < dato.length; i++) if (!this.recorrer(v, dato[i], salida)) return false;
          }
        }
        break;
      case 'minItems':
        if (Array.isArray(dato) && dato.length < v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'is too short'}`);
        }
        break;
      case 'maxItems':
        if (Array.isArray(dato) && dato.length > v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`);
        }
        break;
      case 'uniqueItems':
        if (v && Array.isArray(dato) && !unicos(dato)) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} has non-unique elements`);
        }
        break;
      case 'contains':
        if (Array.isArray(dato)) {
          const minimo = 'minContains' in esquema ? esquema.minContains : 1;
          const maximo = 'maxContains' in esquema ? esquema.maxContains : dato.length;
          let casan = 0;
          let demasiados = false;
          for (const x of dato) {
            if (this.valido(x, v) && ++casan > maximo) {
              if (!salida) return false;
              salida.push(`Too many items match the given schema (expected at most ${maximo})`);
              demasiados = true;
              break;
            }
          }
          if (demasiados || casan >= minimo) break;
          if (!salida) return false;
          salida.push(casan
            ? `Too few items match the given schema (expected at least ${minimo} but only ${casan} matched)`
            : `${this.repr(dato)} does not contain items matching the given schema`);
        }
        break;
      case 'pattern':
        if (typeof dato === 'string' && !regexDePython(v).test(dato)) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} does not match ${this.repr(v)}`);
        }
        break;
      case 'minLength':
        if (typeof dato === 'string' && cpLen(dato) < v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'is too short'}`);
        }
        break;
      case 'maxLength':
        if (typeof dato === 'string' && cpLen(dato) > v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'is too long'}`);
        }
        break;
      case 'minimum':
        if (typeof dato === 'number' && dato < v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is less than the minimum of ${this.repr(v)}`);
        }
        break;
      case 'maximum':
        if (typeof dato === 'number' && dato > v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is greater than the maximum of ${this.repr(v)}`);
        }
        break;
      case 'exclusiveMinimum':
        if (typeof dato === 'number' && dato <= v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is less than or equal to the minimum of ${this.repr(v)}`);
        }
        break;
      case 'exclusiveMaximum':
        if (typeof dato === 'number' && dato >= v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is greater than or equal to the maximum of ${this.repr(v)}`);
        }
        break;
      case 'multipleOf':
        if (typeof dato === 'number' && !multiploDe(dato, v)) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} is not a multiple of ${v}`);
        }
        break;
      case 'minProperties':
        if (isObj(dato) && Object.keys(dato).length < v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 1 ? 'should be non-empty' : 'does not have enough properties'}`);
        }
        break;
      case 'maxProperties':
        if (isObj(dato) && Object.keys(dato).length > v) {
          if (!salida) return false;
          salida.push(`${this.repr(dato)} ${v === 0 ? 'is expected to be empty' : 'has too many properties'}`);
        }
        break;
      case 'dependentRequired':
        if (isObj(dato)) {
          for (const prop of Object.keys(v)) {
            if (!(prop in dato)) continue;
            for (const otra of v[prop]) {
              if (!(otra in dato)) {
                if (!salida) return false;
                salida.push(`${this.repr(otra)} is a dependency of ${this.repr(prop)}`);
              }
            }
          }
        }
        break;
      case 'dependentSchemas':
        if (isObj(dato)) for (const prop of Object.keys(v)) if (prop in dato && !this.recorrer(v[prop], dato, salida)) return false;
        break;
      default:
        break;
    }
    return true;
  }
}
