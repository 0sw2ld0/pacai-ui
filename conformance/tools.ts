import { ToolRuntime, ToolTransportError, parse } from '../packages/lang-core/src/index.ts';
import type { Catalog, Json, ReaderCompatibility, ScreenState, ToolCacheOptions, ToolCall, ToolClock, ToolRequest } from '../packages/lang-core/src/index.ts';

export type RuntimeStep =
  | { tipo: 'update'; ids?: string[]; state: ScreenState; text?: string; rev?: number }
  | { tipo: 'advance'; ms: number }
  | { tipo: 'resolve'; request: number; value: Json }
  | { tipo: 'reject'; request: number; message: string; transport?: boolean; errorName?: string }
  | { tipo: 'call'; node: string; event: string; item?: Json }
  | { tipo: 'retry'; node: string }
  | { tipo: 'dispose' };

export interface ToolRuntimeCase {
  texto: string;
  proveedor?: boolean;
  cache?: ToolCacheOptions;
  pasos: RuntimeStep[];
  /** Adds to each step what each prop with a query receives. */
  valores?: boolean;
}

export async function runtimeVector(testCase: ToolRuntimeCase, catalog: Catalog, compat: ReaderCompatibility) {
  const { nodes, diagnostics } = parse(testCase.texto, catalog, { version: '1.1', compat });
  if (diagnostics.length) throw new Error(JSON.stringify(diagnostics));
  let time = 0;
  let state: ScreenState = {};
  const scheduled = new Map<() => void, number>();
  const clock: ToolClock = {
    now: () => time,
    schedule(callback, ms) {
      scheduled.set(callback, time + ms);
      return () => { scheduled.delete(callback); };
    },
  };
  const requests: { resolve(value: Json): void; reject(error: Error): void }[] = [];
  const ids = new Set<string>();
  let events: unknown[] = [];
  const provider = ({ signal, callId, ...request }: ToolRequest) => new Promise<Json>((resolve, reject) => {
    const id = requests.length + 1;
    if (!callId || ids.has(callId)) throw new Error('callId ausente o repetido');
    ids.add(callId);
    events.push({ tipo: 'request', id, ...request });
    signal.addEventListener('abort', () => events.push({ tipo: 'abort', id }));
    requests.push({ resolve, reject });
  });
  const runtime = new ToolRuntime(catalog.tools, testCase.proveedor === false ? undefined : provider, testCase.cache, clock, catalog);
  const snapshots = [];
  for (const step of testCase.pasos) {
    switch (step.tipo) {
      case 'update':
        state = step.state;
        runtime.update(nodes.filter((node) => step.ids === undefined || step.ids.includes(node.id)),
          state, { view: 'demo', rev: step.rev ?? 1 }, step.text);
        break;
      case 'advance': {
        const end = time + step.ms;
        for (;;) {
          const first = [...scheduled].filter(([, at]) => at <= end).sort((a, b) => a[1] - b[1])[0];
          if (!first) break;
          time = first[1];
          scheduled.delete(first[0]);
          first[0]();
        }
        time = end;
        break;
      }
      case 'resolve': requests[step.request - 1].resolve(step.value); break;
      case 'reject': requests[step.request - 1].reject(step.transport
        ? new ToolTransportError(step.message) : Object.assign(new Error(step.message), step.errorName ? { name: step.errorName } : {})); break;
      case 'call': {
        const node = nodes.find((n) => n.id === step.node)!;
        void runtime.call(node, step.event, node.events![step.event] as ToolCall, state, step.item);
        break;
      }
      case 'retry': runtime.retry(step.node); break;
      case 'dispose': runtime.dispose(); break;
    }
    await Promise.resolve();
    snapshots.push({ at: time, events, ...runtime.getSnapshot(), ...(testCase.valores && {
      valores: Object.fromEntries(nodes.flatMap((node) => {
        const values = runtime.queryValues(node);
        return values ? [[node.id, values]] : [];
      })),
    }) });
    events = [];
  }
  return { snapshots };
}
