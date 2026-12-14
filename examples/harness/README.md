# Ejemplos de arnés

Dos ejemplos mínimos de `PacaiConversation` (de `@pacai-ui/lang-core`) con un arnés cualquiera. El arnés sólo pone una
función: la que recibe los mensajes y devuelve el texto del modelo, a trozos o entero. Todo lo demás (el prompt de
sistema, el contexto de pantalla, la línea de idioma, leer la respuesta, aplicar las pantallas y convertir las
acciones en mensajes) lo hace la conversación.

| Fichero | Arnés |
|---|---|
| [`openai.ts`](openai.ts) | El SDK oficial de OpenAI, `chat.completions` en streaming. Sirve para cualquier API compatible con `OPENAI_BASE_URL`. |
| [`ai-sdk.ts`](ai-sdk.ts) | El AI SDK de Vercel, `streamText`, con cualquier proveedor. |
| [`common.ts`](common.ts) | El catálogo, cómo se imprimen los eventos y una acción de prueba (pulsar el primer botón o la primera fila). |

Cada ejemplo pide una pantalla, imprime la prosa según llega y cada pantalla aplicada, y después pulsa el primer
botón de la última pantalla con `act`, como lo haría la app.

## Ejecutarlos

Las claves se leen del entorno; no van en el código.

```bash
npm install                      # en la raíz del repositorio
npm run build -w @pacai-ui/lang-core

cd examples/harness
OPENAI_API_KEY=… npx tsx openai.ts                                   # OPENAI_MODEL, opcional
AI_MODEL=openai/gpt-4.1-mini AI_GATEWAY_API_KEY=… npx tsx ai-sdk.ts  # o cambia el modelo por el de tu proveedor
```

`npm run typecheck` comprueba los dos contra los tipos de `openai` y `ai`. Las pruebas del repositorio no llaman a
ninguna API: usan un modelo falso.

## Herramientas en memoria

`npm run tools -w @pacai-ui/harness-examples` ejecuta el [ejemplo 1.1](tools.ts) desde la raíz, después de
compilar el núcleo. Usa un modelo y un proveedor en memoria. Imprime la consulta antes y después de cerrar
el ticket desde su fila y muestra el contexto declarativo que se envía al modelo.

## En una app

- La lectura ([1.2](../../spec/ui-lang-1.2.md), [1.3](../../spec/ui-lang-1.3.md) y [1.4](../../spec/ui-lang-1.4.md)) funciona con ambas vallas. Ante líneas rechazadas,
  `PacaiConversation` pide una corrección con sus ids y posiciones originales. Emite `retry` y, si aplica la
  corrección, un evento final `screen` con `op: 'patch'` y una revisión nueva. La app conserva la vista ya
  publicada mientras espera el parche.
- Consulta `repairs` para ver las vallas recuperadas, la prosa descartada y la sangría ambigua. Usa `errors`
  para identificar los nodos rechazados.
- Pasa `retry: false` para limitar cada turno a una llamada, o `compat: '1.0'` para reproducir el lector de
  1.1.0, con su reintento desactivado por defecto. Pasa las mismas opciones al restaurar una sesión.
- `onEvent` recibe `text` (prosa), `screen` (con `partial: true` mientras se escribe una pantalla nueva, y al final el
  cambio aplicado), `rejected`, `aborted` y `done`. Una app de React Native dibuja `conv.screens.get(view)` con
  `<PacaiScreen>` y llama a `conv.act(...)` desde su `onAction`.
- `JSON.stringify(conv)` guarda el historial y las pantallas; `PacaiConversation.fromJSON(json, { catalog, model })`
  la recupera, por ejemplo en un servidor entre peticiones.
