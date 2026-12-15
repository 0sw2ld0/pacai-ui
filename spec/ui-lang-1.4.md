# PACAI UI Lang 1.4 · Cambios parciales

`compat: '1.4'` selecciona esta lectura; la predeterminada es la [1.5](ui-lang-1.5.md). Aplica todas las reglas de la [1.3](ui-lang-1.3.md) y añade una forma corta de
cambiar una pantalla que ya existe: se escribe sólo lo que cambia, no la línea entera del nodo. Las pantallas nuevas, la
apertura canónica de los bloques, los catálogos y los esquemas JSON no cambian. Desde el paquete 1.4.1, el lector acepta
también [cabeceras mal escritas](#cabeceras-mal-escritas).

`compat: '1.3'` conserva la lectura y los textos de los paquetes 1.3.x. Los [vectores 1.4](../conformance/vectores/1.4) son
normativos para esta lectura. Los anteriores fijan la compatibilidad.

## Líneas parciales

Un bloque de cambios lleva una línea por cosa que cambia. Las de la 1.0 (la línea entera de un nodo y `-id`) siguen
valiendo, solas o mezcladas con éstas. Si un bloque no lleva ninguna línea parcial, se lee exactamente como en la 1.3.

| Línea | Qué hace |
|---|---|
| `id "texto" clave=valor @evento={…}` | Cambia esas props y eventos. El texto sin clave es el posicional del componente. |
| `id clave=null` | Quita la prop. |
| `id["fila"] columna="valor"` | Cambia esas celdas de una fila. |
| `id["fila"] remove` | Quita la fila. |
| `id[+] columna="valor"` | Añade una fila al final, o junto a otra con `after="fila"` o `before="fila"`. |
| `id["fila"] after="otra"` | Mueve la fila (también `before`). |
| `id Comp … after=otro` | Nodo nuevo: su línea entera y su sitio (`after`, `before` o `in`). |
| `id after=otro` | Mueve el nodo (también `before` e `in`). |
| `-id` | Borra el nodo con todo lo que lleva dentro. También `id remove`. |
| `undo` | Deshace el último cambio. |

Lo que una línea parcial no nombra se queda como estaba: las demás props, las filas, los hijos y las acciones.

### Nodos

- Una línea es parcial si empieza por el id de un nodo de la pantalla, o de uno que el mismo bloque crea, y después no
  viene un componente.
- `id > a,b` cambia la lista de hijos, que sigue siendo la lista completa.
- Un valor que no vale se pide otra vez si quitarlo haría perder el que había.

### Filas

- Tienen filas `Table` (`rows`), `List` (`items`), `Select` (`options`) y cualquier componente con una sola prop que sea una
  lista de objetos.
- `"fila"` es el valor de la primera columna; en una `List`, su `id`, y en un `Select`, su `value`. Si ninguna casa, se busca
  en las demás columnas y después en cualquier valor de la fila. Tiene que casar una sola fila.
- Si una columna se llama `after` o `before`, esa palabra es la columna.
- Una celda conserva su tipo: un número sin comillas en una celda de texto se guarda como se escribió, y un texto que es un
  número en una celda numérica se guarda como número.
- Una fila nueva de una `List` sin `id` y una de un `Select` sin `value` reciben uno.
- Las filas que vienen de una consulta o del estado no se cambian con estas líneas.

### Sitios

- `after=` y `before=` ponen el nodo junto a otro, con el mismo padre. `in=` lo pone dentro, el último.
- Varias líneas con el mismo `after=` quedan en el orden en que se escribieron.
- El nodo de referencia puede estar más abajo en el mismo bloque. Puede ser uno que el bloque borra: así se sustituye.
- Si el componente tiene una prop con ese nombre, es la prop.
- `in=` sobre un componente que no lleva hijos lo pone detrás. `after=root` y `before=root` lo ponen el último y el primero
  dentro de `root`. Un aviso lo dice.
- Un nodo nuevo escrito con sangría bajo otro cuelga de él y no necesita sitio.

### Lo que no cambia nada

- Una prop o una celda que ya tenían ese valor, y el borrado de un nodo que no existe, dejan un aviso.
- Una línea que sólo trae el id o la fila es un error: el modelo quería otra cosa. También lo es mover un nodo a donde ya
  estaba, salvo que otra línea del bloque coloque algo.

## Deshacer

`undo`, en la primera línea del bloque, devuelve la vista a como estaba antes del último cambio. Las líneas que siguen se
aplican sobre ella. Varias líneas `undo` deshacen varios cambios.

- Cada vista recuerda sus 20 últimos cambios. Los bloques de una misma respuesta del modelo, y su corrección, cuentan como uno.
- Sale como un `patch` con una revisión más. El estado de los campos no se toca.
- Si no hay nada que deshacer, el bloque se rechaza y no se pide corrección.
- Sin `view=`, es la última vista que cambió.
- La app puede hacer lo mismo con `screens.undo(view)`. `toJSON` guarda el historial.

## Corrección

Un bloque se aplica entero o no se aplica. Si alguna línea falla, se piden sólo esas líneas, en la misma forma, y al
llegar se aplican junto con las que ya valían. En la corrección, un nodo que ya está en su sitio deja un aviso.

## Pantalla rehecha

Una pantalla que se vuelve a escribir entera desde `root`, con alguna línea que el lector arregla por su cuenta, sustituye a la
anterior. En la 1.3 se descartaba sin decir nada.

## Sin valla

En `PacaiConversation` y `parseMessage`, una respuesta que no trae ninguna valla y en la que todas las líneas son cambios legibles de la última
vista se lee como un cambio. Cualquier línea de prosa la deja como texto.

## Cabeceras mal escritas

La forma canónica es ```` ```pacai-ui-lang view=nombre ````. Desde el paquete 1.4.1, una cabecera que se aparta de ella no
pierde la pantalla. `repairs` registra lo escrito y lo leído.

| Cabecera | Se lee como |
|---|---|
| `view= compras`, `view = compras`, `view: compras`, `View=compras`, `{view=compras}` | `view=compras` |
| `view="Mis compras"`, `view=mis compras`, `view=Mis-Compras` | `view=mis_compras` |
| `view=compras title="Mis compras"` | `view=compras`, con `title` como otro atributo |
| `view=` y `compras` en la línea siguiente | `view=compras` |
| `pacai-ui-lang compras`, `pacai-lang view=compras` | `view=compras`, si la primera línea útil es un nodo válido |
| Un espacio tras la marca, o cuatro comillas o más | la misma cabecera |
| `pacai-ui view=compras` con un nodo del lenguaje dentro | `pacai-ui-lang view=compras` |

- Con el nombre del lenguaje y `view` escritos, el bloque se abre al completarse la línea, también en streaming. En los demás
  casos se espera a ver un nodo válido, como en la [1.2](ui-lang-1.2.md#vallas).
- El nombre de la vista se pasa a `[a-z][a-z0-9_]*`: sin comillas, mayúsculas ni tildes, y con `_` en lugar de lo demás.
- Una cabecera con una comilla invertida detrás del nombre es una mención, no una apertura.
- Una cabecera `pacai-ui-lang-1.1` en un lector que no admite la 1.1 sigue siendo texto.

## Bloque sin reconocer

Desde el paquete 1.4.1, una pantalla que no llega a abrirse como bloque ya no pasa en silencio. Se detecta en el texto de la
respuesta:

- una línea que empieza por el nombre del formato y que lleva debajo algún nodo válido o algún cambio de la última vista;
- otro bloque de código cuya primera línea útil es un `root` válido. Los marcados como `text` o `markdown` son citas;
- un `root` válido sin valla, seguido de otro nodo válido.

`PacaiConversation` la retira de la prosa, la da como un bloque rechazado sin vista y, si `retry` está activo, pide el mismo
bloque con la cabecera correcta. `parseMessage` la devuelve como una parte `error`. `PacaiStream` añade un diagnóstico al cerrar.

Si la misma respuesta ya trae otra pantalla aplicada, la suelta suele ser una copia: se retira, se anota en `repairs` y no se pide.

## Props sin declarar

Desde el paquete 1.4.1, una prop que el esquema de un componente propio no nombra llega al componente, como antes, y queda
anotada en `repairs`. Con `additionalProperties: false` se quita y con `true` se acepta sin nota. Tampoco hay nota si el
esquema usa `patternProperties` o combina otros esquemas.

## `si` en componentes propios

`si` es del lenguaje y vale en cualquier pieza. Desde el paquete 1.4.2, un componente propio cuyo esquema lleva
`additionalProperties: false` la admite sin declararla; antes se rechazaba la pieza. Una condición mal escrita se pide al modelo,
como en las piezas base. Si el esquema declara `si`, manda lo que diga.

## Instrucciones para el modelo

`screenContext`, que acompaña a la pantalla, explica las líneas parciales. `PacaiConversation` manda la explicación entera la
primera vez y después un recordatorio corto, mientras la primera siga en el historial. `systemPrompt` no cambia.
