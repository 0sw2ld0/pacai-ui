# PACAI UI Lang 1.5 · Consultas en componentes propios, condiciones y contexto

La 1.5 es la lectura predeterminada. Aplica todas las reglas de la [1.4](ui-lang-1.4.md). `compat: '1.4'` conserva la lectura y los
textos de los paquetes 1.4.x. Los [vectores 1.5](../conformance/vectores/1.5) son normativos para la lectura predeterminada.

## Consultas en componentes propios

Un componente propio dice en `queries` qué props suyas admiten una consulta de la [1.1](ui-lang-1.1.md):

```ts
Balance: {
  positional: 'label',
  queries: ['value', 'detail'],
  props: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'number' }, detail: { type: 'string' } } },
}
```

```text
balance Balance "Available" value={"tool":"account","args":{"id":"$account"},"field":"available"}
```

- `queries` es una lista de nombres de props del esquema. El catálogo falla al construirse si alguno no está. Sin ella, el componente no
  admite consultas, como hasta ahora. `Table.rows`, `List.items` y `Chart.series` siguen igual.
- `field` es opcional y toma un campo propio del resultado, que tiene que ser un objeto. No es una ruta. Si el resultado no lo trae, es un error de
  la consulta. Vale también en `rows`, `items` y `series`.
- Si falta `field` y el esquema de salida es un objeto, se completa con el único campo del mismo tipo que la prop y se anota en `repairs`. Si
  encajan varios o ninguno, o si `field` nombra un campo que el esquema no permite, la línea se pide al modelo.
- El resultado completo pasa el esquema de salida de la herramienta. El valor que recibe la prop pasa el esquema de esa prop.
- Varias props de una pieza pueden llevar consulta si son la misma herramienta con los mismos argumentos. Comparten la llamada y tienen un
  solo estado de carga y de error. Con herramientas o argumentos distintos, la línea se rechaza.
- Mientras carga o si falla, se ve el estado de la consulta en lugar de la pieza, como en una `Table`.
- `pacai-ui-lang-1.1` sigue siendo la valla de las pantallas con consultas.

## Condiciones

`if` compara lo que guarda un campo de la pantalla:

| Condición | La pieza se ve si el valor… | En el nodo |
|---|---|---|
| `if={"$":"month","is":"feb"}` | es `feb` | `es` |
| `if={"$":"month","not":"feb"}` | no es `feb` | `no` |
| `if={"$":"parts","not":12}` | no es 12 | `no` |
| `if={"$":"amount","gt":1000}` | es mayor que 1000 | `mayor` |
| `if={"$":"amount","lt":1000}` | es menor que 1000 | `menor` |
| `if={"$":"amount","gte":500,"lte":1000}` | está entre los dos, incluidos | `desde`, `hasta` |

- El nodo `pacai.ui/1` guarda la condición como en la 1.0, en `si` y con los operadores de la última columna. Los renderizadores y las
  pantallas guardadas no cambian. El modelo siempre lee `if`.
- `si` y los operadores en español se siguen leyendo en el texto. `if` y `si` en la misma línea es un error. Si un componente propio tiene una
  prop llamada `if`, es suya, y su condición se escribe `si`.
- `is` y `not` van solos, con un texto o un número. `gt`, `lt`, `gte` y `lte` llevan un número o una fecha `AAAA-MM-DD` y se pueden combinar:
  se tienen que cumplir todos.
- `is` y `not` leen un `Select`, como hasta ahora, o un `Input` de tipo `number` o `date`. Los demás leen esos mismos `Input`, o un `Select` con
  valores numéricos.
- El valor de `is` y `not` se lee según lo que guarda el campo: `"12"` es el número 12 con un `Input` de número, y 12 es la opción `"12"` con un
  `Select`. El cambio se anota en `repairs`. Si el campo no puede guardar ese valor, la pieza se ve siempre y también se anota.
- Un número se compara con el valor leído como número. Una fecha, con una fecha. Si el campo está vacío o su valor no se puede comparar, `not`
  se cumple y las demás no.
- Una clave que no guarda ningún campo, o un valor de `is` o `not` que no está en las opciones, deja la pieza siempre visible y lo anota en
  `repairs`, como en la 1.0. Lo mismo si el campo no guarda lo que pide el límite: un número con un `Input` de fecha, por ejemplo.
- Un cambio que borra, renombra o cambia de tipo el campo de una condición también la quita, con su nota.
- Una condición o una consulta que nombra un campo por su id, y no por su `name`, pasa a usar el `name` y lo anota en `repairs`. Sólo si
  ningún campo se llama así.
- Una condición con otra forma se pide al modelo, también en un componente propio con un esquema abierto.
- Con `compat: '1.4'` o anterior sólo vale `si` con `es`.

## Una cifra sin clave

El texto sin clave de una pieza es su nombre, no su valor. En un cambio, una cifra sin clave (`debt 2450`, `debt "2,450"`) no se aplica si la
pieza se llama de otra forma y tiene otra prop con una cifra: se pide al modelo con las dos formas, `debt value=2450` y `debt label="2450"`.
Nombrar la prop vale siempre. También vale sin clave si el nombre ya era una cifra, si la misma línea trae el valor o si la pieza no tiene
ninguno, como un `Text`. Las comillas son opcionales cuando sólo hay una cifra.

## Contexto de la pantalla

`PacaiConversation` manda al modelo la pantalla entera después de crearla o rehacerla. Sus líneas van en el orden en que se ve: desde
`root`, y cada contenedor seguido de lo que tiene dentro. Hasta la 1.4 iban en el orden en que se crearon las piezas. Tras un cambio escrito por el modelo y aplicado sin
reparaciones ni errores, manda sólo su cabecera y dice que es la que ya tiene con sus cambios aplicados. Si desde aquella pantalla algún
contenedor tiene otros hijos o en otro orden, añade su lista: `root > title,debt,due,credit`. La pantalla entera vuelve a ir:

- después de tres contextos cortos seguidos;
- si el último cambio se reparó, se corrigió o se rechazó en parte;
- si la app deshizo un cambio, restauró la conversación o cambió la pantalla por su cuenta;
- si la última vez que se mandó entera era otra vista;
- si la pantalla entera ocupa menos que el contexto corto;
- si esa pantalla o la explicación de los cambios ya no están en el historial.

`fullContext: true` la manda entera siempre, para un arnés que da al modelo menos historial que el de la conversación.

`in=root` pone una pieza al final de la pantalla. Las instrucciones de cambio no lo dicen: con el orden escrito basta.

## Una pantalla en JSON

La valla ```` ```pacai-ui ```` es la del JSON, y los lectores de este repositorio no la dibujan. Desde el paquete 1.5.3 ya no pasa en
silencio: se avisa como un [bloque sin reconocer](ui-lang-1.4.md#bloque-sin-reconocer), con un texto que dice que vino en JSON.
`PacaiConversation` no pide la corrección: la app decide si repite la petición. Si lo que lleva la valla no es JSON, sí la pide.

Con `compat: '1.4'` o anterior no hay aviso.

## Una respuesta cortada

Un bloque ```` ```pacai-ui-lang ```` que llega sin su valla de cierre es una respuesta cortada: por el límite de tokens, la red o el
servidor. Desde el paquete 1.5.4 se avisa de que puede faltar parte de la pantalla, y `PacaiConversation` pide el resto, una vez:

- El modelo vuelve a escribir la última línea, que pudo quedarse a medias, y sigue con las que faltan. Si no falta nada, escribe sólo esa.
  Las demás se conservan. Si antes del corte hay líneas que no valen, se pide el bloque entero.
- Una pantalla nueva se ve mientras tanto con lo que llegó. Un cambio, o una pantalla entera que sustituye a otra, espera a estar completo:
  a una lista de hijos a medias le faltan piezas, y aplicarla las borraría.
- Si la segunda respuesta no sirve, queda lo que ya se veía, con el aviso.

No es un corte si lo último es texto o una valla de cierre mal escrita. Con `compat: '1.4'` o anterior no hay aviso.

## Lo que pide la corrección

Desde el paquete 1.5.4, `PacaiConversation` también pide y acepta estas correcciones:

- Una pieza que no cuelga de `root`, o que cuelga de dos sitios: se pide la línea del nodo que la lleva, y de ella sólo cambia la lista de
  hijos. No puede soltar una pieza que ya se ve.
- Un hijo sin su línea: vale escribirla o quitarlo de la lista de su padre.
- En un componente propio, un valor que no vale en una prop declarada. La pieza se dibuja sin él mientras llega la corrección. Los de aspecto
  (`style`, `variant`, `tone`, `color`, `size`…) se quitan sin pedir nada, como en los componentes base.

## Lo que se arregla sin pedirlo

Desde el paquete 1.5.6, estos fallos se arreglan sin pedir nada al modelo. Cada arreglo deja su nota en `repairs` o en los avisos del
cambio:

- **Una pieza repetida en una pantalla nueva conserva el sitio de la primera** si la 1.3 la lee como la misma línea reescrita y cuelga del
  mismo padre.
  - Si la línea es idéntica, no pasa nada.
  - Si cambia, vale la última, como antes, y queda la nota de siempre.
  - Hasta la 1.4 la pieza pasaba al final.
- **Una pieza repetida en el margen no se pierde.** Es una línea en el margen que cuelga de `root` y repite el id de una pieza que tenía
  sangría.
  - Con el mismo componente y el mismo texto con que se reconoce, vale la última, en el sitio de la primera.
  - Con otro componente u otro texto, no se sabe si el modelo quería otra pieza o corregir la primera. Desde el paquete 1.5.8 se pide:
    - la primera se queda y la línea espera como `id_2`;
    - la petición dice: «a ya está en la línea 2 con otro contenido. Si es la misma pieza, no la repitas; si es otra, escríbela como
      a_2.»;
    - si la corrección no escribe `id_2`, queda sólo la primera, con la nota «a_2: la corrección no lo escribe; queda la primera
      línea de a.»;
    - si la escribe, son dos piezas.
  - En la 1.5.7 esa línea pasaba a ser `id_2` sin preguntar.
  - Si el id está en una lista de hijos explícita, como en una pantalla plana, vale la última, como antes.
  - Con sangría, sigue la regla de la 1.3: con otro texto es otra pieza, `id_2`, sin preguntar.
- **En un cambio, una pieza nueva que no cuelga de ningún nodo va justo después de la última de sus hermanas** del mismo componente, si
  todas ellas cuelgan de un solo padre.
  - Nota: `district va después de city (no decía su sitio).`
  - Se pide su sitio, como antes, en cualquiera de estos casos:
    - la pieza no tiene hermanas de ese componente;
    - las hermanas cuelgan de varios padres;
    - el cambio reescribe ese padre;
    - el padre no admite la pieza;
    - alguna línea del bloque no vale.
- **Un `{…}` en el hueco del texto sin clave se lee como esa prop si la prop admite consultas** (`queries`).
  - `goal Goal {"tool":"meta","args":{},"field":"name"} fill=35` es `goal Goal label={…} fill=35`.
  - Nota: `goal: la consulta va en label=.`
  - Si la prop no admite consultas, el error es el de siempre.
  - Vale en pantallas nuevas y en las líneas enteras de un cambio. No vale en la forma corta de un cambio (`goal {…}`).

Con `compat: '1.4'` o anterior, todo sigue como antes.
