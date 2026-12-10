# API de `@pacai-ui/lang-core`

Es la referencia de lo que exporta `src/index.ts`. El paquete no depende de nada: funciona con cualquier arnés de agente
y cualquier modelo. Su comportamiento se fijó contra una implementación de referencia en Python (el motor de AlfalfaCode,
`alfalfa/pacai/ui_lang.py` y `alfalfa/pacai/ui.py`), y cada función dice de qué parte de ella sale. Los vectores de
`conformance/vectores` mandan: si esta guía y un vector no coinciden, gana el vector.

Los nombres públicos van en inglés para quien lo use desde una app. Los mensajes de diagnóstico y de reparación van
en español, idénticos a los del motor.

## Formato → nodos (`src/lang/*`)

```ts
createCatalog(declaration?: CatalogDeclaration): Catalog
```
Es `Catalogo.de(declaracion, entorno={})`: el catálogo base de 12 componentes más los propios, con PACAI UI Lang
encendido y sin piezas declarativas. `catalog.components()`, `catalog.nodeErrors(node): string[]` (`errores_del_nodo`)
y `catalog.examples()`.

```ts
class StreamParser {             // ui_lang.Flujo
  constructor(catalog: Catalog)
  push(chunk: string): UINode[][]          // alimentar: las publicaciones nuevas (cada una, la lista de nodos del patch)
  close(): { nodes: UINode[]; diagnostics: Diagnostic[] }      // cerrar
  readonly repairs: string[]               // reparaciones
  retryRequest(diagnostics: Diagnostic[]): string             // peticion
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] }   // reintentar (una sola vez)
}
parse(text: string, catalog: Catalog): { nodes: UINode[]; diagnostics: Diagnostic[]; repairs: string[] }   // traducir
applyChange(screen: Record<string, UINode>, text: string, catalog: Catalog):
  { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] }                   // aplicar_cambio
toLang(nodes: UINode[], catalog: Catalog): string              // a_lang_sangria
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
                                                                 // ui.partir(texto, lang=True); attrs.lang = true en ```pacai-ui-lang
class Screens {                                                  // ui.Vistas
  constructor(catalog: Catalog)
  apply(attrs, lines): { data: ScreenUpdate | null; errors: string[]; repairs: string[] }   // aplicar_lang
  get(view: string): { nodes: Record<string, UINode>; rev: number; state: ScreenState } | undefined
  readonly last: string | null                                   // ultima: la última vista que cambió
  views(): string[]                                              // los nombres, en el orden en que se crearon
  rev(view: string): number | null                               // rev
  lines(view: string): string                                    // resumen_lang (lanza si la vista no existe)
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
LANGUAGE_REMINDER: string                                        // ui_lang.LINEA_IDIOMA
screenHeader(view: string, rev: number | null): string           // cabecera_de_pantalla
screenContext(view: string, rev: number | null, lines: string): string   // pantalla_para_el_modelo
screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog): string   // ui_lang.resumen
actionMessage(texts: string[], data: ScreenActionData, currentRev: number | null, screen = ''): string
                                                                 // ui.accion_para_el_modelo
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

`retry` (apagado por defecto): si un bloque tuvo errores, se le pide al modelo una vez que lo corrija. Un alta con
diagnósticos pide sólo esas líneas (`StreamParser.retryRequest`, más «Devuélvelas en un bloque ```pacai-ui-lang con el
mismo view.») y la respuesta se lee con `StreamParser.retry`; cualquier otro rechazo pide el bloque entero. El motor de
AlfalfaCode lo deja apagado: descarta las líneas inválidas y se lo dice al cliente; el reintento sólo se usa en sus
medidas. La petición de reintento pendiente no se guarda en `toJSON`.

## Tiempo de ejecución (`src/runtime.ts`), para quien dibuja

```ts
resolve(value: Json, state: ScreenState): Json          // {"$":"clave"} → state[clave] (y dentro de listas y objetos)
isVisible(node: UINode, state: ScreenState): boolean    // si={"$":"k","es":"v"}: visible sólo si state[k] === v
visibleRows(node: UINode, state: ScreenState): number[] // ui.filas_visibles: filter y search de Table y List
initialState(nodes: UINode[]): ScreenState              // estado de partida: el primer valor de cada Select con si
actionsOf(spec: Action | Action[]): Action[]
```

Los renderizadores también comparten estas piezas sin React:

- `resolveProps(node, state)` resuelve enlaces y conserva las reglas `si`, `filter` y `search`.
- `prepareScreenAction(node, event, action, state, strings, context)` arma el `PacaiAction` y su resumen.
- `PacaiStream` mantiene una instantánea incremental de una pantalla. En modo `fenced`, `FenceSplitter` separa
  la prosa y el cuerpo del primer bloque mientras llegan.
- `parseMessage(text, screens)` aplica cada bloque completo a `Screens` y devuelve prosa, vistas y errores en orden.
