import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ConversationEvent, ScreenState, ScreenUpdate, TurnOptions } from '@pacai-ui/lang-core';
import { englishStrings, PacaiScreen, usePacaiStream } from '@pacai-ui/react';
import type { PacaiAction } from '@pacai-ui/react';
import { catalog } from '../../demo-content/catalog.ts';
import { chatModel, demoModel } from '../../demo-content/model.ts';
import { createTicketDemo, ticketCatalog } from '../../demo-content/tools.ts';
import { EXAMPLES } from '../../demo-content/screens.ts';
import './style.css';

const SPEEDS = { Slow: 2, Normal: 6, Fast: 24 } as const;
type Speed = keyof typeof SPEEDS;
const url = import.meta.env.VITE_PACAI_LLM_URL;
const model = import.meta.env.VITE_PACAI_LLM_MODEL;

function Panel({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`} aria-label={title}><h2>{title}</h2>{children}</section>;
}

function AskModel() {
  const [conversation] = useState(() => new PacaiConversation({
    catalog, model: url && model ? chatModel({ url, model }, fetch) : demoModel,
  }));
  const [request, setRequest] = useState('A table of my open orders with a status filter and a search box');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [partial, setPartial] = useState<ScreenUpdate | null>(null);
  const [screens, setScreens] = useState(() => conversation.screens.toJSON().views);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function onEvent(event: ConversationEvent) {
    if (event.type === 'text') setReply((text) => text + event.delta);
    if (event.type === 'screen') {
      const { update } = event;
      if (event.partial) {
        setPartial((previous) => ({ ...update,
          nodes: [...(previous?.view === update.view ? previous.nodes : []), ...update.nodes] }));
      } else {
        setPartial((previous) => previous?.view === update.view ? null : previous);
        setScreens(conversation.screens.toJSON().views);
        setNotices((entries) => [...entries, ...event.errors, ...event.repairs]);
      }
    }
    if (event.type === 'rejected') {
      setPartial((previous) => previous?.view === event.view ? null : previous);
      setNotices((entries) => [...entries, ...event.errors]);
    }
  }

  async function run(turn: (options: TurnOptions) => Promise<unknown>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setReply('');
    setNotices([]);
    try {
      await turn({ signal: controller.signal, onEvent });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) {
        setPartial(null);
        setBusy(false);
      }
    }
  }

  return <Panel title="Ask a model" className="ask">
    <form onSubmit={(event) => {
      event.preventDefault();
      if (request.trim()) void run((options) => conversation.say(request.trim(), options));
    }}>
      <label htmlFor="request">What screen do you want?</label>
      <textarea id="request" rows={3} value={request} onChange={(event) => setRequest(event.currentTarget.value)} />
      <div className="controls"><button type="submit" disabled={busy || !request.trim()}>
        {busy ? 'Streaming…' : 'Generate'}
      </button><small>{url && model ? model : 'Demo model'}</small></div>
    </form>
    {reply && <p aria-live="polite">{reply.trim()}</p>}
    <div inert={busy}>
      {screens.map(({ view, rev, nodes, state, version }) => <PacaiScreen key={view} view={view} rev={rev} version={version} catalog={catalog}
        nodes={nodes} defaultState={state} strings={englishStrings}
        onAction={(action, summary) => run((options) => conversation.act({ ...action, view, rev, summary }, options))} />)}
      {partial && <PacaiScreen view={partial.view} nodes={partial.nodes} version={partial.version} partial strings={englishStrings} placeholders />}
    </div>
    {notices.length > 0 && <pre>{notices.join('\n')}</pre>}
    {error && <p role="alert">{error}</p>}
  </Panel>;
}

function TicketTools() {
  const [demo] = useState(createTicketDemo);
  const [run, setRun] = useState(0);
  return <Panel title="Tickets con herramientas 1.1">
    <div className="controls playback">
      <button type="button" onClick={() => { demo.failNext(); setRun((value) => value + 1); }}>
        Simular error de consulta
      </button>
    </div>
    <PacaiScreen key={run} {...demo.update} catalog={ticketCatalog} toolProvider={demo.provider}
      defaultState={{ estado: 'abierto' }} />
  </Panel>;
}

function App() {
  const [example, setExample] = useState(EXAMPLES[0]);
  const [speed, setSpeed] = useState<Speed>('Normal');
  const [replay, setReplay] = useState(0);
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<ScreenState>({});
  const [log, setLog] = useState<{ summary: string; action: PacaiAction }[]>([]);
  const stream = usePacaiStream(catalog, { fenced: true });
  const { push, close, reset } = stream;

  useEffect(() => {
    reset();
    setState({});
    setTyped('');
    const answer = 'Here is the screen.\n' + '\x60\x60\x60pacai-ui-lang view=' + example.key + '\n' + example.source + '\x60\x60\x60\n';
    let offset = 0;
    const timer = setInterval(() => {
      push(answer.slice(offset, offset + SPEEDS[speed]));
      offset += SPEEDS[speed];
      setTyped(answer.slice(0, offset));
      if (offset >= answer.length) {
        clearInterval(timer);
        close();
      }
    }, 16);
    return () => clearInterval(timer);
  }, [example, replay, speed, push, close, reset]);

  function onAction(action: PacaiAction, summary: string) {
    setLog((entries) => [{ summary, action }, ...entries].slice(0, 30));
    return new Promise<void>((done) => setTimeout(done, 800));
  }

  return <main>
    <header><h1>PACAI UI on React</h1><p>Screens written in PACAI UI Lang, drawn while they arrive.</p></header>
    <nav aria-label="Example screens" className="controls">
      {EXAMPLES.map((entry) => <button key={entry.key} type="button" aria-pressed={entry === example}
        onClick={() => setExample(entry)}>{entry.title}</button>)}
    </nav>
    <div className="controls playback">
      <label htmlFor="speed">Playback speed</label>
      <select id="speed" value={speed} onChange={(event) => setSpeed(event.currentTarget.value as Speed)}>
        {Object.keys(SPEEDS).map((name) => <option key={name}>{name}</option>)}
      </select>
      <button type="button" onClick={() => setReplay((count) => count + 1)}>Replay</button>
    </div>
    <div className="columns">
      <div className="column">
        <Panel title="Screen">
          <PacaiScreen key={`${example.key}-${speed}-${replay}`} nodes={stream.nodes} state={state}
            onStateChange={setState} onAction={onAction} view={example.key} strings={englishStrings} placeholders={!stream.done} />
          {stream.done && (stream.diagnostics.length > 0 || stream.repairs.length > 0) &&
            <pre>{[...stream.diagnostics.map((entry) => entry.message), ...stream.repairs].join('\n')}</pre>}
        </Panel>
        <TicketTools />
        <AskModel />
      </div>
      <aside className="column" aria-label="Screen activity">
        <Panel title="Actions sent">
          {log.length === 0 ? <p>Press a button, row or list item.</p> :
            <ol>{log.map(({ summary, action }, index) => <li key={log.length - index}>
              <strong>{summary}</strong><pre>{JSON.stringify(action, null, 2)}</pre>
            </li>)}</ol>}
        </Panel>
        <Panel title="State"><pre>{JSON.stringify(state, null, 2)}</pre></Panel>
        <Panel title={stream.done ? 'Model answer' : 'Model answer (streaming…)'}><pre>{typed}</pre></Panel>
      </aside>
    </div>
  </main>;
}

createRoot(document.getElementById('app')!).render(<App />);
