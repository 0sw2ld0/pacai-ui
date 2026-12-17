# @pacai-ui/react

Renderizador DOM de pantallas `pacai.ui/1`. Incluye los 12 componentes base y `Metric`, con los mismos props y
acciones que el renderizador de React Native. Usa estilos en línea y SVG del DOM.

```tsx
import { PacaiScreen, englishStrings } from '@pacai-ui/react';

<PacaiScreen
  nodes={nodes}
  view="tickets"
  rev={3}
  theme="auto"
  strings={englishStrings}
  onAction={(action, summary) => sendToAgent(action, summary)}
/>
```

- `nodes` admite un array o un mapa por id. `state` y `onStateChange` permiten controlar el estado. También puedes
  dejar que cada pantalla gestione sus valores desde `defaultState`.
- `components` permite añadir componentes de tu catálogo y sustituir los base. Reciben las props resueltas, sus
  hijos y la API de la pantalla (`state`, `setValue`, `emit`, etc.). `PacaiComponentsBase` agrupa las piezas DOM.
- `theme` admite `light`, `dark`, `auto` o un tema propio. `auto` sigue `prefers-color-scheme` y `style` recibe
  las propiedades CSS de React. Usa `strings` para personalizar los textos del cliente.
- Un componente que falla al dibujarse deja un aviso en su sitio (`strings.failed`) y el resto de la pantalla y de la app
  siguen. `onRenderError` recibe `{ view, id, component, error }`.
- `open_url` abre enlaces HTTPS en otra pestaña por defecto. Puedes gestionar la apertura con `onOpenUrl`.
- Para mostrar fragmentos, pasa cada uno a `usePacaiStream(catalog, { fenced: true }).push` y llama a `close` al
  terminar. Dibuja sus `nodes` con `PacaiScreen`. Para mensajes completos, usa `PacaiMessage` con un
  `Screens` por conversación y el id de cada mensaje en `messageId`, o `parseMessage` si quieres controlar el dibujo.

`react` y `react-dom` son dependencias *peer* desde la versión 18. El comportamiento de la pantalla y los hooks
se comparten con React Native. Consulta [la referencia del renderer nativo](../react-native/README.md) para más
ejemplos de las props comunes y [el demo Vite](../../examples/web-demo/README.md) para probarlas.

## Pruebas

```sh
npm test -w @pacai-ui/react
```

## Licencia

[Apache 2.0](LICENSE).
