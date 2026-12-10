# Demo de PACAI UI con React y Vite

Desde la raíz del monorepo:

```sh
npm install
npm run dev -w @pacai-ui/web-demo
```

Vite muestra la URL local. La galería comparte las cinco pantallas y el catálogo de Expo. En **Tickets**, filtra
por prioridad y texto y pulsa el id de una fila. En **Quarters**, cambia de trimestre. En **Form**, rellena los
campos obligatorios y envía el formulario. **Actions sent** muestra cada envío, y **State** muestra los valores
actuales de los campos.

En **Ask a model**, pulsa **Generate** y luego **Send test action**. La primera respuesta se dibuja mientras
llega y la segunda modifica la misma vista. El panel usa `PacaiConversation.say()` y `PacaiConversation.act()`
en ambos casos.

Para conectar un modelo, define `VITE_PACAI_LLM_URL` y `VITE_PACAI_LLM_MODEL` en
`examples/web-demo/.env.local`. La URL debe apuntar a un servidor que acepte requests del navegador y responda
como Chat Completions con `stream: true`. Guarda la clave del proveedor en el servidor.

`npm run build` desde la raíz compila el demo con los paquetes ya construidos y deja la web estática en
`examples/web-demo/dist/`.
