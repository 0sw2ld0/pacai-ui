/**
 * Genera el manual de PACAI UI Lang que recibe el modelo, con ejemplos escritos con el catálogo.
 * Los vectores de prompts fijan el texto exacto de la 1.0.
 */
import type { ReaderCompatibility, UINode } from '../types.ts';
import { Catalogo, EJEMPLO_REJILLA } from './catalog.ts';
import { ampliada } from './parcial.ts';
import { sorted } from './py.ts';
import { aLangSangria, fichas, promptSangria } from './ui-lang.ts';

// Los textos de los ejemplos, en inglés para el prompt (un ejemplo en español invitaba a escribir en español).
const EJEMPLOS_EN: Array<[string, string]> = [['Sube un 3 % esta semana.', 'Up 3% this week.'], ['hoy · fruta', 'today · fruit'],
  ['Precios por kilo', 'Prices per kilo'], ['Login falla', 'Login fails'],
  ['Comprar palta', 'Buy avocado'], ['"Título"', '"Title"'], ['"hoy"', '"today"'], ['"Guardar"', '"Save"'],
  ['"Abrir fuente"', '"Open source"'], ['"Mandar"', '"Send"'], ['"Correo"', '"Email"'],
  ['"Mensaje"', '"Message"'], ['"Cantidad"', '"Quantity"'], ['p. ej. 20', 'e.g. 20'],
  ['"Fecha"', '"Date"'], ['"Moneda"', '"Currency"'], ['"Dólares"', '"Dollars"'],
  ['"Palta"', '"Avocado"'], ['hola', 'hello'], ['ejemplo.pe', 'example.pe'], ['"fruta"', '"fruit"'],
  ['["ene","feb"]', '["Jan","Feb"]'], ['Tickets abiertos', 'Open tickets'],
  ['12 más que ayer', '12 more than yesterday']];

const VISTAS = 'Views: si={"$":"key","es":"value"} on any node shows it, with its children, only while that Select stores '
  + 'value. ';
/** 1.5: las condiciones, en inglés como el resto del lenguaje, y con números y fechas. */
const CONDICIONES = 'Views: if={"$":"key","is":"value"} on any node shows it, with its children, only while that Select stores value. '
  + 'With "not" instead of "is" it shows for every other value. For a number or date Input use is, not, gt, lt, gte, lte: '
  + 'if={"$":"amount","gte":500,"lte":1000}, or "YYYY-MM-DD" for dates. ';
const paneles = (condicion: string) => `For a month, quarter, period or region selector, give each option its own Stack with ${condicion} and that `
  + "option's figures, so choosing it changes what is shown.\n";

function contenido(metric: boolean): string {
  const otro = metric ? 'a Metric or Text' : 'a Text';
  return `Content: show each fact once (not the same figure or status in a Card and again in ${otro}). `
    + 'Make the figures agree: a total is the sum of its parts, a percentage matches its numbers, and a count '
    + 'matches the rows listed (or say "5 of 128 shown"). The values of a filter Select are the exact values '
    + 'of that column. Never link to example.com or a made-up address: leave that button out.\n';
}

/** `en_ingles`: cambia cada texto de ejemplo por su versión en inglés (`str.replace`: todas las apariciones). */
function enIngles(texto: string): string {
  for (const [es, en] of EJEMPLOS_EN) texto = texto.split(es).join(en);
  return texto;
}

/** `Catalogo.manual()`: la parte del prompt de sistema que explica al modelo cómo dibujar en este cliente. */
export function manual(catalogoDado: Catalogo, compat: ReaderCompatibility = '1.5'): string {
  const catalogo = catalogoDado.paraCondiciones(ampliada(compat));
  const tabla = fichas(catalogo);
  const metric = Object.prototype.hasOwnProperty.call(catalogo.propios, 'Metric');
  const nodos: UINode[] = catalogo.ejemplos().map((n) => (n.id === 'fila' ? EJEMPLO_REJILLA : n));
  const bloque = nodos.length
    ? 'Example of a screen, one line per node (copy the form; the ids and texts are yours):\n'
      + enIngles(aLangSangria(nodos, tabla)) + '\n'
    : '';
  // La cifra va escrita: Haiku copiaba `$clave` en `value`, sin datos detrás.
  const cifras = metric
    ? 'Figures: Metric shows any figure (money, percentages, counts, dates), written in value as text '
      + '(value="1,284"); $key only reads what an Input or Select stores, so never use it for a figure.\n'
    : '';
  const tieneHerramientas = Object.keys(catalogo.tools).length > 0;
  const filtros = catalogo.base
    ? 'Filters: a Table shows only the rows whose column equals what a Select stores with '
      + 'filter={"$":"prio","key":"priority"}; give that Select a first option '
      + '{"value":"","label":"All"}, which shows every row. A Table or List shows only the rows that '
      + 'contain the text of an Input with search=$q. '
      + (tieneHerramientas ? 'These local filters apply to data already loaded. For remote results, wire the field to the query args.\n'
        : 'Wire every filter or search of the screen this way.\n')
    : '';
  const acciones = tieneHerramientas ? [...catalogo.acciones, 'call'] : catalogo.acciones;
  return '\nScreens in the chat (ui profile): the client draws screens inside the conversation. Answer with a screen when the\n'
    + 'answer is a list, a table, something to choose or fill in, a chart, or something you are asked to show here; for a short\n'
    + 'answer write plain text. Do not create files to show something in the chat.\n'
    + promptSangria(catalogo, tabla, undefined, compat) + '\n' + bloque
    + `Actions: ${sorted(acciones).join(', ')}; at most one send per event. Input and Select `
    + 'store their value in name by themselves: do not give them @change (it only accepts set, written '
    + '{"set":{"key":value}}). with names fields (the name of an Input or Select), never values: to '
    + 'say which item, give each button its own action (ver_t104) or use a List or Table, which sends '
    + 'the item. open_url opens only https:// links (never tel: or mailto:): write a phone number or an '
    + 'email as text, not as a button. '
    + 'options, labels and series are never empty. Plain text, no HTML or markdown in the nodes. At '
    + `most ${catalogo.max_nodos} nodes.\n` + cifras + filtros + (catalogo.base ? (ampliada(compat) ? CONDICIONES + paneles('if') : VISTAS + paneles('si')) : '')
    + contenido(metric);
}
