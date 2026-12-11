# PACAI UI Lang 1.1 · Consultas y herramientas

Este documento amplía [PACAI UI Lang 1.0](ui-lang-1.0.md). El [perfil JSON](pacai-ui-1.1.schema.json)
y los vectores de conformidad completan la especificación.

## Alcance

Una vista puede declarar de dónde salen las filas, los elementos o las series de un componente. La app
resuelve esas consultas cuando la vista está activa y cuando cambian sus argumentos de estado. Una acción
explícita del usuario puede ejecutar una mutación. La app declara y autoriza las operaciones y pone el
transporte. El modelo elige nombres y argumentos dentro del catálogo.

## Catálogo

La app añade herramientas por nombre con `createCatalog({ components, tools })`. Cada nombre cumple
`[a-z][a-z0-9_]*`, con un máximo de 64 caracteres. Cada declaración tiene una descripción para el modelo,
un tipo y esquemas de entrada y salida:

```ts
type ToolSpec = {
  description: string;
  inputSchema: JSONSchema;   // objeto de argumentos
  outputSchema: JSONSchema;  // respuesta JSON completa
} & (
  | { kind: 'query' }
  | { kind: 'mutation'; invalidates?: string[] }
);
```

Los esquemas usan el subconjunto de JSON Schema 2020-12 soportado por lang-core, con referencias locales.
El catálogo falla al construirse ante tipos, nombres, referencias o palabras clave de validación incompatibles.
La entrada describe un objeto con argumentos permitidos y debe cerrar propiedades adicionales.
`invalidates` contiene nombres de consultas del mismo catálogo. Una consulta debe ser de sólo lectura y el
proveedor aplica los permisos de la sesión en cada llamada.

El modelo recibe herramientas sólo si la app ha configurado un catálogo con ellas y dispone de un proveedor.
La app elige qué herramientas expone en cada sesión.

## Sintaxis y versión

Un bloque con herramientas usa la valla `pacai-ui-lang-1.1`, con el mismo `view=` y las mismas reglas
de árbol y cambios de la 1.0. Con herramientas, el lector acepta `pacai-ui-1.1` como reparación de la
apertura y registra «pacai-ui-1.1 → pacai-ui-lang-1.1». La valla JSON `pacai-ui` mantiene su lectura propia.

Para las aperturas toleradas que empiezan exactamente por `pacai-ui`, se aplica la reparación de lectura de la 1.0.
La apertura reparada elige 1.1 si el nombre termina en `-1.1` y el catálogo tiene herramientas. En los demás
casos elige 1.0. El lector espera la primera línea útil completa para validarla con el catálogo. Si el nodo
aparece pegado a la apertura, esa línea cuenta como la primera del cuerpo. Ambas reparaciones llegan a `repairs`.

Los únicos destinos de consulta son `Table.rows`,
`List.items` y `Chart.series`. Cada destino admite su valor literal habitual o un descriptor con exactamente
`tool` y `args`. El descriptor sustituye la prop entera. En un Chart se escribe en `series`;
la herramienta devuelve la lista completa, con los valores numéricos dentro de cada serie.

```text
rows={"tool":"list_tickets","args":{"status":{"$":"estado"}}}
```

En `args`, una cadena completa `"$estado"` lee la clave `estado`. La forma explícita `{"$":"estado"}`
es equivalente. La forma canónica de la referencia es el objeto. Para entregar la cadena literal
`"$estado"` se escribe `"$$estado"`; el escritor conserva ese escape al volver a emitir un literal.
Se recorren objetos y listas y se sustituyen únicamente valores.
El lector aplica la reparación ASCII de la 1.0 a las claves referenciadas de ambas formas.
Si la clave reparada incumple el patrón de la 1.0, el lector emite un diagnóstico con línea e id. Una clave ausente deja
la consulta en espera, salvo cuando corresponde a un Select sin selección. Si el argumento de primer nivel
es una referencia directa que resuelve a `""` o a un Select sin selección (sin valor, `null` o una lista
vacía en un Select múltiple), se omite el argumento opcional. Un argumento obligatorio en esa situación
deja la consulta en espera. La obligatoriedad es la que el esquema exige de forma incondicional.
Los literales y las referencias anidadas conservan su valor. Un `null` de otra fuente se valida como dato.
Cada cambio que altere los argumentos resueltos vuelve a pedir el resultado o reutiliza uno vigente en caché.

El lector comprueba el tipo y el enum de las opciones declaradas en cada Select referenciado por
una consulta. Una opción vacía de un Select simple se admite como «Todos» al alimentar directamente
un argumento opcional. En los demás casos se valida contra el esquema como cualquier otra opción.
Las opciones incompatibles producen un diagnóstico con línea e id. En un alta el Select se conserva
para poder usar sus opciones válidas. Un cambio se rechaza entero. Usa el Select o Input para alimentar
`args` en un filtro remoto. Reserva `filter` y `search` para el filtro local sobre datos ya cargados
y evita aplicar ambos filtros sobre la misma clave.

Una mutación usa una acción única del evento:

```text
@submit={"call":"cerrar_ticket","with":{"id":"ticket_id"}}
```

`with` toma valores del estado. La lista usa el mismo nombre para la clave de estado y el argumento
de la mutación. El objeto permite nombres distintos. Cada entrada mapea un argumento del esquema
de entrada a una clave del estado, por ejemplo `"with":{"assignee":"asignado_a"}` al seleccionar
un valor con `name=asignado_a`. En `press` y `submit`, `with` es obligatorio y admite `[]` o `{}`.
En `Table.row_press` y `List.item_press` se usa además `fromItem`, un mapa de
argumento a campo propio de la fila o elemento pulsado:

```text
@row_press={"call":"cerrar_ticket","fromItem":{"id":"ticket_id"}}
```

En eventos de fila y elemento, `fromItem` es obligatorio y no vacío. `with` es opcional y permite
combinar estado con las columnas o campos. Los nombres de argumentos deben estar declarados en el esquema de entrada.
El lector aplica la misma reparación ASCII a las claves de estado de `with` (elementos de lista o valores del objeto)
y a los nombres de argumentos de `fromItem`. Las claves del objeto `with` se validan tal como se escribieron.
Los nombres de campos son cadenas no vacías, se leen literalmente y no representan rutas. Una colisión
entre fuentes o una clave obligatoria que no aporta ninguna fuente se rechaza en el lector. Una fuente
ausente al pulsar produce un error de argumentos y se omite la llamada. `call` es la única acción del
evento que lo usa. `change` conserva las reglas de 1.0. Una mutación requiere una interacción del usuario.
En `Form.submit` el lector puede reparar una lista `with` con exactamente una clave que no es argumento
declarado y un solo argumento obligatorio sin fuente. Convierte la lista en el mapa correspondiente,
conserva las demás fuentes y registra la reparación. La acción reparada debe pasar la validación;
los casos ambiguos conservan el diagnóstico original.


## Lector, contexto y prompt

- El lector valida la forma del descriptor, el destino, el nombre, el tipo de herramienta y el evento.
  También comprueba los argumentos literales y las restricciones decidibles con referencias aún sin valor,
  como nombres permitidos y campos obligatorios. La validación completa de entrada ocurre con el estado
  efectivo antes de invocar el proveedor. El resultado de una consulta pasa tanto el esquema de salida como
  el esquema del valor literal de la prop. Una salida inválida se trata como error de consulta.
- Las reparaciones seguras de sintaxis y árbol se mantienen. El lector puede escribir referencias en su
  forma canónica. Un nombre desconocido, un argumento obligatorio que falta y un `call` prohibido producen
  diagnósticos con línea e id. Se descarta la línea inválida de un alta y se rechaza entero un cambio inválido.
  El lector conserva los nombres y los argumentos explícitos. La autorización y los efectos corresponden al
  proveedor de la app.
- Una línea de prosa reconocible dentro del bloque se descarta y se registra en `repairs` con el número de
  línea. Una línea con forma de nodo conserva sus diagnósticos si está incompleta o es inválida. Una sangría
  que contradice una lista de hijos, cambia el padre de un id repetido o se sale de los niveles esperados
  registra una reparación con línea, id y padre elegido. La lista de hijos explícita tiene precedencia.
- Una publicación parcial puede mostrar un hueco de datos. Las consultas se habilitan al aplicar la
  revisión completa. El lector publica el nodo con su descriptor cuando recibe la línea completa. Los controles de mutación se habilitan sólo en una revisión aplicada y visible.
- En una vista 1.1, `screenContext` identifica la versión y serializa el árbol declarativo, incluidos los
  nombres de herramientas, las referencias de estado y los `call`. La identidad de ese contexto sigue
  siendo vista, versión y revisión. Las consultas se resuelven fuera del árbol y sus resultados, estados
  de carga y errores quedan en el renderizador. Cambiar un filtro local o refrescar una consulta conserva la
  revisión. La app puede decidir qué información de negocio adjuntar explícitamente a un turno.
- `systemPrompt` con herramientas destaca la apertura exacta `pacai-ui-lang-1.1` al comienzo y la usa
  en su ejemplo de herramientas. Distingue esa apertura de `pacai-ui-1.1` y `pacai-ui`. También añade
  los destinos permitidos, las reglas de argumentos y
  eventos, y las declaraciones de herramientas con tipo, descripción y esquemas. Enseña consultas reactivas,
  la necesidad de una interacción para mutar y la posibilidad de que aún no haya datos. Con el catálogo
  1.0, el manual y la composición de preámbulo, reglas y ejemplos conservan los textos de la 1.0.

Por ejemplo, el modelo recibiría un contexto como éste después de que se aplique la vista `etiquetas`:

````text
Current screen (view=etiquetas, PACAI UI Lang 1.1, rev 1), what you sent:
root List items={"tool":"list_tags","args":{"inbox":"soporte"}}

To change this screen, use the same ```pacai-ui-lang-1.1 view=etiquetas block and the flat change syntax.
````

## Reintento por parche

`StreamParser.retryRequest` enumera las líneas rechazadas con su error, el id original, el padre y la posición
entre hermanos (desde 1). Las líneas corregidas conservan su id. El lector usa su lugar en el árbol original
aunque la respuesta sea plana o llegue en otro orden. Los nodos ya aceptados conservan sus props y eventos.
El lector ignora las líneas de esos ids que el modelo vuelva a enviar. Una línea que vuelve a fallar conserva
su diagnóstico. Se hace un solo reintento.

Con `retry: true`, `PacaiConversation` pide las correcciones en un bloque con el mismo `view=`. Un alta
publicada recibe un `patch` con los nodos recuperados y los padres cuya lista de hijos cambió. La vista
conserva su nombre y avanza una revisión cuando se aplica el parche. Si el alta carecía de una raíz válida,
su recuperación publica la primera revisión. Los cambios ordinarios conservan su aplicación atómica.

## Renderizador

La API para ambos renderizadores incorpora `toolProvider` en `PacaiScreen`. La app suministra
el mismo catálogo que usa el lector y la versión de la revisión publicada. Con `partial` indica
que la revisión aún se está escribiendo. La prop `toolProvider` se puede omitir en pantallas 1.0:

```ts
type ToolProvider = (request: {
  name: string;
  kind: 'query' | 'mutation';
  args: Record<string, Json>;
  view?: string;
  rev?: number;
  node: string;
  signal: AbortSignal;
  callId: string;
}) => Promise<Json>;
```

```tsx
<PacaiScreen nodes={nodes} version="1.1" view={view} rev={rev} catalog={catalog}
  toolProvider={provider} toolCache={{ ttlMs: 30_000, maxEntries: 64, debounceMs: 300 }} />
```

- **Proveedor.** `name` y `args` determinan el resultado de una consulta dentro de una sesión.
  La vista, la revisión y el nodo identifican el origen de la llamada para la app. Una misma consulta
  puede tener consumidores en varios nodos.
- **Estados.** Una consulta está a la espera de argumentos, cargando, lista o en error. El renderizador
  presenta mensajes accesibles de carga y error y da a las piezas personalizadas acceso al estado del
  destino. Durante un cambio de argumentos, el componente muestra la carga de la nueva consulta y conserva
  las demás partes de la vista. Una consulta fallida ofrece reintento explícito. Una vista 1.1 sin proveedor
  muestra el error local de configuración en cada destino afectado. Una mutación pendiente desactiva su
  control. Al fallar muestra un error local; queda a la app ofrecer una nueva acción tras aclarar el estado.
- **Caché.** Las consultas idénticas comparten ejecución en una misma instancia de pantalla. La clave es
  el nombre de herramienta y los argumentos serializados como JSON canónico, con claves de objeto
  ordenadas y orden de listas conservado. Se guardan sólo resultados validados, con caducidad de 30 000 ms y un máximo de 64 entradas por defecto. Ambos valores son configurables. Cambiar explícitamente `toolSession` vacía la caché y cancela las operaciones locales de la sesión anterior.
  Cambiar la identidad de `toolProvider` conserva la sesión y afecta a las llamadas nuevas. Tras un éxito o un resultado desconocido de mutación, se eliminan las entradas de sus consultas declaradas en `invalidates`. Se cancelan
  las solicitudes previas de esas consultas y se vuelven a pedir las que estén activas. Las mutaciones
  siempre son llamadas individuales.
- **Espera al escribir.** Un cambio desde un `Input` de texto o multilínea que afecte a los argumentos espera
  300 ms desde la última edición relevante. El intervalo es configurable con `debounceMs`. Los cambios
  desde un `Select` o una acción de botón se piden al momento.
- **Cancelación.** Cada consulta recibe un `AbortSignal`. Se cancela al desaparecer su último consumidor
  por cambios de argumentos, visibilidad, revisión o desmontaje. Una respuesta tardía perteneciente a una
  solicitud cancelada o sustituida se ignora incluso si el proveedor no respetó la señal. Una mutación
  despachada puede haber surtido efecto aunque el cliente haya perdido la respuesta. El `callId` obligatorio es la clave de idempotencia del proveedor.
  Un fallo de transporte o timeout (señalado con `ToolTransportError`) muestra «Resultado desconocido» y
  refresca las consultas invalidadas. Un rechazo explícito del proveedor muestra su error. La mutación
  carece de reintento automático.
- **Resultados.** Los datos del proveedor se dibujan según el catálogo y el componente. Su contenido se
  trata como datos JSON, incluso si incluye cadenas que parecen bloques PACAI. Las credenciales y
  comprobaciones de autorización pertenecen a la app o su servidor.

## Compatibilidad

Un lector 1.1 sigue aplicando los bloques `pacai-ui-lang` según la 1.0, con el mismo esquema, reparaciones
y contexto. Una vista conserva su versión durante sus cambios. Para cambiar de versión
se crea una vista con otro `view=`. Las vistas de ambas versiones pueden coexistir.

El lector 1.0 trata la valla canónica `pacai-ui-lang-1.1` como un bloque de código ordinario.
Para una apertura tolerada como `pacai-ui-1.1`, exige que el primer nodo sea válido según el catálogo 1.0.
La app puede acompañar una respuesta con un resumen de texto. El esquema
1.0 de nodos y acciones permanece intacto. La vista extendida tiene un perfil JSON aparte `pacai.ui/1.1` y lleva `version: "1.1"` en sus
actualizaciones y snapshots. `send` conserva su salida `pacai.ui.action/1` en ambas versiones.
El prompt publicita la 1.1 cuando el catálogo declara herramientas. El lector reconoce su valla
con ese catálogo o si la app la habilita explícitamente. Una valla 1.0 siempre se lee con las reglas 1.0.

## Ejemplos completos

Para los cinco ejemplos, éste es el catálogo de la app. Los esquemas de salida de las tres consultas son
arrays con la forma que recibe cada prop:

```ts
const entry = (properties: Record<string, object>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const str = { type: 'string' };
const ticket = entry({ id: str, title: str });
const item = entry({ id: str, title: str });
const series = entry({ name: str, values: { type: 'array', items: { type: 'number' } } });

const catalog = createCatalog({ tools: {
  list_tickets: {
    kind: 'query', description: 'Lista los tickets por estado.',
    inputSchema: entry({ status: { enum: ['open', 'closed'] } }),
    outputSchema: { type: 'array', items: ticket },
  },
  list_tags: {
    kind: 'query', description: 'Lista las etiquetas visibles de una bandeja.',
    inputSchema: entry({ inbox: str }),
    outputSchema: { type: 'array', items: item },
  },
  daily_volume: {
    kind: 'query', description: 'Obtiene una serie con el volumen de la semana.',
    inputSchema: entry({ week: str }),
    outputSchema: { type: 'array', minItems: 1, items: series },
  },
  cerrar_ticket: {
    kind: 'mutation', description: 'Cierra el ticket indicado.',
    inputSchema: entry({ id: { type: 'string', minLength: 1 } }),
    outputSchema: entry({ closed: { const: true } }),
    invalidates: ['list_tickets'],
  },
} });
```

### 1. Tabla con consulta fija

La vista `abiertos` consulta los tickets abiertos. Si el proveedor devuelve
`[{"id":"T-1","title":"Falla el acceso"}]`, se dibuja una fila.

````text
```pacai-ui-lang-1.1 view=abiertos
root Stack
  titulo Text "Tickets abiertos" style=title
  tabla Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Título"}] rows={"tool":"list_tickets","args":{"status":"open"}}
```
````

### 2. Tabla reactiva a un selector

La app puede iniciar `estado` con `open`. Sin valor inicial, la tabla espera una selección. Al elegir
`closed`, se consulta esa categoría y se descarta cualquier respuesta tardía de `open`.

````text
```pacai-ui-lang-1.1 view=por_estado
root Stack
  estado Select "Estado" name=estado required=true options=[{"value":"open","label":"Abiertos"},{"value":"closed","label":"Cerrados"}]
  tabla Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Título"}] rows={"tool":"list_tickets","args":{"status":"$estado"}}
```
````

### 3. Cerrar un ticket desde su fila

Pulsar la fila con `id: "T-1"` ejecuta `cerrar_ticket` con `{"id":"T-1"}`. Un cierre confirmado
invalida la consulta activa y la tabla muestra la lista actualizada.

````text
```pacai-ui-lang-1.1 view=cierre
root Stack
  tabla Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Título"}] rows={"tool":"list_tickets","args":{"status":"open"}} @row_press={"call":"cerrar_ticket","fromItem":{"id":"id"}}
```
````

### 4. Dos consultas independientes

La lista y el gráfico cargan en paralelo. Con `[{"id":"urgente","title":"Urgente"}]` y
`[{"name":"Tickets","values":[4,6,3]}]`, se dibujan un elemento y tres barras. Si falla el gráfico,
el error se muestra en ese destino y la lista sigue visible.

````text
```pacai-ui-lang-1.1 view=resumen
root Stack
  etiquetas List items={"tool":"list_tags","args":{"inbox":"soporte"}}
  volumen Chart kind=bar labels=["Lun","Mar","Mié"] series={"tool":"daily_volume","args":{"week":"2026-W50"}}
```
````

### 5. Vistas 1.0 y 1.1 en una misma respuesta

Ambos lectores pueden aplicar `ayuda`. El lector 1.1 también aplica `etiquetas`. El lector 1.0 deja
el segundo bloque en el texto.

````text
Consulta las etiquetas disponibles en Soporte.

```pacai-ui-lang view=ayuda
root Text "Usa el filtro de etiquetas para encontrar tus tickets."
```

```pacai-ui-lang-1.1 view=etiquetas
root List items={"tool":"list_tags","args":{"inbox":"soporte"}}
```
````

## Vectores necesarios

| Grupo | Casos mínimos |
|---|---|
| Catálogo | Consultas y mutaciones válidas, nombres o tipos inválidos, entrada abierta, referencia de esquema externa, invalidación de un nombre que no es consulta. |
| Lectura y escritura | Consulta literal, referencias anidadas y su forma canónica, escape del dólar, destino prohibido, herramienta desconocida, argumento obligatorio ausente, `call` válido en formulario y prohibido en `change` o como parte de una lista, objeto `with` con reparación ASCII, argumento desconocido y colisión con `fromItem`. |
| Streaming y vistas | Descriptor incompleto entre trozos, alta con línea rechazada, cambio inválido atómico, consulta sólo tras aplicar la revisión final, mezcla de vistas 1.0 y 1.1, rechazo de cambios de versión sobre la misma vista, y valla abreviada partida con cuerpo de lenguaje o JSON. |
| Prompt y conversación | El prompt 1.0 sigue byte por byte, catálogo de herramientas en el prompt 1.1, contexto con descriptores, deduplicación por revisión y resultados del proveedor ausentes del historial implícito. |
| Contrato de renderizado | Argumento ausente y luego válido, argumentos iguales y distintos, dos consumidores y caché, caducidad, cancelación y respuesta tardía, salida inválida para la herramienta o la prop, proveedor ausente, mutación explícita y refresco tras éxito, error de mutación sin reintento automático. |
| Compatibilidad | Lector 1.1 con todo el corpus 1.0, lector 1.0 con la valla nueva como texto, y mensaje mixto en ambos lectores. |

Los casos que dependen de tiempo, respuestas tardías o llamadas se ejecutan con un reloj y proveedor
controlados. Los vectores registran el orden de llamadas, cancelaciones y estados publicados.
