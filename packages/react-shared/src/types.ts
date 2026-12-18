import type { ComponentType, ReactNode } from 'react';
import type { Json, MutationStatus, QueryStatus, ScreenState, UINode } from '@pacai-ui/lang-core';
import type { NodeQuery } from './tools.ts';
import type { PacaiStrings, PacaiTheme } from './theme.ts';

import type { PacaiAction } from '@pacai-ui/lang-core';
export type { PacaiAction } from '@pacai-ui/lang-core';

/** What a piece can do with the screen. */
export interface PacaiScreenApi {
  state: ScreenState;
  nodes: Readonly<Record<string, UINode>>;
  theme: PacaiTheme;
  strings: PacaiStrings;
  /** The id of the node whose `send` is awaiting a response (meanwhile, the controls are disabled), or null. */
  pending: string | null;
  /** Whether `https:` images are loaded (if not, their `alt` is shown). */
  remoteImages: boolean;
  /** Saves a value in the state (what `Input` and `Select` do with their `name`) and fires the node's `change`. */
  setValue(node: UINode, name: string, value: Json): void;
  /** Runs the actions of one of the node's events (`press`, `submit`, `row_press` with the row…). */
  emit(node: UINode, event: string, item?: Json, fromItem?: Json): void;
  tools?: {
    partial?: boolean;
    pendingPreviousRevision?: true;
    queries: Readonly<Record<string, QueryStatus>>;
    mutations: Readonly<Record<string, MutationStatus>>;
    /** A node's query: its status and, once ready, what each prop receives. Undefined if the node has none. */
    queryOf(node: UINode): NodeQuery | undefined;
    retry(node: string): void;
  };
  /** Whether the node is shown with the current state (`si`). */
  isVisible(node: UINode): boolean;
  /** The rows of a `Table` or the items of a `List` that `filter` and `search` let through. */
  visibleRows(node: UINode): number[];
}

/** What the component that renders a piece receives. */
export interface PacaiComponentProps {
  node: UINode;
  /** The node's props with their `{"$": "clave"}` read from the state (`si`, `filter` and `search` stay as is). */
  props: Record<string, Json | undefined>;
  /** The already rendered children, in order (only in pieces with children). */
  children?: ReactNode;
  screen: PacaiScreenApi;
}

export type PacaiComponent = ComponentType<PacaiComponentProps>;

/** Custom components (those in the app's catalog) or replacements for the base ones, by name. */
export type PacaiComponents = Record<string, PacaiComponent>;
