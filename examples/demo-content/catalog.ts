import { createCatalog } from '@pacai-ui/lang-core';
import type { CatalogDeclaration } from '@pacai-ui/lang-core';
// Metric has a single declaration shared by all clients (spec/catalogos/metric.json).
import metric from '../../spec/catalogos/metric.json';

/** What this app can draw: the 12 base components and Metric. It is what the model sees in its prompt. */
export const catalog = createCatalog({ components: metric as CatalogDeclaration['components'] });
