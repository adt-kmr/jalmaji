// Runs without installing anything: node --test src/jalmaji.test.ts (Node 22.18+ strips the types).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJalMaji, forVoice } from './jalmaji.ts';

function fakeFetch(reply: unknown, seen: { url?: string; body?: any }[] = []) {
  return (async (url: string, init?: { body?: string }) => {
    seen.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    return { ok: true, status: 200, json: async () => reply } as Response;
  }) as unknown as typeof fetch;
}

test('tools post to the shared assistant on the voice channel', async () => {
  const seen: { url?: string; body?: any }[] = [];
  const jm = createJalMaji({ baseUrl: 'http://x:3000/', fetchImpl: fakeFetch({ lang: 'en', messages: [{ text: 'ok' }] }, seen) });
  await jm.ask('u1', 'Edéa');
  await jm.howToUse('u1');
  await jm.report('u1', 'smell');
  await jm.at('u1', 4.05, 9.7);
  assert.equal(seen[0]!.url, 'http://x:3000/api/assistant');
  assert.deepEqual(seen.map((s) => s.body), [
    { user: 'u1', channel: 'voice', text: 'Edéa' },
    { user: 'u1', channel: 'voice', action: 'use' },
    { user: 'u1', channel: 'voice', action: 'kind:smell' },
    { user: 'u1', channel: 'voice', location: { lat: 4.05, lon: 9.7 } },
  ]);
});

test('the caller id is a token, never the phone number', () => {
  const jm = createJalMaji({ fetchImpl: fakeFetch({}) });
  const id = jm.userId('+237699000000');
  assert.match(id, /^v[0-9a-z]+$/);
  assert.ok(!id.includes('699'));
  assert.equal(id, jm.userId('+237699000000'));
  assert.notEqual(id, jm.userId('+237699000001'));
});

test('replies are cleaned for speech', () => {
  const said = forVoice({ lang: 'en', messages: [
    { text: '🟠 Sanaga River – Edéa\nDO NOT DRINK IT · 56/100\n\n✅ Laundry: Yes\n1. Boil it.\n• Wash hands' },
    { text: '🔔 Alert me' },
  ] });
  assert.ok(!/[🟠✅🔔•]/u.test(said));
  assert.match(said, /DO NOT DRINK IT, 56\/100/);
  assert.match(said, /^Laundry: Yes$/m);
  assert.match(said, /^Boil it\.$/m);
});

test('a failing server surfaces as an error the tool turns into the safe default', async () => {
  const jm = createJalMaji({ fetchImpl: (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch });
  await assert.rejects(jm.ask('u', 'x'), /503/);
});
