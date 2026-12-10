# pacai-ui

PACAI UI Lang es un formato de texto compacto con el que un modelo de lenguaje escribe pantallas, una línea por nodo.
Este repositorio contiene sus especificaciones 1.0 y 1.1, el núcleo en TypeScript que lo lee mientras llega, renderizadores para
React y React Native, y apps de ejemplo.

````text
```pacai-ui-lang view=tickets
root Stack direction=vertical gap=medium
  titulo Text "Open tickets" style=title
  prio Select "Priority" name=prio options=[{"value":"","label":"All"},{"value":"high","label":"High"}]
  tickets Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Title"},{"key":"priority","label":"Priority"}] rows=[{"id":"T-1","title":"Login fails","priority":"high"}] filter={"$":"prio","key":"priority"} @row_press={"send":"abrir_ticket"}
```
````

El modelo escribe eso; el núcleo lo valida contra el catálogo de la app, arregla lo que es seguro arreglar y lo
convierte en nodos `pacai.ui/1` o `pacai.ui/1.1`; la app los dibuja y devuelve las acciones del usuario.

## Qué hay aquí

| Carpeta | Qué es |
|---|---|
| [`spec/`](spec) | La especificación de [PACAI UI Lang 1.0](spec/ui-lang-1.0.md), la extensión de [herramientas 1.1](spec/ui-lang-1.1.md) y sus esquemas JSON y el catálogo de ejemplo con `Metric`. |
| [`conformance/`](conformance) | Los casos, los vectores normativos y su generador TypeScript. |
| [`packages/lang-core`](packages/lang-core) | `@pacai-ui/lang-core`: lector en streaming, validador, cambios, sesión de pantallas, prompt de sistema, el ciclo de la conversación para cualquier arnés y estado en tiempo de ejecución. Sin dependencias. |
| [`packages/react-native`](packages/react-native) | `@pacai-ui/react-native`: `<PacaiScreen>` y `usePacaiStream` para dibujar las pantallas en React Native. |
| [`packages/react`](packages/react) | `@pacai-ui/react`: `<PacaiScreen>`, `<PacaiMessage>` y `usePacaiStream` para el DOM. |
| [`packages/react-shared`](packages/react-shared) | Hooks y tipos comunes a los renderizadores React. |
| [`examples/web-demo`](examples/web-demo) | La galería de Expo y «Ask a model» en React con Vite. |
| [`examples/expo-demo`](examples/expo-demo) | Una app de Expo con pantallas de ejemplo que llegan en streaming y el registro de las acciones. |
| [`examples/rn-cli-demo`](examples/rn-cli-demo) | La misma demo en una app creada con el CLI de React Native, sin Expo. |
| [`examples/harness`](examples/harness) | `PacaiConversation` con el SDK de OpenAI y con el AI SDK de Vercel. |

Quien cambie el repo, persona o agente, sigue [`AGENTS.md`](AGENTS.md).

## Empezar

```bash
npm install
npm test
npm run dev -w @pacai-ui/web-demo
```

## Uso con cualquier arnés

`PacaiConversation` hace el ciclo entero. El arnés sólo pone la función que llama al modelo:

```ts
import { PacaiConversation, createCatalog } from '@pacai-ui/lang-core';

const catalog = createCatalog({ components: { /* los componentes propios de tu app */ } });
const conv = new PacaiConversation({
  catalog,
  model: (messages, { signal }) => miModelo(messages, signal),   // AsyncIterable<string> o Promise<string>
  promptOptions: { rules: ['Ordena los tickets por prioridad.'] },
});

await conv.say('Show my open tickets', { onEvent: (e) => pintar(e) });   // text, screen, rejected, done…
await conv.act({ view: 'tickets', rev: 1, node: 'lista', event: 'row_press', name: 'abrir_ticket', values: {},
  item: { id: 'T-1' } });
const guardada = JSON.stringify(conv);   // historial y pantallas; PacaiConversation.fromJSON la recupera
```

Lo que hace, en cuatro pasos, por si prefieres hacerlo a mano con las piezas sueltas:

1. **Sistema**: `systemPrompt(catalog)` va en el mensaje de sistema.
2. **Turno del usuario**: el contexto de la pantalla (`screenContext(view, rev, screens.lines(view))`) si cambió desde
   la última vez que el modelo la vio, el mensaje y `LANGUAGE_REMINDER`, como tres mensajes de usuario.
3. **Respuesta**: `StreamParser` la lee mientras llega y `Screens.apply` aplica cada bloque ```` ```pacai-ui-lang ````.
4. **Acciones**: lo que pulsa el usuario vuelve al modelo como un turno con el texto de `actionMessage`.

Hay dos ejemplos de unas 40 líneas en [`examples/harness`](examples/harness): el SDK de OpenAI y el AI SDK de Vercel.
En React Native, [`@pacai-ui/react-native`](packages/react-native) dibuja las pantallas con `<PacaiScreen>` y
`usePacaiStream`. Puedes añadir un preámbulo, reglas y ejemplos de pantallas validados contra el catálogo.
La referencia completa está en [`packages/lang-core/API.md`](packages/lang-core/API.md).

## Consultas y mutaciones (1.1)

Declara `tools` en `createCatalog` y pasa el mismo catálogo y un `toolProvider` al renderizador.
Una vista `pacai-ui-lang-1.1` puede cargar `Table.rows`, `List.items` o `Chart.series` con una consulta.
Una mutación `call` desde una fila puede usar `fromItem: { id: "ticket_id" }` para entregar al proveedor
el argumento `id` con el valor de esa columna. `with` añade argumentos del estado con su propio nombre.

Prueba **Tickets con herramientas 1.1** en los demos web y Expo. Cambia de estado, pulsa el id de un
ticket abierto y vuelve a buscarlo en **Cerrados**. **Simular error de consulta** permite comprobar
el mensaje de error y el reintento. También puedes ejecutar `npm run tools -w @pacai-ui/harness-examples`
después de compilar `@pacai-ui/lang-core`.

## Estado

- `@pacai-ui/lang-core` reproduce los 100 vectores históricos de la 1.0, incluidos los mensajes exactos que recibe
  el modelo en cada paso de una conversación.
- `@pacai-ui/react-native` dibuja los 12 componentes base y `Metric`, con `si`, `filter`, `search`, `set`, `send` y
  `open_url`. Sus pruebas usan un `react-native` simulado.
- Las dos demos, la de Expo y la del CLI de React Native, funcionan en el simulador de iOS (iPhone 17e, iOS 26.5)
  compiladas en Release, con Hermes: streaming, filtro y búsqueda, `si`, `row_press` y el envío de un formulario. También funciona en el navegador (Expo web). En Android sólo
  se ha generado el bundle, y no se ha probado en un dispositivo real.
- `PacaiConversation` se probó contra un modelo real (GPT-5.6 Luna, por una API compatible con la de OpenAI) con
  `examples/harness/openai.ts`: pantallas en el idioma del usuario, pintadas nodo a nodo mientras llegan, una
  pulsación con `item_press` que abre otra pantalla y un cambio que llega como `patch`. Si el modelo olvida `view=`, el
  núcleo lo repara (`view=pantalla`), pero esa pantalla no se pinta a trozos.
- `examples/harness/ai-sdk.ts` y `examples/expo-demo/src/llm.ts` aún no se han ejecutado contra un modelo real.

## Conformidad

La referencia normativa es [`spec/`](spec) junto con [los vectores](conformance/vectores). Ante una discrepancia
gana el vector. El generador TypeScript toma las entradas de [`conformance/casos/`](conformance/casos) y calcula
los resultados con `@pacai-ui/lang-core`.

```bash
salida=$(mktemp -d)
npm run conformance:generar -- --historico --salida "$salida"
for archivo in "$salida"/*.json; do
  cmp "conformance/vectores/${archivo##*/}" "$archivo" || break
done
```

`--historico` conserva la referencia original de la 1.0. Sin esa opción, la salida identifica a
`@pacai-ui/lang-core`. `--casos` permite generar desde otra carpeta de entradas. El generador escribe archivos
nuevos y CI exige que los seis archivos de la 1.0 se reproduzcan byte por byte.

AlfalfaCode fue el origen histórico de la 1.0 y es un cliente del formato. Su
[comprobador opcional](conformance/legado/comprobar.py) contrasta la salida del cliente Python con el registro
congelado. El desarrollo y las pruebas de pacai-ui funcionan con Node y las dependencias del repositorio.

## Licencia

Apache 2.0. Ver [LICENSE](LICENSE).
