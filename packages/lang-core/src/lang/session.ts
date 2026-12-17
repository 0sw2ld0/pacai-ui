/**
 * Separa los bloques del modelo y aplica PACAI UI Lang a las vistas de una sesión.
 * Los bloques pacai-ui con JSON se separan como tales. La sesión de PACAI UI Lang aplica los bloques de lenguaje.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LanguageVersion, ReaderCompatibility, ScreenState, UINode } from '../types.ts';
import { Catalogo } from './catalog.ts';
import { ESP, cpSlice, hasKey, pyEq, rstrip, splitWs, splitlines, strip } from './py.ts';
import { closesLong, fenceRepairs, isFenceNode, plainView, tolerantOpening } from './fence-repair.ts';
import type { RepairedFence } from './fence-repair.ts';
import {
  ErrorDeLinea, Flujo, aLang, aplicarCambio, enOrden, estadoDeSi, fichas, lecturaDeCambio, leerLinea, looksLikeProse, peticionDeValores, reintentoDeCambio,
  textoDe, valoresCorregidos,
} from './ui-lang.ts';
import type { Cambio } from './ui-lang.ts';
import { unirLineas } from './partidas.ts';
import { BLOQUE_CORTADO, completarCorte, corteDe, erroresDelCorte, leerCompletado, peticionDeCorte, pierdeNodos } from './corte.ts';
import type { Corte } from './corte.ts';
import { ampliada, clasificar, deshaceres, esParcial, parciales, seLee } from './parcial.ts';

const VALLA = 'pacai-ui';
export const NOMBRE = /^[a-z][a-z0-9_]*(?=\n?$)/;
// `view=` solo, en la línea siguiente a la valla.
const VIEW_SUELTO = new RegExp(`^[${ESP}]*view=([a-z][a-z0-9_]*)[${ESP}]*(?=\\n?$)`, 'u');
// La valla de un bloque: ```, ~~~, ::: y *** (sólo pegada al nombre del perfil). `$` de Python: también antes de un
// salto de línea final.
const MARCA = '(?<marca>```|~~~|:::|\\*\\*\\*)';
const ATTRS = `(?:(?<lang>-lang(?<v11>-1[.]1)?)|(?<alias>-1[.]1))?(?<attrs>(?:[${ESP}]+[a-z_]+=[^${ESP}]+)*)[${ESP}]*(?=\\n?$)`;
const APERTURA = new RegExp(`^[${ESP}]*${MARCA}${VALLA}${ATTRS}`, 'u');
const APERTURA_A_MEDIA_LINEA = new RegExp(`${MARCA}${VALLA}${ATTRS}`, 'u');
const OTRA_VALLA = new RegExp(`^[${ESP}]*\`\`\``, 'u');

export type Attrs = Record<string, string | boolean>;
export type Trozo = { type: 'text'; text: string } | { type: 'ui'; attrs: Attrs; lines: string[] };

function attrsDe(m: RegExpExecArray, compat: ReaderCompatibility = '1.0'): Attrs {
  const attrs: Attrs = {};
  for (const a of splitWs(m.groups!.attrs)) {
    const k = a.indexOf('=');
    attrs[a.slice(0, k)] = a.slice(k + 1);
  }
  if (m.groups!.lang || m.groups!.alias) attrs.lang = true;
  if (m.groups!.v11 || m.groups!.alias) attrs.lang11 = true;
  if (m.groups!.alias) attrs.alias11 = true;
  return attrs.lang ? plainView(attrs, compat) : attrs;
}

/** Los atributos y la marca de una valla del perfil dentro de un bloque todavía abierto, o null. */
function reapertura(linea: string, lang: boolean, v11: boolean, catalogo: Catalogo | undefined, compat: ReaderCompatibility): [Attrs, string] | null {
  const abre = APERTURA.exec(linea) ?? APERTURA_A_MEDIA_LINEA.exec(linea);
  if (abre === null) {
    const tolerada = lang ? tolerantOpening(linea, catalogo, v11, compat) : null;
    return tolerada?.mode === 'open' ? [tolerada.fence.attrs, tolerada.fence.marker] : null;
  }
  if (abre.groups!.alias || (abre.groups!.lang && !lang) || (abre.groups!.v11 && !v11)) return null;
  return [attrsDe(abre, compat), abre.groups!.marca];
}

/** La línea que cierra un bloque abierto con `marca`. */
function cierra(linea: string, marca: string): boolean {
  const texto = strip(linea);
  if (marca === '***') return texto === '***' || texto === '```';
  return marca === '```' ? texto === marca : closesLong(texto, marca) || texto.startsWith(marca);
}

/** `ui.partir`: trozos del texto del modelo, `text` o `ui` (atributos y líneas). Una valla sin cerrar llega al
 * final. Con `lang`, una valla ```pacai-ui-lang lleva `lang: true` en sus atributos. */
export function partir(texto: string, lang = true, v11 = true, catalogo?: Catalogo, compat: ReaderCompatibility = '1.5'): Trozo[] {
  return partirConEstado(texto, lang, v11, true, catalogo, compat).trozos;
}

/** `partir` y si el último trozo `ui` sigue abierto (su valla no se cerró): lo que necesita quien lee la respuesta
 * mientras llega. Mismo recorrido que `partir`, línea a línea y sin mirar adelante. */
export function partirConEstado(texto: string, lang = true, v11 = true, final = false, catalogoDado?: Catalogo, compat: ReaderCompatibility = '1.5'):
  { trozos: Trozo[]; abierto: boolean; pendiente: boolean } {
  const catalogo = catalogoDado?.paraCondiciones(ampliada(compat));
  const trozos: Trozo[] = [];
  let textoActual: string[] = [];
  let ui: [Attrs, string[]] | null = null;
  let marca = '';
  let enCodigo = false;                      // dentro de otro bloque ``` (que no es pacai-ui)
  let reparable: { valla: RepairedFence; original: string[]; delante: string } | null = null;
  let marcaJson = '';
  // Una apertura canónica manda siempre: lo ignorado antes no puede tragarse la pantalla que viene después.
  const canonica = (linea: string): boolean => {
    const abre = compat !== '1.0' ? APERTURA.exec(linea) : null;
    return abre !== null && !abre.groups!.alias && (lang || !abre.groups!.lang) && (v11 || !abre.groups!.v11);
  };
  for (const linea of splitlines(texto, true)) {
    if (marcaJson && canonica(linea)) marcaJson = '';
    if (reparable && canonica(linea)) {
      textoActual.push(...reparable.original);
      reparable = null;
    }
    if (marcaJson) {
      textoActual.push(linea);
      if (cierra(linea, marcaJson)) marcaJson = '';
      continue;
    }
    if (reparable) {
      if (!strip(linea)) {
        reparable.original.push(linea);
        continue;
      }
      const { valla, original, delante } = reparable;
      reparable = null;
      const contenido = strip(linea);
      const cerrado = cierra(linea, valla.marker);
      const valido = compat !== '1.0' ? isFenceNode(linea, valla.version, catalogo)
        : !cerrado && !contenido.startsWith('{') && !contenido.startsWith('[');
      if (!valido) {
        textoActual.push(...original, linea);
        if (!cerrado) marcaJson = valla.marker;
        continue;
      }
      if (delante) textoActual.push(delante);
      if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
      textoActual = [];
      ui = [valla.attrs, []];
      marca = valla.marker;
    }
    if (ui === null) {
      let abre = APERTURA.exec(linea);
      let delante = '';
      if (!abre && !enCodigo) {
        const media = APERTURA_A_MEDIA_LINEA.exec(linea);
        if (media && strip(linea.slice(0, media.index)) && !linea.slice(0, media.index).includes('`')) {
          abre = media;
          delante = rstrip(linea.slice(0, media.index)) + '\n';
        }
      }
      if (abre && ((!lang && (abre.groups!.lang || abre.groups!.alias)) ||
        (!v11 && (abre.groups!.v11 || abre.groups!.alias)))) {
        abre = null;                         // sin el flag, una valla pacai-ui-lang es texto
        delante = '';
      }
      if (abre?.groups!.alias && compat === '1.0') {
        reparable = { valla: { marker: abre.groups!.marca, attrs: attrsDe(abre), version: '1.1', inline: '' },
          original: [linea], delante };
        continue;
      }
      if (abre && !abre.groups!.alias) {
        if (delante) textoActual.push(delante);
        if (textoActual.length) {
          trozos.push({ type: 'text', text: textoActual.join('') });
          textoActual = [];
        }
        ui = [attrsDe(abre, compat), []];
        marca = abre.groups!.marca;
      } else {
        let hallada = lang && !enCodigo ? tolerantOpening(linea, catalogo, v11, compat) : null;
        if (!hallada && lang && !enCodigo) {
          // «Aquí la tienes: ```pacai-ui-lang view= x»: detrás de una frase sólo vale la cabecera que no deja dudas.
          const corte = linea.search(/(?:```|~~~|:::)\s*pacai/i);
          const media = corte > 0 && !linea.slice(0, corte).includes('`') ? tolerantOpening(linea.slice(corte), catalogo, v11, compat) : null;
          if (media?.mode === 'open') {
            hallada = media;
            textoActual.push(rstrip(linea.slice(0, corte)) + '\n');
          }
        }
        if (hallada?.mode === 'wait') {
          reparable = { valla: hallada.fence, original: [linea], delante: '' };
          continue;
        }
        if (hallada) {
          if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
          textoActual = [];
          ui = [hallada.fence.attrs, hallada.fence.inline ? [hallada.fence.inline] : []];
          marca = hallada.fence.marker;
          continue;
        }
        if (OTRA_VALLA.test(linea)) enCodigo = !enCodigo;
        textoActual.push(linea);
      }
      continue;
    }
    const reabre = reapertura(linea, lang, v11, catalogo, compat);
    if (reabre !== null) {
      // Otra valla del perfil antes de cerrar ésta: si es la misma vista, gana el bloque nuevo; si es otra, éste se cierra.
      const [nuevos, otraMarca] = reabre;
      marca = otraMarca;
      if (nuevos.view === ui[0].view || !hasKey(ui[0], 'view')) nuevos.reabierto = true;
      else trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = [nuevos, []];
    } else if (cierra(linea, marca)) {
      trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = null;
    } else if (strip(linea)) {
      ui[1].push(rstrip(linea));             // la sangría se queda: dice de quién cuelga
    }
  }
  const abierto = ui !== null;
  if (ui !== null) trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
  if (final && reparable) textoActual.push(...reparable.original);
  if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
  if (lang && parciales(compat)) {
    // La valla `pacai-ui` es la del JSON. Con un nodo del lenguaje dentro, es que le falta `-lang`.
    for (const t of trozos) {
      if (t.type !== 'ui' || t.attrs.lang || !t.lines.length || !isFenceNode(t.lines[0], '1.0', catalogo)) continue;
      t.attrs = plainView({ ...t.attrs, lang: true }, compat);
      t.attrs.fenceRepair = `pacai-ui → pacai-ui-lang${typeof t.attrs.view === 'string' ? ` view=${t.attrs.view}` : ''}`;
    }
  }
  return { trozos, abierto, pendiente: reparable !== null && !final };
}

export interface ScreenUpdate {
  version?: LanguageVersion;
  view: string;
  op: 'replace' | 'patch';
  rev: number;
  nodes: UINode[];
  remove?: string[];
  state?: ScreenState;
  alt?: string;
}

export interface Vista {
  version?: LanguageVersion;
  rev: number;
  nodos: Map<string, UINode>;
  estado: ScreenState;
  /** 1.4: cómo estaba la vista antes de cada uno de sus últimos cambios, del más viejo al más nuevo. */
  historial: Array<Map<string, UINode>>;
  /** La última respuesta del modelo que la cambió. */
  turno: number | null;
}

/** Cuántos cambios recuerda cada vista. */
const MAX_HISTORIAL = 20;

export interface ReintentoDeVista {
  view: string;
  request: string;
  /** `cortada`: la corrección también llegó sin cerrar. */
  apply(text: string, cortada?: boolean): { data: ScreenUpdate | null; errors: string[]; repairs: string[] };
}

/** `ui.Vistas` con PACAI UI Lang: las pantallas de la sesión, su revisión, sus nodos y su estado de partida. */
export class Vistas {
  vistas = new Map<string, Vista>();
  ultima: string | null = null;              // la última vista que cambió
  reparaciones: string[] = [];               // lo que el motor arregló en el último bloque
  reintento: ReintentoDeVista | null = null;
  /** La respuesta del modelo que se está aplicando: sus bloques cuentan como un solo cambio. Null: cada bloque es uno. */
  turno: number | null = null;

  readonly catalogo: Catalogo;

  constructor(catalogo: Catalogo, readonly compat: ReaderCompatibility) {
    this.catalogo = catalogo.paraCondiciones(ampliada(compat));
  }

  /** Empieza otra respuesta del modelo: sus bloques se deshacen juntos. */
  empezarRespuesta(): void {
    this.turno = (this.turno ?? 0) + 1;
  }

  rev(nombre: string): number | null {
    return this.vistas.get(nombre)?.rev ?? null;
  }

  private nombreNuevo(): string {
    let nombre = 'pantalla';
    let n = 1;
    while (this.vistas.has(nombre) && this.vistas.get(nombre)!.nodos.size) {
      n++;
      nombre = `pantalla_${n}`;
    }
    return nombre;
  }

  /** 1.4: la vista de un cambio parcial, por los ids que nombra. Undefined si el bloque no es uno. */
  private sinNombreParcial(lineas: string[], vivas: string[]): string | null | undefined {
    if (!parciales(this.compat) || !vivas.length) return undefined;
    const ultima = this.ultima !== null && vivas.includes(this.ultima) ? this.ultima : null;
    if (deshaceres(lineas, () => false)) return ultima;
    const conocido = (id: string) => vivas.some((v) => this.vistas.get(v)!.nodos.has(id));
    const leidas = lineas.map((raw) => [raw, clasificar(raw, conocido)] as const);
    if (!leidas.every(([raw, l]) => l !== null && (l.tipo === 'baja' || esParcial(raw, conocido, this.catalogo)))) return undefined;
    const nuevos = new Set(leidas.filter(([, l]) => l!.tipo === 'entera').map(([, l]) => l!.id));
    const ids = leidas.map(([, l]) => l!.id).filter((id) => !nuevos.has(id));
    const casan = ids.length ? vivas.filter((v) => ids.every((id) => this.vistas.get(v)!.nodos.has(id))) : vivas;
    return casan.length === 1 ? casan[0] : ultima !== null && casan.includes(ultima) ? ultima : undefined;
  }

  /** La vista de un bloque con valla pero sin `view=`, o null si hay más de una lectura. */
  private sinNombre(lineas: string[]): string | null {
    const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
    if (!vivas.length) return this.nombreNuevo();
    const parcial = this.sinNombreParcial(lineas, vivas);
    if (parcial !== undefined) return parcial;
    if (vivas.length > 1) return null;
    const escritos = new Set<string>();
    const hijos = new Set<string>();
    let legible = true;
    let bajas = false;
    const tabla = this.compat !== '1.0' ? fichas(this.catalogo) : null;
    for (const linea of tabla ? unirLineas(lineas.join('\n'), this.catalogo, tabla, true).lineas : lineas) {
      let leida;
      try {
        leida = leerLinea(linea);
      } catch (exc) {
        if (!(exc instanceof ErrorDeLinea)) throw exc;
        if (tabla && looksLikeProse(linea, tabla)) continue;
        legible = false;
        if (exc.ident) escritos.add(exc.ident);
        continue;
      }
      bajas = bajas || leida.tipo === 'baja';
      escritos.add(leida.ident);
      for (const h of leida.hijos) hijos.add(h);
    }
    const entera = escritos.has('root') && !bajas && [...hijos].every((h) => escritos.has(h));
    const nodos = this.vistas.get(vivas[0])!.nodos;
    const conocidos = [...escritos, ...hijos].some((i) => i !== 'root' && nodos.has(i));
    if (conocidos && !entera) return vivas[0];
    return entera && legible && !conocidos ? this.nombreNuevo() : null;
  }

  /** `aplicar_lang`: un bloque ```pacai-ui-lang view=…: un cambio atómico si la vista ya existe; si no, un alta. */
  aplicarLang(attrsDados: Attrs, lineasDadas: string[], prepararReintento = false, sinCerrar = false): [ScreenUpdate | null, string[]] {
    let attrs = attrsDados;
    let lineas = lineasDadas;
    this.reparaciones = fenceRepairs(attrs, this.compat);
    this.reintento = null;
    if (!hasKey(attrs, 'view')) {
      // Un modelo lo olvida o lo escribe en la línea siguiente a la valla.
      const suelto = lineas.length ? VIEW_SUELTO.exec(lineas[0]) : null;
      let sinNombre: string | null;
      if (suelto) {
        attrs = { ...attrs, view: suelto[1] };
        lineas = lineas.slice(1);
        this.reparaciones.push(`view=${attrs.view} iba debajo de la valla.`);
      } else if (parciales(this.compat) && typeof attrs.fenceRepair === 'string' && lineas.length > 1 && strip(lineas[0]) !== 'root'
        && NOMBRE.test(strip(lineas[0])) && isFenceNode(lineas[1], '1.0', this.catalogo)) {
        // `view=` al final de la cabecera y el nombre en la línea siguiente.
        attrs = { ...attrs, view: strip(lineas[0]) };
        lineas = lineas.slice(1);
        this.reparaciones.push(`view=${attrs.view} iba debajo de la valla.`);
      } else if (lineas.length && (sinNombre = this.sinNombre(lineas))) {
        attrs = { ...attrs, view: sinNombre };
        this.reparaciones.push(`Faltaba view=: se lee como view=${sinNombre}.`);
      }
    }
    const nombre = hasKey(attrs, 'view') ? attrs.view : '';
    if (typeof nombre !== 'string' || !NOMBRE.test(nombre)) {
      const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
      return [null, ['El bloque pacai-ui-lang necesita view=nombre ([a-z][a-z0-9_]*).'
        + (vivas.length ? ' Ya hay: ' + vivas.slice(-5).join(', ') + '.' : '')]];
    }
    if (hasKey(attrs, 'rev')) this.reparaciones.push(`rev=${String(attrs.rev)} ignorado: la revisión la pone el motor.`);
    if (attrs.sin_valla) this.reparaciones.push(`${parciales(this.compat) ? 'Cambio' : 'Pantalla'} sin valla: se lee como PACAI UI Lang (view=${nombre}).`);
    if (attrs.reabierto) this.reparaciones.push(`El bloque de ${nombre} se volvió a abrir sin cerrarse: vale el último.`);
    const version: LanguageVersion = attrs.lang11 === true ? '1.1' : '1.0';
    const catalogo = this.catalogo.forVersion(version, ampliada(this.compat));
    const vista = this.vistas.get(nombre);
    if (vista && (vista.version ?? '1.0') !== version) {
      return [null, [`La vista ${nombre} conserva su versión de PACAI UI Lang.`]];
    }
    const deshechos = vista && parciales(this.compat) ? deshaceres(lineas, (id) => vista.nodos.has(id)) : 0;
    if (vista && deshechos) {
      if (deshechos > vista.historial.length) return [null, [`No hay ningún cambio que deshacer en ${nombre}.`]];
      lineas = lineas.slice(deshechos);
      if (!lineas.length) return [this.deshacer(nombre, deshechos), []];
    }
    const texto = lineas.join('\n');
    const base = vista && deshechos ? vista.historial[vista.historial.length - deshechos] : vista?.nodos;
    const forma = base?.size ? lecturaDeCambio(lineas, catalogo, this.compat, base) : { tipo: 'plano' as const };
    if (forma.tipo === 'ambiguo') {
      const lugar = this.compat !== '1.0' ? `Línea ${forma.line}${forma.id ? ` (${forma.id})` : ''}: ` : '';
      if (lugar) this.reparaciones.push(lugar + 'sangría ambigua en el cambio.');
      return [null, [lugar + 'En un cambio la sangría no cuenta: escribe cada línea al margen y, para tocar los hijos de '
        + 'un nodo, su línea entera con > y la lista completa. Para rehacer la pantalla entera, '
        + 'empieza por root y escríbela toda con su sangría.']];
    }
    const corte = sinCerrar && ampliada(this.compat) && !deshechos ? corteDe(lineas, catalogo, vista && ((id) => vista.nodos.has(id))) : null;
    if (corte && prepararReintento && forma.tipo === 'pantalla') {
      // La anterior se queda hasta que llegue entera.
      this.pedirResto(nombre, corte, catalogo, version, true);
      return [null, [BLOQUE_CORTADO]];
    }
    if (forma.tipo === 'pantalla' && forma.rota) return this.pantallaRota(nombre, texto, catalogo, version, prepararReintento);
    if (forma.tipo === 'pantalla') this.reparaciones.push(`${nombre} se escribió entera desde root con sangría: sustituye a la anterior.`);
    if (vista !== undefined && base?.size && forma.tipo === 'plano') {
      const publicar = (cambio: Cambio) => (deshechos ? this.publicarDeshecho(nombre, vista, cambio.nodos, deshechos,
        cambio.actualizados.length || cambio.borrados.length ? base : undefined)
        : this.publicarParche(nombre, vista, cambio.nodos, cambio.actualizados, cambio.borrados));
      const [cambio, diagnosticos] = aplicarCambio(base, texto, catalogo, this.compat);
      if (corte && prepararReintento) {
        // Ni siquiera lo que se lee: a una lista de hijos a medias le faltan piezas, y aplicarla las borraría.
        this.pedirRestoDeCambio(nombre, corte, base, catalogo);
        return [null, [...(cambio ? [] : diagnosticos.map(textoDe)), BLOQUE_CORTADO]];
      }
      if (cambio === null) {
        if (prepararReintento && this.compat !== '1.0') {
          const { request, completar } = reintentoDeCambio(base, texto, diagnosticos, catalogo, this.compat);
          this.prepararReintento(nombre, request, (respuesta) => {
            const [corregido, errores] = aplicarCambio(base, completar(respuesta), catalogo, this.compat, true);
            if (!corregido) return { data: null, errors: errores.map(textoDe), repairs: [] };
            return { data: publicar(corregido), errors: [], repairs: corregido.avisos };
          });
        }
        return [null, diagnosticos.map(textoDe)];
      }
      this.reparaciones.push(...cambio.avisos);   // la última línea de un id ganó: no es un error
      return [publicar(cambio), corte ? [BLOQUE_CORTADO] : []];
    }
    const flujo = new Flujo(catalogo, this.compat);
    flujo.alimentar(texto + '\n');
    const [nodos, diagnosticos] = flujo.cerrar();
    if (nodos.length || this.compat !== '1.0') this.reparaciones.push(...flujo.reparaciones);
    const data = nodos.length ? this.reemplazar(nombre, nodos, version) : null;
    if (corte) {
      if (prepararReintento) this.pedirResto(nombre, corte, catalogo, version, false);
      return [data, [...diagnosticos.map(textoDe), BLOQUE_CORTADO]];
    }
    if (prepararReintento && this.compat !== '1.0' && diagnosticos.length) {
      const reparadas = flujo.reparaciones.length;
      this.prepararReintento(nombre, flujo.peticion(diagnosticos) || flujo.peticionDeSitios(diagnosticos), (respuesta) => {
        const [recuperados, errores] = flujo.reintentar(respuesta);
        const actual = this.vistas.get(nombre);
        const nodes = recuperados.filter((nodo) => !pyEq(actual?.nodos.get(nodo.id) ?? null, nodo));
        // 1.5: quitar de una lista un hijo que no existía arregla la pantalla sin cambiar lo que se ve.
        const data = !nodes.length && (errores.length || !actual || !ampliada(this.compat)) ? null : actual === undefined ? this.reemplazar(nombre, recuperados, version)
          : this.publicarParche(nombre, actual, new Map(recuperados.map((nodo) => [nodo.id, nodo])), nodes,
            [...actual.nodos.keys()].filter((id) => !recuperados.some((nodo) => nodo.id === id)), false);
        return { data, errors: errores.map(textoDe), repairs: flujo.reparaciones.slice(reparadas) };
      });
    }
    const quitados = data && prepararReintento && ampliada(this.compat) && !diagnosticos.length ? flujo.valoresQuitados() : [];
    if (quitados.length) {
      this.prepararReintento(nombre, peticionDeValores(quitados), (respuesta) => {
        const actual = this.vistas.get(nombre)!;
        const [corregidos, notas] = valoresCorregidos(actual.nodos, quitados.map(({ id }) => id), respuesta, catalogo, this.compat);
        const nodos = new Map([...actual.nodos].map(([id, nodo]) => [id, corregidos.get(id) ?? nodo]));
        return { data: this.publicarParche(nombre, actual, nodos, [...corregidos.values()], [], false), errors: [], repairs: notas };
      });
    }
    return [data, diagnosticos.map(textoDe)];
  }

  /** Una pantalla escrita entera sobre otra, con líneas que no se leen: la anterior se queda hasta que la corrección la
   * completa. */
  private pantallaRota(nombre: string, texto: string, catalogo: Catalogo, version: LanguageVersion,
    prepararReintento: boolean): [ScreenUpdate | null, string[]] {
    const flujo = new Flujo(catalogo, this.compat);
    flujo.alimentar(texto + '\n');
    const [leidos, diagnosticos] = flujo.cerrar();
    this.reparaciones.push(...flujo.reparaciones);
    // 1.4: si el lector arregló lo que no se leía, no hay nada que pedir y la pantalla vale.
    if (parciales(this.compat) && leidos.length && !diagnosticos.length) return [this.reemplazar(nombre, leidos, version), []];
    const reparadas = flujo.reparaciones.length;
    if (prepararReintento) {
      this.prepararReintento(nombre, flujo.peticion(diagnosticos) || flujo.peticionDeSitios(diagnosticos), (respuesta) => {
        const [nodos, errores] = flujo.reintentar(respuesta);
        const data = errores.length || !nodos.length ? null : this.reemplazar(nombre, nodos, version);
        return { data, errors: errores.map(textoDe), repairs: flujo.reparaciones.slice(reparadas) };
      });
    }
    return [null, diagnosticos.map(textoDe)];
  }

  /** Una pantalla que se cortó: se completa con lo que conteste el modelo. `reescribe`: iba a sustituir a otra, que sigue ahí
   * mientras tanto. Si lo que sale pierde algo de lo que ya se ve, se queda como está. */
  private pedirResto(nombre: string, corte: Corte, catalogo: Catalogo, version: LanguageVersion, reescribe: boolean): void {
    this.prepararReintento(nombre, peticionDeCorte(corte, erroresDelCorte(corte, catalogo, this.compat)), (respuesta, cortada) => {
      const flujo = leerCompletado(corte, respuesta, catalogo, this.compat);
      const [nodos, diagnosticos] = flujo.cerrar();
      const errors = [...diagnosticos.map(textoDe), ...(cortada ? [BLOQUE_CORTADO] : [])];
      const repairs = flujo.reparaciones;
      const actual = this.vistas.get(nombre);
      const nuevos = new Map(nodos.map((nodo) => [nodo.id, nodo]));
      const visibles = reescribe || !actual ? [] : [...actual.nodos.keys()];
      if (pierdeNodos(visibles, nodos, errors.length > 0) || (reescribe && errors.length)) return { data: null, errors: errors.length ? errors : [BLOQUE_CORTADO], repairs };
      const data = reescribe || !actual ? this.reemplazar(nombre, nodos, version)
        : this.publicarParche(nombre, actual, nuevos, nodos.filter((nodo) => !pyEq(actual.nodos.get(nodo.id) ?? null, nodo)),
          visibles.filter((id) => !nuevos.has(id)));
      return { data, errors, repairs };
    });
  }

  /** Un cambio que se cortó: entero o nada, sobre la pantalla que había antes de él. */
  private pedirRestoDeCambio(nombre: string, corte: Corte, base: Map<string, UINode>, catalogo: Catalogo): void {
    const previos = corte.fijas.length ? aplicarCambio(base, corte.fijas.join('\n'), catalogo, this.compat)[1].filter((d) => d.line !== null) : [];
    this.prepararReintento(nombre, peticionDeCorte(corte, previos.map(textoDe)), (respuesta, cortada) => {
      const { texto, firme } = completarCorte(corte, respuesta);
      if (!firme) return { data: null, errors: [BLOQUE_CORTADO], repairs: [] };
      const [cambio, errores] = aplicarCambio(base, texto, catalogo, this.compat, true);
      const errors = [...errores.map(textoDe), ...(cortada ? [BLOQUE_CORTADO] : [])];
      const actual = this.vistas.get(nombre);
      if (!cambio || !actual) return { data: null, errors, repairs: [] };
      const { nodos } = cambio;
      return { data: this.publicarParche(nombre, actual, nodos, [...nodos.values()].filter((n) => !pyEq(actual.nodos.get(n.id) ?? null, n)),
        [...actual.nodos.keys()].filter((id) => !nodos.has(id))), errors, repairs: cambio.avisos };
    });
  }

  private prepararReintento(view: string, request: string, apply: ReintentoDeVista['apply']): void {
    if (!request) return;
    const rev = this.rev(view);
    this.reintento = { view, request, apply: (text, cortada) => this.rev(view) === rev ? apply(text, cortada)
      : { data: null, errors: [`La vista ${view} cambió mientras se esperaba el reintento.`], repairs: [] } };
  }

  /** Guarda cómo está la vista antes de cambiarla, una vez por respuesta del modelo. */
  private recordar(vista: Vista): void {
    const suya = this.turno !== null && vista.turno === this.turno;
    vista.turno = this.turno;
    if (parciales(this.compat) && vista.nodos.size && !suya) vista.historial = [...vista.historial, vista.nodos].slice(-MAX_HISTORIAL);
  }

  /** Vuelve a como estaba la vista hace `n` cambios. Null si no los hay. */
  deshacer(nombre: string, n = 1): ScreenUpdate | null {
    const vista = this.vistas.get(nombre);
    const antes = vista?.historial[vista.historial.length - n];
    return vista && antes ? this.publicarDeshecho(nombre, vista, antes, n) : null;
  }

  /** `base`: lo que quedó al deshacer, si el bloque trae además un cambio sobre ello. */
  private publicarDeshecho(nombre: string, vista: Vista, nodos: Map<string, UINode>, n: number, base?: Map<string, UINode>): ScreenUpdate {
    const actualizados = [...nodos.values()].filter((nodo) => !pyEq(vista.nodos.get(nodo.id) ?? null, nodo));
    const borrados = [...vista.nodos.keys()].filter((id) => !nodos.has(id));
    vista.historial = vista.historial.slice(0, -n);
    if (base) vista.historial.push(base);
    vista.turno = base ? this.turno : null;      // tras un undo solo, lo que venga es otro cambio
    return this.publicarParche(nombre, vista, nodos, actualizados, borrados, false);
  }

  private publicarParche(nombre: string, vista: Vista, nodos: Map<string, UINode>, actualizados: UINode[], borrados: string[],
    recordar = true): ScreenUpdate {
    if (recordar && (actualizados.length || borrados.length)) this.recordar(vista);
    vista.nodos = nodos;
    vista.rev += 1;
    const data: ScreenUpdate = { view: nombre, op: 'patch', rev: vista.rev, nodes: actualizados,
      ...(vista.version === '1.1' && { version: vista.version }) };
    const estado = estadoDeSi(vista.nodos, vista.estado);
    if (Object.keys(estado).length) {
      Object.assign(vista.estado, estado);
      data.state = estado;
    }
    if (borrados.length) data.remove = borrados;
    this.ultima = nombre;
    return data;
  }

  /** El final de un alta: los nodos (ya validados) pasan a ser la vista entera, con una revisión más. */
  reemplazar(nombre: string, nodos: UINode[], version: LanguageVersion = '1.0'): ScreenUpdate {
    let vista = this.vistas.get(nombre);
    if (vista === undefined) {
      vista = { rev: 0, nodos: new Map(), estado: {}, historial: [], turno: this.turno, ...(version === '1.1' && { version }) };
      this.vistas.set(nombre, vista);
    }
    this.recordar(vista);
    vista.nodos = new Map(nodos.map((n) => [n.id, n]));
    vista.rev += 1;
    this.ultima = nombre;
    const data: ScreenUpdate = { view: nombre, op: 'replace', rev: vista.rev, nodes: nodos, alt: Vistas.resumen(vista), ...(version === '1.1' && { version }) };
    const estado = estadoDeSi(vista.nodos, vista.estado);
    if (Object.keys(estado).length) {
      Object.assign(vista.estado, estado);
      data.state = estado;
    }
    return data;
  }

  /** 1.4: un texto sin valla que es un cambio de la última vista: todas sus líneas lo son y se leen. */
  cambioSuelto(texto: string): { attrs: Attrs; lines: string[] } | null {
    const vista = this.ultima === null ? undefined : this.vistas.get(this.ultima);
    if (!parciales(this.compat) || !vista?.nodos.size || /```|~~~/.test(texto)) return null;
    const conocido = (id: string) => vista.nodos.has(id);
    const lines = splitlines(texto).filter((l) => strip(l)).map((l) => rstrip(l));
    const vale = (raw: string) => {
      const linea = clasificar(raw, conocido);
      if (linea?.tipo === 'baja') return conocido(linea.id) && !/^-\s/.test(strip(raw));   // `- algo` puede ser una lista
      return linea !== null && esParcial(raw, conocido, this.catalogo) && seLee(raw, conocido, this.catalogo)
        && (linea.tipo === 'undo' || linea.tipo === 'entera' || conocido(linea.id));
    };
    if (!lines.length || !lines.every(vale)) return null;
    return { attrs: { lang: true, view: this.ultima!, sin_valla: true, ...(vista.version === '1.1' && { lang11: true }) }, lines };
  }

  /** Si la última vista tiene un nodo con ese id. */
  conoce(id: string): boolean {
    return this.ultima !== null && (this.vistas.get(this.ultima)?.nodos.has(id) ?? false);
  }

  get(nombre: string): Vista | undefined {
    return this.vistas.get(nombre);
  }

  /** `resumen_lang`: lo que lee el modelo para cambiar la vista, sus líneas enteras en PACAI UI Lang (sin revisión). */
  resumenLang(nombre: string): string {
    const vista = this.vistas.get(nombre);
    if (vista === undefined) throw new Error(`La vista ${nombre} no existe.`);
    const nodos = [...vista.nodos.values()];
    return aLang(ampliada(this.compat) ? enOrden(nodos) : nodos, fichas(this.catalogo));
  }

  /** `_resumen`: el `alt` de una pantalla, con los títulos, textos y etiquetas (300 puntos de código como mucho). */
  static resumen(vista: Vista): string {
    const textos: string[] = [];
    for (const nodo of vista.nodos.values()) {
      const p: any = nodo.props ?? {};
      for (const clave of ['title', 'text', 'label']) {
        if (typeof p[clave] === 'string') {
          textos.push(p[clave]);
          break;
        }
      }
    }
    return textos.length ? cpSlice('Pantalla: ' + textos.join(' · '), 0, 300) : 'Pantalla sin texto.';
  }
}
