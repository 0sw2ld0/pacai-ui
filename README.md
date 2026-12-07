# pacai-ui

PACAI UI Lang es un formato de texto compacto con el que un modelo de lenguaje escribe pantallas, una línea por nodo.
Este repositorio contiene su especificación 1.0, el núcleo en TypeScript que lo lee mientras llega, un renderizador para
React Native y una app de ejemplo.

````text
```pacai-ui-lang view=tickets
root Stack direction=vertical gap=medium
  titulo Text "Open tickets" style=title
  prio Select "Priority" name=prio options=[{"value":"","label":"All"},{"value":"high","label":"High"}]
  tickets Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Title"},{"key":"priority","label":"Priority"}] rows=[{"id":"T-1","title":"Login fails","priority":"high"}] filter={"$":"prio","key":"priority"} @row_press={"send":"abrir_ticket"}
```
````

El modelo escribe eso; el núcleo lo valida contra el catálogo de la app, arregla lo que es seguro arreglar y lo
convierte en nodos `pacai.ui/1`; la app los dibuja y devuelve las acciones del usuario.

## Qué hay aquí

| Carpeta | Qué es |
|---|---|
| [`spec/`](spec) | La especificación de [PACAI UI Lang 1.0](spec/ui-lang-1.0.md), el esquema JSON de `pacai.ui/1` y el catálogo de ejemplo con `Metric`. |
| [`conformance/`](conformance) | Los vectores de conformidad, generados con el motor de referencia, y el script que los genera. |
| [`packages/lang-core`](packages/lang-core) | `@pacai-ui/lang-core`: lector en streaming, validador, cambios, sesión de pantallas, prompt de sistema y estado en tiempo de ejecución. Sin dependencias. |
| [`packages/react-native`](packages/react-native) | `@pacai-ui/react-native`: `<PacaiScreen>` y `usePacaiStream` para dibujar las pantallas en React Native. |
| [`examples/expo-demo`](examples/expo-demo) | Una app de Expo con pantallas de ejemplo que llegan en streaming y el registro de las acciones. |
| [`examples/rn-cli-demo`](examples/rn-cli-demo) | La misma demo en una app creada con el CLI de React Native, sin Expo. |

## Empezar

```bash
npm install
npm test
```

## Uso en dos pasos

```ts
import { createCatalog, systemPrompt, StreamParser } from '@pacai-ui/lang-core';

const catalog = createCatalog({ components: { /* los componentes propios de tu app */ } });
const prompt = systemPrompt(catalog);   // va en el prompt de sistema del modelo

const parser = new StreamParser(catalog);
for await (const chunk of respuestaDelModelo) {
  for (const publicacion of parser.push(chunk)) pintar(publicacion);   // cada publicación es un árbol válido
}
const { nodes, diagnostics } = parser.close();
```

En React Native, [`@pacai-ui/react-native`](packages/react-native) lo hace por ti con `usePacaiStream` y
`<PacaiScreen>`.

## Estado

- `@pacai-ui/lang-core` reproduce los 94 vectores de conformidad, y coincide con el motor de referencia en más de
  12.000 casos adicionales generados al azar y sacados de respuestas reales de modelos.
- `@pacai-ui/react-native` dibuja los 12 componentes base y `Metric`, con `si`, `filter`, `search`, `set`, `send` y
  `open_url`. Sus pruebas usan un `react-native` simulado.
- Las dos demos, la de Expo y la del CLI de React Native, funcionan en el simulador de iOS (iPhone 17e, iOS 26.5)
  compiladas en Release, con Hermes: streaming, filtro y búsqueda, `si`, `row_press` y el envío de un formulario. También funciona en el navegador (Expo web). En Android sólo
  se ha generado el bundle, y no se ha probado en un dispositivo real.
- `examples/expo-demo/src/llm.ts` no se ha probado todavía contra un modelo real.

## Conformidad

La referencia es el motor de [AlfalfaCode](https://github.com/yuntakit/AlfalfaCode) en Python. Los vectores se regeneran con:

```bash
python conformance/generar.py --alfalfa /ruta/a/AlfalfaCode
```

## Licencia

Apache 2.0. Ver [LICENSE](LICENSE).
