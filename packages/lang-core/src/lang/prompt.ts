/**
 * Generates the PACAI UI Lang manual the model receives, with examples written with the catalog.
 * The prompt vectors pin the exact text of 1.0.
 */
import type { ReaderCompatibility, UINode } from '../types.ts';
import { CatalogCore, GRID_EXAMPLE } from './catalog.ts';
import { extended } from './parcial.ts';
import { sorted } from './py.ts';
import { toIndentedLang, cards, indentPrompt } from './ui-lang.ts';

// The example texts, in English for the prompt (an example in Spanish invited the model to write in Spanish).
const EN_EXAMPLES: Array<[string, string]> = [['Sube un 3 % esta semana.', 'Up 3% this week.'], ['hoy · fruta', 'today · fruit'],
  ['Precios por kilo', 'Prices per kilo'], ['Login falla', 'Login fails'],
  ['Comprar palta', 'Buy avocado'], ['"Título"', '"Title"'], ['"hoy"', '"today"'], ['"Guardar"', '"Save"'],
  ['"Abrir fuente"', '"Open source"'], ['"Mandar"', '"Send"'], ['"Correo"', '"Email"'],
  ['"Mensaje"', '"Message"'], ['"Cantidad"', '"Quantity"'], ['p. ej. 20', 'e.g. 20'],
  ['"Fecha"', '"Date"'], ['"Moneda"', '"Currency"'], ['"Dólares"', '"Dollars"'],
  ['"Palta"', '"Avocado"'], ['hola', 'hello'], ['ejemplo.pe', 'example.pe'], ['"fruta"', '"fruit"'],
  ['["ene","feb"]', '["Jan","Feb"]'], ['Tickets abiertos', 'Open tickets'],
  ['12 más que ayer', '12 more than yesterday']];

const VIEWS = 'Views: si={"$":"key","es":"value"} on any node shows it, with its children, only while that Select stores '
  + 'value. ';
/** 1.5: the conditions, in English like the rest of the language, and with numbers and dates. */
const CONDITIONS = 'Views: if={"$":"key","is":"value"} on any node shows it, with its children, only while that Select stores value. '
  + 'With "not" instead of "is" it shows for every other value. For a number or date Input use is, not, gt, lt, gte, lte: '
  + 'if={"$":"amount","gte":500,"lte":1000}, or "YYYY-MM-DD" for dates. ';
const panels = (condition: string) => `For a month, quarter, period or region selector, give each option its own Stack with ${condition} and that `
  + "option's figures, so choosing it changes what is shown.\n";

function content(metric: boolean): string {
  const other = metric ? 'a Metric or Text' : 'a Text';
  return `Content: show each fact once (not the same figure or status in a Card and again in ${other}). `
    + 'Make the figures agree: a total is the sum of its parts, a percentage matches its numbers, and a count '
    + 'matches the rows listed (or say "5 of 128 shown"). The values of a filter Select are the exact values '
    + 'of that column. Never link to example.com or a made-up address: leave that button out.\n';
}

/** `en_ingles`: replaces each example text with its English version (`str.replace`: every occurrence). */
function inEnglish(text: string): string {
  for (const [es, en] of EN_EXAMPLES) text = text.split(es).join(en);
  return text;
}

/** `Catalogo.manual()`: the part of the system prompt that explains to the model how to draw in this client. */
export function manual(givenCatalog: CatalogCore, compat: ReaderCompatibility = '1.5'): string {
  const catalog = givenCatalog.paraCondiciones(extended(compat));
  const tabla = cards(catalog);
  const metric = Object.prototype.hasOwnProperty.call(catalog.propios, 'Metric');
  const nodes: UINode[] = catalog.ejemplos().map((n) => (n.id === 'fila' ? GRID_EXAMPLE : n));
  const block = nodes.length
    ? 'Example of a screen, one line per node (copy the form; the ids and texts are yours):\n'
      + inEnglish(toIndentedLang(nodes, tabla)) + '\n'
    : '';
  // The figure is written out: Haiku copied `$clave` into `value`, with no data behind it.
  const numbers = metric
    ? 'Figures: Metric shows any figure (money, percentages, counts, dates), written in value as text '
      + '(value="1,284"); $key only reads what an Input or Select stores, so never use it for a figure.\n'
    : '';
  const hasTools = Object.keys(catalog.tools).length > 0;
  const filters = catalog.base
    ? 'Filters: a Table shows only the rows whose column equals what a Select stores with '
      + 'filter={"$":"prio","key":"priority"}; give that Select a first option '
      + '{"value":"","label":"All"}, which shows every row. A Table or List shows only the rows that '
      + 'contain the text of an Input with search=$q. '
      + (hasTools ? 'These local filters apply to data already loaded. For remote results, wire the field to the query args.\n'
        : 'Wire every filter or search of the screen this way.\n')
    : '';
  const acciones = hasTools ? [...catalog.acciones, 'call'] : catalog.acciones;
  return '\nScreens in the chat (ui profile): the client draws screens inside the conversation. Answer with a screen when the\n'
    + 'answer is a list, a table, something to choose or fill in, a chart, or something you are asked to show here; for a short\n'
    + 'answer write plain text. Do not create files to show something in the chat.\n'
    + indentPrompt(catalog, tabla, undefined, compat) + '\n' + block
    + `Actions: ${sorted(acciones).join(', ')}; at most one send per event. Input and Select `
    + 'store their value in name by themselves: do not give them @change (it only accepts set, written '
    + '{"set":{"key":value}}). with names fields (the name of an Input or Select), never values: to '
    + 'say which item, give each button its own action (ver_t104) or use a List or Table, which sends '
    + 'the item. open_url opens only https:// links (never tel: or mailto:): write a phone number or an '
    + 'email as text, not as a button. '
    + 'options, labels and series are never empty. Plain text, no HTML or markdown in the nodes. At '
    + `most ${catalog.max_nodos} nodes.\n` + numbers + filters + (catalog.base ? (extended(compat) ? CONDITIONS + panels('if') : VIEWS + panels('si')) : '')
    + content(metric);
}
