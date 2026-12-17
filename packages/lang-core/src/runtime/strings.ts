/** Los textos que pone el cliente (no el agente). Por defecto, en español, como la demo web y la app de Mac. */
export interface PacaiStrings {
  showMore: string;
  showLess: string;
  noResults: string;
  submit: string;
  required: string;
  yes: string;
  no: string;
  /** Para el resumen legible de una acción («Pulsé «Guardar»», «Envié el formulario «Mandar»», «Elegí «T-1»»). */
  pressed: string;
  submitted: string;
  chose: string;
  /** Para la descripción accesible de un `Chart`. */
  chart: string;
  /** En el sitio de una pieza que falló al dibujarse. */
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
