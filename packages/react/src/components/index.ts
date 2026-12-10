import { Chart } from './Chart.tsx';
import { Code, Image, Metric, Text } from './content.tsx';
import { List, Table } from './data.tsx';
import { Button, Form, Input, Select } from './fields.tsx';
import { Card, Stack } from './layout.tsx';
import type { PacaiComponents } from '@pacai-ui/react-shared';

/** Los 12 componentes del catálogo base y `Metric`. */
export const BASE_COMPONENTS: PacaiComponents = {
  Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric,
};

/** Los que admiten hijos (`ui.CON_HIJOS`). Un componente propio siempre los recibe. */
export { CONTAINERS } from '@pacai-ui/react-shared';

export { Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric };
export { missingRequired } from '@pacai-ui/react-shared';
export { chartDescription, seriesOf } from './Chart.tsx';
