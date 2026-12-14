/**
 * Líneas de nodo que llegan partidas en varias (lectura 1.2).
 *
 * Una cadena o un JSON abiertos siguen en las líneas de después, estén al margen o con sangría, hasta que se cierran o
 * empieza otro nodo. Una línea que sólo trae props, un texto o la lista de hijos completa la anterior. Lo que no se
 * puede unir queda como una sola línea rechazada, para que la corrección la sustituya entera.
 */
import type { Catalogo } from './catalog.ts';
import { splitWs, splitlines, strip } from './py.ts';
import { ErrorDeLinea, cerrarCola, leerLinea, nodoDe, normalizarId } from './ui-lang.ts';
import type { Ficha } from './ui-lang.ts';
import { clasificar, seLee } from './parcial.ts';

/** Una línea de nodo con las líneas escritas que ocupa. */
export interface LineaLogica {
  raw: string;
  n: number;
  /** Completa la línea lógica anterior, que deja de contar. */
  sustituye: boolean;
  /** Se unió y se lee. */
  unida: boolean;
}

interface Espera { sobre: boolean; raw: string; trozos: string[]; vacias: number[]; huecos: number }

const COMPONENTE = /^[A-Z][A-Za-z0-9]*$/;
const TRAS_COMPONENTE = /^\s*(?:$|["$>]|@?[\p{L}_][\p{L}\p{N}_]*=)/u;
const CONTINUA = /^\s*(?:@?[A-Za-z_][A-Za-z0-9_]*=|"|>\s*(?:[a-z]|$))/;
const LISTA_ABIERTA = /\s>(?:[^"{}[\]=]*,)?\s*$/;
const IDS = /^\s*[a-z][a-z0-9_]*(?:\s*,\s*[a-z][a-z0-9_]*)*\s*,?\s*$/;
const BAJAS = /^-\s*[a-z][a-z0-9_]*(?:\s*,\s*-?\s*[a-z][a-z0-9_]*)*$/;
const SIN_COMPONENTE = /^[a-z][a-z0-9_]*\s+"(?:[^"\\]|\\.)*"/;
const VINETA = /^(?:[-*•]|\d+[.)])\s/;

const COMA_FINAL = /\s>[^"{}[\]=]*,\s*$/;
const abierta = (texto: string): boolean => cerrarCola(texto) !== texto || COMA_FINAL.test(texto);
/** Si lo que queda abierto es una cadena, y no sólo una lista o un objeto. */
const enCadena = (texto: string): boolean => /^\\?"/.test(cerrarCola(texto).slice(texto.length));

/** Une un trozo a lo que va delante. Dentro de una cadena, el corte es un espacio; en código, una viñeta o tras una línea
 * en blanco es un salto de línea. */
function pegar(antes: string, trozo: string, vacias: number): string {
  const izquierda = antes.trimEnd();
  if (!enCadena(antes)) return izquierda + ' ' + strip(trozo);
  if (splitWs(antes)[1] === 'Code') return izquierda + '\\n'.repeat(vacias + 1) + trozo.trimEnd();
  const derecha = strip(trozo);
  if (vacias || VINETA.test(derecha)) return izquierda + '\\n'.repeat(vacias + 1) + derecha;
  const junto = derecha.startsWith('"') || (izquierda.endsWith('"') && !izquierda.endsWith('\\"'));
  return izquierda + (junto ? '' : ' ') + derecha;
}

export class Ensamblador {
  private previa: LineaLogica | null = null;
  private espera: Espera | null = null;

  /** `conocido`: los ids de la pantalla, si se leen las líneas parciales de un cambio (1.4). */
  constructor(private readonly catalogo: Catalogo, private readonly tabla: Map<string, Ficha>, private readonly conBajas = false,
    private readonly conocido?: (id: string) => boolean) {}

  /** La línea que todavía no se ha cerrado, con lo que lleva. */
  get abierta(): string | null {
    return this.espera?.raw ?? null;
  }

  poner(linea: string): LineaLogica[] {
    if (!strip(linea)) {
      if (this.espera) this.espera.huecos++;
      else this.previa = null;
      return [];
    }
    if (this.espera) {
      if (this.empieza(linea)) {
        const sueltas = this.cerrar();
        return [...sueltas, ...this.poner(linea)];
      }
      const { espera } = this;
      espera.raw = pegar(espera.raw, linea, espera.huecos);
      espera.trozos.push(linea);
      espera.vacias.push(espera.huecos);
      espera.huecos = 0;
      return this.resolver();
    }
    if (this.previa && (CONTINUA.test(linea) || (LISTA_ABIERTA.test(this.previa.raw) && IDS.test(linea))) && this.empieza(this.previa.raw)) {
      this.espera = { sobre: true, raw: pegar(this.previa.raw, linea, 0), trozos: [linea], vacias: [0], huecos: 0 };
      return this.resolver();
    }
    if (this.empieza(linea) && abierta(linea)) {
      this.espera = { sobre: false, raw: linea, trozos: [linea], vacias: [0], huecos: 0 };
      return [];
    }
    return [this.emitir(linea)];
  }

  /** Suelta lo que esperaba sin haberse cerrado. */
  cerrar(): LineaLogica[] {
    const { espera, previa } = this;
    this.espera = null;
    if (!espera) return [];
    const { sobre, trozos, vacias } = espera;
    if (sobre && this.lee(previa!.raw, true)) return trozos.map((trozo) => this.emitir(trozo));
    let raw = sobre ? previa!.raw : trozos[0];
    let k = sobre ? 0 : 1;
    while (k < trozos.length && !this.quizasNodo(trozos[k])) {
      raw = pegar(raw, trozos[k], vacias[k]);
      k++;
    }
    const primera = k ? [this.emitir(raw, (sobre ? previa!.n : 0) + k, sobre)] : [];
    return [...primera, ...trozos.slice(k).map((trozo) => this.emitir(trozo))];
  }

  private resolver(): LineaLogica[] {
    const { raw, sobre, trozos } = this.espera!;
    if (abierta(raw)) return [];
    // Completar una línea que ya valía no puede estropearla.
    if (!this.lee(raw, sobre && this.lee(this.previa!.raw, true))) return this.cerrar();
    const n = (sobre ? this.previa!.n : 0) + trozos.length;
    this.espera = null;
    return [this.emitir(raw, n, sobre, true)];
  }

  private emitir(raw: string, n = 1, sustituye = false, unida = false): LineaLogica {
    this.previa = { raw, n, sustituye, unida };
    return this.previa;
  }

  private lee(raw: string, conCatalogo: boolean): boolean {
    if (this.conocido && clasificar(raw, this.conocido)) return seLee(raw, this.conocido, this.catalogo);
    try {
      const linea = leerLinea(raw);
      if (conCatalogo) nodoDe(linea, this.catalogo, this.tabla, { reparaciones: [] });
      return true;
    } catch (error) {
      if (error instanceof ErrorDeLinea) return false;
      throw error;
    }
  }

  private esComponente(palabra: string): boolean {
    return this.tabla.has(palabra) || [...this.tabla.keys()].some((nombre) => nombre.toLowerCase() === palabra);
  }

  /** Una línea que abre otro nodo, aunque tenga errores. Un trozo de texto no lo parece. */
  private empieza(linea: string): boolean {
    const texto = strip(linea);
    if (/^(?:~[a-z]|root(?:\s+[A-Z]|$))/.test(texto) || (this.conBajas && BAJAS.test(texto))) return true;
    if (this.conocido) {
      const parcial = clasificar(texto, this.conocido);
      if (parcial?.tipo === 'fila' || parcial?.tipo === 'undo' || (parcial?.tipo === 'nodo' && parcial.resto)) return true;
    }
    const [id, componente = ''] = splitWs(texto);
    const resto = texto.slice(id.length).trimStart();
    if (this.tabla.has(id) && /^["$]/.test(resto)) return true;         // un componente sin id
    if (normalizarId(id) === null) return false;
    if (SIN_COMPONENTE.test(texto)) return true;
    const cola = resto.slice(componente.length);
    if (!TRAS_COMPONENTE.test(cola)) return false;
    return this.tabla.has(componente) || (strip(cola) !== '' && (COMPONENTE.test(componente) || this.esComponente(componente)));
  }

  /** Un trozo que no se unió y puede ser un nodo mal escrito: se queda con su propio diagnóstico. */
  private quizasNodo(linea: string): boolean {
    const [id, componente = '', ...resto] = splitWs(linea);
    return normalizarId(id) !== null && (this.esComponente(componente) || (!resto.length && COMPONENTE.test(componente)));
  }
}

export function notaDeUnion(linea: LineaLogica, numero: number): string {
  return `Línea ${numero} (${normalizarId(splitWs(linea.raw)[0]) ?? '?'}): iba partida en ${linea.n} líneas; se lee entera.`;
}

/** Las líneas de un texto entero, ya unidas. */
export function unirLineas(texto: string, catalogo: Catalogo, tabla: Map<string, Ficha>, conBajas = false,
  conocido?: (id: string) => boolean): { lineas: string[]; notas: string[] } {
  const ensamblador = new Ensamblador(catalogo, tabla, conBajas, conocido);
  const logicas: LineaLogica[] = [];
  const guardar = (nuevas: LineaLogica[]) => {
    for (const linea of nuevas) {
      if (linea.sustituye) logicas.pop();
      logicas.push(linea);
    }
  };
  for (const linea of splitlines(texto)) guardar(ensamblador.poner(linea));
  guardar(ensamblador.cerrar());
  return { lineas: logicas.map(({ raw }) => raw),
    notas: logicas.flatMap((linea, i) => (linea.unida ? [notaDeUnion(linea, i + 1)] : [])) };
}
