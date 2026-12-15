/**
 * Catálogo de componentes de PACAI UI Lang, validación contra pacai.ui/1 y normalización de ids y acciones.
 * La especificación y los vectores de este repositorio fijan el comportamiento del catálogo.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CatalogDeclaration, LanguageVersion, ToolSpec, UINode } from '../types.ts';
import esquemaUi from './pacai-ui-1.schema.json' with { type: 'json' };
import { ORDER_KEYS, dateOf } from '../runtime/condition.ts';
import { asciiDe, floatRepr, hasKey, isObj, pyIter, sorted, strip, truthy } from './py.ts';
import { SIN_RESULTADO, nodeQueries, queryField, queryProp, toolDeclarations, toolNode } from './tools.ts';
import { Validador } from './schema.ts';

export const MAX_NODOS = 300;
export const MAX_PROFUNDIDAD = 12;
export const BASE = ['Stack', 'Card', 'Text', 'Table', 'List', 'Button', 'Form', 'Input', 'Select', 'Chart', 'Image', 'Code'] as const;
export const CON_HIJOS = new Set(['Stack', 'Card', 'Form']);
export const EVENTOS: Record<string, string[]> = {
  Card: ['press'], Table: ['row_press'], List: ['item_press'], Button: ['press'], Form: ['submit'], Input: ['change'],
  Select: ['change'],
};

// Un ejemplo por componente base para el prompt (el orden de las claves es el de Python: sale así en el prompt).
export const EJEMPLOS_BASE: Record<string, UINode[]> = {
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
export const EJEMPLO_REJILLA: UINode = { id: 'tarjetas', component: 'Stack', props: { direction: 'grid', gap: 'small' }, children: ['palta'] };

export { asciiDe } from './py.ts';

function normalizarAccion(accion: any, version: LanguageVersion): any {
  if (!isObj(accion)) return accion;
  const salida: Record<string, any> = { ...accion };
  if (typeof salida.send === 'string') salida.send = asciiDe(salida.send, true);
  if (Array.isArray(salida.with)) salida.with = salida.with.map((k: any) => (typeof k === 'string' ? asciiDe(k) : k));
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(salida, 'call') && isObj(salida.with)) {
    salida.with = Object.fromEntries(Object.entries(salida.with)
      .map(([arg, key]) => [arg, typeof key === 'string' ? asciiDe(key) : key]));
  }
  if (version === '1.1' && Object.prototype.hasOwnProperty.call(salida, 'call') && isObj(salida.fromItem)) {
    const entries = Object.entries(salida.fromItem).map(([arg, field]) => [asciiDe(arg), field] as const);
    // Conserva el mapa inválido si dos argumentos colisionan. La validación lo rechazará.
    if (new Set(entries.map(([key]) => key)).size === entries.length) salida.fromItem = Object.fromEntries(entries);
  }
  if (isObj(salida.set)) {
    const set: Record<string, any> = {};
    for (const k of Object.keys(salida.set)) set[asciiDe(k)] = salida.set[k];
    salida.set = set;
  }
  return salida;
}

/** `ui.eventos_en_ascii`: los nombres de `send`, `with` y `set` en ASCII. */
export function eventosEnAscii(eventos: Record<string, any>, version: LanguageVersion = '1.0'): Record<string, any> {
  const salida: Record<string, any> = {};
  for (const evento of Object.keys(eventos)) {
    const spec = eventos[evento];
    salida[evento] = Array.isArray(spec) ? spec.map((action) => normalizarAccion(action, version)) : normalizarAccion(spec, version);
  }
  return salida;
}

/** `ui._plano`: un valor como texto que se compara (NFC, sin bordes, en minúsculas; enteros sin decimales). */
export function plano(valor: any): string {
  let texto: string;
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'boolean') texto = valor ? 'true' : 'false';
  else if (typeof valor === 'number') {
    if (Number.isInteger(valor)) texto = Number.isSafeInteger(valor) ? String(valor) : BigInt(valor).toString();
    else texto = floatRepr(valor);
  } else if (typeof valor === 'string') texto = valor;
  else return '';
  return strip(texto.normalize('NFC')).toLowerCase();
}

const VALIDADORES = new Map<string, Validador>();
// El esquema publicado es el de la 1.5. Cómo se combinan los operadores lo explica `erroresDeSi`, en vez de su `anyOf`.
const { anyOf: _combinaciones, ...SI } = esquemaUi.$defs.si;
/** `si` hasta la 1.4: sólo `es`. */
const SI_SOLO_ES = { type: 'object', properties: { $: SI.properties.$, es: { type: 'string' } }, required: ['$', 'es'], additionalProperties: false };

/** `ui.errores_de`: los errores de `dato` contra `$defs/<definicion>` del esquema, en el orden de Python. Con `soloEs`, el
 * `si` de ese esquema es el de las lecturas hasta la 1.4. */
export function erroresDe(definicion: string, dato: any, soloEs = false): string[] {
  const clave = (soloEs ? '1.4 ' : '') + definicion;
  let v = VALIDADORES.get(clave);
  if (!v) {
    const $defs = { ...esquemaUi.$defs, si: soloEs ? SI_SOLO_ES : SI };
    v = new Validador({ ...(esquemaUi as any), $defs, $ref: '#/$defs/' + definicion });
    VALIDADORES.set(clave, v);
  }
  return v.errores(dato);
}

/** Los errores de un resultado en el destino de un componente base: `rows`, `items` o `series`. */
export function erroresDeDestino(componente: string, valor: unknown): string[] {
  const prop = queryProp(componente);
  if (!prop || !Array.isArray(valor)) return ['La consulta debe devolver una lista para este componente.'];
  return erroresDe(`base_props/${componente}/properties/${prop}`, valor);
}

/** `queries` de un componente propio: nombres únicos de props de su esquema. `si` es del lenguaje. */
function comprobarConsultas(nombre: string, spec: any): void {
  if (!isObj(spec) || spec.queries === undefined) return;
  const fallo = (motivo: string): never => { throw new Error(`Componente «${nombre}»: ${motivo}`); };
  const { queries } = spec;
  if (!Array.isArray(queries) || new Set(queries).size !== queries.length) fallo('queries debe ser una lista de nombres únicos de props.');
  const propiedades = isObj(spec.props) && isObj(spec.props.properties) ? spec.props.properties : {};
  for (const prop of queries) {
    if (typeof prop !== 'string' || prop === 'si' || !hasKey(propiedades, prop)) fallo(`queries nombra «${String(prop)}», que no es una prop de su esquema.`);
  }
}

/** 1.5: lo que el esquema no dice de un `si`: qué operadores van juntos y si las fechas existen. */
function combinacionDeSi(si: any): string[] {
  if (!isObj(si)) return [];
  const condicion: any = si;
  const orden = ORDER_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(condicion, k));
  const textos = ['es', 'no'].filter((k) => Object.prototype.hasOwnProperty.call(condicion, k));
  if (!orden.length && !textos.length) return ['si lleva es, no, mayor, menor, desde o hasta.'];
  if (textos.length && orden.length + textos.length > 1) return ['En si, es y no van solos.'];
  if (textos.some((k) => typeof condicion[k] === 'number' && !Number.isFinite(condicion[k]))) return ['El valor de si no es un número finito.'];
  const limites = orden.map((k) => condicion[k]);
  if (new Set(limites.map((x) => typeof x)).size > 1) return ['Los límites de si son todos números o todos fechas AAAA-MM-DD.'];
  const mala = limites.find((x) => typeof x === 'number' ? !Number.isFinite(x) : /^\d{4}-\d{2}-\d{2}$/.test(x) && dateOf(x) === null);
  return mala === undefined ? [] : [typeof mala === 'number' ? 'Un límite de si no es un número finito.' : `${mala} no es una fecha.`];
}

/** Los errores de un `si`. */
export function erroresDeSi(si: any, soloEs = false): string[] {
  return [...erroresDe('si', si, soloEs), ...(soloEs ? [] : combinacionDeSi(si))];
}

function acciones(spec: any): any[] {
  return Array.isArray(spec) ? spec : [spec];
}

export class Catalogo {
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
  private readonly validadores = new Map<string, Validador>();

  /** `Catalogo.de(declaracion, entorno={})`: lang encendido, sin piezas. `ampliado`: con las consultas de la lectura 1.5. */
  constructor(private readonly declaracion?: CatalogDeclaration | null, readonly version: LanguageVersion = '1.0',
    tools?: Readonly<Record<string, ToolSpec>>, readonly ampliado = true) {
    const d: any = declaracion ?? {};
    this.tools = tools ?? toolDeclarations(d.tools);
    const limites = truthy(d.limits) ? d.limits : {};
    this.base = ('catalog' in d ? d.catalog : 'base') === 'base';
    this.propios = { ...(d.components ?? {}) };
    if (!tools) for (const [nombre, spec] of Object.entries(this.propios)) comprobarConsultas(nombre, spec);
    this.acciones = new Set('actions' in d ? d.actions : ['send', 'set', 'open_url']);
    this.max_nodos = 'max_nodes' in limites ? limites.max_nodes : MAX_NODOS;
    this.max_profundidad = 'max_depth' in limites ? limites.max_depth : MAX_PROFUNDIDAD;
  }

  /** El catálogo con el que se lee una vista de esa versión. `ampliado` sólo cuenta en la 1.1, que es la que tiene consultas. */
  forVersion(version: LanguageVersion, ampliado = this.ampliado): Catalogo {
    return version === this.version && (version === '1.0' || ampliado === this.ampliado) ? this
      : new Catalogo(this.declaracion, version, this.tools, ampliado).paraCondiciones(!this.soloEs);
  }

  /** Las props que un componente propio declara en `queries`. */
  private consultasPropias(nombre: string): readonly string[] {
    return (this.ampliado && hasKey(this.propios, nombre) && this.propios[nombre]?.queries) || [];
  }

  /** Los componentes propios que declaran `queries`, con sus props. */
  consultasDeclaradas(): Record<string, readonly string[]> {
    return Object.fromEntries(Object.keys(this.propios).flatMap((nombre): Array<[string, readonly string[]]> => {
      const props = this.consultasPropias(nombre);
      return props.length ? [[nombre, props]] : [];
    }));
  }

  /** `Componente.prop` de todo lo que admite una consulta en este catálogo. */
  private destinosDeConsulta(): string[] {
    return this.componentes().flatMap((nombre) => this.queryProps(nombre).map((prop) => `${nombre}.${prop}`));
  }

  /** Las props de un componente que admiten una consulta: las de `queries` o, en los base, `rows`, `items` y `series`. */
  queryProps(nombre: string): readonly string[] {
    const propias = this.consultasPropias(nombre);
    const base = queryProp(nombre);
    return propias.length || !base ? propias : [base];
  }

  /** 1.5: los errores de `field` de un nodo. Con `completar`, escribe el que falta si sólo puede ser uno y lo anota en `notas`. */
  private erroresDeField(nodo: UINode, notas?: string[]): string[] {
    if (!this.ampliado) return [];
    const propias = this.consultasPropias(nodo.component);
    return nodeQueries(nodo, this.queryProps(nodo.component)).flatMap(([prop, query]) => {
      const spec = hasKey(this.tools, query.tool) ? this.tools[query.tool] : undefined;
      if (spec?.kind !== 'query') return [];
      const esquema: any = propias.includes(prop) ? this.propios[nodo.component].props : undefined;
      const { error, unico } = queryField(query, spec.outputSchema, esquema && { root: esquema, schema: esquema.properties[prop] });
      if (!notas || unico === undefined) return error ? [error] : [];
      nodo.props![prop] = { ...query, field: unico };
      notas.push(`${nodo.id}: a la consulta de ${prop} le faltaba field; el único campo que encaja es ${unico}.`);
      return [];
    });
  }

  /** Completa el `field` que falta en las consultas del nodo y devuelve las notas. */
  completarField(nodo: UINode): string[] {
    const notas: string[] = [];
    this.erroresDeField(nodo, notas);
    return notas;
  }

  /** Por qué no vale en esa prop el valor que trae una consulta. */
  queryErrors(nombre: string, prop: string, valor: unknown): string[] {
    if (!this.consultasPropias(nombre).includes(prop)) return erroresDeDestino(nombre, valor);
    try {
      return this.validadorDe(nombre).errores(valor, this.propios[nombre].props.properties[prop]);
    } catch {
      return [`El esquema de ${nombre}.${prop} no pudo evaluar el valor.`];
    }
  }

  /** Este catálogo con las condiciones de la 1.5 en `si` (`ampliadas`) o sólo con `es`. */
  paraCondiciones(ampliadas: boolean): this {
    return this.soloEs === !ampliadas ? this : Object.create(this, { soloEs: { value: !ampliadas } });
  }

  componentes(): string[] {
    return [...(this.base ? BASE : []), ...Object.keys(this.propios)];
  }

  /** `conConsulta`: el valor de las props con consulta no se sabe hasta que llega, así que no se comprueba. */
  private validadorDe(nombre: string, conConsulta = false): Validador {
    const clave = conConsulta ? nombre + ' con consulta' : nombre;
    let v = this.validadores.get(clave);
    if (!v) {
      v = new Validador(this.propios[nombre].props, conConsulta ? (valor) => valor === SIN_RESULTADO : undefined);
      this.validadores.set(clave, v);
    }
    return v;
  }

  private declaraSi(nombre: string): boolean {
    const propiedades = this.propios[nombre]?.props?.properties;
    return isObj(propiedades) && Object.prototype.hasOwnProperty.call(propiedades, 'si');
  }

  /** `errores_del_nodo`: el esquema del nodo, el catálogo, las props de un componente propio y las acciones. `si` es del
   * lenguaje: si el esquema propio no lo declara, no cuenta como una prop suya. Con `siEnEsquema`, cuenta, como hasta la 1.4.1. */
  erroresDelNodo(nodo: any, siEnEsquema = false): string[] {
    const originales = nodo?.events;
    if (this.version === '1.1' && isObj(nodo)) {
      const checked = toolNode(nodo as unknown as UINode, this.tools, this.queryProps(nodo.component), this.ampliado, this.ampliado ? this.destinosDeConsulta() : []);
      const errores = checked.errors.length ? checked.errors : [...new Set(this.erroresDeField(nodo as unknown as UINode))];
      if (errores.length) return errores;
      nodo = checked.node;
    }
    const errores = erroresDe('node', nodo, this.soloEs);
    if (!isObj(nodo)) return errores;
    const nombre: string = nodo.component;
    const propio = Object.prototype.hasOwnProperty.call(this.propios, nombre);
    if (!this.soloEs && !propio && isObj(nodo.props) && 'si' in nodo.props) errores.push(...combinacionDeSi(nodo.props.si));
    if (errores.length) return errores;
    if (!this.componentes().includes(nombre)) return ['El componente ' + nombre + ' no está en el catálogo del cliente.'];
    const eventos: Record<string, any> = nodo.events ?? {};
    if (propio) {
      const spec = this.propios[nombre];
      const props = { ...(nodo.props ?? {}) };
      const validador = this.validadorDe(nombre, this.consultasPropias(nombre).some((prop) => props[prop] === SIN_RESULTADO));
      if (!siEnEsquema && 'si' in props && !this.declaraSi(nombre)) {
        // Mal escrita se rechaza con el motivo de verdad. En la 1.4, un esquema abierto la deja pasar y el lector la quita.
        const fallos = erroresDeSi(props.si, this.soloEs);
        if (fallos.length && (!this.soloEs || !validador.valido(props))) errores.push(...fallos);
        delete props.si;
      }
      errores.push(...validador.errores(props));
      if (truthy(nodo.children) && !truthy(spec.children)) errores.push(nombre + ' no admite hijos.');
      const declarados = new Set<string>(spec.events ?? []);
      const fuera = Object.keys(eventos).filter((e) => !declarados.has(e));
      if (fuera.length) errores.push(nombre + ' no tiene los eventos ' + sorted(fuera).join(', ') + '.');
      if ('change' in eventos && acciones(eventos.change).some((a) => Array.from(pyIter(a)).includes('send'))) {
        errores.push('change sólo admite set.');
      }
    }
    const usadas = new Set<string>();
    for (const [event, spec] of Object.entries(eventos)) {
      if (this.version === '1.1' && isObj(originales?.[event]) && Object.prototype.hasOwnProperty.call(originales[event], 'call')) continue;
      for (const a of acciones(spec)) for (const k of pyIter(a)) usadas.add(k);
    }
    usadas.delete('with');
    const fuera = [...usadas].filter((k) => !this.acciones.has(k));
    if (fuera.length) errores.push('El cliente no ejecuta las acciones ' + sorted(fuera).join(', ') + '.');
    return errores;
  }

  /** Los nodos de ejemplo del prompt: los de la base y el `example` de cada propio que pasa el catálogo. */
  ejemplos(): UINode[] {
    const nodos: UINode[] = this.base ? BASE.flatMap((c) => EJEMPLOS_BASE[c]) : [];
    for (const spec of Object.values(this.propios)) {
      const ejemplo = Array.isArray(spec?.example) ? spec.example : [];
      if (ejemplo.length && !ejemplo.some((n: any) => this.erroresDelNodo(n).length)) nodos.push(...ejemplo);
    }
    return nodos;
  }
}
