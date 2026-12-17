# @pacai-ui/react-native

Dibuja en React Native las pantallas `pacai.ui/1` que escribe un modelo en PACAI UI Lang, también mientras llegan.
El formato lo lee `@pacai-ui/lang-core`; este paquete sólo dibuja los nodos y ejecuta sus acciones.

- Los 12 componentes base (`Stack`, `Card`, `Text`, `Table`, `List`, `Button`, `Form`, `Input`, `Select`, `Chart`,
  `Image` y `Code`) y `Metric` (`spec/catalogos/metric.json`).
- `if`, `filter`, `search` y los enlaces `$clave`, con el tiempo de ejecución de lang-core (`resolve`, `isVisible`,
  `visibleRows`, `initialState`).
- `Chart` (bar, line y pie) con `react-native-svg`, sin más dependencias nativas. `Select` se dibuja con píldoras, sin
  selector nativo.
- Temas claro y oscuro, textos del cliente cambiables y etiquetas accesibles en cada pieza.

## Instalar

```sh
npm install @pacai-ui/react-native @pacai-ui/lang-core react-native-svg
# en una app de Expo, mejor: npx expo install react-native-svg
```

`react`, `react-native` y `react-native-svg` son dependencias *peer*.

## Dibujar una pantalla

```tsx
import { PacaiScreen } from '@pacai-ui/react-native';

<PacaiScreen
  nodes={nodes}                       // UINode[] o { id: UINode }, desde `root`
  onAction={(action, summary) => {    // un `send`: el `data` de pacai.ui.action/1 y su resumen
    return sendToAgent(action, summary);   // si devuelve una promesa, los controles esperan
  }}
  view="tickets" rev={3}              // vuelven en cada acción
  theme="auto"                        // 'light' | 'dark' | 'auto' | createTheme({...})
/>
```

- **Estado.** Sin `state`, la pantalla guarda el suyo (desde `defaultState`). Con `state` y `onStateChange`, es
  controlado. `Input` y `Select` escriben en `state[name]` y `set` cambia el estado. Un `Select` del que depende un `if`
  empieza en su primera opción, como en el motor (`ui_lang.estado_de_si`).
- **Acciones.** `onAction` recibe `{view?, rev?, node, event, name, values, item?}`. `name` es el nombre del `send`.
  `values` lleva lo que pide su `with`, o el estado entero si no lo lleva. `item` lleva la fila en `row_press` y el
  `id` en `item_press`. El segundo argumento es el texto legible que va delante del bloque, igual que en la web y en la
  app de Mac. `change` sólo ejecuta `set`. `open_url` sólo abre `https:` (con `Linking.openURL`, o con `onOpenUrl`
  para pedir confirmación).
- **Mientras llega.** Un hijo que aún no llegó no ocupa sitio. Con `placeholders`, deja un hueco gris. Un componente
  desconocido no se dibuja y un ciclo se corta.
- **Si una pieza falla.** Un componente que lanza un error al dibujarse no rompe la pantalla ni la app. En su sitio se ve
  «No se pudo mostrar esta parte.» (`strings.failed`) y el resto sigue. `onRenderError={({ view, id, component, error }) => …}`
  avisa a la app. Se prueba otra vez cuando cambian los nodos, el estado o sus datos. Un error dentro de un evento, como
  `onPress`, lo gestiona tu componente.

## Componentes propios

```tsx
import type { PacaiComponentProps } from '@pacai-ui/react-native';

function Rating({ props, screen }: PacaiComponentProps) {   // props ya trae los $clave leídos
  return <Text>{'★'.repeat(Number(props.stars ?? 0))}</Text>;
}

<PacaiScreen nodes={nodes} components={{ Rating }} />       // también sustituye uno base: { Text: MiTexto }
```

Un componente propio recibe sus hijos ya dibujados en `children`. `screen` le da el estado, el tema,
`emit(node, evento, item)` y `setValue(node, name, valor)`. Declara el componente también en el catálogo
(`createCatalog({ components })`), para que el modelo sepa que existe.

## A trozos, mientras escribe el modelo

```tsx
import { createCatalog } from '@pacai-ui/lang-core';
import { PacaiScreen, usePacaiStream } from '@pacai-ui/react-native';

const catalog = createCatalog({ components: metric });

function Answer() {
  const stream = usePacaiStream(catalog, { fenced: true }); // fenced: la respuesta entera, con ```pacai-ui-lang
  // stream.push(trozo) con cada trozo; stream.close() al terminar (la foto final gana)
  return <PacaiScreen nodes={stream.nodes} placeholders={!stream.done} onAction={send} />;
}
```

El hook devuelve `nodes`, `diagnostics`, `repairs`, `done`, `text` (lo que no es pantalla, con `fenced`) y `attrs` de la
valla. `json` es `true` si la pantalla vino en JSON: no se dibuja y `diagnostics` lo dice al cerrar. También devuelve `push`, `close`, `reset`, `retryRequest` y `retry`. Esas cinco funciones no cambian entre
dibujos. Este hook no llama al modelo: para guardar el historial, cambiar pantallas y pedir la corrección sin montarlo tú, usa
`PacaiConversation`. Sin `fenced`, `push` recibe sólo el cuerpo del bloque. `PacaiStream` es lo mismo sin React.

Para mensajes ya enteros, con texto y varias pantallas, usa `parseMessage(texto, screens)` o `<PacaiMessage>`. Las
dos pasan por `splitMessage` y `Screens`. Usa un `Screens` por conversación: un bloque con un `view=` que ya existe
cambia esa pantalla.

```tsx
const screens = useMemo(() => new Screens(catalog), []);
<PacaiMessage messageId={mensaje.id} text={mensaje.texto} screens={screens} onAction={send} />
```

Cada mensaje se aplica una sola vez. Pasa `messageId` para que dos mensajes con el mismo texto, como dos `undo`, cuenten como dos.

## Tema y textos

```tsx
import { createTheme, darkTheme, englishStrings } from '@pacai-ui/react-native';

<PacaiScreen theme={createTheme({ colors: { accent: '#7c3aed' } }, darkTheme)} strings={englishStrings} />
```

Los textos que pone el cliente («Ver más», «Sin resultados», el botón de un `Form` sin `submit_label`, el resumen de
una acción) van en español por defecto, como en la demo web. `englishStrings` los da en inglés.

## Metro y TypeScript

El paquete trae su código TypeScript (`src`) y lo compilado (`dist`):

- Metro lee `src` por la condición `react-native` de `exports` y por el campo `react-native`. Así, en un monorepo no
  hace falta compilar antes y un cambio se ve al momento.
- `dist` contiene la salida ESM y las declaraciones de TypeScript. El renderizador necesita un entorno que provea
  `react-native` y `react-native-svg`. Para leer o validar pantallas directamente en Node, importa
  `@pacai-ui/lang-core`.
- En la web de Expo, Metro no usa la condición `react-native`. La demo
  (`examples/expo-demo/metro.config.js`) resuelve los tres paquetes del workspace a su `src`.

## Pruebas

```sh
npm test -w @pacai-ui/react-native        # vitest + react-test-renderer, con react-native simulado
npm run typecheck -w @pacai-ui/react-native
```

Las pruebas dibujan las piezas con un `react-native` mínimo (`test/mocks`). Comprueban el filtro y la búsqueda, `if`,
los formularios, las acciones y su resumen, `open_url`, los componentes propios, el gráfico, la espera tras un `send`,
la valla a trozos y el `StreamParser` real. No sustituyen probar en un dispositivo.

## Licencia

[Apache 2.0](LICENSE).
