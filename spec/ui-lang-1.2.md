# PACAI UI Lang 1.2 · Lectura y recuperación

La 1.2 es una revisión de lectura y recuperación. La [1.3](ui-lang-1.3.md), predeterminada, aplica estas mismas reglas
y añade otras. `compat: '1.2'` selecciona sólo las de este documento. Conserva la sintaxis de [1.0](ui-lang-1.0.md)
y [1.1](ui-lang-1.1.md), incluidas sus vallas, catálogos, esquemas JSON y acciones. `pacai-ui-lang` indica
sintaxis 1.0 y `pacai-ui-lang-1.1` indica sintaxis 1.1. `Screens.version(view)` sigue indicando esa sintaxis.

`compat: '1.0'` selecciona el comportamiento histórico de las dos sintaxis tal como se publicó en 1.1.0.
La opción actúa en el lector y no se guarda en las vistas ni cambia su número de revisión. Las aplicaciones
que restauran una sesión indican la compatibilidad al crear el lector. Los [vectores 1.2](../conformance/vectores/1.2)
son normativos para `compat: '1.2'`. Los vectores de 1.0 y 1.1 fijan la compatibilidad histórica.

## Vallas

- Se aceptan aperturas de lenguaje cuyo nombre empieza exactamente por `pacai-ui`, si la primera línea útil
  se lee como un nodo válido en el catálogo. Se espera a que llegue la línea completa, también en streaming.
  Un cuerpo vacío, JSON o cuyo primer contenido útil no es un nodo válido queda como texto.
- Para una apertura reparada, el sufijo `-1.1` indica sintaxis 1.1 cuando el catálogo declara herramientas y el
  lector permite esa sintaxis. En los demás casos se lee como 1.0. `repairs` registra el cambio de nombre,
  por ejemplo «pacai-ui-es → pacai-ui-lang». Las tres aperturas canónicas mantienen sus reglas, incluida
  la valla `pacai-ui` para JSON.
- Un nodo válido pegado a la apertura, después de los atributos, se separa y se lee como primera línea del
  bloque. Esa separación también queda en `repairs`.
- Una apertura canónica siempre abre un bloque, aunque antes haya quedado a medias una apertura tolerada. Una
  mención de la valla dentro de una frase es texto y no afecta a lo que sigue.

## Líneas y árbol

- La prosa reconocible dentro del bloque se descarta con una reparación que indica la línea. Una línea con
  forma de nodo conserva su diagnóstico si el componente es desconocido o el nodo está incompleto o es inválido.
  Eso incluye un componente en minúscula o traducido, un id con espacios y un id seguido de texto entre comillas.
- Una cadena, una lista o un objeto JSON sin cerrar, o una lista de hijos que acaba en coma, siguen en las líneas de
  después. Se unen hasta que se cierran o empieza otro nodo, y la sangría de los trozos no cuenta para el árbol. Una
  línea que empieza por una prop, un texto entre comillas o `>` completa la anterior, siempre que el resultado valga.
  Dentro de una cadena, el corte es un espacio, también si cae en mitad de una palabra. Es un salto de línea en `Code`, ante una viñeta o un número de lista, y
  tras una línea en blanco. `repairs` indica la línea y cuántas ocupaba. Si no se puede leer, toda la línea partida es
  una sola línea rechazada. Mientras llega, se dibuja con lo que lleva.
- Un componente que no admite hijos nunca los recibe por sangría. Esos nodos pasan detrás de él, en el primer
  ascendiente que los admite, con una reparación. Si el que pasa detrás puede llevar hijos, las líneas siguientes con
  menos sangría que él, pero más que el componente sin hijos, van dentro de él. Con su misma sangría son sus hermanas.
- En un cambio, `-b, -c` son dos bajas y queda un aviso.
- Una sangría fuera de los niveles esperados, un cambio de padre por repetir un id en otro nivel, o una
  discrepancia entre la sangría y una lista de hijos dejan una nota con línea, id y padre. La lista explícita
  conserva su precedencia. Un cambio que no se puede interpretar de forma inequívoca se rechaza y señala la
  línea problemática. El lector conserva el árbol que se desprende de esas reglas.

## Reintento por parche

El lector pide una sola corrección de las líneas rechazadas identificables. La petición incluye la línea
original, el error, el id, el id del padre y la posición entre hermanos, empezando en 1. Si falta la línea
de un hijo nombrado explícitamente, se pide por id. La petición dice que se devuelvan sólo esas líneas. Si la
respuesta repite la pantalla entera, también se acepta. Las correcciones conservan los ids y se reinsertan según el árbol original. La respuesta puede
llegar plana y en otro orden. Se ignoran los ids aceptados que el modelo repita.

Reglas para reconstruir el árbol:

- Si la lista de hijos de la línea rechazada se pudo leer, se conserva. Si no, vale la de la corrección.
- Se aceptan nodos nuevos que cuelguen de una línea corregida. Cualquier otro id nuevo se ignora.
- Un nodo nuevo de un cambio que no cuelga de nadie se resuelve también con la línea de su padre.
- Sin `root`, los nodos conservan el orden en que se escribieron.
- Las reparaciones que dependen del árbol entero, como las opciones de un filtro o el título de una tabla, se
  aplican al resultado y pueden modificar nodos ya publicados.
- Una reescritura entera de una vista existente con líneas ilegibles no sustituye a la pantalla anterior hasta
  que la corrección la completa.

`PacaiConversation` activa este reintento por defecto. `retry: false` permite limitar un turno a una llamada
al modelo. La petición de reintento usa la valla original de la vista y el mismo `view=`. Un parche aplicado
publica los nodos recuperados y los padres con listas de hijos modificadas y avanza la revisión. Se conservan
las props y eventos de los nodos ya aceptados. Si no se había publicado la vista, la recuperación publica
la primera revisión. Un cambio plano rechazado conserva sus líneas válidas y sólo se aplica cuando pasa la
validación completa. El parche incluye `remove` cuando la corrección retira nodos. Una corrección desfasada se
rechaza si la vista ya cambió, y otro bloque aplicado de la misma vista en la misma respuesta anula la corrección
pendiente.

Si la llamada de corrección falla, el turno termina con la primera respuesta ya aplicada, la petición sale del
historial y `TurnResult.retry.error` lleva el error. Si la aplicación corta el turno, se rechaza como cualquier
otro corte y la petición tampoco queda en el historial.
