import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/worker.js';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function database() {
  const rows = new Map();
  const calls = [];
  return {
    rows, calls,
    prepare(sql) {
      calls.push(sql);
      let values;
      return {
        bind(...parameters) { values = parameters;return this; },
        async run() {
          const [id, name, text, time] = values;
          if (!rows.has(id)) rows.set(id, { id, name, text, time });
          return { success: true };
        },
        async first() { return rows.get(values[0]) || null; },
        async all() { return { results: [...rows.values()].sort((first, second) => second.time - first.time || second.id.localeCompare(first.id)).slice(0, 150) }; }
      };
    }
  };
}

function request(method, body, origin = 'https://luoty.vip') {
  return new Request('https://chat.example/messages', { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}

test('cloud messages are parameterized, timestamped by the server, and idempotent on retry', async () => {
  const env = { DB: database(), ALLOWED_ORIGINS: 'https://luoty.vip' };
  const message = { id: '9f989244-cd76-4bcb-91ed-b18cf28bd6c1', name: ' 小云 ', text: " 小想法'); DROP TABLE messages; -- ", time: 1, client: 'private-id' };
  const response = await worker.fetch(request('POST', message), env);
  assert.equal(response.status, 200);
  const created = (await response.json()).message;
  assert.equal(created.name, '小云');
  assert.equal(created.text, message.text.trim());
  assert.ok(created.time > 1);
  assert.equal('client' in created, false);
  const retry = await worker.fetch(request('POST', message), env);
  assert.deepEqual((await retry.json()).message, created);
  assert.equal(env.DB.rows.size, 1);
  assert.ok(env.DB.calls.every(sql => !sql.includes(message.text.trim())));
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://luoty.vip');
});

test('cloud listing is bounded and chronological without deleting older history', async () => {
  const env = { DB: database(), ALLOWED_ORIGINS: 'https://luoty.vip' };
  for (let index = 0; index < 160; index++) env.DB.rows.set(String(index), { id: String(index), name: '云', text: '想法', time: index });
  const response = await worker.fetch(request('GET'), env);
  const { messages } = await response.json();
  assert.equal(messages.length, 150);
  assert.equal(messages[0].time, 10);
  assert.equal(messages[149].time, 159);
  assert.equal(env.DB.rows.size, 160);
});

test('invalid payloads and unsupported origins cannot write to D1', async () => {
  const env = { DB: database(), ALLOWED_ORIGINS: 'https://luoty.vip' };
  for (const payload of [null, {}, { id: 'bad', name: '云', text: '想法' }, { id: 'valid-id-12345678', name: '云', text: ' ' }, { id: 'valid-id-12345678', name: '云', text: '想'.repeat(501) }]) {
    assert.equal((await worker.fetch(request('POST', payload), env)).status, 400);
  }
  assert.equal((await worker.fetch(request('POST', { id: 'valid-id-12345678', name: '云', text: '想法' }, 'https://other.example'), env)).status, 403);
  assert.equal(env.DB.calls.length, 0);
  const preflight = await worker.fetch(request('OPTIONS'), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
});

test('database failure returns an error rather than a false successful send', async () => {
  const env = { DB: { prepare() { throw new Error('Daily quota exhausted'); } }, ALLOWED_ORIGINS: 'https://luoty.vip' };
  assert.equal((await worker.fetch(request('GET'), env)).status, 503);
});

test('indexed incremental reads cover concurrent timestamps, retries and empty responses', async context => {
  const db = new DatabaseSync(':memory:');
  context.after(() => db.close());
  db.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const statements = [];
  const env = { DB: { prepare(sql) {
    statements.push(sql);
    const statement = db.prepare(sql.replace(/\?\d+/g, '?'));
    let values = [];
    return {
      bind(...args) { values = args;return this; },
      run: () => statement.run(...values),
      first: () => statement.get(...values),
      all: () => ({ results: statement.all(...values) })
    };
  } }, ALLOWED_ORIGINS: 'https://luoty.vip' };
  const read = query => worker.fetch(new Request('https://chat.example/messages' + query, { headers: { Origin: env.ALLOWED_ORIGINS } }), env);
  const send = id => worker.fetch(request('POST', { id, name: '云', text: '测试' }), env);
  context.mock.method(Date, 'now', () => 5000);
  assert.deepEqual(await (await read('')).json(), { messages: [], cursor: 0 });
  await send('zzzzzzzzzzzzzzzz');
  const initial = await (await read('')).json();
  assert.equal(initial.cursor, 5000);
  await send('aaaaaaaaaaaaaaaa');
  await send('zzzzzzzzzzzzzzzz');
  const update = await (await read('?after=5000')).json();
  assert.deepEqual(update.messages.map(message => message.id), ['aaaaaaaaaaaaaaaa']);
  assert.equal(update.cursor, 5001);
  const empty = await read('?after=5001');
  assert.equal(empty.status, 204);
  assert.equal(await empty.text(), '');
  assert.equal(empty.headers.get('Access-Control-Allow-Origin'), env.ALLOWED_ORIGINS);
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + statements.at(-1).replace('?1', '?')).all(5001);
  assert.match(plan[0].detail, /SEARCH messages USING INDEX messages_time/);
  for (const query of ['?after=-1', '?after=1.1', '?after=NaN', '?after=9007199254740992']) assert.equal((await read(query)).status, 400);
});

test('backend independently rejects blocked words and forbidden sites without writing data', async () => {
  const env = { DB: database(), ALLOWED_ORIGINS: 'https://luoty.vip' };
  for (const [name, text] of [['云', '傻逼'], ['fuck', '正常'], ['云', 'https://example.org'], ['云', 'https://safe.com@evil.net']]) {
    const response = await worker.fetch(request('POST', { id: 'validation-12345678', name, text }), env);
    assert.equal(response.status, 400);
  }
  assert.equal(env.DB.calls.length, 0);
});

test('backend stores masked email text even when frontend validation is bypassed', async () => {
  const env = { DB: database(), ALLOWED_ORIGINS: 'https://luoty.vip' };
  const response = await worker.fetch(request('POST', { id: 'privacy-test-123456', name: '云', text: '联系 me@example.org 或看 https://example.com' }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).message.text, '联系 me#example.org 或看 https://example.com');
});
