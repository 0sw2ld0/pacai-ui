# PACAI UI Lang 1.3 · Lectura tolerante

La 1.3 se usa con `compat: '1.3'`. La predeterminada es la [1.4](ui-lang-1.4.md), que la incluye.

Aplica todas las reglas de la [1.2](ui-lang-1.2.md) y añade las de este
documento. La sintaxis, las vallas, los catálogos y los esquemas JSON de [1.0](ui-lang-1.0.md) y
[1.1](ui-lang-1.1.md) no cambian.

`compat: '1.2'` conserva la lectura de los paquetes 1.2.x y `compat: '1.0'` la de 1.1.0. Los
[vectores 1.3](../conformance/vectores/1.3) la fijan, como los de 1.2, 1.1 y 1.0 fijan las suyas.

## Props que no valen

Un nodo que no pasa el catálogo se conserva si vale sin las props que fallan:

- Una prop que el componente no tiene se quita.
- Una prop opcional con un valor que no vale se quita. El componente usa su valor por defecto.
- `repairs` (o `notices` en `applyChange`) indica el nodo, la prop y el valor quitado. No se pide corrección.

### El texto de una prop que sobra

Si la prop que el componente no tiene lleva algo que se lee, el texto no se pierde. Es así cuando su nombre es, o acaba en
`_` y, uno de estos: `title`, `subtitle`, `heading`, `header`, `label`, `text`, `description`, `detail`, `details`, `meta`,
`note`, `caption`, `body`, `content`, `message`, `summary`, `footer`, `value`, `amount`, `total`, `count` o `tags`. Vale un texto, un
número o una lista de textos, que se une con ` · `. El resto (`color`, `size`, `icon`…) es aspecto y sólo se quita.

1. Va a la primera prop libre que el componente admita, de `subtitle`, `meta`, `description`, `caption`, `note` y `detail`.
   Para `title`, `heading`, `header` y `label` se prueba antes `title`. `detail` no se usa si el componente lleva hijos,
   porque una tarjeta lo esconde hasta que se despliega.
2. Si no hay ninguna y el componente lleva hijos, va dentro, delante de ellos, como un `Text` con id `nodo_prop`
   (`ventas_subtitle`), o `nodo_prop_2` si ese id ya es de otra pieza. Su `style` es `subtitle` si era un título, ninguno
   si era una cifra y `caption` en el resto. En un cambio, si la pieza ya llevaba ese `Text`, se cambia en su sitio.
3. Si tampoco, o si la pieza ya muestra el mismo texto, la prop se quita.

`repairs` dice qué ha pasado con el texto.

Quitar algunas props dejaría una pantalla que engaña. Estos casos siguen rechazando la línea y se piden al modelo:

- Falta una prop obligatoria o su valor no vale.
- Un mal valor en `si`, `filter`, `search`, `name`, `kind`, `disabled`, `required` o `multiple`.
- Una prop de más que quería ser una condición o una acción: `si`, `filter`, `search`, `href`, `url`, `link`, `to`,
  `action`, `on…` o el nombre de un evento del componente.
- Un valor con un enlace de estado, una consulta, una acción o una dirección.
- Un evento que el componente no tiene o una acción que no vale.

Sólo se quitan las props necesarias. Si el nodo no vale ni sin ellas, queda el error original.
Mientras la línea llega no se quita nada, porque el valor puede estar a medias. La regla se aplica a la línea entera.

## Ids repetidos en una pantalla nueva

Cuando dos líneas con sangría tienen el mismo id, la segunda es otro nodo si cambia el componente, el padre o el
texto con que se reconoce (el posicional, `name`, `title`, `text` o `label`). Si ninguna de las dos lo tiene, como en
dos tablas, se comparan sus props. La segunda pasa a llamarse `id_2`, `id_3`… y sus
hijos cuelgan de ella. `repairs` lo indica. Si se rechaza, la corrección la pide con su id nuevo.

Es la misma línea reescrita, y vale la última, en estos casos:

- Coinciden el componente, el padre y ese texto, o todas las props si no hay texto.
- `root` aparece dos veces: el modelo vuelve a empezar la pantalla.
- El id está en una lista de hijos explícita, porque la lista no dice a cuál de las dos se refiere.

En un cambio sobre una vista existente, un id repetido sigue siendo la misma línea.

## Hijos en un cambio

- Una línea que no trae lista de hijos no dice nada de ellos: el nodo conserva los que tenía, menos los que el mismo
  cambio borra o pone en otro sitio. Un aviso dice cuáles se quedan. Para vaciar un contenedor, la línea acaba en `>`
  sin nada detrás, o se borra cada hijo con `-id`. Una lista escrita sigue siendo la lista completa.
- Si un componente sin hijos trae una lista y todos los de la lista son nodos nuevos, van justo detrás de él, en su
  padre, con un aviso. Si alguno ya existía, la línea se rechaza.
- Al corregir un cambio, la línea del padre también vale para un nodo que colgaba de una línea que no puede llevarlo.

## Instrucciones para el modelo

- `systemPrompt` añade que el texto de un `Form` es el de su botón de enviar.
- `screenContext`, que acompaña a la pantalla en cada cambio, añade que en una línea que se reescribe sólo cambia lo que
  pide el mensaje: los demás textos siguen en su idioma, aunque el mensaje venga en otro, y las acciones son las mismas.

Con `compat: '1.2'` o `'1.0'` salen los textos que tenían esos paquetes.
