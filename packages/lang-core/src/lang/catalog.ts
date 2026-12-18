/**
 * Catálogo de componentes de PACAI UI Lang, validación contra pacai.ui/1 y normalización de ids y acciones.
 * La especificación y los vectores de este repositorio fijan el comportamiento del catálogo.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CatalogDeclaration, LanguageVersion, ToolSpec, UINode } from '../types.ts';
import esquemaUi from './pacai-ui-1.schema.json' with { type: 'json' };
import { ORDER_KEYS, dateOf } from '../runtime/condition.ts';
import { asciiDe, floatRepr, hasKey, isObj, pyIter, sorted, strip, truthy } from './py.ts';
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

// Un ejemplo por componente base para el prompt (el orden de las claves es el de Python: sale así en el prompt).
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

export { asciiDe } from './py.ts';

function normalizeAction(action: any, version: LanguageVersion): any {
  if (!isObj(action)) return action;
  const output: Record<string, any> = { ...action };
  if (typeof output.send === 'string') output.send = asciiDe(output.send, true);
  if (Array.isArray(output.with)) output.with = output.with.map((k: any) => (typeof k === 'string' ? asciiDe(k) : k));
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(output, 'call') && isObj(output.with)) {
    output.with = Object.fromEntries(Object.entries(output.with)
      .map(([arg, key]) => [arg, typeof key === 'string' ? asciiDe(key) : key]));
  }
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(output, 'call') && isObj(output.fromItem)) {
    const entries = Object.entries(output.fromItem).map(([arg, field]) => [asciiDe(arg), field] as const);
    // Conserva el mapa inválido si dos argumentos colisionan. La validación lo rechazará.
    if (new Set(entries.map(([key]) => key)).size === entries.length) output.fromItem = Object.fromEntries(entries);
  }
  if (isObj(output.set)) {
    const set: Record<string, any> = {};
    for (const k of Object.keys(output.set)) set[asciiDe(k)] = output.set[k];
    output.set = set;
  }
  return output;
}

/** `ui.eventos_en_ascii`: los nombres de `send`, `with` y `set` en ASCII. */
export function asciiEvents(events: Record<string, any>, version: LanguageVersion = '1.0'): Record<string, any> {
  const output: Record<string, any> = {};
  for (const event of Object.keys(events)) {
    const spec = events[event];
    output[event] = Array.isArray(spec) ? spec.map((action) => normalizeAction(action, version)) : normalizeAction(spec, version);
  }
  return output;
}

/** `ui._plano`: un valor como texto que se compara (NFC, sin bordes, en minúsculas; enteros sin decimales). */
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
// El esquema publicado es el de la 1.5. Cómo se combinan los operadores lo explica `erroresDeSi`, en vez de su `anyOf`.
const { anyOf: _combinations, ...SI } = esquemaUi.$defs.si;
/** `si` hasta la 1.4: sólo `es`. */
const SI_SOLO_ES = { type: 'object', properties: { $: SI.properties.$, es: { type: 'string' } }, required: ['$', 'es'], additionalProperties: false };

/** `ui.errores_de`: los errores de `dato` contra `$defs/<definicion>` del esquema, en el orden de Python. Con `soloEs`, el
 * `si` de ese esquema es el de las lecturas hasta la 1.4. */
export function definitionErrors(definition: string, value: any, soloEs = false): string[] {
  const key = (soloEs ? '1.4 ' : '') + definition;
  let v = VALIDATORS.get(key);
  if (!v) {
    const $defs = { ...esquemaUi.$defs, si: soloEs ? SI_SOLO_ES : SI };
    v = new Validator({ ...(esquemaUi as any), $defs, $ref: '#/$defs/' + definition });
    VALIDATORS.set(key, v);
  }
  return v.errores(value);
}

/** Los errores de un resultado en el destino de un componente base: `rows`, `items` o `series`. */
export function targetErrors(component: string, value: unknown): string[] {
  const prop = queryProp(component);
  if (!prop || !Array.isArray(value)) return ['La consulta debe devolver una lista para este componente.'];
  return definitionErrors(`base_props/${component}/properties/${prop}`, value);
}

/** `queries` de un componente propio: nombres únicos de props de su esquema. `si` es del lenguaje. */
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

/** 1.5: lo que el esquema no dice de un `si`: qué operadores van juntos y si las fechas existen. */
function ifCombinations(si: any): string[] {
  if (!isObj(si)) return [];
  const condition: any = si;
  const order = ORDER_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(condition, k));
  const texts = ['es', 'no'].filter((k) => Object.prototype.hasOwnProperty.call(condition, k));
  if (!order.length && !texts.length) return ['if lleva is, not, gt, lt, gte o lte.'];
  if (texts.length && order.length + texts.length > 1) return ['En if, is y not van solos.'];
  if (texts.some((k) => typeof condition[k] === 'number' && !Number.isFinite(condition[k]))) return ['El valor de if no es un número finito.'];
  const limites = order.map((k) => condition[k]);
  if (new Set(limites.map((x) => typeof x)).size > 1) return ['Los límites de if son todos números o todos fechas AAAA-MM-DD.'];
  const mala = limites.find((x) => typeof x === 'number' ? !Number.isFinite(x) : /^\d{4}-\d{2}-\d{2}$/.test(x) && dateOf(x) === null);
  return mala === undefined ? [] : [typeof mala === 'number' ? 'Un límite de if no es un número finito.' : `${mala} no es una fecha.`];
}

/** Los errores de un `si`. */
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
  /** Las piezas declarativas van siempre apagadas en este núcleo. */
  readonly piezas = false;
  /** Las lecturas hasta la 1.4: `si` sólo admite `es`. */
  readonly soloEs: boolean = false;
  readonly tools: Readonly<Record<string, ToolSpec>>;
  private readonly validators = new Map<string, Validator>();

  /** `Catalogo.de(declaracion, entorno={})`: lang encendido, sin piezas. `ampliado`: con las consultas de la lectura 1.5. */
  constructor(private readonly declaration?: CatalogDeclaration | null, readonly version: LanguageVersion = '1.0',
    tools?: Readonly<Record<string, ToolSpec>>, readonly ampliado = true) {
    const d: any = declaration ?? {};
    this.tools = tools ?? toolDeclarations(d.tools);
    const limites = truthy(d.limits) ? d.limits : {};
    this.base = ('catalog' in d ? d.catalog : 'base') === 'base';
    this.propios = { ...(d.components ?? {}) };
    if (!tools) for (const [name, spec] of Object.entries(this.propios)) checkQueries(name, spec);
    this.acciones = new Set('actions' in d ? d.actions : ['send', 'set', 'open_url']);
    this.max_nodos = 'max_nodes' in limites ? limites.max_nodes : MAX_NODES;
    this.max_profundidad = 'max_depth' in limites ? limites.max_depth : MAX_DEPTH;
  }

  /** El catálogo con el que se lee una vista de esa versión. `ampliado` sólo cuenta en la 1.1, que es la que tiene consultas. */
  forVersion(version: LanguageVersion, ampliado = this.ampliado): CatalogCore {
    return version === this.version && (version === '1.0' || ampliado === this.ampliado) ? this
      : new CatalogCore(this.declaration, version, this.tools, ampliado).paraCondiciones(!this.soloEs);
  }

  /** Las props que un componente propio declara en `queries`. */
  private customQueries(name: string): readonly string[] {
    return (this.ampliado && hasKey(this.propios, name) && this.propios[name]?.queries) || [];
  }

  /** Los componentes propios que declaran `queries`, con sus props. */
  consultasDeclaradas(): Record<string, readonly string[]> {
    return Object.fromEntries(Object.keys(this.propios).flatMap((name): Array<[string, readonly string[]]> => {
      const props = this.customQueries(name);
      return props.length ? [[name, props]] : [];
    }));
  }

  /** `Componente.prop` de todo lo que admite una consulta en este catálogo. */
  private queryTargets(): string[] {
    return this.componentes().flatMap((name) => this.queryProps(name).map((prop) => `${name}.${prop}`));
  }

  /** Las props de un componente que admiten una consulta: las de `queries` o, en los base, `rows`, `items` y `series`. */
  queryProps(name: string): readonly string[] {
    const customProps = this.customQueries(name);
    const base = queryProp(name);
    return customProps.length || !base ? customProps : [base];
  }

  /** 1.5: los errores de `field` de un nodo. Con `completar`, escribe el que falta si sólo puede ser uno y lo anota en `notas`. */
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

  /** Completa el `field` que falta en las consultas del nodo y devuelve las notas. */
  completarField(node: UINode): string[] {
    const notes: string[] = [];
    this.fieldErrors(node, notes);
    return notes;
  }

  /** Por qué no vale en esa prop el valor que trae una consulta. */
  queryErrors(name: string, prop: string, value: unknown): string[] {
    if (!this.customQueries(name).includes(prop)) return targetErrors(name, value);
    try {
      return this.validatorOf(name).errores(value, this.propios[name].props.properties[prop]);
    } catch {
      return [`El esquema de ${name}.${prop} no pudo evaluar el valor.`];
    }
  }

  /** Este catálogo con las condiciones de la 1.5 en `si` (`ampliadas`) o sólo con `es`. */
  paraCondiciones(extended: boolean): this {
    return this.soloEs === !extended ? this : Object.create(this, { soloEs: { value: !extended } });
  }

  componentes(): string[] {
    return [...(this.base ? BASE : []), ...Object.keys(this.propios)];
  }

  /** `conConsulta`: el valor de las props con consulta no se sabe hasta que llega, así que no se comprueba. */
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

  /** `errores_del_nodo`: el esquema del nodo, el catálogo, las props de un componente propio y las acciones. `si` es del
   * lenguaje: si el esquema propio no lo declara, no cuenta como una prop suya. Con `siEnEsquema`, cuenta, como hasta la 1.4.1. */
  erroresDelNodo(node: any, ifInSchema = false): string[] {
    const originales = node?.events;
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
        // Mal escrita se rechaza con el motivo de verdad. En la 1.4, un esquema abierto la deja pasar y el lector la quita.
        const failures = ifErrors(props.si, this.soloEs);
        if (failures.length && (!this.soloEs || !validator.isValid(props))) errors.push(...failures);
        delete props.si;
      }
      errors.push(...validator.errores(props));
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
      if (this.version === '1.1' && isObj(originales?.[event]) && Object.prototype.hasOwnProperty.call(originales[event], 'call')) continue;
      for (const a of acciones(spec)) for (const k of pyIter(a)) used.add(k);
    }
    used.delete('with');
    const undeclared = [...used].filter((k) => !this.acciones.has(k));
    if (undeclared.length) errors.push('El cliente no ejecuta las acciones ' + sorted(undeclared).join(', ') + '.');
    return errors;
  }

  /** Los nodos de ejemplo del prompt: los de la base y el `example` de cada propio que pasa el catálogo. */
  ejemplos(): UINode[] {
    const nodes: UINode[] = this.base ? BASE.flatMap((c) => BASE_EXAMPLES[c]) : [];
    for (const spec of Object.values(this.propios)) {
      const example = Array.isArray(spec?.example) ? spec.example : [];
      if (example.length && !example.some((n: any) => this.erroresDelNodo(n).length)) nodes.push(...example);
    }
    return nodes;
  }
}
