import { Component } from 'react';
import type { ReactNode } from 'react';

/** A piece that threw an error while rendering. */
export interface PacaiRenderError {
  /** The screen's view, if known. */
  view?: string;
  /** The node's id. */
  id: string;
  /** The node's component. */
  component: string;
  error: unknown;
}

interface Props {
  /** What the piece's rendering depends on. If something changes after a failure, it is tried again. */
  deps: readonly unknown[];
  fallback: ReactNode;
  onError: (error: unknown) => void;
  children?: ReactNode;
}

interface State { failed: boolean }

const text = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Isolates a piece: if it fails to render, the rest of the screen and the app carry on. */
export class PieceBoundary extends Component<Props, State> {
  state: State = { failed: false };
  /**
   * The last reported failure. If the piece is tried again and fails the same way, it does not report: an app that
   * keeps the notice in its state renders the screen again, and reporting again would be a loop.
   */
  private reported: string | null = null;

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    const message = text(error);
    if (message === this.reported) return;
    this.reported = message;
    this.props.onError(error);
  }

  componentDidUpdate(previous: Props, state: State): void {
    if (this.state.failed && state.failed && this.props.deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
      this.setState({ failed: false });
    }
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
