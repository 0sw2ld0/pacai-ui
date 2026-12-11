# PACAI UI Lang 1.2 · Lectura y recuperación

La 1.2 es la revisión de lectura y recuperación predeterminada. Conserva la sintaxis de [1.0](ui-lang-1.0.md)
y [1.1](ui-lang-1.1.md), incluidas sus vallas, catálogos, esquemas JSON y acciones. `pacai-ui-lang` indica
sintaxis 1.0 y `pacai-ui-lang-1.1` indica sintaxis 1.1. `Screens.version(view)` sigue indicando esa sintaxis.

`compat: '1.0'` selecciona el comportamiento histórico de las dos sintaxis tal como se publicó en 1.1.0.
La opción actúa en el lector y no se guarda en las vistas ni cambia su número de revisión. Las aplicaciones
que restauran una sesión indican la compatibilidad al crear el lector. Los [vectores 1.2](../conformance/vectores/1.2)
son normativos para el comportamiento predeterminado. Los vectores de 1.0 y 1.1 fijan la compatibilidad histórica.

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

## Líneas y árbol

- La prosa reconocible dentro del bloque se descarta con una reparación que indica la línea. Una línea con
  forma de nodo conserva su diagnóstico si el componente es desconocido o el nodo está incompleto o es inválido.
- Una sangría fuera de los niveles esperados, un cambio de padre por repetir un id en otro nivel, o una
  discrepancia entre la sangría y una lista de hijos dejan una nota con línea, id y padre. La lista explícita
  conserva su precedencia. Un cambio que no se puede interpretar de forma inequívoca se rechaza y señala la
  línea problemática. El lector conserva el árbol que se desprende de esas reglas.

## Reintento por parche

El lector pide una sola corrección de las líneas rechazadas identificables. La petición incluye la línea
original, el error, el id, el id del padre y la posición entre hermanos, empezando en 1. Si falta la línea
de un hijo nombrado explícitamente, se pide por id. Una línea partida puede compartir id y posición con sus
fragmentos. Las correcciones conservan los ids y se reinsertan según el árbol original. La respuesta puede
llegar plana y en otro orden. Se ignoran los ids aceptados que el modelo repita.

`PacaiConversation` activa este reintento por defecto. `retry: false` permite limitar un turno a una llamada
al modelo. La petición de reintento usa la valla original de la vista y el mismo `view=`. Un parche aplicado
publica los nodos recuperados y los padres con listas de hijos modificadas y avanza la revisión. Se conservan
las props y eventos de los nodos ya aceptados. Si no se había publicado la vista, la recuperación publica
la primera revisión. Un cambio plano rechazado conserva sus líneas válidas y sólo se aplica cuando pasa la
validación completa. Una corrección desfasada se rechaza si la vista ya cambió.
