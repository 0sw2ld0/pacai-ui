// A number without a key on a piece with a value (spec/ui-lang-1.5.md, «Una cifra sin clave»).
import { expect, it } from 'vitest';
import { PacaiConversation, applyChange, createCatalog, parse } from '../src/index.ts';
import type { ReaderCompatibility } from '../src/index.ts';

const text = { type: 'string' };
const catalog = createCatalog({ components: {
  Saldo: { positional: 'label', props: { type: 'object', required: ['label', 'value'], additionalProperties: false,
    properties: { label: text, value: { type: 'number' }, tone: text } } },
  Cifra: { positional: 'label', props: { type: 'object', required: ['label', 'value'], additionalProperties: false,
    properties: { label: text, value: text, detail: text } } },
} });
const SCREEN = `root Stack
  saldo Saldo "Saldo disponible" value=4820.5 tone=info
  ventas Cifra "Ventas" value="S/ 1,284" detail="12 % más"
  anio Saldo "2025" value=10
  nota Text "Hola"
  resumen Card "Resumen" subtitle="Hoy"
  monto Input "Monto" name=monto kind=number
`;
const base = () => Object.fromEntries(parse(SCREEN, catalog).nodes.map((n) => [n.id, n]));
const runChange = (line: string, compat?: ReaderCompatibility) => applyChange(base(), line, catalog, { compat });

it.each([
  ['saldo 4345.5', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['saldo "4345.5"', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['saldo "4345.5" tone=warning', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['ventas "S/ 1,300"', 'ventas value="S/ 1,300"', 'ventas label="S/ 1,300"'],
  ['ventas 1,300', 'ventas value="1,300"', 'ventas label="1,300"'],
])('%s does not overwrite the name: it is requested with both forms', (line, value, name) => {
  const change = runChange(line);
  expect(change.ok).toBe(false);
  if (change.ok) return;
  expect(change.diagnostics).toHaveLength(1);
  expect(change.diagnostics[0]).toMatchObject({ line: 1, message: expect.stringContaining(value) });
  expect(change.diagnostics[0]!.message).toContain(name);
  for (const good of [value, name]) expect(runChange(good).ok).toBe(true);
});

it.each([
  ['anio "2026"', 'anio', { label: '2026', value: 10 }],                        // the name was already a number
  ['saldo "Saldo 2026"', 'saldo', { label: 'Saldo 2026', value: 4820.5 }],
  ['saldo "2026" value=9', 'saldo', { label: '2026', value: 9 }],                // the value is given
  ['saldo label="2026"', 'saldo', { label: '2026', value: 4820.5 }],
  ['nota "12"', 'nota', { text: '12' }],
  ['nota 12', 'nota', { text: '12' }],
  ['resumen "2026"', 'resumen', { title: '2026', subtitle: 'Hoy' }],             // there is no value to change
  ['monto "20"', 'monto', { label: '20' }],
])('%s changes the text', (line, id, props) => {
  const change = runChange(line);
  expect(change.ok && change.nodes.find((n) => n.id === id)!.props).toMatchObject(props);
});

it('up to 1.4 it is read as before', () => {
  for (const compat of ['1.0', '1.2', '1.3', '1.4'] as const) {
    const change = runChange('saldo 4345.5', compat);
    if (change.ok) expect(change.nodes.find((n) => n.id === 'saldo')!.props).toMatchObject({ label: 'Saldo disponible', value: 4820.5 });
  }
  const change = runChange('saldo "4345.5"', '1.4');
  expect(change.ok && change.nodes.find((n) => n.id === 'saldo')!.props).toMatchObject({ label: '4345.5', value: 4820.5 });
});

const block = (lines: string) => '```pacai-ui-lang view=v\n' + lines + '\n```';
it.each([
  ['la corrige', 'saldo value=4345.5', { label: 'Saldo disponible', value: 4345.5 }],
  ['insiste con el nombre', 'saldo label="4345.5"', { label: '4345.5', value: 4820.5 }],
  ['repite lo mismo', 'saldo 4345.5', { label: 'Saldo disponible', value: 4820.5 }],
  ['no contesta', '', { label: 'Saldo disponible', value: 4820.5 }],
])('the fix: the model %s', async (_, reply, props) => {
  const replies = [block(SCREEN), block('saldo 4345.5'), block(reply)];
  const conv = new PacaiConversation({ catalog, model: async () => replies.shift()! });
  await conv.say('Mi saldo.');
  const turn = await conv.say('Ahora es 4345.5.');
  expect(turn.retry?.request).toContain('saldo value=4345.5');
  expect(conv.screens.get('v')!.nodes.saldo!.props).toMatchObject(props);
});
