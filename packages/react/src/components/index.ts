import { Chart } from './Chart.tsx';
import { Code, Image, Metric, Text } from './content.tsx';
import { List, Table } from './data.tsx';
import { Button, Form, Input, Select } from './fields.tsx';
import { Card, Stack } from './layout.tsx';
import type { PacaiComponents } from '@pacai-ui/react-shared';

/** The 12 components of the base catalog and `Metric`. */
export const BASE_COMPONENTS: PacaiComponents = {
  Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric,
};

/** The ones that accept children (`ui.CON_HIJOS`). A custom component always receives them. */
export { CONTAINERS } from '@pacai-ui/react-shared';

export { Stack, Card, Text, Table, List, Button, Form, Input, Select, Chart, Image, Code, Metric };
export { missingRequired } from '@pacai-ui/react-shared';
export { chartDescription, seriesOf } from './Chart.tsx';
