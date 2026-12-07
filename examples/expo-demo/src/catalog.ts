import { createCatalog } from '@pacai-ui/lang-core';
import type { CatalogDeclaration } from '@pacai-ui/lang-core';
// La declaración de Metric es una sola para todos los clientes (spec/catalogos/metric.json).
import metric from '../../../spec/catalogos/metric.json';

/** Lo que esta app sabe dibujar: los 12 componentes base y Metric. Es lo que el modelo ve en su prompt. */
export const catalog = createCatalog({ components: metric as CatalogDeclaration['components'] });
