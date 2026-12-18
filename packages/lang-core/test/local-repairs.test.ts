// What 1.5 fixes without asking the model (spec/ui-lang-1.5.md, «Lo que se arregla sin pedirlo»).
import { describe, expect, it } from 'vitest';
import { PacaiConversation, StreamParser, applyChange, createCatalog, parse } from '../src/index.ts';
import type { ReaderCompatibility } from '../src/index.ts';

const str = { type: 'string' };
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const catalog = createCatalog({
  components: {
    Goal: { positional: 'label', queries: ['label', 'fill'], props: obj({ label: str, fill: { type: 'number' } }) },
    Badge: { positional: 'label', props: obj({ label: str }) },
  },
  tools: { meta: { kind: 'query', description: 'Goal', inputSchema: obj({}), outputSchema: obj({ name: str }) } },
});
const QUERY = '{"tool":"meta","args":{},"field":"name"}';
const FORM = 'root Stack\n  title Text "Contact" style=title\n  card Card "Details"\n    name Input "Name" name=name\n    city Input "City" name=city\n';
const fence = (body: string) => '```pacai-ui-lang view=form\n' + body + '\n```';
const order = (text: string, compat?: ReaderCompatibility) =>
  parse(text, catalog, { compat }).nodes.find((n) => n.id === 'root')!.children;
const change = (text: string, compat?: ReaderCompatibility) => {
  const base = Object.fromEntries(parse(FORM, catalog).nodes.map((n) => [n.id, n]));
  return applyChange(base, text, catalog, { compat });
};

describe('a repeated id in a new screen', () => {
  const same = 'root Stack\n  a Text "One"\n  b Text "Two"\n  a Text "One"\n';
  const other = 'root Stack\n  a Text "One"\n  b Text "Two"\n  a Text "One" style=title\n';

  it('keeps the place of the first line', () => {
    expect(order(same)).toEqual(['a', 'b']);
    expect(order(other)).toEqual(['a', 'b']);
    expect(parse(other, catalog).nodes.find((n) => n.id === 'a')!.props).toEqual({ text: 'One', style: 'title' });
  });

  it('is asked for at the margin if its text changes; the fix may leave it out or keep it as id_2', () => {
    const text = 'root Stack\n  a Text "One"\n  b Text "Two"\na Text "Copy"\n';
    const message = 'a ya está en la línea 2 con otro contenido. Si es la misma pieza, no la repitas; si es otra, escríbela como a_2.';
    const fixWith = (reply: string) => {
      const p = new StreamParser(catalog);
      p.push(text);
      const { nodes, diagnostics } = p.close();
      expect(nodes.find((n) => n.id === 'root')!.children).toEqual(['a', 'b']);
      expect(diagnostics).toEqual([{ line: 4, id: 'a_2', message }]);
      expect(p.retryRequest(diagnostics)).toContain('a_2 Text "Copy"');
      const r = p.retry(reply);
      return { ...r, root: r.nodes.find((n) => n.id === 'root')!.children, repairs: p.repairs };
    };
    expect(fixWith('root Stack\n  a Text "One"\n  b Text "Two"\n')).toMatchObject({ diagnostics: [], root: ['a', 'b'],
      repairs: ['a_2: la corrección no lo escribe; queda la primera línea de a.'] });
    expect(fixWith('a_2 Text "Copy"\n')).toMatchObject({ diagnostics: [], root: ['a', 'b', 'a_2'] });
    // Indented it is still another piece, without asking; with compat 1.4 the margin line still wins.
    expect(order('root Stack\n  a Text "One"\n  b Text "Two"\n  a Text "Copy"\n')).toEqual(['a', 'b', 'a_2']);
    expect(order(text, '1.4')).toEqual(['b', 'a']);
  });

  it('still goes to the end with compat 1.4', () => {
    expect(order(same, '1.4')).toEqual(['b', 'a']);
    expect(order(other, '1.4')).toEqual(['b', 'a']);
  });
});

describe('a new piece without a place in a change', () => {
  it('goes after its siblings of the same component', () => {
    const r = change('district Input "District" name=district');
    expect(r).toMatchObject({ ok: true, notices: ['district va después de city (no decía su sitio).'] });
    expect(r.ok && r.nodes.find((n) => n.id === 'card')!.children).toEqual(['name', 'city', 'district']);
  });

  it('is asked for with compat 1.4', () => {
    expect(change('district Input "District" name=district', '1.4')).toMatchObject({ ok: false });
  });

  it('saves the correction request', async () => {
    let calls = 0;
    const conv = new PacaiConversation({ catalog, model: async () => { calls++; return calls === 1 ? fence('district Input "District" name=district') : ''; } });
    conv.prepareUser('x');
    conv.receiveAssistant(fence(FORM));
    const turn = await conv.say('add the district');
    expect(calls).toBe(1);
    expect(turn.applied.flatMap((b) => b.errors)).toEqual([]);
  });
});

describe('a query in the positional slot', () => {
  const read = (line: string, compat?: ReaderCompatibility) => parse(`root Stack\n  ${line}\n`, catalog, { version: '1.1', compat });

  it('is read as the positional prop when it takes queries', () => {
    const r = read(`goal Goal ${QUERY} fill=35`);
    expect(r.diagnostics).toEqual([]);
    expect(r.repairs).toEqual(['goal: la consulta va en label=.']);
    expect(r.nodes[1].props).toEqual({ label: JSON.parse(QUERY), fill: 35 });
  });

  it('keeps the old error elsewhere', () => {
    const error = 'Esperaba clave=valor en «{"tool":"meta","args":{},"fiel».';
    expect(read(`tag Badge ${QUERY}`).diagnostics.map((d) => d.message)).toEqual([error]);
    expect(read(`goal Goal ${QUERY} fill=35`, '1.4').diagnostics.map((d) => d.message)).toEqual([error]);
    expect(read('goal Goal {"tool": fill=35').diagnostics.map((d) => d.message)).toEqual(['Esperaba clave=valor en «{"tool": fill=35».']);
  });
});
