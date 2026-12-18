/** The texts the client provides (not the agent). In Spanish by default, like the web demo and the Mac app. */
export interface PacaiStrings {
  showMore: string;
  showLess: string;
  noResults: string;
  submit: string;
  required: string;
  yes: string;
  no: string;
  /** For an action's readable summary («Pulsé «Guardar»», «Envié el formulario «Mandar»», «Elegí «T-1»»). */
  pressed: string;
  submitted: string;
  chose: string;
  /** For the accessible description of a `Chart`. */
  chart: string;
  /** In the slot of a piece that failed to render. */
  failed?: string;
}

export const defaultStrings: PacaiStrings = {
  showMore: 'Ver más',
  showLess: 'Ver menos',
  noResults: 'Sin resultados',
  submit: 'Enviar',
  required: 'obligatorio',
  yes: 'Sí',
  no: 'No',
  pressed: 'Pulsé',
  submitted: 'Envié el formulario',
  chose: 'Elegí',
  chart: 'Gráfico',
  failed: 'No se pudo mostrar esta parte.',
};

export const englishStrings: PacaiStrings = {
  showMore: 'Show more',
  showLess: 'Show less',
  noResults: 'No results',
  submit: 'Submit',
  required: 'required',
  yes: 'Yes',
  no: 'No',
  pressed: 'I pressed',
  submitted: 'I submitted the form',
  chose: 'I chose',
  chart: 'Chart',
  failed: 'This part could not be shown.',
};
