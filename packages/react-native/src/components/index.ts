import { Chart } from './Chart';
import { Code, Image, Metric, Text } from './content';
import { List, Table } from './data';
import { Button, Form, Input, Select } from './fields';
import { Card, Stack } from './layout';
import type { PacaiComponents } from '../types';

/** Los 12 componentes del catálogo base y `Metric`. */
export const BASE_COMPONENTS: PacaiComponents = {
  Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric,
};

/** Los que admiten hijos (`ui.CON_HIJOS`). Un componente propio siempre los recibe. */
export const CONTAINERS: ReadonlySet<string> = new Set(['Stack', 'Card', 'Form']);

export { Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric };
export { missingRequired } from './fields';
export { chartDescription, seriesOf } from './Chart';
