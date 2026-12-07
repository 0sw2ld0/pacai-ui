/**
 * Pantallas de ejemplo escritas en PACAI UI Lang, tal como las escribiría un modelo (con sangría). La galería las
 * hace llegar carácter a carácter para enseñar cómo se dibuja la pantalla mientras llega.
 */
export interface ExampleScreen {
  key: string;
  title: string;
  /** El cuerpo del bloque ```pacai-ui-lang view=<key>, sin la valla. */
  source: string;
}

const lines = (...rows: string[]) => rows.join('\n') + '\n';

export const EXAMPLES: ExampleScreen[] = [
  {
    key: 'tickets',
    title: 'Tickets',
    source: lines(
      'root Stack gap=medium',
      '  title Text "Support tickets" style=title',
      '  summary Text "6 open tickets, 3 of them high priority" style=caption',
      '  filters Stack direction=horizontal gap=small',
      '    prio Select "Priority" name=prio options=[{"value":"","label":"All"},{"value":"High","label":"High"},{"value":"Normal","label":"Normal"},{"value":"Low","label":"Low"}]',
      '    q Input "Search" name=q placeholder="Title or customer"',
      '  tickets Table columns=[{"key":"id","label":"Id"},{"key":"title","label":"Title"},{"key":"customer","label":"Customer"},{"key":"priority","label":"Priority"}] rows=[{"id":"T-1042","title":"Cannot access account","customer":"Acme Corp","priority":"High"},{"id":"T-1041","title":"Refund status","customer":"Blue Bakery","priority":"Normal"},{"id":"T-1040","title":"Checkout error","customer":"Acme Corp","priority":"High"},{"id":"T-1039","title":"Change invoice address","customer":"Nordic Tools","priority":"Low"},{"id":"T-1038","title":"App crashes on login","customer":"Lumen Labs","priority":"High"},{"id":"T-1037","title":"Export to CSV","customer":"Blue Bakery","priority":"Normal"}] filter={"$":"prio","key":"priority"} search=$q @row_press={"send":"open_ticket"}',
      '  new_ticket Button "New ticket" variant=primary @press={"send":"new_ticket"}',
    ),
  },
  {
    key: 'report',
    title: 'Form',
    source: lines(
      'root Card "Report a problem" subtitle="We usually answer within one business day"',
      '  form Form "Create ticket" @submit={"send":"create_ticket","with":["email","topic","title","details","due"]}',
      '    email Input "Email" name=email kind=email required=true placeholder="you@company.com"',
      '    topic Select "Topic" name=topic required=true options=[{"value":"billing","label":"Billing"},{"value":"bug","label":"Bug"},{"value":"account","label":"Account"}]',
      '    title Input "Title" name=title required=true placeholder="One line about the problem"',
      '    details Input "Details" name=details kind=multiline placeholder="What happened, and what did you expect?"',
      '    due Input "Needed by" name=due kind=date',
    ),
  },
  {
    key: 'dashboard',
    title: 'Dashboard',
    source: lines(
      'root Stack gap=medium',
      '  title Text "Coffee shop, first half" style=title',
      '  kpis Stack direction=grid gap=small',
      '    revenue Metric "Revenue" value="$84,000" detail="Jan to Jun"',
      '    orders Metric "Orders" value="2,400" detail="Online and in store"',
      '    aov Metric "Average order" value="$35.00" detail="$84,000 / 2,400"',
      '  sales Chart kind=bar labels=["Jan","Feb","Mar","Apr","May","Jun"] series=[{"name":"Online ($k)","values":[5,6,6,7,8,9]},{"name":"In store ($k)","values":[7,7,8,6,7,8]}]',
      '  visits Chart kind=line labels=["Jan","Feb","Mar","Apr","May","Jun"] series=[{"name":"Visitors (k)","values":[3.1,3.4,3.3,3.9,4.4,4.8]}]',
      '  mix Chart kind=pie labels=["Coffee","Tea","Pastries"] series=[{"name":"Share of sales (%)","values":[55,15,30]}]',
      '  note Text "Online and in-store sales add up to the $84,000 of revenue." style=caption',
    ),
  },
  {
    key: 'quarters',
    title: 'Quarters',
    source: lines(
      'root Stack gap=medium',
      '  title Text "Quarterly results" style=title',
      '  quarter Select "Quarter" name=quarter options=[{"value":"q1","label":"Q1"},{"value":"q2","label":"Q2"},{"value":"q3","label":"Q3"}]',
      '  q1 Stack gap=small si={"$":"quarter","es":"q1"}',
      '    q1_kpis Stack direction=grid gap=small',
      '      q1_rev Metric "Revenue" value="$1.20M" detail="Plan was $1.10M"',
      '      q1_margin Metric "Margin" value="31%"',
      '    q1_chart Chart kind=bar labels=["Jan","Feb","Mar"] series=[{"name":"Revenue ($k)","values":[380,400,420]}]',
      '  q2 Stack gap=small si={"$":"quarter","es":"q2"}',
      '    q2_kpis Stack direction=grid gap=small',
      '      q2_rev Metric "Revenue" value="$1.30M" detail="Plan was $1.25M"',
      '      q2_margin Metric "Margin" value="33%"',
      '    q2_chart Chart kind=bar labels=["Apr","May","Jun"] series=[{"name":"Revenue ($k)","values":[410,430,460]}]',
      '  q3 Stack gap=small si={"$":"quarter","es":"q3"}',
      '    q3_kpis Stack direction=grid gap=small',
      '      q3_rev Metric "Revenue" value="$1.40M" detail="Plan was $1.45M"',
      '      q3_margin Metric "Margin" value="29%"',
      '    q3_chart Chart kind=bar labels=["Jul","Aug","Sep"] series=[{"name":"Revenue ($k)","values":[450,470,480]}]',
    ),
  },
  {
    key: 'tasks',
    title: 'Tasks',
    source: lines(
      'root Stack gap=medium',
      '  title Text "Today" style=title',
      '  q Input "Filter tasks" name=q placeholder="Type to search"',
      '  tasks List items=[{"id":"t1","title":"Call the supplier","subtitle":"9:30 · Purchasing"},{"id":"t2","title":"Review the March invoices","subtitle":"11:00 · Finance"},{"id":"t3","title":"Team lunch","subtitle":"13:00 · Office"},{"id":"t4","title":"Prepare the release notes","subtitle":"16:00 · Product"}] search=$q @item_press={"send":"open_task"}',
      '  tip Card "Tip" detail="Tap a task to ask the assistant for its details. The search box filters by title or subtitle without calling the model." tags=["help"]',
      '  actions Stack direction=horizontal gap=small',
      '    done Button "Mark all done" variant=primary @press={"send":"complete_all"}',
      '    clear Button "Clear filter" @press={"set":{"q":""}}',
      '    guide Button "Read the format guide" @press={"open_url":"https://docs.pacai.dev/ui-lang.html"}',
    ),
  },
];
