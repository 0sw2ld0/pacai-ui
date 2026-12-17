import { Component } from 'react';
import type { ReactNode } from 'react';

/** Una pieza que lanzó un error al dibujarse. */
export interface PacaiRenderError {
  /** La vista de la pantalla, si se conoce. */
  view?: string;
  /** El id del nodo. */
  id: string;
  /** El componente del nodo. */
  component: string;
  error: unknown;
}

interface Props {
  /** De qué depende el dibujo de la pieza. Si algo cambia después de un fallo, se prueba otra vez. */
  deps: readonly unknown[];
  fallback: ReactNode;
  onError: (error: unknown) => void;
  children?: ReactNode;
}

interface State { failed: boolean }

const texto = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Aísla una pieza: si falla al dibujarse, el resto de la pantalla y de la app siguen. */
export class PieceBoundary extends Component<Props, State> {
  state: State = { failed: false };
  /**
   * El último fallo avisado. Si la pieza se prueba otra vez y falla igual, no avisa: una app que guarda el aviso en su
   * estado vuelve a dibujar la pantalla, y avisar de nuevo sería un bucle.
   */
  private reported: string | null = null;

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    const message = texto(error);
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
