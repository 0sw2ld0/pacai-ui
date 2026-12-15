import type { ComponentType, ReactNode } from 'react';
import type { Json, MutationStatus, QueryStatus, ScreenState, UINode } from '@pacai-ui/lang-core';
import type { NodeQuery } from './tools.ts';
import type { PacaiStrings, PacaiTheme } from './theme.ts';

import type { PacaiAction } from '@pacai-ui/lang-core';
export type { PacaiAction } from '@pacai-ui/lang-core';

/** Lo que una pieza puede hacer con la pantalla. */
export interface PacaiScreenApi {
  state: ScreenState;
  nodes: Readonly<Record<string, UINode>>;
  theme: PacaiTheme;
  strings: PacaiStrings;
  /** El id del nodo cuyo `send` espera respuesta (mientras, los controles están desactivados), o null. */
  pending: string | null;
  /** Si se cargan imágenes `https:` (si no, se ve su `alt`). */
  remoteImages: boolean;
  /** Guarda un valor en el estado (lo que hacen `Input` y `Select` con su `name`) y lanza el `change` del nodo. */
  setValue(node: UINode, name: string, value: Json): void;
  /** Ejecuta las acciones de un evento del nodo (`press`, `submit`, `row_press` con la fila…). */
  emit(node: UINode, event: string, item?: Json, fromItem?: Json): void;
  tools?: {
    partial?: boolean;
    pendingPreviousRevision?: true;
    queries: Readonly<Record<string, QueryStatus>>;
    mutations: Readonly<Record<string, MutationStatus>>;
    /** La consulta de un nodo: su estado y, si está lista, lo que recibe cada prop. Undefined si no lleva ninguna. */
    queryOf(node: UINode): NodeQuery | undefined;
    retry(node: string): void;
  };
  /** Si el nodo se ve con el estado de ahora (`si`). */
  isVisible(node: UINode): boolean;
  /** Las filas de una `Table` o los elementos de una `List` que dejan ver `filter` y `search`. */
  visibleRows(node: UINode): number[];
}

/** Lo que recibe el componente que dibuja una pieza. */
export interface PacaiComponentProps {
  node: UINode;
  /** Las props del nodo con sus `{"$": "clave"}` ya leídos del estado (`si`, `filter` y `search` quedan tal cual). */
  props: Record<string, Json | undefined>;
  /** Los hijos ya dibujados, en orden (sólo en piezas con hijos). */
  children?: ReactNode;
  screen: PacaiScreenApi;
}

export type PacaiComponent = ComponentType<PacaiComponentProps>;

/** Componentes propios (los del catálogo de la app) o sustitutos de los base, por nombre. */
export type PacaiComponents = Record<string, PacaiComponent>;
