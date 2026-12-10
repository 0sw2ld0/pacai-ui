# Demo de PACAI UI con el CLI de React Native

La misma demo que [`expo-demo`](../expo-demo), pero en una app creada con el CLI de React Native
(`npx @react-native-community/cli init`, React Native 0.88.1), sin Expo. Sirve de ejemplo para integrar
`@pacai-ui/lang-core` y `@pacai-ui/react-native` en una app que ya existe.

Tiene cinco pantallas escritas en PACAI UI Lang que llegan carácter a carácter: tickets con filtro y buscador,
formulario, tablero con `Metric` y gráficas, trimestres con `si` y tareas. Debajo se registran las acciones que manda la
pantalla y el estado.

## Arrancar

Desde la raíz del monorepo:

```sh
npm install
cd examples/rn-cli-demo/ios && pod install && cd ..
npx react-native run-ios                                  # en desarrollo, con Metro
npx react-native run-ios --mode Release --no-packager     # el JavaScript dentro de la app, con Hermes
npx react-native run-android
```

## Verificación en Android

Metro generó el bundle de producción para Android con este comando desde `examples/rn-cli-demo`:

```sh
npx react-native bundle --platform android --dev false --entry-file index.js \
  --bundle-output /tmp/pacai-rn-cli-android.bundle
```

Las pruebas de `@pacai-ui/react-native` cubren filtro y búsqueda, el cambio de panel con `si` y el contenido de
`row_press` con un renderizador simulado. En esta máquina, ADB no detectó ningún dispositivo, no había un AVD
configurado y al SDK instalado le faltaban la plataforma 37, Build Tools 37.0.0 y el NDK 27.1.12297006 que pide el
proyecto. Quedaron pendientes el APK y la comprobación interactiva:

1. En **Tickets**, pulsa **High** y comprueba que sólo quedan filas con esa prioridad.
2. Pulsa una de esas filas y comprueba que **Actions sent** registra `row_press` con la fila en `item`.
3. En **Quarters**, cambia de trimestre y comprueba que aparecen los datos del trimestre seleccionado.

## Qué hace falta en tu app

1. Los paquetes y su única dependencia nativa:

   ```sh
   npm install @pacai-ui/lang-core @pacai-ui/react-native react-native-svg
   cd ios && pod install
   ```

2. El catálogo y la pantalla (ver [`App.tsx`](App.tsx) y [`src/catalog.ts`](src/catalog.ts)):

   ```tsx
   import { createCatalog, systemPrompt } from '@pacai-ui/lang-core';
   import { PacaiScreen, usePacaiStream } from '@pacai-ui/react-native';

   const catalog = createCatalog();            // los 12 componentes base, y los tuyos si los declaras
   const prompt = systemPrompt(catalog);       // va en el prompt de sistema del modelo

   function Screen() {
     const stream = usePacaiStream(catalog, { fenced: true });
     // stream.push(trozo) con cada trozo de la respuesta del modelo y stream.close() al terminar
     return <PacaiScreen nodes={stream.nodes} onAction={(action) => enviarAlModelo(action)} />;
   }
   ```

3. **Sólo en este monorepo:** [`metro.config.js`](metro.config.js) vigila la raíz (`watchFolders`), busca
   `node_modules` también allí (`nodeModulesPaths`) y lee los paquetes desde su `src`. Con los paquetes instalados
   desde npm no hace falta nada de esto.

## Archivos

| Archivo | Qué es |
|---|---|
| `App.tsx` | La galería, el streaming simulado y los paneles de acciones y estado. |
| `src/screens.ts` | Las cinco pantallas en PACAI UI Lang (las mismas que en `expo-demo`). |
| `src/catalog.ts` | El catálogo: los 12 componentes base y `Metric`. |
| `ios/`, `android/` | Los proyectos nativos que crea el CLI. |
