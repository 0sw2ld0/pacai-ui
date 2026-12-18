# Cómo se trabaja en pacai-ui

Reglas para cualquier agente (Codex, Claude Code…) y persona que cambie este repositorio. Si algo de aquí choca con lo
que te pidieron, pregunta antes de hacerlo.

## Qué es

PACAI UI Lang es un formato de texto, una línea por nodo, con el que un modelo escribe pantallas. Un núcleo lo lee,
también mientras llega, y lo convierte en nodos JSON. La app dibuja `pacai.ui/1` o `pacai.ui/1.1` según la versión de la vista.

| Carpeta | Qué es |
|---|---|
| `spec/` | La sintaxis 1.0 y 1.1, las revisiones de lectura 1.2, 1.3, 1.4 y 1.5, los esquemas JSON y un componente propio de ejemplo (`catalogos/metric.json`). |
| `packages/lang-core` | `@pacai-ui/lang-core`: TypeScript sin dependencias y sin `eval` (corre en Hermes). Lector en streaming, reparaciones, cambios, varias pantallas, `systemPrompt`, validador de JSON Schema propio, estado en tiempo de ejecución y `PacaiConversation`. Lee `packages/lang-core/API.md` antes de tocarlo. |
| `packages/react-native` | `@pacai-ui/react-native`: `<PacaiScreen>`, `usePacaiStream` y `<PacaiMessage>`, con los 12 componentes base y `Metric`. |
| `packages/react` | `@pacai-ui/react`: los mismos componentes y API en el DOM, con hooks compartidos en `packages/react-shared`. |
| `examples/` | `web-demo` (Vite), `expo-demo` (Expo), `rn-cli-demo` (CLI de React Native, sin Expo) y `harness` (`PacaiConversation` con el SDK de OpenAI y con Vercel AI SDK). |
| `conformance/` | Los casos, los vectores normativos y el generador TypeScript de `@pacai-ui/lang-core`. |

## Los vectores mandan

- La referencia normativa es `spec/` junto con `conformance/vectores/1.5/`. Ante una discrepancia, gana el vector 1.5.
  Los de 1.2, 1.3 y 1.4 están congelados y se reproducen con `compat: '1.2'`, `'1.3'` y `'1.4'`.
  Los vectores históricos de la 1.0 y la 1.1 y sus campos `referencia` están congelados. Se reproducen con `compat: '1.0'`.
- Para casos nuevos, escribe las entradas en un grupo nuevo de `conformance/casos/` y genera los resultados con
  `npm run conformance:generate -- --compat 1.5 --cases /ruta/a/los/casos-nuevos --output /ruta/a/una/carpeta-nueva`.
  Revisa los resultados contra la especificación antes de incorporar los archivos generados. Conserva los grupos
  históricos byte por byte y usa el generador para los resultados.
- Los cambios de formato se diseñan en este repositorio. Primero se acuerdan en `spec/`; después se implementan
  en TypeScript y se fijan con casos y vectores de la nueva versión. Cualquier cambio de formato, prompt o mensaje
  de diagnóstico requiere permiso del dueño antes de implementarlo.

## Idioma

- El código va en inglés: nombres, comentarios y títulos de las pruebas.
- Siguen en español la documentación (`README`, `API.md`, `spec/`), los commits, los PR y este archivo.
- No se traducen: la API pública ya publicada (incluidos sus pocos nombres en español, por compatibilidad), las palabras
  del formato, las claves JSON de vectores, catálogos y estado guardado, los datos de las pruebas ni los textos que ven la
  app o el modelo. Cambiar esos textos es cambiar un mensaje y necesita permiso del dueño.

## Antes de hacer commit

- En la raíz: `npm test`, `npm run typecheck` y `npm run build`. La CI de GitHub hace lo mismo.
- Si tocas `packages/react-native` o los ejemplos, compila una demo en el simulador de iOS si puedes (ver el README de
  cada ejemplo). La CI no compila las apps.
- Los paquetes se leen desde su código con el Babel de cada app: no uses `export * as` (una prueba lo impide).

## Commits y publicación

- En español, con un título corto que diga qué cambia para quien lo usa.
- Autor y committer: `Oswaldo Leon <3227113+0sw2ld0@users.noreply.github.com>`. Exporta `GIT_AUTHOR_*` y
  `GIT_COMMITTER_*` en la misma orden, también al hacer `amend` o `rebase`. Nunca un correo personal.
- La línea de coautor de quien hizo el trabajo.
- Nunca escribas claves, tokens ni secretos en el código, los commits ni los README: los ejemplos los leen del entorno.
- El repo es público: no nombres otros proyectos de lenguajes de UI ni metas datos de benchmarks.
- Un cambio pequeño que te pidieron y que pasa las pruebas puede ir directo a `main`. Lo grande va en una rama con su
  PR, que describe qué cambia, por qué y cómo se probó, incluido lo que no se pudo probar.
- No publiques en npm ni crees releases sin que el dueño lo pida.

## Lo que está pendiente

- `examples/harness/ai-sdk.ts` y el panel «Ask a model» de `examples/expo-demo` no se han ejecutado contra un modelo
  real (`examples/harness/openai.ts` sí).
- Android no se ha probado en un emulador ni en un dispositivo.
- `PacaiConversation` compila en Hermes, pero no se ha ejecutado dentro de una app.
- Falta la publicación en npm.
