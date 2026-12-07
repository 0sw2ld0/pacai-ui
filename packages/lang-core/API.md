# API de `@pacai-ui/lang-core`

Es la referencia de lo que exporta `src/index.ts`. La implementación de referencia es el motor de AlfalfaCode en Python
(`alfalfa/pacai/ui_lang.py` y `alfalfa/pacai/ui.py`). Cada función dice de qué parte del motor sale. Los vectores de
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
systemPrompt(catalog: Catalog): string                          // Catalogo.manual() con lang y sin web
```

`Diagnostic` es `{line, id, message}`. En el vector es `[linea, ident, motivo]`.

## Mensajes del modelo y sesión (`src/lang/session.ts`)

```ts
splitMessage(text: string): Array<{ type: 'text'; text: string } | { type: 'ui'; attrs: Record<string, string | boolean>; lines: string[] }>
                                                                 // ui.partir(texto, lang=True); attrs.lang = true en ```pacai-ui-lang
class Screens {                                                  // ui.Vistas
  constructor(catalog: Catalog)
  apply(attrs, lines): { data: ScreenUpdate | null; errors: string[]; repairs: string[] }   // aplicar_lang
  get(view: string): { nodes: Record<string, UINode>; rev: number; state: ScreenState } | undefined
}
type ScreenUpdate = { view: string; op: 'replace' | 'patch'; rev: number; nodes: UINode[]; remove?: string[];
                      state?: ScreenState; alt?: string }
```

## Tiempo de ejecución (`src/runtime.ts`), para quien dibuja

```ts
resolve(value: Json, state: ScreenState): Json          // {"$":"clave"} → state[clave] (y dentro de listas y objetos)
isVisible(node: UINode, state: ScreenState): boolean    // si={"$":"k","es":"v"}: visible sólo si state[k] === v
visibleRows(node: UINode, state: ScreenState): number[] // ui.filas_visibles: filter y search de Table y List
initialState(nodes: UINode[]): ScreenState              // estado de partida: el primer valor de cada Select con si
actionsOf(spec: Action | Action[]): Action[]
```
