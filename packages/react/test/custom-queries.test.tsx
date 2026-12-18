import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCatalog, parse } from '@pacai-ui/lang-core';
import type { Json, ToolProvider } from '@pacai-ui/lang-core';
import { PacaiScreen } from '../src/index.ts';
import type { PacaiComponentProps } from '../src/index.ts';

afterEach(cleanup);
const str = { type: 'string' };
const catalog = createCatalog({
  components: { Balance: { positional: 'label', queries: ['value', 'detail'], props: { type: 'object',
    properties: { label: str, value: { type: 'number' }, detail: str }, required: ['label', 'value'], additionalProperties: false } } },
  tools: { account: { kind: 'query', description: 'Cuenta', outputSchema: { type: 'object' },
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'], additionalProperties: false } } },
});
// `toFixed` fails if the descriptor or a value of another type arrives.
const Balance = ({ props }: PacaiComponentProps) => <p>{`${String(props.label)}: ${(props.value as number).toFixed(2)} ${String(props.detail ?? '')}`}</p>;
const q = (field: string) => `{"tool":"account","args":{"id":"$account"},"field":"${field}"}`;
const read = (props: string) => {
  const { nodes, diagnostics } = parse(['root Stack',
    '  acc Select "Cuenta" name=account options=[{"value":"a1","label":"Principal"},{"value":"a2","label":"Ahorros"}]',
    `  b Balance "Saldo" ${props}`].join('\n'), catalog, '1.1');
  expect(diagnostics).toEqual([]);
  return nodes;
};
const common = { catalog, version: '1.1' as const, components: { Balance }, defaultState: { account: 'a1' } };

it('two props share the call, and changing the Select repeats it', async () => {
  let responder!: (value: Json) => void;
  const provider = vi.fn<ToolProvider>(() => new Promise((ok) => { responder = ok; }));
  render(<PacaiScreen {...common} nodes={read(`value=${q('available')} detail=${q('currency')}`)} toolProvider={provider} />);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.queryByText(/Saldo/)).toBeNull();
  responder({ available: 10, currency: 'PEN' });
  await screen.findByText('Saldo: 10.00 PEN');
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Cuenta' }), { target: { value: '1' } });
  await waitFor(() => expect(screen.queryByText(/Saldo/)).toBeNull());
  responder({ available: 7, currency: 'USD' });
  await screen.findByText('Saldo: 7.00 USD');
  expect(provider.mock.calls.map(([r]) => r.args)).toEqual([{ id: 'a1' }, { id: 'a2' }]);
});

it('a missing field or an invalid value is shown as an error, and can be retried', async () => {
  const provider = vi.fn<ToolProvider>().mockResolvedValueOnce({}).mockResolvedValueOnce({ available: 'mucho' }).mockResolvedValueOnce({ available: 3 });
  render(<PacaiScreen {...common} nodes={read(`value=${q('available')}`)} toolProvider={provider} />);
  expect((await screen.findByRole('alert')).textContent).toBe('El resultado de «account» no trae el campo «available».');
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar consulta' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("'mucho' is not of type 'number'"));
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar consulta' }));
  await screen.findByText(/Saldo: 3\.00/);
});

it('a revision that asks for another field does not pass the old value to the piece', async () => {
  const provider = vi.fn<ToolProvider>().mockResolvedValue({ available: 3, currency: 'PEN', name: 'Principal' });
  const { rerender } = render(<PacaiScreen {...common} rev={1} nodes={read(`value=${q('available')}`)} toolProvider={provider} />);
  await screen.findByText(/Saldo: 3\.00/);
  rerender(<PacaiScreen {...common} rev={2} nodes={read(`value=${q('name')}`)} toolProvider={provider} />);
  expect((await screen.findByRole('alert')).textContent).toBe("'Principal' is not of type 'number'");
  rerender(<PacaiScreen {...common} rev={3} nodes={read('value=5')} toolProvider={provider} />);
  await screen.findByText(/Saldo: 5\.00/);
});

it('a List takes its items from a field of the result', async () => {
  const { nodes } = parse('root List items={"tool":"account","args":{"id":"a1"},"field":"moves"}', catalog, '1.1');
  render(<PacaiScreen {...common} nodes={nodes} toolProvider={async () => ({ moves: [{ id: '1', title: 'Café' }] })} />);
  await screen.findByText('Café');
});

it('does not query while half-written, and says so without a provider', async () => {
  const provider = vi.fn<ToolProvider>();
  const nodes = read(`value=${q('available')}`);
  const { rerender } = render(<PacaiScreen {...common} nodes={nodes} toolProvider={provider} partial />);
  expect(provider).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toBeTruthy();
  rerender(<PacaiScreen {...common} nodes={nodes} />);
  expect((await screen.findByRole('alert')).textContent).toBe('Falta el proveedor de herramientas.');
});
