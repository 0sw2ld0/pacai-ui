import { describe, expect, it } from 'vitest';
import { FenceSplitter } from '../src/fence';
import type { FenceEvent } from '../src/fence';

const MESSAGE = 'Here is your screen:\n```pacai-ui-lang view=tickets\nroot Stack\n  t Text "Hi"\n```\nAnything else?\n';

function collect(chunks: string[]) {
  const splitter = new FenceSplitter();
  const events: FenceEvent[] = [];
  for (const c of chunks) events.push(...splitter.push(c));
  events.push(...splitter.end());
  const text = events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('');
  const body = events.filter((e) => e.type === 'body').map((e) => (e as { text: string }).text).join('');
  return { events, text, body, splitter };
}

describe('FenceSplitter', () => {
  it('separates the text and the body of the block, with the attributes of the fence', () => {
    const { events, text, body, splitter } = collect([MESSAGE]);
    expect(text).toBe('Here is your screen:\nAnything else?\n');
    expect(body).toBe('root Stack\n  t Text "Hi"\n');
    expect(events.find((e) => e.type === 'open')).toEqual({ type: 'open', attrs: { view: 'tickets', lang: true } });
    expect(events.filter((e) => e.type === 'close')).toHaveLength(1);
    expect(splitter.lang).toBe(true);
  });

  it('character by character gives the same, and the body goes through before the line break', () => {
    const chars = [...MESSAGE];
    const { text, body } = collect(chars);
    expect(text).toBe('Here is your screen:\nAnything else?\n');
    expect(body).toBe('root Stack\n  t Text "Hi"\n');
    const splitter = new FenceSplitter();
    splitter.push('```pacai-ui-lang view=v\n');
    expect(splitter.push('root St')).toEqual([{ type: 'body', text: 'root St' }]);
  });

  it('other fences, an unclosed block and the JSON', () => {
    expect(collect(['~~~pacai-ui-lang view=a\nroot Stack\n~~~\n']).body).toBe('root Stack\n');
    expect(collect(['```pacai-ui-lang view=a\nroot Stack']).body).toBe('root Stack');
    const json = collect(['```pacai-ui view=a\n{"id":"root"}\n```\n']);
    expect(json.splitter.lang).toBe(false);
    expect(json.body).toBe('{"id":"root"}\n');
  });

  it('any other code block is text', () => {
    expect(collect(['```js\nx = 1\n```\n']).text).toBe('```js\nx = 1\n```\n');
  });
});
