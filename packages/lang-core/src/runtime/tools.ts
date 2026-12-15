import { toolDestinationErrors } from '../lang/api.ts';
import { hasKey } from '../lang/py.ts';
import { callArgs, callErrors, canonical, nodeQueries, queryArgs, queryProp, sharedQueryError, toolValueErrors } from '../lang/tools.ts';
import type { Json, ScreenState, ToolCall, ToolQuery, ToolSpec, UINode } from '../types.ts';

export interface ToolRequest {
  name: string;
  kind: 'query' | 'mutation';
  args: Record<string, Json>;
  view?: string;
  rev?: number;
  node: string;
  signal: AbortSignal;
  /** Clave de idempotencia para el proveedor. */
  callId: string;
}
export type ToolProvider = (request: ToolRequest) => Promise<Json>;
export interface ToolCacheOptions { ttlMs?: number; maxEntries?: number; debounceMs?: number }
export interface ToolClock {
  now(): number;
  schedule(callback: () => void, ms: number): () => void;
}

/** El proveedor la usa cuando no sabe si una mutación llegó a ejecutarse. */
export class ToolTransportError extends Error {
  constructor(message = 'Se perdió la respuesta de la herramienta.') {
    super(message);
    this.name = 'ToolTransportError';
  }
}

/** Lo que el controlador lee del catálogo: qué props admiten una consulta y qué valores. Sin él, sólo las de los componentes base. */
export interface QueryCatalog {
  queryProps(component: string): readonly string[];
  queryErrors(component: string, prop: string, value: unknown): string[];
}

/** `value` es el resultado entero de la herramienta. Lo que recibe cada prop lo da `queryValues`. */
export type QueryStatus = { status: 'waiting' | 'loading' }
  | { status: 'ready'; value: Json }
  | { status: 'error'; message: string };
export type MutationStatus = { status: 'loading' }
  | { status: 'error' | 'unknown'; message: string };
export interface ToolSnapshot {
  queries: Readonly<Record<string, QueryStatus>>;
  mutations: Readonly<Record<string, MutationStatus>>;
  pending: string | null;
  pendingPreviousRevision?: true;
}
interface Query {
  node: UINode;
  name: string;
  key: string;
  /** Qué prop recibe qué campo. Si cambia, el resultado se vuelve a comprobar. */
  targets: string;
  queries: [string, ToolQuery][];
  values?: Record<string, Json>;
  spec?: ToolSpec;
  hasProvider: boolean;
  args: Record<string, Json>;
  status: QueryStatus;
  timer?: () => void;
}
interface Flight {
  controller: AbortController;
  consumers: Set<Query>;
}
interface Context { view?: string; rev?: number }
interface CacheEntry { value: Json; expires: number; name: string }
const CLOCK: ToolClock = {
  now: () => Date.now(),
  schedule(callback, ms) {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
};
const EMPTY: ToolSnapshot = { queries: {}, mutations: {}, pending: null };
let sequence = 0;
const instance = Math.random().toString(36).slice(2);
function callId() { return `pacai-${Date.now().toString(36)}-${instance}-${++sequence}`; }
function transportFailed(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('name' in error) || typeof error.name !== 'string') return false;
  return ['ToolTransportError', 'TimeoutError', 'NetworkError', 'AbortError'].includes(error.name) ||
    (error.name === 'TypeError' &&
      /^(failed to fetch|fetch failed|load failed|network request failed|networkerror when attempting to fetch)/i.test(message(error)));
}
function message(error: unknown) { return error instanceof Error ? error.message : String(error); }
const BASE: QueryCatalog = {
  queryProps(component) {
    const prop = queryProp(component);
    return prop ? [prop] : [];
  },
  queryErrors: (component, _, value) => toolDestinationErrors(component, value),
};
/** Si alguna prop del nodo lleva una consulta. */
export function hasQuery(node: UINode, catalog: QueryCatalog = BASE): boolean {
  return nodeQueries(node, catalog.queryProps(node.component)).length > 0;
}
function targetsOf(component: string, queries: readonly [string, ToolQuery][]): string {
  return JSON.stringify([component, ...queries.map(([prop, { field }]) => [prop, field ?? null])]);
}
function setting(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

/** Controlador de efectos de una instancia de pantalla. El anfitrión sólo publica sus nodos activos y estado. */
export class ToolRuntime {
  private readonly queries = new Map<string, Query>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly flights = new Map<string, Flight>();
  private readonly mutations = new Map<string, MutationStatus>();
  private readonly listeners = new Set<() => void>();
  private ttlMs: number;
  private maxEntries: number;
  private debounceMs: number;
  private snapshot = EMPTY;
  private context: Context = {};
  private state: ScreenState = {};
  private revision = {};
  private mutation?: { controller: AbortController; revision: object };
  private pending: string | null = null;

  constructor(private tools: Readonly<Record<string, ToolSpec>>, private provider?: ToolProvider,
    options: ToolCacheOptions = {}, private readonly clock = CLOCK, private catalog: QueryCatalog = BASE) {
    this.ttlMs = setting(options.ttlMs, 30_000);
    this.maxEntries = setting(options.maxEntries, 64);
    this.debounceMs = setting(options.debounceMs, 300);
  }

  /** Actualiza la configuración sin cambiar la sesión ni las operaciones en curso. */
  configure(tools: Readonly<Record<string, ToolSpec>>, provider: ToolProvider | undefined, options: ToolCacheOptions,
    catalog: QueryCatalog = BASE): void {
    this.tools = tools;
    this.catalog = catalog;
    this.provider = provider;
    this.ttlMs = setting(options.ttlMs, 30_000);
    this.maxEntries = setting(options.maxEntries, 64);
    this.debounceMs = setting(options.debounceMs, 300);
    this.trimCache();
  }

  private trimCache(): void {
    while (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value!);
  }

  getSnapshot = (): ToolSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish() {
    const pendingPreviousRevision = this.mutation !== undefined && this.mutation.revision !== this.revision;
    this.snapshot = {
      queries: Object.fromEntries([...this.queries].map(([id, q]) => [id, q.status])),
      mutations: Object.fromEntries(this.mutations),
      pending: pendingPreviousRevision ? '' : this.pending,
      ...(pendingPreviousRevision && { pendingPreviousRevision: true }),
    };
    for (const listener of this.listeners) listener();
  }

  private tool(name: string): ToolSpec | undefined {
    return Object.prototype.hasOwnProperty.call(this.tools, name) ? this.tools[name] : undefined;
  }

  update(nodes: readonly UINode[], state: ScreenState, context: Context = {}, editedTextKey?: string) {
    const revisionChanged = this.context.rev !== context.rev || this.context.view !== context.view;
    const edited = editedTextKey !== undefined && this.state[editedTextKey] !== state[editedTextKey];
    this.state = state;
    if (revisionChanged) {
      this.revision = {};
      for (const q of this.queries.values()) this.detach(q);
      this.queries.clear();
      this.mutations.clear();
    }
    this.context = context;
    const plan = new Map<string, Query>();
    const newQueries: { query: Query; delay: boolean }[] = [];
    const selects = new Map(nodes.flatMap((node) => node.component === 'Select' && typeof node.props?.name === 'string'
      ? [[node.props.name, node.props.multiple === true] as const] : []));
    for (const node of nodes) {
      const queries = nodeQueries(node, this.catalog.queryProps(node.component));
      if (!queries.length) continue;
      const [[, value]] = queries;
      const targets = targetsOf(node.component, queries);
      const spec = this.tool(value.tool);
      const { args, missing, keys } = queryArgs(value, state, spec?.inputSchema, selects);
      const key = JSON.stringify([value.tool, missing, canonical(args)]);
      const before = this.queries.get(node.id);
      const hasProvider = this.provider !== undefined;
      if (before?.key === key && before.targets === targets && before.hasProvider === hasProvider
        && before.spec === spec) {
        plan.set(node.id, before);
        continue;
      }
      const error = !this.provider ? 'Falta el proveedor de herramientas.'
        : spec?.kind !== 'query' ? `Consulta desconocida: ${value.tool}.`
          : sharedQueryError(node.component, queries)
            ?? (!missing ? toolValueErrors(spec.inputSchema, args)[0] : undefined);
      const query: Query = { node, name: value.tool, key, targets, queries, args, spec, hasProvider,
        status: error ? { status: 'error', message: error } : { status: missing ? 'waiting' : 'loading' } };
      plan.set(node.id, query);
      if (query.status.status === 'loading') newQueries.push({ query, delay: edited && keys.includes(editedTextKey!) });
    }
    // Adjunta consumidores nuevos antes de retirar los viejos para conservar una petición aún compartida.
    let changed = revisionChanged || plan.size !== this.queries.size;
    const previous = [...this.queries];
    for (const [id, query] of plan) {
      if (this.queries.get(id) !== query) {
        this.queries.set(id, query);
        changed = true;
      }
    }
    for (const { query, delay } of newQueries) {
      if (delay && this.debounceMs) {
        query.timer = this.clock.schedule(() => {
          query.timer = undefined;
          this.start(query);
          this.publish();
        }, this.debounceMs);
      } else this.start(query);
    }
    for (const [id, query] of previous) {
      if (plan.get(id) === query) continue;
      this.detach(query);
      if (!plan.has(id)) this.queries.delete(id);
      changed = true;
    }
    if (changed) this.publish();
  }

  private start(q: Query) {
    if (!this.provider || q.spec?.kind !== 'query') return;
    const cached = this.cache.get(q.key);
    if (cached) {
      this.cache.delete(q.key);
      if (cached.expires > this.clock.now()) {
        this.cache.set(q.key, cached);
        q.status = this.result(q, cached.value);
        return;
      }
    }
    const existing = this.flights.get(q.key);
    if (existing) {
      existing.consumers.add(q);
      return;
    }
    const controller = new AbortController();
    const flight = { controller, consumers: new Set([q]) };
    this.flights.set(q.key, flight);
    const request: ToolRequest = {
      name: q.name, kind: 'query', args: q.args, node: q.node.id, ...this.context,
      callId: callId(), signal: controller.signal,
    };
    void this.fetch(q, request, flight, this.provider);
  }

  private result(q: Query, value: Json): QueryStatus {
    const values: [string, Json][] = [];
    for (const [prop, { field }] of q.queries) {
      if (field !== undefined && !hasKey(value, field)) {
        return { status: 'error', message: `El resultado de «${q.name}» no trae el campo «${field}».` };
      }
      const part = field === undefined ? value : (value as Record<string, Json>)[field];
      const error = this.catalog.queryErrors(q.node.component, prop, part)[0];
      if (error) return { status: 'error', message: error };
      values.push([prop, part]);
    }
    q.values = Object.fromEntries(values);
    return { status: 'ready', value };
  }

  /** Lo que reciben las props con consulta de un nodo, por nombre, o undefined si su resultado no está. */
  queryValues(node: UINode): Readonly<Record<string, Json>> | undefined {
    const q = this.queries.get(node.id);
    // El nodo puede haber cambiado desde el último `update`: los valores de antes no son para sus props de ahora.
    return q?.status.status === 'ready' && q.targets === targetsOf(node.component, nodeQueries(node, this.catalog.queryProps(node.component)))
      ? q.values : undefined;
  }

  private async fetch(q: Query, request: ToolRequest, flight: Flight, provider: ToolProvider) {
    let value: Json | undefined;
    let error: string | undefined;
    try {
      value = await provider(request);
      error = toolValueErrors(q.spec!.outputSchema, value)[0];
    } catch (cause) {
      error = message(cause);
    }
    if (this.flights.get(q.key) !== flight) return;
    this.flights.delete(q.key);
    let validated = false;
    for (const consumer of flight.consumers) {
      consumer.status = error !== undefined ? { status: 'error', message: error } : this.result(consumer, value!);
      validated = validated || consumer.status.status === 'ready';
    }
    if (validated && this.ttlMs && this.maxEntries) {
      this.cache.set(q.key, { value: value!, expires: this.clock.now() + this.ttlMs, name: q.name });
      this.trimCache();
    }
    this.publish();
  }

  private detach(q: Query) {
    q.timer?.();
    q.timer = undefined;
    const flight = this.flights.get(q.key);
    if (!flight || !flight.consumers.delete(q) || flight.consumers.size) return;
    this.flights.delete(q.key);
    flight.controller.abort();
  }

  retry(node: string): void {
    const q = this.queries.get(node);
    if (!q || q.status.status !== 'error' || !this.provider || q.spec?.kind !== 'query' || sharedQueryError(q.node.component, q.queries)
      || toolValueErrors(q.spec.inputSchema, q.args).length) return;
    this.cache.delete(q.key);
    const consumers = [...this.queries.values()].filter((consumer) => consumer.key === q.key);
    for (const consumer of consumers) {
      consumer.timer?.();
      consumer.timer = undefined;
      consumer.status = { status: 'loading' };
      this.start(consumer);
    }
    this.publish();
  }

  private invalidate(names: readonly string[]) {
    for (const [key, entry] of this.cache) if (names.includes(entry.name)) this.cache.delete(key);
    const active = [...this.queries.values()].filter((q) => names.includes(q.name) &&
      q.status.status !== 'waiting' && !sharedQueryError(q.node.component, q.queries) && !toolValueErrors(q.spec!.inputSchema, q.args).length);
    for (const q of active) this.detach(q);
    for (const q of active) {
      q.status = { status: 'loading' };
      this.start(q);
    }
  }

  async call(node: UINode, event: string, action: ToolCall, state: ScreenState, item?: Json): Promise<void> {
    if (this.mutation) return;
    const provider = this.provider;
    const spec = this.tool(action.call);
    let args: Record<string, Json>;
    try {
      if (!provider) throw new Error('Falta el proveedor de herramientas.');
      const error = callErrors(node, event, action, this.tools)[0];
      if (error || spec?.kind !== 'mutation') throw new Error(error ?? 'Mutación desconocida.');
      args = callArgs(action, state, item);
      const invalid = toolValueErrors(spec.inputSchema, args)[0];
      if (invalid) throw new Error(invalid);
    } catch (cause) {
      this.mutations.set(node.id, { status: 'error', message: message(cause) });
      this.publish();
      return;
    }
    const controller = new AbortController();
    const operation = { controller, revision: this.revision };
    this.mutation = operation;
    this.pending = node.id;
    this.mutations.set(node.id, { status: 'loading' });
    this.publish();
    let status: MutationStatus | undefined;
    let refresh = false;
    try {
      const result = await provider({
        name: action.call, kind: 'mutation', args, node: node.id, ...this.context,
        signal: controller.signal, callId: callId(),
      });
      const error = toolValueErrors(spec.outputSchema, result)[0];
      refresh = true;
      if (error) status = { status: 'error', message: error };
    } catch (cause) {
      refresh = !controller.signal.aborted && transportFailed(cause);
      status = refresh ? { status: 'unknown', message: 'Resultado desconocido' }
        : { status: 'error', message: message(cause) };
    }
    if (this.mutation !== operation) return;
    this.mutation = undefined;
    this.pending = null;
    if (operation.revision === this.revision) {
      if (status) this.mutations.set(node.id, status);
      else this.mutations.delete(node.id);
    }
    if (refresh) this.invalidate(spec.invalidates ?? []);
    this.publish();
  }

  dispose(): void {
    for (const query of this.queries.values()) this.detach(query);
    this.queries.clear();
    this.cache.clear();
    this.mutations.clear();
    this.mutation?.controller.abort();
    this.mutation = undefined;
    this.pending = null;
    this.state = {};
    this.context = {};
    this.publish();
  }
}
