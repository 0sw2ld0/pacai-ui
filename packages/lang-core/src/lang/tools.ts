import type { Json, ScreenState, ToolCall, ToolQuery, ToolSchema, ToolSpec, UINode } from '../types.ts';
import { asciiDe, hasKey, isObj } from './py.ts';
import { Validator } from './schema.ts';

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

/** Lo que hay en el sitio de una prop con consulta al validar el nodo: su valor todavía no se sabe. */
export const NO_RESULT = Object.freeze({ $: '_datos' });

/** Si es el descriptor de una consulta. `conField`: desde la 1.5 puede llevar también `field`. */
export function isToolQuery(value: unknown, withField = true): value is ToolQuery {
  if (!isObj(value) || !hasKey(value, 'tool') || typeof value.tool !== 'string' || !hasKey(value, 'args') || !isObj(value.args)) return false;
  const claves = Object.keys(value).length;
  return claves === 2 || (withField && claves === 3 && hasKey(value, 'field') && typeof value.field === 'string' && value.field !== '');
}

/** Las props del nodo que llevan una consulta, entre las que la admiten (`destinos`). */
export function nodeQueries(node: UINode, targets: readonly string[], withField = true): [string, ToolQuery][] {
  return targets.flatMap((prop): [string, ToolQuery][] => {
    const value = node.props && hasKey(node.props, prop) ? node.props[prop] : undefined;
    return isToolQuery(value, withField) ? [[prop, value]] : [];
  });
}

/** El mismo JSON con las claves de cada objeto ordenadas. */
export function canonical(value: Json): Json {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

/** Las consultas de una pieza comparten una llamada: el error si no son la misma herramienta con los mismos argumentos. */
export function sharedQueryError(component: string, queries: readonly [string, ToolQuery][]): string | undefined {
  const calls = new Set(queries.map(([, { tool, args }]) => JSON.stringify([tool, canonical(normalizeArgs(args))])));
  return calls.size > 1
    ? `Las consultas de ${component} (${queries.map(([prop]) => prop).join(', ')}) comparten una llamada: usa en todas la misma tool con los mismos args.`
    : undefined;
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

/** El único `type` que dice un esquema, siguiendo sus `$ref`; undefined si no dice uno. */
function singleType(root: unknown, schema: unknown): string | undefined {
  for (let k = 0; k < 8 && isObj(schema); k++) {
    if (typeof schema.type === 'string') return schema.type;
    if (typeof schema.$ref !== 'string') return undefined;
    schema = schemaTarget(root, schema.$ref);
  }
  return undefined;
}

/** 1.5: qué se sabe del `field` de una consulta antes de hacerla. `unico`: el campo que falta, si sólo uno tiene el tipo de
 * la prop. `destino`: el esquema de la prop y el documento de sus `$ref`; undefined, una lista. */
export function queryField(query: ToolQuery, output: ToolSchema, target?: { root: unknown; schema: unknown }): { error?: string; single?: string } {
  let schema: unknown = output;
  for (let k = 0; k < 8 && isObj(schema) && typeof schema.$ref === 'string' && !schema.properties; k++) schema = schemaTarget(output, schema.$ref);
  if (!isObj(schema) || schema.type !== 'object' || !isObj(schema.properties)) return {};
  const campos = Object.entries(schema.properties);
  if (query.field !== undefined) {
    return hasKey(schema.properties, query.field) || schema.additionalProperties !== false ? {}
      : { error: `«${query.tool}» no trae el campo ${query.field} (trae ${campos.map(([k]) => k).join(', ')}).` };
  }
  const type = target ? singleType(target.root, target.schema) : 'array';
  if (type === undefined || type === 'object' || !campos.length) return {};
  const matching = campos.filter(([, schema]) => {
    const owner = singleType(output, schema);
    return owner === type || (owner === 'integer' && type === 'number');
  }).map(([k]) => k);
  return { error: `«${query.tool}» trae un objeto: falta "field" con uno de sus campos (${(matching.length ? matching : campos.map(([k]) => k)).join(', ')}).`,
    ...(matching.length === 1 && { single: matching[0] }) };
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

function isValidJson(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || ancestors.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  ancestors.add(value);
  const ok = Object.values(value).every((part) => isValidJson(part, ancestors));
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
  if (!isObj(value) || !isValidJson(value)) throw new Error('tools debe ser un objeto JSON.');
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

function normalizeArgs(args: Record<string, Json>): Record<string, Json> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, normalizeArg(v)]));
}

export function normalizeToolQueries(node: UINode, targets: readonly string[], withField: boolean): boolean {
  let change = false;
  for (const [prop, value] of nodeQueries(node, targets, withField)) {
    const args = normalizeArgs(value.args);
    if (JSON.stringify(args) === JSON.stringify(value.args)) continue;
    node.props![prop] = { ...value, args };
    change = true;
  }
  return change;
}

/** El nodo ya se validó: sus consultas sólo están en props que las admiten. */
export function renameQueryReference(node: UINode, from: string, to: string): void {
  function rename(value: Json): Json {
    return isRef(value) && value.$ === from ? { $: to } : mapArgs(value, rename);
  }
  for (const [prop, value] of nodeQueries(node, Object.keys(node.props ?? {}))) {
    node.props![prop] = { ...value, args: Object.fromEntries(
      Object.entries(value.args).map(([key, argument]) => [key, rename(argument)]),
    ) };
  }
}

function requiredArg(root: ToolSchema, key: string): boolean {
  function required(schema: unknown): boolean {
    return isObj(schema) && ((Array.isArray(schema.required) && schema.required.includes(key)) ||
      (typeof schema.$ref === 'string' && required(schemaTarget(root, schema.$ref))) ||
      (Array.isArray(schema.allOf) && schema.allOf.some(required)) ||
      (Array.isArray(schema.anyOf) && schema.anyOf.every(required)) ||
      (Array.isArray(schema.oneOf) && schema.oneOf.every(required)));
  }
  return required(root);
}

function declaredArgs(root: ToolSchema): Set<string> {
  const keys = new Set<string>();
  function visit(schema: unknown): void {
    if (!isObj(schema)) return;
    if (isObj(schema.properties)) for (const key of Object.keys(schema.properties)) keys.add(key);
    if (typeof schema.$ref === 'string') visit(schemaTarget(root, schema.$ref));
    for (const word of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(schema[word])) schema[word].forEach(visit);
  }
  visit(root);
  return keys;
}

export function queryArgs(query: ToolQuery, state: ScreenState, inputSchema?: ToolSchema,
  selects?: ReadonlyMap<string, boolean>): { args: Record<string, Json>; keys: string[]; missing: boolean } {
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
  const entries: [string, Json][] = [];
  for (const [key, value] of Object.entries(query.args)) {
    if (inputSchema !== undefined && isRef(value)) {
      const current = hasKey(state, value.$) ? state[value.$] : undefined;
      if (current === '' || (selects?.has(value.$) &&
        (current == null || (selects.get(value.$) && Array.isArray(current) && !current.length)))) {
        const required = requiredArg(inputSchema, key);
        if (required || declaredArgs(inputSchema).has(key)) {
          keys.add(value.$);
          missing = missing || required;
          continue;
        }
      }
    }
    entries.push([key, read(value)]);
  }
  const args = Object.fromEntries(entries);
  return { args, keys: [...keys], missing };
}

/** Los Select se comprueban contra el árbol completo, una vez normalizados sus nombres y los descriptores. */
export function querySelectErrors(nodes: Iterable<UINode>, tools: Readonly<Record<string, ToolSpec>>,
  targets: (component: string) => readonly string[]) {
  const all = [...nodes];
  const selects = all.filter((n) => n.component === 'Select' && Array.isArray(n.props?.options));
  const errors: { select: string; query: string; message: string }[] = [];
  for (const node of all) {
    // Las consultas de una pieza son la misma llamada: basta con mirar una.
    const query = nodeQueries(node, targets(node.component))[0]?.[1];
    if (!query || !hasKey(tools, query.tool)) continue;
    const schema = tools[query.tool].inputSchema;
    const refs = new Set(queryArgs(query, {}).keys);
    for (const select of selects) {
      const name = select.props!.name;
      if (typeof name !== 'string' || !refs.has(name)) continue;
      for (const option of select.props!.options as Json[]) {
        if (Array.isArray(option) || !isObj(option) || typeof option.value !== 'string') continue;
        const multiple = select.props!.multiple === true;
        const selection = multiple ? [option.value] : option.value;
        const substitute = (value: Json): Json => isRef(value)
          ? value.$ === name ? selection : value
          : mapArgs(value, substitute);
        const args = Object.fromEntries(Object.entries(query.args).flatMap(([key, value]) => (
          !multiple && option.value === '' && isRef(value) && value.$ === name && !requiredArg(schema, key)
            ? [] : [[key, substitute(value)]]
        )));
        if (!new Validator(schema, (value) => value !== args && isRef(value), true).isValid(args)) {
          errors.push({ select: select.id, query: node.id,
            message: `La opción ${JSON.stringify(option.value)} del Select «${select.id}» no cumple el tipo o enum de los argumentos de «${query.tool}» en «${node.id}».` });
        }
      }
    }
  }
  return errors;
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
  if (!isValidJson(value)) return ['El valor de la herramienta debe ser JSON.'];
  try {
    return new Validator(schema).errores(value);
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

export function repairFormCall(node: UINode, tools: Readonly<Record<string, ToolSpec>>): string | undefined {
  const action = node.events?.submit;
  if (node.component !== 'Form' || Array.isArray(action) || !isObj(action) || !('call' in action) || !hasKey(action, 'call') ||
    typeof action.call !== 'string' || !Array.isArray(action.with) || !hasKey(tools, action.call) ||
    tools[action.call].kind !== 'mutation') return undefined;
  const schema = tools[action.call].inputSchema;
  const sources = action.with;
  if (new Set(sources).size !== sources.length) return undefined;
  const declared = declaredArgs(schema);
  const surplus = sources.filter((key) => !declared.has(key));
  const missing = [...declared].filter((key) => requiredArg(schema, key) && !sources.includes(key));
  if (surplus.length !== 1 || missing.length !== 1) return undefined;
  const [source] = surplus;
  const [arg] = missing;
  const repaired = { ...action, with: Object.fromEntries(sources.map((key) => [key === source ? arg : key, key])) };
  if (callErrors(node, 'submit', repaired, tools).length) return undefined;
  node.events!.submit = repaired;
  return `${node.id}: with mapea «${arg}» a la clave de estado «${source}».`;
}

function validateArguments(schema: ToolSchema, args: Record<string, Json>): string[] {
  if (Object.values(args).some(badReference)) return ['Referencia de estado inválida en args.'];
  try {
    return new Validator(schema, (value) => value !== args && isRef(value)).errores(args);
  } catch {
    return ['El esquema de la herramienta no pudo evaluar los argumentos.'];
  }
}

/** Valida extensiones y prepara una copia equivalente para comprobar el resto del nodo con las reglas comunes.
 * `destinos`: las props que admiten una consulta. `admiten`: las de todo el catálogo, para decírselas al modelo (1.5). */
export function toolNode(node: UINode, tools: Readonly<Record<string, ToolSpec>>, targets: readonly string[], withField: boolean,
  accepting: readonly string[] = []) {
  const errors: string[] = [];
  const props = { ...node.props };
  const events = { ...node.events };
  const mismatch = sharedQueryError(node.component, nodeQueries(node, targets, withField));
  for (const [prop, value] of Object.entries(props)) {
    if (!isObj(value) || !hasKey(value, 'tool')) continue;
    if (!targets.includes(prop) || !isToolQuery(value, withField)) {
      errors.push(withField && accepting.length && !targets.includes(prop)
        ? `${node.component}.${prop} no admite una consulta (sólo ${accepting.join(', ')}). Escribe ahí un valor fijo.`
        : `Consulta inválida en ${node.component}.${prop}.`);
      continue;
    }
    const spec = hasKey(tools, value.tool) ? tools[value.tool] : undefined;
    if (spec?.kind !== 'query') {
      const error = `Consulta desconocida: ${value.tool}.`;
      if (!errors.includes(error)) errors.push(error);
    } else {
      const args = Object.fromEntries(Object.entries(value.args).map(([k, v]) => [k, literalArg(v)]));
      errors.push(...validateArguments(spec.inputSchema, args).filter((error) => !errors.includes(error)));
    }
    props[prop] = NO_RESULT;
  }
  if (mismatch) errors.push(mismatch);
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

/** Lo que añade la 1.5: `field` y las props de componentes propios que admiten una consulta. */
function ownQueryPrompt(customProps: Readonly<Record<string, readonly string[]>>): string {
  const targets = Object.entries(customProps).flatMap(([component, props]) => props.map((prop) => `${component}.${prop}`));
  return 'If a query returns an object, add "field" to pass one of its fields: {"tool":"query_name","args":{},"field":"name"} (a name, not a path). '
    + 'In {"$":"state_key"}, state_key is the name= of a Select or Input, not its id.\n'
    + (targets.length ? `These props also accept a query: ${targets.join(', ')}.`
      + (Object.values(customProps).some((props) => props.length > 1) ? ' Queries in one node must use the same tool and args.' : '')
      + ` Example: data ${targets[0].replace('.', ' ')}={"tool":"query_name","args":{"id":"A-7"},"field":"name"}\n` : '')
    + 'You never see the data and do not need it: write the screen with the queries, and the app runs them when it opens. '
    + 'Only a mutation goes in a call; for any other button use send.\n'
    + 'No other prop accepts a query: a Text cannot show query data.\n';
}

/** `propias`: los destinos de consulta de los componentes propios, o undefined hasta la 1.4. */
export function toolPrompt(tools: Readonly<Record<string, ToolSpec>>, customProps?: Readonly<Record<string, readonly string[]>>): string {
  if (!Object.keys(tools).length) return '';
  return '\n\nPACAI UI Lang 1.1 tools:\n'
    + 'Use only component names declared in this catalog.\n'
    + 'Table.rows, List.items and Chart.series accept {"tool":"query_name","args":{"field":{"$":"state_key"}}}. '
    + 'A query replaces the whole prop. Put the descriptor directly in rows, items or series. Never put a descriptor inside a row or inside a series values field. '
    + 'Use {"$":"state_key"} for a reference or "$$state_key" for literal "$state_key". Queries update on argument changes.\n'
    + (customProps ? ownQueryPrompt(customProps) : '')
    + 'Put values the user fixes in the request directly in query args as literals. For example, "open, high-priority tickets" uses args={"status":"open","priority":"high"}. '
    + 'Add a bound Select or Input only if the user asks to choose, filter or search. Give the field a name and reference it in query args. Never combine remote args and local filter= or search= using the same state key. '
    + 'Select options must match the argument type and enum. For a direct reference, an empty string or an unselected Select omits an optional argument (no filter) and leaves a required argument waiting. '
    + 'Offer an empty "All" option for an optional argument only.\n'
    + 'Use a single call on press or submit; with is required (use [] if there are no arguments). '
    + 'Use "with":["key"] when the state key and the mutation argument name match, or "with":{"argument":"state_key"} to map different names. '
    + 'On Table row_press and List item_press use "fromItem":{"argument":"field"}, with optional additional arguments from state in with. '
    + 'Give each argument one source. Use the argument names from the mutation input schema. '
    + 'Mutations only run on user interaction. Data may still be loading.\n'
    + 'Examples of the syntax (tool names are illustrative; use the tools declared below).\n'
    + 'The user asks to choose a status and an assignee. The optional status argument follows the Select:\n'
    + '```' + FENCE_11 + ' view=tickets\n'
    + 'root Stack\n'
    + '  status Select name=estado label="Status" options=[{"value":"","label":"All"},{"value":"open","label":"Open"},{"value":"closed","label":"Closed"}]\n'
    + '  assigned Select name=asignado_a label="Assignee" options=[{"value":"ana","label":"Ana"},{"value":"luis","label":"Luis"}] required=true\n'
    + '  tickets Table columns=[{"key":"title","label":"Ticket"}] rows={"tool":"list_tickets","args":{"status":{"$":"estado"}}} @row_press={"call":"assign_ticket","fromItem":{"id":"ticket_id"},"with":{"assignee":"asignado_a"}}\n'
    + '  close Form "Close ticket" @submit={"call":"cerrar_ticket","with":{"id":"ticket_id"}}\n'
    + '    ticket Input "Ticket ID" name=ticket_id required=true\n'
    + '```\n'
    + 'The user asks for support inbox labels and ticket volume for ISO week 2026-W49. The inbox and week are fixed literals, so both queries can run as soon as the screen is ready:\n'
    + '```' + FENCE_11 + ' view=support_week\n'
    + 'root Stack\n'
    + '  tags List items={"tool":"list_tags","args":{"inbox":"support"}}\n'
    + '  volume Chart kind=bar labels=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"] series={"tool":"weekly_volume","args":{"week":"2026-W49"}}\n'
    + '```\n'
    + 'weekly_volume returns the entire series array. Use with as an object for the form because the mutation expects id and the Input stores ticket_id. A list works only when the names match.\n'
    + JSON.stringify(tools, null, 2) + '\n';
}
