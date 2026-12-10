# @pacai-ui/lang-core

Núcleo de PACAI UI Lang 1.0. Lee el texto que escribe un modelo, lo valida contra el catálogo y entrega nodos
`pacai.ui/1` para que una app los dibuje. Funciona en streaming y no tiene dependencias de ejecución.

## Instalar y leer una pantalla

```sh
npm install @pacai-ui/lang-core
```

```ts
import { createCatalog, parse, systemPrompt } from '@pacai-ui/lang-core';

const catalog = createCatalog();
const prompt = systemPrompt(catalog, { rules: ['Usa fechas en formato local.'] });
const { nodes, diagnostics } = parse('root Text "Hola" style=title', catalog);
```

Usa `StreamParser` para leer una pantalla a medida que llega. Si la respuesta mezcla prosa y bloques de pantalla,
`PacaiConversation` conserva el historial, emite eventos para dibujar y envía las acciones al modelo mediante `act()`.
Consulta [la referencia de la API](API.md) para configurar el modelo, el catálogo y el prompt.

## Esquema y entornos

Node carga la distribución ESM. En Node 22 puedes importar el esquema junto con el paquete:

```js
import schema from '@pacai-ui/lang-core/pacai-ui-1.schema.json' with { type: 'json' };
```

Metro también puede cargar el TypeScript del paquete con la condición `react-native`.

## Licencia

[Apache 2.0](LICENSE).
