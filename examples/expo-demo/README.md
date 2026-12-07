# Demo de PACAI UI con Expo

Una app de Expo (SDK 58) que usa los paquetes del workspace, `@pacai-ui/lang-core` y `@pacai-ui/react-native`:

- **Galería.** Cinco pantallas escritas en PACAI UI Lang (`src/screens.ts`) llegan carácter a carácter, como las
  escribiría un modelo, y se dibujan mientras llegan:
  - tickets, con filtro de prioridad y buscador;
  - un formulario con campos obligatorios;
  - un tablero con `Metric` y gráficos de barras, líneas y tarta;
  - un selector de trimestre que cambia lo que se ve con `si`;
  - una lista de tareas con `item_press`, `set` y `open_url`.
- **Acciones.** Un panel con cada acción que manda la pantalla (`pacai.ui.action/1` y su resumen legible), el estado
  de ahora y la respuesta del «modelo» tal como va llegando.
- **Un modelo de verdad** (`src/llm.ts`), apagado por defecto: pide la pantalla con `systemPrompt(catalog)` y pasa
  cada trozo de la respuesta al stream.

## Arrancar

Desde la raíz del monorepo:

```sh
npm install
cd examples/expo-demo
npx expo start            # i: simulador de iOS, a: Android, w: navegador
npx expo start --web      # sólo la web
```

No hace falta compilar los paquetes antes: `metro.config.js` vigila todo el monorepo (`watchFolders`), busca
`node_modules` en la app y en la raíz (`nodeModulesPaths`) y lee los dos paquetes desde su `src`.

`react-native-svg` viene en Expo Go, así que la demo no necesita una build nativa propia.

Para compilarla en local, sin Expo Go y con Hermes, en modo Release (necesita Xcode; el JavaScript va dentro de la app,
así que no hace falta el servidor de Metro):

```sh
npx expo run:ios --configuration Release --no-bundler
```

Las carpetas `ios/` y `android/` que genera no se suben al repo.

```sh
npx tsc --noEmit                        # tipos
npx expo export --platform web          # la web estática, en dist/
```

## Pedirle la pantalla a un modelo

`src/llm.ts` habla con cualquier API de chat compatible con OpenAI (`/chat/completions` con `stream: true`). Para
encenderlo, pon estas variables en un `.env` que no se sube, o en la línea de órdenes:

```sh
EXPO_PUBLIC_PACAI_LLM_URL=https://tu-servidor.example/v1/chat/completions
EXPO_PUBLIC_PACAI_LLM_MODEL=nombre-del-modelo
EXPO_PUBLIC_PACAI_LLM_KEY=…   # opcional
```

Lo que empieza por `EXPO_PUBLIC_` va dentro de la app, a la vista de quien la abra. Fuera de una prueba en tu
máquina, apunta la URL a un servidor tuyo que guarde la clave.

```ts
const stream = usePacaiStream(catalog, { fenced: true });
stream.reset();
await streamScreen({ config, catalog, request: 'A table of my open orders', onText: stream.push });
stream.close();
```

## Archivos

| Archivo | Qué es |
| --- | --- |
| `App.tsx` | La galería, el panel de acciones y el de la respuesta. |
| `src/screens.ts` | Las pantallas de ejemplo, en PACAI UI Lang. |
| `src/catalog.ts` | El catálogo: los 12 componentes base y `Metric`, desde `spec/catalogos/metric.json`. |
| `src/llm.ts` | Cómo pedirle una pantalla a un modelo y dibujarla mientras responde. |
| `metro.config.js` | Metro para el monorepo. |
