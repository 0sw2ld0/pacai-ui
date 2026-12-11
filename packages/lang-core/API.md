# API de `@pacai-ui/lang-core`

Es la referencia de lo que exporta `src/index.ts`. El paquete no depende de nada: funciona con cualquier arnés de agente
y cualquier modelo. La referencia normativa es [`spec/`](../../spec) junto con los
[vectores de conformidad](../../conformance/vectores). Si esta guía y un vector no coinciden, gana el vector.
El generador TypeScript verifica la reproducción exacta de la 1.0 a partir de los casos del repositorio.

Los nombres públicos van en inglés para quien lo use desde una app. Los mensajes de diagnóstico y de reparación se
conservan según quedaron fijados en los vectores históricos.

## Formato → nodos (`src/lang/*`)

```ts
createCatalog(declaration?: CatalogDeclaration): Catalog
```
Crea el catálogo de 12 componentes base más los propios, o sólo los propios con `catalog: 'none'`.
El catálogo expone `catalog.components()`, `catalog.nodeErrors(node): string[]` y `catalog.examples()`.

```ts
class StreamParser {
  constructor(catalog: Catalog)
  push(chunk: string): UINode[][]          // publicaciones nuevas (cada una, los nodos de un patch)
  close(): { nodes: UINode[]; diagnostics: Diagnostic[] }
  readonly repairs: string[]               // reparaciones
  retryRequest(diagnostics: Diagnostic[]): string
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] }   // reintentar (una sola vez)
}
parse(text: string, catalog: Catalog): { nodes: UINode[]; diagnostics: Diagnostic[]; repairs: string[] }
applyChange(screen: Record<string, UINode>, text: string, catalog: Catalog):
  { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] }
toLang(nodes: UINode[], catalog: Catalog): string
systemPrompt(catalog: Catalog, options?: SystemPromptOptions): string
```

`Diagnostic` es `{line, id, message}`. En el vector es `[linea, ident, motivo]`.

### Personalizar el prompt

```ts
interface SystemPromptOptions {
  preamble?: string;
  rules?: readonly string[];
  examples?: readonly string[];
}

const promptOptions: SystemPromptOptions = {
  preamble: 'Estás en el panel de soporte.',
  rules: ['Ordena los tickets por prioridad.'],
  examples: ['root Stack\n  title Text "Tickets abiertos" style=title'],
};
const prompt = systemPrompt(catalog, promptOptions);
```

El preámbulo va delante del manual del formato. Las reglas y los ejemplos se añaden después, en el orden recibido.
Cada ejemplo es una pantalla completa en PACAI UI Lang, sin valla. Se lee con el catálogo recibido y se omite entero
si no genera una pantalla válida o si el lector emite diagnósticos o reparaciones. Los ejemplos válidos se escriben con
la sangría de `toLang`. Sin opciones, se devuelve el manual original byte por byte.

## Mensajes del modelo y sesión (`src/lang/session.ts`)

```ts
splitMessage(text: string): Array<{ type: 'text'; text: string } | { type: 'ui'; attrs: Record<string, string | boolean>; lines: string[] }>
                                                                 // attrs.lang = true en ```pacai-ui-lang
class Screens {
  constructor(catalog: Catalog)
  apply(attrs, lines): { data: ScreenUpdate | null; errors: string[]; repairs: string[] }
  get(view: string): { nodes: Record<string, UINode>; rev: number; state: ScreenState } | undefined
  readonly last: string | null                                   // la última vista que cambió
  views(): string[]                                              // los nombres, en el orden en que se crearon
  rev(view: string): number | null
  lines(view: string): string                                    // lanza si la vista no existe
  toJSON(): ScreensJSON                                          // {views: [{view, rev, nodes, state}], last}
  static fromJSON(catalog: Catalog, json: ScreensJSON): Screens
}
type ScreenUpdate = { view: string; op: 'replace' | 'patch'; rev: number; nodes: UINode[]; remove?: string[];
                      state?: ScreenState; alt?: string }
```

## La conversación (`src/lang/conversation.ts`), para cualquier arnés

El ciclo de pantallas, en cuatro pasos:

1. **Sistema**: `systemPrompt(catalog)` va en el mensaje de sistema (detrás de las instrucciones propias, si las hay).
2. **Turno del usuario**: tres mensajes de usuario, en este orden: el contexto de pantalla (`screenContext`) si la
   pantalla cambió desde la última vez que el modelo la vio, el mensaje y `LANGUAGE_REMINDER`. El contexto es el de la
   última vista que cambió (o el de la vista de la acción) y se omite si su cabecera (`screenHeader(view, rev)`) ya está
   en un mensaje de usuario del historial.
3. **Respuesta**: cada bloque ```` ```pacai-ui-lang ```` se aplica con `Screens.apply`; las líneas inválidas se
   descartan y se le dicen a la app, no al modelo.
4. **Acciones**: una acción `pacai.ui.action/1` llega al modelo como un turno del usuario con el texto de
   `actionMessage`.

```ts
LANGUAGE_REMINDER: string
screenHeader(view: string, rev: number | null): string
screenContext(view: string, rev: number | null, lines: string): string
screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog): string
actionMessage(texts: string[], data: ScreenActionData, currentRev: number | null, screen = ''): string
type ScreenActionData = { view; rev; node; event; name; values; item? }   // pacai.ui.action/1
```

`PacaiConversation` lo hace entero. El arnés sólo da `model`:

```ts
type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }
type ModelFunction = (messages: ChatMessage[], options: { signal?: AbortSignal }) => AsyncIterable<string> | Promise<string>

class PacaiConversation {
  constructor(options: { catalog: Catalog; model: ModelFunction; system?: string;
                         promptOptions?: SystemPromptOptions; retry?: boolean })
  messages: ChatMessage[]                  // el historial, SIN el mensaje de sistema
  screens: Screens
  readonly systemMessage: ChatMessage      // system (si se dio) + manual con promptOptions
  modelMessages(): ChatMessage[]           // lo que recibe model: [systemMessage, ...messages]

  say(text: string, opts?: { signal?; onEvent? }): Promise<TurnResult>
  act(action: ScreenAction, opts?: { signal?; onEvent? }): Promise<TurnResult>   // ScreenActionData + texts?/summary?

  // El núcleo, puro y síncrono (say y act lo envuelven):
  prepareUser(text: string): ChatMessage[]                 // añade contexto + mensaje + línea de idioma
  prepareAction(action: ScreenAction): ChatMessage[]
  receiveAssistant(text: string): AppliedBlock[]           // añade la respuesta y aplica sus bloques
  readonly retryRequest: string | null                     // sólo con retry: true
  prepareRetry(): ChatMessage | null
  receiveRetry(text: string): AppliedBlock[]

  toJSON(): { version: 1; messages: ChatMessage[]; screens: ScreensJSON }
  static fromJSON(json, options): PacaiConversation
}
type AppliedBlock = { view: string | null; data: ScreenUpdate | null; errors: string[]; repairs: string[] }
type TurnResult = { text: string; applied: AppliedBlock[]; retry?: { request; text; applied } }
```

Pasa `promptOptions` a `PacaiConversation` para usar las mismas opciones que en `systemPrompt`. Si también das
`system`, las instrucciones del arnés van primero. Al recuperar una conversación con `fromJSON`, vuelve a pasar estas
opciones junto con el catálogo y el modelo.

Eventos de `onEvent`, en orden:

- `{type: 'text', delta}`: la prosa (lo que no es pantalla) según llega. Una línea a medias que puede ser una valla
  espera a completarse, así que nunca sale un trozo de valla como prosa.
- `{type: 'screen', update, partial: true, …}`: la primera pantalla **nueva** de la respuesta, nodo a nodo mientras se
  escribe (`op: 'patch'`, con la revisión que tendrá). Un cambio de una vista que ya existe no se pinta a trozos.
- `{type: 'screen', update, partial: false, errors, repairs}` por cada bloque aplicado, al final (`errors`: las líneas
  descartadas), o `{type: 'rejected', view, errors}` si se rechazó entero (la app retira lo que pintó a trozos).
- `{type: 'retry', request}`, sólo con `retry: true`.
- `{type: 'aborted'}` si `signal` corta la respuesta: `say`/`act` rechazan, la respuesta no entra en el historial (los
  mensajes del usuario sí) y la app retira lo que pintó a trozos.
- `{type: 'done', text, applied}`.

`retry` está apagado por defecto. En 1.1, `StreamParser.retryRequest` pide las líneas rechazadas identificables
con su error, id, padre y posición desde 1. `StreamParser.retry` conserva las líneas ya válidas e inserta cada
corrección en su lugar original, incluso si llega sin sangría. Devuelve el árbol completo y los errores pendientes.
`PacaiConversation` pide las mismas líneas en un bloque del mismo `view=` y emite `op: 'patch'` con los nodos
recuperados y los padres que cambian. Sólo una recuperación aplicada incrementa la revisión. Un cambio plano
rechazado conserva sus líneas válidas en espera y se aplica de forma atómica después de reparar las rechazadas.
En 1.0, los reintentos conservan su comportamiento histórico. La petición pendiente se omite en `toJSON`.

## Tiempo de ejecución (`src/runtime.ts`), para quien dibuja

```ts
resolve(value: Json, state: ScreenState): Json          // {"$":"clave"} → state[clave] (y dentro de listas y objetos)
isVisible(node: UINode, state: ScreenState): boolean    // si={"$":"k","es":"v"}: visible sólo si state[k] === v
visibleRows(node: UINode, state: ScreenState): number[] // filter y search de Table y List
initialState(nodes: UINode[]): ScreenState              // estado de partida: el primer valor de cada Select con si
actionsOf(spec: Action | Action[]): Action[]
```

Los renderizadores también comparten estas piezas sin React:

- `resolveProps(node, state)` resuelve enlaces y conserva las reglas `si`, `filter` y `search`.
- `prepareScreenAction(node, event, action, state, strings, context)` arma el `PacaiAction` y su resumen.
- `PacaiStream` mantiene una instantánea incremental de una pantalla. En modo `fenced`, `FenceSplitter` separa
  la prosa y el cuerpo del primer bloque mientras llegan.
- `parseMessage(text, screens)` aplica cada bloque completo a `Screens` y devuelve prosa, vistas y errores en orden.

## Herramientas y vistas 1.1

`createCatalog({ components, tools })` acepta un mapa de `ToolSpec` con `kind`, `description`,
`inputSchema` y `outputSchema`. Las mutaciones pueden declarar las consultas que refrescan con
`invalidates`. La [especificación 1.1](../../spec/ui-lang-1.1.md) define las operaciones y sus argumentos.

- `splitMessage(text, catalog)` reconoce la valla canónica 1.1 si el catálogo tiene herramientas. También puedes
  pasar `'1.1'` como segundo argumento para habilitar la valla canónica explícitamente, o como tercer argumento
  para habilitarla junto con un catálogo. En una valla 1.1 reconocida, `attrs.lang11` es `true`.
  Con herramientas, `pacai-ui-1.1` se repara a la valla canónica (`attrs.alias11`). En las vallas toleradas,
  los cuerpos vacíos o que empiezan por `{` o `[` se conservan como texto.
  `new Screens(catalog, version?)` usa la misma regla y `parseMessage` sigue lo que permite `Screens`.
  Las aperturas toleradas con prefijo `pacai-ui` requieren un primer nodo válido del catálogo. Ese nodo también
  puede llegar pegado a la valla. Las reparaciones quedan en `repairs`, incluida la apertura usada. En esas
  aperturas, 1.1 requiere el sufijo `-1.1` y herramientas en el catálogo. Con una valla canónica se conserva
  la selección habitual. `PacaiStream` aplica la misma regla mientras llegan los trozos.
- En 1.1, `repairs` identifica las líneas de prosa descartadas y las decisiones de árbol cuando la sangría
  es ambigua. Una línea de nodo inválida sigue apareciendo en los diagnósticos.
- Para leer cuerpos sueltos, pasa `'1.1'` a `new StreamParser(catalog, version)`,
  `parse(text, catalog, version)`, `applyChange(nodes, text, catalog, version)` o
  `catalog.nodeErrors(node, version)`. Las APIs usan 1.0 por defecto. `toLang` escribe las referencias
  aceptadas por el lector en su forma canónica.
- `Screens.version(view)` devuelve `'1.0'`, `'1.1'` o `null`. Las revisiones 1.1 conservan
  `version` en las actualizaciones, snapshots y datos serializados.
- `screenContext(view, rev, lines, version)` y `screenHeader(view, rev, version)` identifican las
  vistas 1.1. `PacaiConversation` elige la versión de cada vista y adjunta el árbol declarativo.
  `systemPrompt` describe las herramientas si el catálogo las declara.
- En React, monta `<PacaiScreen {...update} catalog={catalog} toolProvider={provider} />`.
  Pasa `partial={event.partial}` para que las consultas y mutaciones sólo se habiliten al aplicar la
  revisión. `PacaiMessage` toma del objeto `Screens` la versión y el catálogo. `toolCache` admite
  `ttlMs` (30 000), `maxEntries` (64) y `debounceMs` (300). Cambia `toolSession` al cambiar de
  sesión para descartar la caché y cancelar las llamadas locales. Una función `toolProvider` nueva se
  usa para las llamadas siguientes y conserva las operaciones en curso.
- Un `ToolProvider` recibe `name`, `kind`, `args`, `node`, `view`, `rev`, `signal` y `callId`.
  Usa `callId` para la idempotencia de una mutación. Indica un fallo de transporte incierto con
  `ToolTransportError`; el control muestra «Resultado desconocido» y refresca las consultas
  invalidadas. Si el proveedor responde con un rechazo, lanza un error normal. La mutación no se
  reintenta automáticamente.

`ToolRuntime` permite usar el mismo controlador sin React. `update(nodesActivos, state, context, editedTextKey)`
recibe los nodos visibles y aplicados. `call(node, event, spec, state, item)` toma la fila o el elemento completo
para `fromItem`. En `with`, una lista usa el mismo nombre para argumento y clave de estado. Un objeto
como `{assignee: 'asignado_a'}` mapea argumento a clave de estado. Usa `subscribe` y `getSnapshot` para observar consultas y mutaciones, `retry(id)` para repetir una
consulta fallida y `dispose()` cuando se cierre la instancia. El [ejemplo sin React](../../examples/harness/tools.ts)
lee una vista 1.1 con `PacaiConversation`, cierra una fila y observa la consulta refrescada.

Para una referencia directa de consulta, una cadena vacía o un Select sin selección omite un argumento
opcional y deja uno obligatorio en espera. El lector comprueba el tipo y enum de los valores de cada
Select asociado. En formularios puede reparar una lista `with` si hay una sola clave sin argumento
declarado y un solo argumento obligatorio sin fuente.
