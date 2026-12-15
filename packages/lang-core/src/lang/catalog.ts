/**
 * Catálogo de componentes de PACAI UI Lang, validación contra pacai.ui/1 y normalización de ids y acciones.
 * La especificación y los vectores de este repositorio fijan el comportamiento del catálogo.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CatalogDeclaration, LanguageVersion, ToolSpec, UINode } from '../types.ts';
import esquemaUi from './pacai-ui-1.schema.json' with { type: 'json' };
import { asciiDe, floatRepr, isObj, pyIter, sorted, strip, truthy } from './py.ts';
import { toolDeclarations, toolNode } from './tools.ts';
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

/** `ui.errores_de`: los errores de `dato` contra `$defs/<definicion>` del esquema, en el orden de Python. */
export function erroresDe(definicion: string, dato: any): string[] {
  let v = VALIDADORES.get(definicion);
  if (!v) {
    v = new Validador({ ...(esquemaUi as any), $ref: '#/$defs/' + definicion });
    VALIDADORES.set(definicion, v);
  }
  return v.errores(dato);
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
  readonly tools: Readonly<Record<string, ToolSpec>>;
  private readonly validadores = new Map<string, Validador>();

  /** `Catalogo.de(declaracion, entorno={})`: lang encendido, sin piezas. */
  constructor(private readonly declaracion?: CatalogDeclaration | null, readonly version: LanguageVersion = '1.0',
    tools?: Readonly<Record<string, ToolSpec>>) {
    const d: any = declaracion ?? {};
    this.tools = tools ?? toolDeclarations(d.tools);
    const limites = truthy(d.limits) ? d.limits : {};
    this.base = ('catalog' in d ? d.catalog : 'base') === 'base';
    this.propios = { ...(d.components ?? {}) };
    this.acciones = new Set('actions' in d ? d.actions : ['send', 'set', 'open_url']);
    this.max_nodos = 'max_nodes' in limites ? limites.max_nodes : MAX_NODOS;
    this.max_profundidad = 'max_depth' in limites ? limites.max_depth : MAX_PROFUNDIDAD;
  }

  forVersion(version: LanguageVersion): Catalogo {
    return version === this.version ? this : new Catalogo(this.declaracion, version, this.tools);
  }

  componentes(): string[] {
    return [...(this.base ? BASE : []), ...Object.keys(this.propios)];
  }

  private validadorDe(nombre: string): Validador {
    let v = this.validadores.get(nombre);
    if (!v) {
      v = new Validador(this.propios[nombre].props);
      this.validadores.set(nombre, v);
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
      const checked = toolNode(nodo as unknown as UINode, this.tools);
      if (checked.errors.length) return checked.errors;
      nodo = checked.node;
    }
    const errores = erroresDe('node', nodo);
    if (errores.length || !isObj(nodo)) return errores;
    const nombre: string = nodo.component;
    if (!this.componentes().includes(nombre)) return ['El componente ' + nombre + ' no está en el catálogo del cliente.'];
    const eventos: Record<string, any> = nodo.events ?? {};
    if (Object.prototype.hasOwnProperty.call(this.propios, nombre)) {
      const spec = this.propios[nombre];
      const props = { ...(nodo.props ?? {}) };
      const validador = this.validadorDe(nombre);
      if (!siEnEsquema && 'si' in props && !this.declaraSi(nombre)) {
        // Mal escrita, un esquema abierto la deja pasar y el lector la quita. Uno cerrado la rechaza, con el motivo de verdad.
        const fallos = erroresDe('si', props.si);
        if (fallos.length && !validador.valido(props)) errores.push(...fallos);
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
