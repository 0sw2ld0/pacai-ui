# API de `@pacai-ui/lang-core`

Es la referencia de lo que exporta `src/index.ts`. El paquete no depende de nada: funciona con cualquier arnés de agente
y cualquier modelo. La referencia normativa es [`spec/`](../../spec) junto con los
[vectores 1.4](../../conformance/vectores/1.4). La prueba de compatibilidad reproduce byte por byte los
[vectores históricos 1.0 y 1.1](../../conformance/vectores).

## Sintaxis y compatibilidad

```ts
type LanguageVersion = '1.0' | '1.1'
type ReaderCompatibility = '1.0' | '1.2' | '1.3' | '1.4'
interface ReaderOptions { version?: LanguageVersion; compat?: ReaderCompatibility }
```

`version` elige la sintaxis. `compat` elige las reglas de lectura. La [revisión 1.4](../../spec/ui-lang-1.4.md)
es predeterminada para ambas sintaxis. Pasa `{ compat: '1.3' }` o `{ compat: '1.2' }` para usar la lectura de esos paquetes, o
`{ compat: '1.0' }` para la de 1.1.0.
Donde antes se aceptaba una cadena de versión, sigue eligiendo la sintaxis. También puedes pasar
`{ version: '1.1', compat: '1.0' }` para indicar las dos opciones.

## Formato → nodos (`src/lang/*`)

```ts
createCatalog(declaration?: CatalogDeclaration): Catalog
```
Crea el catálogo de 12 componentes base más los propios, o sólo los propios con `catalog: 'none'`.
El catálogo expone `catalog.components()`, `catalog.nodeErrors(node): string[]` y `catalog.examples()`.

```ts
class StreamParser {
  constructor(catalog: Catalog, options?: LanguageVersion | ReaderOptions)
  push(chunk: string): UINode[][]          // publicaciones nuevas (cada una, los nodos de un patch)
  close(options?: { cut?: boolean }): { nodes: UINode[]; diagnostics: Diagnostic[] }   // cut: el texto se acabó sin la valla de cierre
  readonly repairs: string[]               // reparaciones
  retryRequest(diagnostics: Diagnostic[]): string
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] }   // reintentar (una sola vez)
}
parse(text: string, catalog: Catalog, options?: LanguageVersion | ReaderOptions): { nodes: UINode[]; diagnostics: Diagnostic[]; repairs: string[] }
applyChange(screen: Record<string, UINode>, text: string, catalog: Catalog, options?: LanguageVersion | ReaderOptions):
  { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] }
toLang(nodes: UINode[], catalog: Catalog, compat?: ReaderCompatibility): string
systemPrompt(catalog: Catalog, options?: SystemPromptOptions): string
```

`Diagnostic` es `{line, id, message}`. En el vector es `[linea, ident, motivo]`.

`applyChange` lee los [cambios parciales](../../spec/ui-lang-1.4.md) y las líneas enteras. No guarda historial: `undo` sólo lo
resuelven `Screens` y `PacaiConversation`.

### Personalizar el prompt

```ts
interface SystemPromptOptions {
  preamble?: string;
  rules?: readonly string[];
  examples?: readonly string[];
  compat?: ReaderCompatibility;            // el manual de esa revisión; PacaiConversation pasa la suya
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
splitMessage(text: string, input?: Catalog | LanguageVersion | SplitMessageOptions,
             options?: LanguageVersion | ReaderOptions): MessagePart[]
interface SplitMessageOptions extends ReaderOptions { catalog?: Catalog }
class Screens {
  constructor(catalog: Catalog, options?: LanguageVersion | ReaderOptions)
  readonly compat: ReaderCompatibility
  apply(attrs, lines): { data: ScreenUpdate | null; errors: string[]; repairs: string[] }
  get(view: string): { nodes: Record<string, UINode>; rev: number; state: ScreenState } | undefined
  readonly last: string | null                                   // la última vista que cambió
  views(): string[]                                              // los nombres, en el orden en que se crearon
  rev(view: string): number | null
  lines(view: string): string                                    // en el orden en que se ve (1.5); lanza si la vista no existe
  canUndo(view?: string): boolean                                // por defecto, la última vista que cambió
  undo(view?: string): ScreenUpdate | null                       // deshace su último cambio, con una revisión más
  toJSON(): ScreensJSON                                          // {views: [{view, rev, nodes, state, history?}], last}
  static fromJSON(catalog: Catalog, json: ScreensJSON, options?: LanguageVersion | ReaderOptions): Screens
}
type ScreenUpdate = { view: string; op: 'replace' | 'patch'; rev: number; nodes: UINode[]; remove?: string[];
                      state?: ScreenState; alt?: string }
```

Cada vista recuerda sus 20 últimos cambios. `undo` sirve para un botón «Deshacer» de la app y hace lo mismo que la línea `undo`
del modelo. En `toJSON`, `history` guarda de cada paso sólo los nodos que cambian después.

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
screenContext(view: string, rev: number | null, lines: string, version?: LanguageVersion, compat?: ReaderCompatibility,
              options?: { brief?: boolean }): string
shortScreenContext(view: string, rev: number, version?: LanguageVersion, order?: Record<string, readonly string[]>): string
screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog, compat?: ReaderCompatibility): string
actionMessage(texts: string[], data: ScreenActionData, currentRev: number | null, screen = ''): string
type ScreenActionData = { view; rev; node; event; name; values; item? }   // pacai.ui.action/1
```

`screenContext` explica cómo se escribe un cambio. Con `{ brief: true }` sólo lo recuerda: úsalo si el modelo ya tiene la
explicación entera en otro mensaje del historial. `shortScreenContext` (1.5) no repite la pantalla: dice que es la que el modelo
ya leyó con los cambios que él escribió. `order` son los hijos, en su orden, de los contenedores que ya no los tienen como en aquella
pantalla. `PacaiConversation` decide sola cuál toca: manda la pantalla entera después de crearla, tras
tres contextos cortos seguidos y siempre que el último cambio no se aplicó tal como se escribió, o que lo hizo la app. Con
`fullContext: true` la manda siempre entera; úsalo si tu `model` recibe menos historial que `messages`.

`PacaiConversation` lo hace entero. El arnés sólo da `model`:

```ts
type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }
type ModelFunction = (messages: ChatMessage[], options: { signal?: AbortSignal }) => AsyncIterable<string> | Promise<string>

class PacaiConversation {
  constructor(options: ReaderOptions & { catalog: Catalog; model: ModelFunction; system?: string;
                                         promptOptions?: SystemPromptOptions; retry?: boolean;
                                         fullContext?: boolean })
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
  readonly retryRequest: string | null                     // si hay un reintento pendiente
  prepareRetry(): ChatMessage | null
  receiveRetry(text: string): AppliedBlock[]

  toJSON(): { version: 1; messages: ChatMessage[]; screens: ScreensJSON }
  static fromJSON(json, options): PacaiConversation
}
type AppliedBlock = { view: string | null; data: ScreenUpdate | null; errors: string[]; repairs: string[] }
type TurnResult = { text: string; applied: AppliedBlock[]; retry?: { request; text; applied; error? } }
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
  descartadas), o `{type: 'rejected', view, errors, repairs?}` si se rechazó entero (la app retira lo que pintó a trozos).
- `{type: 'retry', request}` si se va a pedir la corrección al modelo.
- `{type: 'aborted'}` si `signal` corta la respuesta: `say`/`act` rechazan, la respuesta no entra en el historial (los
  mensajes del usuario sí) y la app retira lo que pintó a trozos.
- `{type: 'done', text, applied}`.

Desde la revisión 1.2, `StreamParser.retryRequest` pide las líneas rechazadas identificables
con su error, id, padre y posición desde 1. `StreamParser.retry` conserva las líneas ya válidas e inserta cada
corrección en su lugar original, incluso si llega sin sangría. Devuelve el árbol completo y los errores pendientes.
`PacaiConversation` pide las mismas líneas en un bloque del mismo `view=` y emite `op: 'patch'` con los nodos
recuperados y los padres que cambian. Sólo una recuperación aplicada incrementa la revisión. Un cambio plano
rechazado conserva sus líneas válidas en espera y se aplica de forma atómica después de reparar las rechazadas.
`PacaiConversation` intenta esta corrección una vez por turno. Es una llamada más al modelo y `retry: false` la
desactiva. Si esa llamada falla, el turno se resuelve con la primera respuesta y `retry.error` lleva el error. Si se
corta con `signal`, el turno rechaza. En los dos casos la petición sale del historial.
Con `compat: '1.0'`, se conserva el reintento histórico y queda apagado por defecto. `toJSON` omite la petición
pendiente y la opción `compat`. Pasa las mismas opciones al restaurar la sesión.

## Tiempo de ejecución (`src/runtime.ts`), para quien dibuja

```ts
resolve(value: Json, state: ScreenState): Json          // {"$":"clave"} → state[clave] (y dentro de listas y objetos)
isVisible(node: UINode, state: ScreenState): boolean    // si cumple su `si`: es, no, mayor, menor, desde y hasta
visibleRows(node: UINode, state: ScreenState): number[] // filter y search de Table y List
initialState(nodes: UINode[]): ScreenState              // estado de partida: el primer valor de cada Select con si (un Input no tiene)
actionsOf(spec: Action | Action[]): Action[]
```

`si` enseña la pieza según lo que guarda `state.k`. El modelo la escribe en inglés desde la 1.5, `if={"$":"k","is":"v"}`, y el nodo la guarda
en `si`:

| Texto | Nodo | Se ve si el valor |
|---|---|---|
| `is`, `not` | `es`, `no` | es, o no es, ese texto, número o fecha `AAAA-MM-DD` |
| `gt`, `lt`, `gte`, `lte` | `mayor`, `menor`, `desde`, `hasta` | cumple todos los límites: `if={"$":"amount","gte":500,"lte":1000}` |

En el texto se sigue leyendo `si` con los operadores en español. El estado puede guardar el número como número o como texto. Con el campo
vacío sólo se cumple `not` ([reglas](../../spec/ui-lang-1.5.md#condiciones)).

Los renderizadores también comparten estas piezas sin React:

- `resolveProps(node, state)` resuelve enlaces y conserva las reglas `si`, `filter` y `search`.
- `prepareScreenAction(node, event, action, state, strings, context)` arma el `PacaiAction` y su resumen.
- `PacaiStream` mantiene una instantánea incremental de una pantalla. En modo `fenced`, `FenceSplitter` separa
  la prosa y el cuerpo del primer bloque mientras llegan. `PacaiStream` y `usePacaiStream` aceptan
  `{ fenced, version, compat }`.
- `parseMessage(text, screens)` usa `screens.compat` y devuelve prosa, vistas y errores en orden.

## Reparaciones de lectura

Las aperturas toleradas con prefijo `pacai-ui` requieren un primer nodo válido del catálogo. Ese nodo puede
llegar pegado a la apertura. Una línea de nodo partida en varias se une sin llamar al modelo. Las reparaciones de
valla, líneas partidas, prosa y sangría quedan en `repairs`. En un cambio
plano, `applyChange` entrega sus reparaciones en `notices`. Desde la 1.3 también queda ahí cada prop quitada, con su
valor, y cada id repetido que se cambió. Si la prop quitada traía un texto, va a otra prop libre de la pieza o dentro de ella,
como un `Text` (`ventas_subtitle`). En un cambio, una línea sin lista de hijos conserva los que tenía el nodo. Las líneas de
nodo inválidas conservan sus diagnósticos. Para una apertura reparada, la sintaxis 1.1 requiere el sufijo `-1.1` y herramientas en el catálogo.

Desde la 1.4.1 se leen las [cabeceras mal escritas](../../spec/ui-lang-1.4.md#cabeceras-mal-escritas): `view= x`, `view: x`,
`view="Mi vista"`… Si una pantalla no llega a abrirse como bloque, `PacaiConversation` emite `rejected` con `view: null`, no la
enseña como prosa y pide la corrección; `parseMessage` devuelve una parte `error`; `PacaiStream.close()` trae un diagnóstico sin
línea, y su `retryRequest()` está vacío: pide la pantalla con un turno nuevo.

Ningún lector dibuja una valla `pacai-ui` con JSON. Desde la 1.5.3 se avisa igual que una pantalla sin cabecera: `rejected` con
`view: null`, una parte `error` y un diagnóstico sin línea. `PacaiConversation` no pide la corrección en este caso, salvo que la valla lleve algo que no es JSON. Si la
respuesta trae además una pantalla que se lee, la de JSON se descarta con una nota en `repairs`.

Desde la 1.5.4, un bloque sin su valla de cierre es una [respuesta cortada](../../spec/ui-lang-1.5.md#una-respuesta-cortada).
`PacaiConversation` lo dice en `errors` y pide lo que falta: una pantalla nueva llega como `screen` y se completa con otro `screen`; un
cambio llega como `rejected`, sin tocar la pantalla, y se aplica cuando está entero. `parseMessage` lo dice en `errors`. `PacaiStream.close()`
trae un diagnóstico sin línea, y `retryRequest()` y `retry()` piden y añaden el resto. También se piden las piezas sueltas o en dos sitios y
los valores que no valen en un componente propio ([detalle](../../spec/ui-lang-1.5.md#lo-que-pide-la-corrección)); estos últimos no son un
error: la pieza ya se ve sin ellos y la nota está en `repairs`.

Una prop que el esquema de un componente propio no declara llega al componente y queda en `repairs`. Declara
`additionalProperties: false` para quitarla, o `true` para aceptarla sin nota. `si` no hace falta declararla: es del lenguaje.

## Herramientas y vistas 1.1

`createCatalog({ components, tools })` acepta un mapa de `ToolSpec` con `kind`, `description`,
`inputSchema` y `outputSchema`. Las mutaciones pueden declarar las consultas que refrescan con
`invalidates`. La [especificación 1.1](../../spec/ui-lang-1.1.md) define las operaciones y sus argumentos.

- `splitMessage(text, catalog)` reconoce la valla canónica 1.1 si el catálogo tiene herramientas. También puedes
  pasar `'1.1'` como segundo argumento o usar `splitMessage(text, { catalog, version: '1.1' })`. En un bloque
  reconocido de sintaxis 1.1, `attrs.lang11` es `true`. `new Screens(catalog, options)` usa la misma selección.
- Para leer cuerpos sueltos, pasa `'1.1'` a `new StreamParser(catalog, version)`,
  `parse(text, catalog, version)`, `applyChange(nodes, text, catalog, version)` o
  `catalog.nodeErrors(node, version)`. Las APIs usan 1.0 por defecto. `toLang` escribe las referencias
  aceptadas por el lector en su forma canónica.
- `Screens.version(view)` devuelve `'1.0'`, `'1.1'` o `null`. Las revisiones 1.1 conservan
  `version` en las actualizaciones, snapshots y datos serializados.
- `screenContext(view, rev, lines, version, compat)` y `screenHeader(view, rev, version)` identifican las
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

Un componente propio declara en `queries` las props que admiten una consulta (lectura 1.5):

```ts
createCatalog({ tools, components: { Balance: {
  positional: 'label',
  queries: ['value', 'detail'],
  props: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'number' }, detail: { type: 'string' } } },
} } })
```

- El catálogo lanza un error si `queries` repite un nombre o nombra algo que no está en `props.properties`.
- `{"tool":"account","args":{"id":"$account"},"field":"available"}` entrega a la prop un campo propio del resultado. `field` vale
  también en `Table.rows`, `List.items` y `Chart.series`. Sin él, la prop recibe el resultado entero.
- Describe los campos en el `outputSchema` de la herramienta (`type: 'object'` con `properties`). Así el lector completa el `field`
  que falta cuando sólo encaja uno y pide corregir el que no existe. Sin esa descripción, el error sale al hacer la consulta.
- El resultado pasa el `outputSchema`, y lo que recibe cada prop, su esquema. El componente sólo se dibuja con los valores ya
  comprobados. Mientras tanto se ve el estado de la consulta.
- Las consultas de una pieza comparten una llamada: tienen que usar la misma herramienta con los mismos argumentos.
- Pasa al renderizador el catálogo entero. Con sólo `{ tools }` no conoce las `queries` de los componentes propios.
- Para enseñar al modelo una pantalla con estas consultas, usa `examples` de `systemPrompt`. El `example` de un componente se
  comprueba sin herramientas.
- `catalog.queryProps(component)` da las props que admiten una consulta, y `catalog.queryErrors(component, prop, value)`, los errores de
  un valor. En un componente, `screen.tools.queryOf(node)` da el estado de la consulta de un nodo y sus valores.

`ToolRuntime` permite usar el mismo controlador sin React. `update(nodesActivos, state, context, editedTextKey)`
recibe los nodos visibles y aplicados. `call(node, event, spec, state, item)` toma la fila o el elemento completo
para `fromItem`. En `with`, una lista usa el mismo nombre para argumento y clave de estado. Un objeto
como `{assignee: 'asignado_a'}` mapea argumento a clave de estado. Usa `subscribe` y `getSnapshot` para observar consultas y mutaciones, `retry(id)` para repetir una
consulta fallida y `dispose()` cuando se cierre la instancia. El [ejemplo sin React](../../examples/harness/tools.ts)
lee una vista 1.1 con `PacaiConversation`, cierra una fila y observa la consulta refrescada. Para las consultas de componentes
propios, pasa el catálogo como último argumento de `new ToolRuntime(tools, provider, options, clock, catalog)` o de `configure`, y lee
con `queryValues(node)` lo que recibe cada prop: en `getSnapshot`, `value` es el resultado entero.

Para una referencia directa de consulta, una cadena vacía o un Select sin selección omite un argumento
opcional y deja uno obligatorio en espera. El lector comprueba el tipo y enum de los valores de cada
Select asociado. En formularios puede reparar una lista `with` si hay una sola clave sin argumento
declarado y un solo argumento obligatorio sin fuente.
