# PACAI UI Lang 1.0

PACAI UI Lang es un formato de texto, una línea por nodo, con el que un modelo de lenguaje escribe pantallas. Un
lector (el núcleo) lo convierte en nodos `pacai.ui/1`, que es lo único que recibe quien dibuja (una app de React
Native, una web, una app nativa). El formato sólo existe entre el modelo y el núcleo.

```text
 modelo ──PACAI UI Lang──▶ núcleo ──pacai.ui/1──▶ app
                           lee, valida,          dibuja
                           repara lo seguro
```

**Esta versión.** Este documento, el esquema y los vectores de
[`conformance/vectores`](../conformance/vectores) son la referencia normativa. Si este texto y un vector no
coinciden, gana el vector. La 1.0 se fijó históricamente con AlfalfaCode 0.102.2 (commit `71bded922d3f`).
Los vectores conservan ese origen en su campo `referencia`.

## 1. Un bloque, una pantalla

Una pantalla va en un bloque con valla `pacai-ui-lang` y su nombre (`view=`):

````text
```pacai-ui-lang view=tickets
root Stack direction=vertical gap=medium
  titulo Text "Open tickets" style=title
  cifras Stack direction=grid gap=small
    abiertos Metric "Open" value="128" detail="12 more than yesterday"
    cerrados Metric "Closed" value="54"
  lista List items=[{"id":"t1","title":"Login fails","subtitle":"today"}] @item_press={"send":"abrir_ticket"}
```
````

Fuera del bloque, el modelo escribe texto normal. Un mensaje puede llevar varios bloques, de vistas distintas.

**Reparación de lectura.** Una valla cuyo nombre empieza exactamente por `pacai-ui` puede leerse como
`pacai-ui-lang` si su primera línea útil es un nodo válido del catálogo. El lector registra el cambio de
nombre en `repairs`. También recupera un nodo válido escrito después de los atributos de la apertura y
registra que lo separó. Un cuerpo JSON, vacío o sin un primer nodo válido conserva su lectura como texto.
Las aperturas canónicas `pacai-ui` (JSON) y `pacai-ui-lang` mantienen su lectura habitual.

## 2. Una línea

```text
id Componente ["posicional"] clave=valor … @evento={acción} [> hijo,hijo]
```

| Pieza | Qué es | Ejemplo |
|---|---|---|
| `id` | `[a-z][a-z0-9_]*`, único en la pantalla. La raíz se llama `root`. | `c_abiertos` |
| `Componente` | Del catálogo: los 12 base o los que declare la app. | `Table` |
| `"posicional"` | Una cadena JSON justo detrás del componente: la prop que declara el catálogo (`Text.text`, `Card.title`, `Button.label`, `Input.label`, `Select.label`, `Form.submit_label`, `Code.code`, `Metric.label`). | `Text "Hola"` |
| `clave=valor` | JSON (`"texto"`, números, `true`, listas y objetos compactos), una palabra suelta para un enum o `$clave` para leer el estado. | `gap=small`, `columns=[…]`, `text=$moneda` |
| `@evento=` | Las acciones: `{"send":"x","with":["campo"]}`, `{"set":{"clave":valor}}` u `{"open_url":"https://…"}`. | `@press={"send":"crear"}` |
| `> a,b` | Los hijos, en orden. Opcional: la sangría también los dice. | `> titulo,lista` |

**El árbol.** En una pantalla nueva, cada línea cuelga de la última de encima que tiene menos sangría. Son dos espacios
por nivel y un tabulador cuenta como dos. `root` va primero y sin sangría. También vale la forma plana con `> hijos`, y
se pueden mezclar: un id que nombra la lista `>` de un nodo va donde dice la lista.

## 3. El catálogo base

| Componente | Props (las obligatorias en **negrita**) | Hijos | Eventos |
|---|---|---|---|
| `Stack` | `direction` vertical\|horizontal\|grid, `gap` none\|small\|medium\|large | sí | — |
| `Card` | `title`, `subtitle`, `image` (https), `meta`, `tags`, `detail` | sí | `press` |
| `Text` | **`text`**, `style` body\|title\|subtitle\|caption\|muted | — | — |
| `Table` | **`columns`** `[{key,label}]`, **`rows`** `[objetos]`, `filter`, `search` | — | `row_press` |
| `List` | **`items`** `[{id,title,subtitle}]`, `search` | — | `item_press` |
| `Button` | **`label`**, `variant` primary\|secondary\|danger, `disabled` | — | `press` |
| `Form` | `submit_label` | sí | `submit` |
| `Input` | **`name`**, `label`, `kind` text\|number\|multiline\|email\|date, `placeholder`, `required` | — | `change` (sólo `set`) |
| `Select` | **`name`**, **`options`** `[{value,label}]`, `label`, `multiple`, `required` | — | `change` (sólo `set`) |
| `Chart` | **`kind`** bar\|line\|pie, **`series`** `[{name,values}]`, `labels` | — | — |
| `Image` | **`src`** (https), **`alt`** | — | — |
| `Code` | **`code`**, `language` | — | — |

Todos los componentes admiten `si` (§5). Las props de texto también pueden leer el estado (`$clave`). El esquema
exacto está en [`pacai-ui-1.schema.json`](pacai-ui-1.schema.json) (`$defs.base_props`).

**Componentes propios.** La app los declara con un JSON Schema de sus props, si admiten hijos, sus eventos, su
posicional y un ejemplo. [`catalogos/metric.json`](catalogos/metric.json) declara `Metric`, una cifra ya escrita:

```text
abiertos Metric "Open tickets" value="128" detail="12 more than yesterday"
```

## 4. Estado y acciones

- `Input` y `Select` guardan solos su valor en el estado, con la clave de su `name`.
- `$clave` lee ese estado (`Text $moneda`).
- `send` devuelve la acción al modelo, con los valores de los campos que nombra `with`. `row_press` manda además la fila
  pulsada y `item_press`, el `id` del elemento.
- `set` cambia el estado sin llamar al modelo.
- `open_url` abre sólo enlaces `https://`.

## 5. Filtros, búsqueda y vistas

- **`filter={"$":"prio","key":"priority"}`** en una `Table`: sólo se ven las filas cuya columna `priority` vale lo que
  guarda el `Select` `prio`. Con el valor vacío se ven todas.
- **`search=$q`** en una `Table` o una `List`: sólo se ven las filas que contienen el texto del `Input` `q`.
- **`si={"$":"periodo","es":"q1"}`** en cualquier nodo: se ve, con sus hijos, sólo mientras el `Select` `periodo`
  guarda `q1`. Al crear la pantalla, cada `Select` del que depende un `si` parte de su primera opción, o vacío si es `required`.

## 6. Cambios sobre una pantalla

Otro bloque con el mismo `view=` cambia la pantalla que ya existe:

| Línea | Efecto |
|---|---|
| `id Comp …` | Si el id es nuevo, lo añade; si existe, lo sustituye entero, con sus hijos tras `>`. |
| `-id` | Lo borra, lo quita de su padre y se lleva lo que sólo colgaba de él. |

En un cambio la sangría no cuenta, y el cambio se aplica entero o nada. Un bloque que empieza por `root`, con
sangría y sin listas `>` ni bajas, es la pantalla entera escrita de nuevo y la sustituye.

## 7. Lo que el núcleo arregla y lo que rechaza

El núcleo no adivina. Una línea que no cumple el catálogo se descarta y, al cerrar el bloque, se le pide al modelo
que la corrija, una sola vez y con todos los errores juntos (`retryRequest` / `retry`). Sólo arregla lo que nunca
cambia lo pedido, y lo anota en `repairs`. Por ejemplo:

- una raíz con otro nombre, o un alta sin raíz (se envuelve en un `Stack` vertical);
- un hijo sangrado sin id, que recibe uno (`text_1`);
- `id "texto"` sin componente, que se lee como un `Card`;
- el título de una `Table`, `List` o `Chart`, que va encima como un `Text`;
- ids con tildes o mayúsculas, que se leen en ASCII;
- un número donde va texto (`value=7` → `"7"`);
- un `filter` o un `si` cuyo valor casa sin mayúsculas o por la etiqueta, que pasa a llevar el valor exacto.

La lista completa y sus casos están en los vectores (`altas.json` y `pruebas-del-motor.json`).

## 8. Streaming

El núcleo lee cada línea en cuanto llega y publica un nodo en cuanto él y sus ancestros hasta `root` existen. Por
eso cada publicación es un árbol válido que sólo crece. La línea que aún llega se publica cerrada (se terminan el texto
y los corchetes abiertos) y se sustituye al completarse.
