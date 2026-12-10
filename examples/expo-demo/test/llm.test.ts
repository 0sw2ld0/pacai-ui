import { PacaiConversation } from '@pacai-ui/lang-core';
import type { ConversationEvent } from '@pacai-ui/lang-core';
import { fetch } from 'expo/fetch';
import { expect, it, vi } from 'vitest';
import { catalog } from '../src/catalog';
import { chatModel, demoModel } from '../src/llm';

vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));

it('dibuja la pantalla de demostración a trozos y aplica la respuesta a su acción', async () => {
  const conversation = new PacaiConversation({ catalog, model: demoModel });
  const events: ConversationEvent[] = [];
  const first = await conversation.say('Show a screen', { onEvent: (event) => events.push(event) });
  expect(events.some((event) => event.type === 'screen' && event.partial)).toBe(true);
  expect(first.applied[0]).toMatchObject({ data: { view: 'demo', rev: 1 }, errors: [] });
  const screen = conversation.screens.get('demo')!;
  const send = screen.nodes.send.events!.press;
  expect(send).toEqual({ send: 'demo' });

  const next = await conversation.act({
    view: 'demo', rev: screen.rev, node: 'send', event: 'press', name: 'demo', values: {},
  });
  expect(next.applied[0]).toMatchObject({ data: { view: 'demo', op: 'patch', rev: 2 }, errors: [] });
  expect(conversation.screens.get('demo')!.nodes.status.props?.text).toBe('Action received.');
});

it('envía el historial al proveedor y lee el texto SSE aunque un carácter llegue partido', async () => {
  const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"sí"}}]}\r\ndata: [DONE]');
  vi.mocked(fetch).mockImplementation(async () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  })) as Awaited<ReturnType<typeof fetch>>);
  const model = chatModel({ url: 'https://example.test/chat/completions', model: 'test' });
  const conversation = new PacaiConversation({ catalog, model });
  await conversation.say('Primera pregunta');
  const result = await conversation.say('Seguimiento');
  expect(result.text).toBe('sí');
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))).toEqual({
    model: 'test',
    stream: true,
    messages: conversation.modelMessages().slice(0, -1),
  });
});
