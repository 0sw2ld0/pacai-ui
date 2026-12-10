import type { Json, ScreenState, ToolCall, ToolQuery, ToolSchema, ToolSpec, UINode } from '../types.ts';
import { asciiDe, hasKey, isObj } from './py.ts';
import { Validador } from './schema.ts';

export const FENCE_11 = 'pacai-ui-lang-1.1';
export const FENCE_ALIAS_11 = 'pacai-ui-1.1';
export const FENCE_REPAIR_11 = `${FENCE_ALIAS_11} → ${FENCE_11}`;
export const CANONICAL_QUERY_NOTE = 'referencias de consulta en forma canónica.';
const NAME = /^[a-z][a-z0-9_]{0,63}$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TARGETS = { Table: 'rows', List: 'items', Chart: 'series' } as const;

export function queryProp(component: string): string | undefined {
  return hasKey(TARGETS, component) ? TARGETS[component as keyof typeof TARGETS] : undefined;
}

export function isToolQuery(value: unknown): value is ToolQuery {
  return isObj(value) && hasKey(value, 'tool') && typeof value.tool === 'string' &&
    hasKey(value, 'args') && isObj(value.args) && Object.keys(value).length === 2;
}

function isRef(value: unknown): value is { $: string } {
  return isObj(value) && Object.keys(value).length === 1 && typeof value.$ === 'string' && KEY.test(value.$);
}

const SCHEMA_MAPS = new Set(['$defs', 'properties', 'patternProperties', 'dependentSchemas']);
const SCHEMA_ARRAYS = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const SCHEMA_SINGLE = new Set(['additionalProperties', 'items', 'not', 'if', 'then', 'else', 'contains', 'propertyNames']);
const TYPES = new Set(['object', 'array', 'integer', 'number', 'boolean', 'string', 'null']);
const COUNTS = new Set(['minItems', 'maxItems', 'minContains', 'maxContains', 'minLength', 'maxLength', 'minProperties', 'maxProperties']);
const NUMBERS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']);
const ANNOTATIONS = new Set(['$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly', 'format']);

function schemaTarget(root: unknown, ref: string): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  try {
    return decodeURIComponent(ref.slice(1)).slice(1).split('/').reduce((target, part) => {
      const name = part.replace(/~1/g, '/').replace(/~0/g, '~');
      return target && typeof target === 'object' && hasKey(target, name)
        ? (target as Record<string, unknown>)[name] : undefined;
    }, root);
  } catch {
    return undefined;
  }
}

/** Recorre las dependencias que ejecuta el validador. Declarar un $defs no lo ejecuta. */
function acyclic(root: unknown, schemas: Set<object>): boolean {
  const active = new Set<object>();
  const done = new Set<object>();
  function visit(schema: unknown): boolean {
    if (!isObj(schema)) return true;
    if (active.has(schema)) return false;
    if (done.has(schema)) return true;
    active.add(schema);
    for (const [key, value] of Object.entries(schema)) {
      if (key === '$ref' && !visit(schemaTarget(root, value as string))) return false;
      if (key !== '$defs' && SCHEMA_MAPS.has(key) && !Object.values(value as object).every(visit)) return false;
      if (SCHEMA_ARRAYS.has(key) && !(value as unknown[]).every(visit)) return false;
      if (SCHEMA_SINGLE.has(key) && !visit(value)) return false;
    }
    active.delete(schema);
    done.add(schema);
    return true;
  }
  return [...schemas].every(visit);
}

function validSchema(schema: unknown): boolean {
  const schemas = new Set<object>();
  return schemaValid(schema, schema, schemas) && acyclic(schema, schemas);
}

function schemaValid(schema: unknown, root: unknown, seen = new Set<object>()): boolean {
  if (typeof schema === 'boolean') return true;
  if (!isObj(schema)) return false;
  if (seen.has(schema)) return true;
  seen.add(schema);
  for (const [key, value] of Object.entries(schema)) {
    if (SCHEMA_MAPS.has(key)) {
      if (!isObj(value) || !Object.values(value).every((sub) => schemaValid(sub, root, seen))) return false;
    } else if (SCHEMA_ARRAYS.has(key)) {
      if (!Array.isArray(value) || !value.length || !value.every((sub) => schemaValid(sub, root, seen))) return false;
    } else if (SCHEMA_SINGLE.has(key)) {
      if (!schemaValid(value, root, seen)) return false;
    } else if (key === '$ref') {
      if (typeof value !== 'string' || !schemaValid(schemaTarget(root, value), root, seen)) return false;
    } else if (key === 'type') {
      const types = Array.isArray(value) ? value : [value];
      if (!types.length || !types.every((type) => typeof type === 'string' && TYPES.has(type))) return false;
    } else if (key === 'required') {
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string') || new Set(value).size !== value.length) return false;
    } else if (COUNTS.has(key)) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return false;
    } else if (NUMBERS.has(key)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || (key === 'multipleOf' && value <= 0)) return false;
    } else if (key === 'pattern') {
      if (typeof value !== 'string') return false;
      try { new RegExp(value); } catch { return false; }
    } else if (key === 'dependentRequired') {
      if (!isObj(value) || !Object.values(value).every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) return false;
    } else if (key === 'enum') {
      if (!Array.isArray(value) || !value.length) return false;
    } else if (key === 'uniqueItems') {
      if (typeof value !== 'boolean') return false;
    } else if (key !== 'const' && !ANNOTATIONS.has(key)) {
      return false;
    }
  }
  return true;
}

function jsonValido(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || ancestors.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  ancestors.add(value);
  const ok = Object.values(value).every((part) => jsonValido(part, ancestors));
  ancestors.delete(value);
  return ok;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export function toolDeclarations(value: unknown): Readonly<Record<string, ToolSpec>> {
  if (value === undefined) return Object.freeze({});
  if (!isObj(value) || !jsonValido(value)) throw new Error('tools debe ser un objeto JSON.');
  const tools: Record<string, ToolSpec> = JSON.parse(JSON.stringify(value));
  for (const [name, spec] of Object.entries(tools)) {
    const fail = (message: string): never => { throw new Error(`Herramienta «${name}»: ${message}`); };
    if (!NAME.test(name) || !isObj(spec)) fail('nombre o declaración inválidos.');
    if ((spec.kind !== 'query' && spec.kind !== 'mutation') ||
      typeof spec.description !== 'string' || !spec.description.trim() ||
      Object.keys(spec).some((key) => !['kind', 'description', 'inputSchema', 'outputSchema', 'invalidates'].includes(key))) {
      fail('tipo, descripción o propiedades inválidos.');
    }
    const input = spec.inputSchema;
    if (!isObj(input) || input.type !== 'object' || input.additionalProperties !== false ||
      hasKey(input, 'patternProperties') || !validSchema(input) || !validSchema(spec.outputSchema) ||
      (spec.kind === 'mutation' && (
        (isObj(input.properties) && Object.keys(input.properties).some((key) => !KEY.test(key))) ||
        (Array.isArray(input.required) && input.required.some((key) => !KEY.test(key)))
      ))) fail('esquemas inválidos.');
    if (hasKey(spec, 'invalidates')) {
      if (spec.kind !== 'mutation' || !Array.isArray(spec.invalidates) ||
        new Set(spec.invalidates).size !== spec.invalidates.length ||
        spec.invalidates.some((query) => typeof query !== 'string' || !hasKey(tools, query) || tools[query]?.kind !== 'query')) {
        fail('invalidates sólo admite nombres únicos de consultas declaradas.');
      }
    }
  }
  return freeze(tools);
}

function mapArgs(value: Json, visit: (value: Json) => Json): Json {
  if (Array.isArray(value)) return value.map(visit);
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, visit(v as Json)]));
  return value;
}

function normalizeArg(value: Json): Json {
  if (typeof value === 'string' && value.startsWith('$') && !value.startsWith('$$')) return { $: asciiDe(value.slice(1)) };
  if (!Array.isArray(value) && isObj(value) && Object.keys(value).length === 1 && typeof value.$ === 'string') return { $: asciiDe(value.$) };
  return mapArgs(value, normalizeArg);
}

export function normalizeToolQueries(node: UINode): boolean {
  const prop = queryProp(node.component);
  const value = prop ? node.props?.[prop] : undefined;
  if (!prop || !isToolQuery(value)) return false;
  const args = Object.fromEntries(Object.entries(value.args).map(([k, v]) => [k, normalizeArg(v)]));
  if (JSON.stringify(args) === JSON.stringify(value.args)) return false;
  node.props![prop] = { tool: value.tool, args };
  return true;
}

export function renameQueryReference(node: UINode, from: string, to: string): void {
  const prop = queryProp(node.component);
  const value = prop ? node.props?.[prop] : undefined;
  if (!prop || !isToolQuery(value)) return;
  function rename(value: Json): Json {
    return isRef(value) && value.$ === from ? { $: to } : mapArgs(value, rename);
  }
  node.props![prop] = { tool: value.tool, args: Object.fromEntries(
    Object.entries(value.args).map(([key, argument]) => [key, rename(argument)]),
  ) };
}

export function queryArgs(query: ToolQuery, state: ScreenState): { args: Record<string, Json>; keys: string[]; missing: boolean } {
  const keys = new Set<string>();
  let missing = false;
  function read(value: Json): Json {
    if (isRef(value)) {
      keys.add(value.$);
      if (!hasKey(state, value.$) || state[value.$] === undefined) {
        missing = true;
        return null;
      }
      return state[value.$];
    }
    if (typeof value === 'string' && value.startsWith('$$')) return value.slice(1);
    return mapArgs(value, read);
  }
  const args = Object.fromEntries(Object.entries(query.args).map(([k, v]) => [k, read(v)]));
  return { args, keys: [...keys], missing };
}

function badReference(value: Json): boolean {
  if (Array.isArray(value)) return value.some(badReference);
  return isObj(value) && ((hasKey(value, '$') && Object.keys(value).length === 1 && !isRef(value)) ||
    Object.values(value).some((part) => badReference(part as Json)));
}

function literalArg(value: Json): Json {
  if (isRef(value)) return value;
  if (typeof value === 'string' && value.startsWith('$$')) return value.slice(1);
  return mapArgs(value, literalArg);
}

export function toolValueErrors(schema: ToolSchema, value: unknown): string[] {
  if (!jsonValido(value)) return ['El valor de la herramienta debe ser JSON.'];
  try {
    return new Validador(schema).errores(value);
  } catch {
    return ['El esquema de la herramienta no pudo evaluar el valor.'];
  }
}

/** El mismo mapa argumento → origen para las dos formas de with. */
function stateSources(withState: ToolCall['with']): [string, string][] {
  return Array.isArray(withState) ? withState.map((key) => [key, key]) : Object.entries(withState ?? {});
}

export function callArgs(action: ToolCall, state: ScreenState, item: Json | undefined): Record<string, Json> {
  const entries: [string, Json][] = [];
  for (const [arg, key] of stateSources(action.with)) {
    if (!hasKey(state, key) || state[key] === undefined) throw new Error(`Falta el argumento «${key}» en el estado.`);
    entries.push([arg, state[key]]);
  }
  for (const [key, field] of Object.entries(action.fromItem ?? {})) {
    if (!isObj(item) || !hasKey(item, field)) throw new Error(`Falta el campo «${field}» en el elemento pulsado.`);
    entries.push([key, (item as Record<string, Json>)[field]]);
  }
  return Object.fromEntries(entries);
}

export function callErrors(node: UINode, event: string, action: ToolCall, tools: Readonly<Record<string, ToolSpec>>): string[] {
  const itemEvent = (node.component === 'Table' && event === 'row_press') ||
    (node.component === 'List' && event === 'item_press');
  if (!itemEvent && event !== 'press' && event !== 'submit') return [`@${event} no admite call.`];
  if (typeof action.call !== 'string' || !hasKey(tools, action.call) || tools[action.call].kind !== 'mutation') {
    return [`Mutación desconocida: ${String(action.call)}.`];
  }
  const hasWith = hasKey(action, 'with');
  const validWith = Array.isArray(action.with) || isObj(action.with);
  const fromItem = action.fromItem ?? {};
  if (Object.keys(action).some((key) => !['call', 'with', 'fromItem'].includes(key)) ||
    (hasWith && !validWith) ||
    (itemEvent ? !isObj(action.fromItem) || !Object.keys(fromItem).length : hasKey(action, 'fromItem') || !hasWith) ||
    Object.entries(fromItem).some(([key, field]) => !KEY.test(key) || typeof field !== 'string' || !field.length)) {
    return ['Argumentos inválidos en call. Usa with para estado y fromItem en una fila o elemento.'];
  }
  const sources = stateSources(action.with);
  if (sources.some(([arg, key]) => typeof key !== 'string' || !KEY.test(key) || !KEY.test(arg))) {
    return ['Argumentos inválidos en call. Usa with para estado y fromItem en una fila o elemento.'];
  }
  const keys = [...sources.map(([arg]) => arg), ...Object.keys(fromItem)];
  if (new Set(keys).size !== keys.length) return ['Un argumento de call tiene más de una fuente.'];
  return validateArguments(tools[action.call].inputSchema, Object.fromEntries(keys.map((key) => [key, { $: key }])));
}

function validateArguments(schema: ToolSchema, args: Record<string, Json>): string[] {
  if (Object.values(args).some(badReference)) return ['Referencia de estado inválida en args.'];
  try {
    return new Validador(schema, (value) => value !== args && isRef(value)).errores(args);
  } catch {
    return ['El esquema de la herramienta no pudo evaluar los argumentos.'];
  }
}

/** Valida extensiones y prepara una copia equivalente para comprobar el resto del nodo con las reglas comunes. */
export function toolNode(node: UINode, tools: Readonly<Record<string, ToolSpec>>) {
  const errors: string[] = [];
  const props = { ...node.props };
  const events = { ...node.events };
  const target = queryProp(node.component);
  for (const [prop, value] of Object.entries(props)) {
    if (!isObj(value) || !hasKey(value, 'tool')) continue;
    if (prop !== target || !isToolQuery(value)) {
      errors.push(`Consulta inválida en ${node.component}.${prop}.`);
      continue;
    }
    const spec = hasKey(tools, value.tool) ? tools[value.tool] : undefined;
    if (spec?.kind !== 'query') errors.push(`Consulta desconocida: ${value.tool}.`);
    else {
      const args = Object.fromEntries(Object.entries(value.args).map(([k, v]) => [k, literalArg(v)]));
      errors.push(...validateArguments(spec.inputSchema, args));
    }
    props[prop] = { $: '_datos' };
  }
  for (const [event, action] of Object.entries(events)) {
    if (Array.isArray(action)) {
      if (action.some((a) => isObj(a) && hasKey(a, 'call'))) errors.push('call debe ser la única acción del evento.');
    } else if (isObj(action) && hasKey(action, 'call')) {
      errors.push(...callErrors(node, event, action as ToolCall, tools));
      // Se comprueba que el evento exista en el catálogo, independientemente de sus acciones 1.0 habilitadas.
      events[event] = { set: {} };
    }
  }
  return { errors, node: { ...node, ...(isObj(node.props) && { props }), ...(isObj(node.events) && { events }) } };
}

export function toolPrompt(tools: Readonly<Record<string, ToolSpec>>): string {
  if (!Object.keys(tools).length) return '';
  return '\n\nPACAI UI Lang 1.1 tools:\n'
    + 'Table.rows, List.items and Chart.series accept {"tool":"query_name","args":{"field":"$state_key"}}. '
    + 'Use {"$":"state_key"} for a reference or "$$state_key" for literal "$state_key". Queries update on argument changes.\n'
    + 'Use a single call on press or submit; with is required (use [] if there are no arguments). '
    + 'Use "with":["key"] when the state key and the mutation argument name match, or "with":{"argument":"state_key"} to map different names. '
    + 'On Table row_press and List item_press use "fromItem":{"argument":"field"}, with optional additional arguments from state in with. '
    + 'Give each argument one source. Use the argument names from the mutation input schema. '
    + 'Mutations only run on user interaction. Data may still be loading.\n'
    + 'Example of the syntax (tool names are illustrative; use the tools declared below):\n'
    + '```' + FENCE_11 + ' view=tickets\n'
    + 'root Stack\n'
    + '  assigned Select name=asignado_a label="Assignee" options=[{"value":"ana","label":"Ana"}] required=true\n'
    + '  tickets Table columns=[{"key":"title","label":"Ticket"}] rows={"tool":"list_tickets","args":{}} @row_press={"call":"assign_ticket","fromItem":{"id":"ticket_id"},"with":{"assignee":"asignado_a"}}\n'
    + '```\n'
    + JSON.stringify(tools, null, 2) + '\n';
}
