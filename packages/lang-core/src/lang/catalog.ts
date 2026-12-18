/**
 * PACAI UI Lang component catalog, validation against pacai.ui/1 and normalization of ids and actions.
 * The specification and the vectors in this repository define the catalog's behavior.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CatalogDeclaration, LanguageVersion, ToolSpec, UINode } from '../types.ts';
import esquemaUi from './pacai-ui-1.schema.json' with { type: 'json' };
import { ORDER_KEYS, dateOf } from '../runtime/condition.ts';
import { asciiOf, floatRepr, hasKey, isObj, pyIter, sorted, strip, truthy } from './py.ts';
import { NO_RESULT, nodeQueries, queryField, queryProp, toolDeclarations, toolNode } from './tools.ts';
import { Validator } from './schema.ts';

export const MAX_NODES = 300;
export const MAX_DEPTH = 12;
export const BASE = ['Stack', 'Card', 'Text', 'Table', 'List', 'Button', 'Form', 'Input', 'Select', 'Chart', 'Image', 'Code'] as const;
export const WITH_CHILDREN = new Set(['Stack', 'Card', 'Form']);
export const EVENTS: Record<string, string[]> = {
  Card: ['press'], Table: ['row_press'], List: ['item_press'], Button: ['press'], Form: ['submit'], Input: ['change'],
  Select: ['change'],
};

// One example per base component for the prompt (key order follows Python: it comes out like this in the prompt).
export const BASE_EXAMPLES: Record<string, UINode[]> = {
  Stack: [{ id: 'fila', component: 'Stack', props: { direction: 'horizontal', gap: 'small' }, children: ['guardar', 'cancelar'] }],
  Card: [{ id: 'palta', component: 'Card', props: { title: 'Palta', meta: 'hoy · fruta', tags: ['fruta'], detail: 'Sube un 3 % esta semana.' },
    events: { press: { send: 'abrir_producto' } } }],
  Text: [{ id: 'nota', component: 'Text', props: { text: 'Precios por kilo', style: 'caption' } },
    { id: 'eleccion', component: 'Text', props: { text: { $: 'moneda' } } }],
  Table: [{ id: 'tickets', component: 'Table', props: {
    columns: [{ key: 'id', label: 'Id' }, { key: 'titulo', label: 'Título' }],
    rows: [{ id: 'T-1', titulo: 'Login falla' }] }, events: { row_press: { send: 'abrir_ticket' } } }],
  List: [{ id: 'tareas', component: 'List', props: { items: [{ id: 't1', title: 'Comprar palta', subtitle: 'hoy' }] },
    events: { item_press: { send: 'ver_tarea' } } }],
  Button: [{ id: 'guardar', component: 'Button', props: { label: 'Guardar', variant: 'primary' },
    events: { press: { send: 'guardar', with: ['nombre'] } } },
  { id: 'abrir_nota', component: 'Button', props: { label: 'Abrir fuente' },
    events: { press: { open_url: 'https://ejemplo.pe/nota' } } }],
  Form: [{ id: 'contacto', component: 'Form', props: { submit_label: 'Mandar' },
    children: ['correo', 'mensaje'], events: { submit: { send: 'contacto', with: ['correo', 'mensaje'] } } }],
  Input: [{ id: 'correo', component: 'Input', props: { name: 'correo', label: 'Correo', kind: 'email', required: true } },
    { id: 'mensaje', component: 'Input', props: { name: 'mensaje', label: 'Mensaje', kind: 'multiline' } },
    { id: 'cantidad', component: 'Input', props: { name: 'cantidad', label: 'Cantidad', kind: 'number', placeholder: 'p. ej. 20' } },
    { id: 'fecha', component: 'Input', props: { name: 'fecha', label: 'Fecha', kind: 'date' } }],
  Select: [{ id: 'moneda', component: 'Select', props: { name: 'moneda', label: 'Moneda', required: true, options: [
    { value: 'pen', label: 'Soles' }, { value: 'usd', label: 'Dólares' }] } }],
  Chart: [{ id: 'ventas', component: 'Chart', props: { kind: 'line', labels: ['ene', 'feb'],
    series: [{ name: 'Palta', values: [6.2, 6.4] }] } }],
  Image: [{ id: 'foto', component: 'Image', props: { src: 'https://ejemplo.pe/palta.png', alt: 'Palta' } }],
  Code: [{ id: 'codigo', component: 'Code', props: { code: 'print("hola")', language: 'python' } }],
};
export const GRID_EXAMPLE: UINode = { id: 'tarjetas', component: 'Stack', props: { direction: 'grid', gap: 'small' }, children: ['palta'] };

export { asciiOf } from './py.ts';

function normalizeAction(action: any, version: LanguageVersion): any {
  if (!isObj(action)) return action;
  const output: Record<string, any> = { ...action };
  if (typeof output.send === 'string') output.send = asciiOf(output.send, true);
  if (Array.isArray(output.with)) output.with = output.with.map((k: any) => (typeof k === 'string' ? asciiOf(k) : k));
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(output, 'call') && isObj(output.with)) {
    output.with = Object.fromEntries(Object.entries(output.with)
      .map(([arg, key]) => [arg, typeof key === 'string' ? asciiOf(key) : key]));
  }
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(output, 'call') && isObj(output.fromItem)) {
    const entries = Object.entries(output.fromItem).map(([arg, field]) => [asciiOf(arg), field] as const);
    // Keeps the invalid map if two arguments collide. Validation will reject it.
    if (new Set(entries.map(([key]) => key)).size === entries.length) output.fromItem = Object.fromEntries(entries);
  }
  if (isObj(output.set)) {
    const set: Record<string, any> = {};
    for (const k of Object.keys(output.set)) set[asciiOf(k)] = output.set[k];
    output.set = set;
  }
  return output;
}

/** `ui.eventos_en_ascii`: the names in `send`, `with` and `set` in ASCII. */
export function asciiEvents(events: Record<string, any>, version: LanguageVersion = '1.0'): Record<string, any> {
  const output: Record<string, any> = {};
  for (const event of Object.keys(events)) {
    const spec = events[event];
    output[event] = Array.isArray(spec) ? spec.map((action) => normalizeAction(action, version)) : normalizeAction(spec, version);
  }
  return output;
}

/** `ui._plano`: a value as comparable text (NFC, trimmed, lowercase; integers without decimals). */
export function plain(value: any): string {
  let text: string;
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') text = value ? 'true' : 'false';
  else if (typeof value === 'number') {
    if (Number.isInteger(value)) text = Number.isSafeInteger(value) ? String(value) : BigInt(value).toString();
    else text = floatRepr(value);
  } else if (typeof value === 'string') text = value;
  else return '';
  return strip(text.normalize('NFC')).toLowerCase();
}

const VALIDATORS = new Map<string, Validator>();
// The published schema is the 1.5 one. `ifErrors` explains how the operators combine, instead of its `anyOf`.
const { anyOf: _combinations, ...SI } = esquemaUi.$defs.si;
/** `si` up to 1.4: only `es`. */
const IF_EQUALS_ONLY = { type: 'object', properties: { $: SI.properties.$, es: { type: 'string' } }, required: ['$', 'es'], additionalProperties: false };

/** `ui.errores_de`: the errors of `value` against the schema's `$defs/<definition>`, in Python's order. With `soloEs`,
 * that schema's `si` is the one for readings up to 1.4. */
export function definitionErrors(definition: string, value: any, soloEs = false): string[] {
  const key = (soloEs ? '1.4 ' : '') + definition;
  let v = VALIDATORS.get(key);
  if (!v) {
    const $defs = { ...esquemaUi.$defs, si: soloEs ? IF_EQUALS_ONLY : SI };
    v = new Validator({ ...(esquemaUi as any), $defs, $ref: '#/$defs/' + definition });
    VALIDATORS.set(key, v);
  }
  return v.errors(value);
}

/** The errors of a result in the target of a base component: `rows`, `items` or `series`. */
export function targetErrors(component: string, value: unknown): string[] {
  const prop = queryProp(component);
  if (!prop || !Array.isArray(value)) return ['La consulta debe devolver una lista para este componente.'];
  return definitionErrors(`base_props/${component}/properties/${prop}`, value);
}

/** `queries` of a custom component: unique names of props in its schema. `si` belongs to the language. */
function checkQueries(name: string, spec: any): void {
  if (!isObj(spec) || spec.queries === undefined) return;
  const failure = (reason: string): never => { throw new Error(`Componente «${name}»: ${reason}`); };
  const { queries } = spec;
  if (!Array.isArray(queries) || new Set(queries).size !== queries.length) failure('queries debe ser una lista de nombres únicos de props.');
  const properties = isObj(spec.props) && isObj(spec.props.properties) ? spec.props.properties : {};
  for (const prop of queries) {
    if (typeof prop !== 'string' || prop === 'si' || !hasKey(properties, prop)) failure(`queries nombra «${String(prop)}», que no es una prop de su esquema.`);
  }
}

/** 1.5: what the schema does not say about a `si`: which operators go together and whether the dates exist. */
function ifCombinations(si: any): string[] {
  if (!isObj(si)) return [];
  const condition: any = si;
  const order = ORDER_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(condition, k));
  const texts = ['es', 'no'].filter((k) => Object.prototype.hasOwnProperty.call(condition, k));
  if (!order.length && !texts.length) return ['if lleva is, not, gt, lt, gte o lte.'];
  if (texts.length && order.length + texts.length > 1) return ['En if, is y not van solos.'];
  if (texts.some((k) => typeof condition[k] === 'number' && !Number.isFinite(condition[k]))) return ['El valor de if no es un número finito.'];
  const limits = order.map((k) => condition[k]);
  if (new Set(limits.map((x) => typeof x)).size > 1) return ['Los límites de if son todos números o todos fechas AAAA-MM-DD.'];
  const bad = limits.find((x) => typeof x === 'number' ? !Number.isFinite(x) : /^\d{4}-\d{2}-\d{2}$/.test(x) && dateOf(x) === null);
  return bad === undefined ? [] : [typeof bad === 'number' ? 'Un límite de if no es un número finito.' : `${bad} no es una fecha.`];
}

/** The errors of a `si`. */
export function ifErrors(si: any, soloEs = false): string[] {
  return [...definitionErrors('si', si, soloEs), ...(soloEs ? [] : ifCombinations(si))];
}

function acciones(spec: any): any[] {
  return Array.isArray(spec) ? spec : [spec];
}

export class CatalogCore {
  readonly base: boolean;
  readonly propios: Record<string, any>;
  readonly acciones: Set<string>;
  readonly max_nodos: number;
  readonly max_profundidad: number;
  /** Declarative pieces are always off in this core. */
  readonly piezas = false;
  /** Readings up to 1.4: `si` only accepts `es`. */
  readonly soloEs: boolean = false;
  readonly tools: Readonly<Record<string, ToolSpec>>;
  private readonly validators = new Map<string, Validator>();

  /** `Catalogo.de(declaracion, entorno={})`: lang on, no pieces. `ampliado`: with the queries of reading 1.5. */
  constructor(private readonly declaration?: CatalogDeclaration | null, readonly version: LanguageVersion = '1.0',
    tools?: Readonly<Record<string, ToolSpec>>, readonly ampliado = true) {
    const d: any = declaration ?? {};
    this.tools = tools ?? toolDeclarations(d.tools);
    const limits = truthy(d.limits) ? d.limits : {};
    this.base = ('catalog' in d ? d.catalog : 'base') === 'base';
    this.propios = { ...(d.components ?? {}) };
    if (!tools) for (const [name, spec] of Object.entries(this.propios)) checkQueries(name, spec);
    this.acciones = new Set('actions' in d ? d.actions : ['send', 'set', 'open_url']);
    this.max_nodos = 'max_nodes' in limits ? limits.max_nodes : MAX_NODES;
    this.max_profundidad = 'max_depth' in limits ? limits.max_depth : MAX_DEPTH;
  }

  /** The catalog used to read a view of that version. `ampliado` only counts in 1.1, the version that has queries. */
  forVersion(version: LanguageVersion, ampliado = this.ampliado): CatalogCore {
    return version === this.version && (version === '1.0' || ampliado === this.ampliado) ? this
      : new CatalogCore(this.declaration, version, this.tools, ampliado).paraCondiciones(!this.soloEs);
  }

  /** The props a custom component declares in `queries`. */
  private customQueries(name: string): readonly string[] {
    return (this.ampliado && hasKey(this.propios, name) && this.propios[name]?.queries) || [];
  }

  /** The custom components that declare `queries`, with their props. */
  consultasDeclaradas(): Record<string, readonly string[]> {
    return Object.fromEntries(Object.keys(this.propios).flatMap((name): Array<[string, readonly string[]]> => {
      const props = this.customQueries(name);
      return props.length ? [[name, props]] : [];
    }));
  }

  /** `Component.prop` for everything that accepts a query in this catalog. */
  private queryTargets(): string[] {
    return this.componentes().flatMap((name) => this.queryProps(name).map((prop) => `${name}.${prop}`));
  }

  /** A component's props that accept a query: those in `queries` or, in base ones, `rows`, `items` and `series`. */
  queryProps(name: string): readonly string[] {
    const customProps = this.customQueries(name);
    const base = queryProp(name);
    return customProps.length || !base ? customProps : [base];
  }

  /** 1.5: a node's `field` errors. When `notes` is given, it writes the missing one if only one fits and logs it there. */
  private fieldErrors(node: UINode, notes?: string[]): string[] {
    if (!this.ampliado) return [];
    const customProps = this.customQueries(node.component);
    return nodeQueries(node, this.queryProps(node.component)).flatMap(([prop, query]) => {
      const spec = hasKey(this.tools, query.tool) ? this.tools[query.tool] : undefined;
      if (spec?.kind !== 'query') return [];
      const schema: any = customProps.includes(prop) ? this.propios[node.component].props : undefined;
      const { error, single } = queryField(query, spec.outputSchema, schema && { root: schema, schema: schema.properties[prop] });
      if (!notes || single === undefined) return error ? [error] : [];
      node.props![prop] = { ...query, field: single };
      notes.push(`${node.id}: a la consulta de ${prop} le faltaba field; el único campo que encaja es ${single}.`);
      return [];
    });
  }

  /** Fills in the missing `field` in the node's queries and returns the notes. */
  completarField(node: UINode): string[] {
    const notes: string[] = [];
    this.fieldErrors(node, notes);
    return notes;
  }

  /** Why the value a query brings is not valid in that prop. */
  queryErrors(name: string, prop: string, value: unknown): string[] {
    if (!this.customQueries(name).includes(prop)) return targetErrors(name, value);
    try {
      return this.validatorOf(name).errors(value, this.propios[name].props.properties[prop]);
    } catch {
      return [`El esquema de ${name}.${prop} no pudo evaluar el valor.`];
    }
  }

  /** This catalog with the 1.5 conditions in `si` (`extended`) or only with `es`. */
  paraCondiciones(extended: boolean): this {
    return this.soloEs === !extended ? this : Object.create(this, { soloEs: { value: !extended } });
  }

  componentes(): string[] {
    return [...(this.base ? BASE : []), ...Object.keys(this.propios)];
  }

  /** `withQuery`: the value of props with a query is not known until it arrives, so it is not checked. */
  private validatorOf(name: string, withQuery = false): Validator {
    const key = withQuery ? name + ' con consulta' : name;
    let v = this.validators.get(key);
    if (!v) {
      v = new Validator(this.propios[name].props, withQuery ? (value) => value === NO_RESULT : undefined);
      this.validators.set(key, v);
    }
    return v;
  }

  private declaresIf(name: string): boolean {
    const properties = this.propios[name]?.props?.properties;
    return isObj(properties) && Object.prototype.hasOwnProperty.call(properties, 'si');
  }

  /** `errores_del_nodo`: the node's schema, the catalog, a custom component's props and the actions. `si` belongs to
   * the language: if the custom schema does not declare it, it does not count as one of its props. With `ifInSchema`,
   * it counts, as up to 1.4.1. */
  erroresDelNodo(node: any, ifInSchema = false): string[] {
    const originals = node?.events;
    if (this.version === '1.1' && isObj(node)) {
      const checked = toolNode(node as unknown as UINode, this.tools, this.queryProps(node.component), this.ampliado, this.ampliado ? this.queryTargets() : []);
      const errors = checked.errors.length ? checked.errors : [...new Set(this.fieldErrors(node as unknown as UINode))];
      if (errors.length) return errors;
      node = checked.node;
    }
    const errors = definitionErrors('node', node, this.soloEs);
    if (!isObj(node)) return errors;
    const name: string = node.component;
    const custom = Object.prototype.hasOwnProperty.call(this.propios, name);
    if (!this.soloEs && !custom && isObj(node.props) && 'si' in node.props) errors.push(...ifCombinations(node.props.si));
    if (errors.length) return errors;
    if (!this.componentes().includes(name)) return ['El componente ' + name + ' no está en el catálogo del cliente.'];
    const events: Record<string, any> = node.events ?? {};
    if (custom) {
      const spec = this.propios[name];
      const props = { ...(node.props ?? {}) };
      const validator = this.validatorOf(name, this.customQueries(name).some((prop) => props[prop] === NO_RESULT));
      if (!ifInSchema && 'si' in props && !this.declaresIf(name)) {
        // Badly written, it is rejected with the real reason. In 1.4, an open schema lets it pass; the reader drops it.
        const failures = ifErrors(props.si, this.soloEs);
        if (failures.length && (!this.soloEs || !validator.isValid(props))) errors.push(...failures);
        delete props.si;
      }
      errors.push(...validator.errors(props));
      if (truthy(node.children) && !truthy(spec.children)) errors.push(name + ' no admite hijos.');
      const declared = new Set<string>(spec.events ?? []);
      const undeclared = Object.keys(events).filter((e) => !declared.has(e));
      if (undeclared.length) errors.push(name + ' no tiene los eventos ' + sorted(undeclared).join(', ') + '.');
      if ('change' in events && acciones(events.change).some((a) => Array.from(pyIter(a)).includes('send'))) {
        errors.push('change sólo admite set.');
      }
    }
    const used = new Set<string>();
    for (const [event, spec] of Object.entries(events)) {
      if (this.version === '1.1' && isObj(originals?.[event]) && Object.prototype.hasOwnProperty.call(originals[event], 'call')) continue;
      for (const a of acciones(spec)) for (const k of pyIter(a)) used.add(k);
    }
    used.delete('with');
    const undeclared = [...used].filter((k) => !this.acciones.has(k));
    if (undeclared.length) errors.push('El cliente no ejecuta las acciones ' + sorted(undeclared).join(', ') + '.');
    return errors;
  }

  /** The prompt's example nodes: the base ones and the `example` of each custom component that passes the catalog. */
  ejemplos(): UINode[] {
    const nodes: UINode[] = this.base ? BASE.flatMap((c) => BASE_EXAMPLES[c]) : [];
    for (const spec of Object.values(this.propios)) {
      const example = Array.isArray(spec?.example) ? spec.example : [];
      if (example.length && !example.some((n: any) => this.erroresDelNodo(n).length)) nodes.push(...example);
    }
    return nodes;
  }
}
