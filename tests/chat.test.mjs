import test from 'node:test';
import assert from 'node:assert/strict';
import { initChatRoom, randomNickname, validMessage } from '../src/chat.js';
import { moderateMessage } from '../src/moderation.js';

class Element {
  constructor() { this.events = new Map();this.children = [];this.hidden = false;this.value = '';this.dataset = {};this.scrollHeight = 0;this.scrollTop = 0;this.clientHeight = 200; }
  addEventListener(name, handler) { this.events.set(name, handler); }
  setAttribute() {}
  toggleAttribute(name, value) { this[name] = value; }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  setCustomValidity(value) { this.validation = value; }
  reportValidity() {}
  focus() {}
  querySelector() { return this.children[0]; }
  querySelectorAll() { return this.children; }
}

function setup(context, initial = new Map(), remoteMessages = [], request) {
  const originals = Object.fromEntries(['document', 'window', 'sessionStorage', 'BroadcastChannel', 'MutationObserver'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  context.after(() => {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.document = Object.assign(new Element(), { createElement: () => new Element(), hidden: false });
  globalThis.window = new Element();
  globalThis.sessionStorage = { getItem: () => 'local-client', setItem() {} };
  globalThis.BroadcastChannel = class { postMessage() {} };
  let observe;
  globalThis.MutationObserver = class { constructor(callback) { observe = callback; } observe() {} };
  const elements = new Map();
  const node = selector => {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  };
  const cloud = new Element();cloud.dataset.chatMode = 'cloud';
  const local = new Element();local.dataset.chatMode = 'local';
  node('#chat-send-menu').children = [cloud, local];
  const values = initial;
  const storage = { read: (key, fallback) => values.get(key) ?? fallback, write: (key, value) => { values.set(key, value);return true; } };
  const dialog = Object.assign(new Element(), { querySelector: node, contains: () => true, open: true });
  const requests = [];
  const room = initChatRoom(dialog, {
    storage, endpoint: 'https://chat.example',
    request: request || (async (url, options) => {
      requests.push(options);
      const data = options.body ? { message: { ...JSON.parse(options.body), time: Date.now() } } : { messages: remoteMessages };
      return Response.json(data);
    })
  });
  context.after(() => room.close());
  const click = selector => node(selector).events.get('click')();
  const submit = async text => { node('#message-input').value = text;await node('#chat-form').events.get('submit')({ preventDefault() {} }); };
  return { room, node, values, dialog, requests, click, submit, observe: () => observe(), cloud, local };
}

test('all 4096 default names fit the field and pass chat moderation', () => {
  const names = new Set();
  for (let prefix = 0; prefix < 64; prefix++) {
    for (let suffix = 0; suffix < 64; suffix++) {
      const draws = [prefix / 64, suffix / 64];
      const name = randomNickname(() => draws.shift());
      assert.match(name, /^[^的]{2,3}的[^的]{2,3}$/u);
      assert.equal(moderateMessage({ name, text: '你好' }).name, name);
      names.add(name);
    }
  }
  assert.equal(names.size, 4096);
});

test('legacy defaults become a page-local nickname shared by cloud and private sends', async context => {
  const key = 'luoty.chat.nickname.v1';
  const chat = setup(context, new Map([[key, '路过的小云朵']]));
  const nickname = chat.node('#nickname');
  assert.equal(nickname.value, '');
  chat.room.open();chat.click('#chat-consent-cloud');
  const displayed = nickname.placeholder;
  await chat.submit('分享');
  assert.equal(JSON.parse(chat.requests.find(request => request.method === 'POST').body).name, displayed);
  chat.room.close();chat.room.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
  assert.equal(nickname.placeholder, displayed);
  chat.local.events.get('click')();
  await chat.submit('只留本地');
  assert.equal(chat.values.get('luoty.chat.messages.v1')[0].name, displayed);
  assert.equal(chat.values.get(key), '');
});

test('manual names persist until cleared and the next message uses the displayed default', async context => {
  const key = 'luoty.chat.nickname.v1';
  const chat = setup(context, new Map([[key, '自选昵称']]));
  chat.room.open();chat.click('#chat-consent-local');
  const nickname = chat.node('#nickname');
  assert.equal(nickname.value, '自选昵称');
  nickname.value = '小蓝';
  await chat.submit('第一条');
  assert.equal(chat.values.get(key), '小蓝');
  nickname.value = '  ';
  await chat.submit('第二条');
  assert.equal(nickname.value, '');
  assert.equal(chat.values.get('luoty.chat.messages.v1').at(-1).name, nickname.placeholder);
});

test('cloud loading indicator waits for the response body and hides after rendering', async context => {
  let finish;
  const chat = setup(context, new Map(), [], async () => ({ ok: true, json: () => new Promise(resolve => { finish = resolve; }) }));
  chat.room.open();
  assert.equal(chat.node('#chat-loading').hidden, true);
  chat.click('#chat-consent-cloud');
  assert.equal(chat.node('#chat-loading').hidden, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, false);
  finish({ messages: [{ id: 'remote', name: '远方', text: '云端的小想法', time: 1 }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
  assert.equal(chat.node('#messages').children[0].children[1].textContent, '云端的小想法');
});

test('cloud loading indicator clears on failure and restarts on refresh', async context => {
  let fail;
  const chat = setup(context, new Map(), [], () => new Promise((resolve, reject) => { fail = reject; }));
  chat.room.open();chat.click('#chat-consent-cloud');
  assert.equal(chat.node('#chat-loading').hidden, false);
  fail(new DOMException('Timed out', 'TimeoutError'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
  globalThis.document.events.get('visibilitychange')();
  assert.equal(chat.node('#chat-loading').hidden, false);
  fail(new Error('Offline'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
});

test('reopening the dialog retains the indicator for an unfinished cloud request', async context => {
  let finish;
  const chat = setup(context, new Map(), [], () => new Promise(resolve => { finish = resolve; }));
  chat.room.open();chat.click('#chat-consent-cloud');
  chat.room.close();
  assert.equal(chat.node('#chat-loading').hidden, true);
  chat.room.open();
  assert.equal(chat.node('#chat-loading').hidden, false);
  finish(Response.json({ messages: [] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
});

test('local consent hides the indicator even if an earlier cloud request is pending', async context => {
  let finish;
  const chat = setup(context, new Map(), [], () => new Promise(resolve => { finish = resolve; }));
  chat.room.open();chat.click('#chat-consent-cloud');
  globalThis.window.events.get('pageshow')({ persisted: true });
  chat.click('#chat-consent-local');
  assert.equal(chat.node('#chat-loading').hidden, true);
  finish(Response.json({ messages: [] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.node('#chat-loading').hidden, true);
});

test('only visible cloud rooms poll for deltas, without advancing past others on POST', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const reads = [];
  const chat = setup(context, new Map(), [], async (url, options) => {
    if (options.method === 'POST') return Response.json({ message: { ...JSON.parse(options.body), time: 30 } });
    reads.push(url);
    if (reads.length === 1) return Response.json({ cursor: 10, messages: [{ id: 'first', name: '云', text: '最初', time: 10 }] });
    if (reads.length === 2) return new Response(null, { status: 204 });
    return Response.json({ cursor: 20, messages: [{ id: 'second', name: '云', text: '新增', time: 20 }] });
  });
  chat.room.open();chat.click('#chat-consent-cloud');await tick();
  assert.deepEqual(reads, ['https://chat.example/messages']);
  const row = chat.node('#messages').children[0];
  context.mock.timers.tick(5000);await tick();
  assert.equal(reads[1], 'https://chat.example/messages?after=10');
  assert.equal(chat.node('#messages').children[0], row);
  await chat.submit('自己分享');
  document.hidden = true;document.events.get('visibilitychange')();
  context.mock.timers.tick(30000);await tick();
  assert.equal(reads.length, 2);
  document.hidden = false;document.events.get('visibilitychange')();await tick();
  assert.equal(reads[2], reads[1]);
  assert.deepEqual(chat.node('#messages').children.map(entry => entry.children[1].textContent), ['最初', '新增', '自己分享']);
  chat.room.close();context.mock.timers.tick(30000);await tick();
  assert.equal(reads.length, 3);
  chat.room.open();await tick();
  assert.equal(reads[3], 'https://chat.example/messages?after=20');
  assert.equal(chat.node('#messages').children.length, 3);
});

test('local consent persists across dialog openings but resets for a new page instance', async context => {
  const chat = setup(context);
  chat.room.open();
  assert.equal(chat.node('#chat-content').inert, true);
  chat.click('#chat-consent-local');
  assert.equal(chat.node('#chat-send-label').textContent, '记在小天地');
  assert.equal(chat.node('#chat-send-toggle').hidden, true);
  await chat.submit('只留本地');
  assert.equal(chat.requests.length, 0);
  assert.equal(chat.values.get('luoty.chat.messages.v1')[0].text, '只留本地');
  chat.room.close();chat.room.open();
  assert.equal(chat.node('#chat-consent').hidden, true);
  globalThis.window.events.get('pageshow')({ persisted: true });
  assert.equal(chat.node('#chat-consent').hidden, false);
  assert.equal(chat.node('#chat-content').inert, true);
});

test('removing consent defaults to usable local-only mode without any cloud requests', async context => {
  const chat = setup(context);
  chat.room.open();chat.dialog.contains = () => false;chat.observe();
  assert.equal(chat.node('#chat-content').inert, false);
  assert.equal(chat.node('#chat-send-toggle').hidden, true);
  await chat.submit('删除遮罩后也仅本地');
  assert.equal(chat.requests.length, 0);
  assert.equal(chat.values.get('luoty.chat.messages.v1').length, 1);
});

test('cloud consent permits sharing while the dropdown can still save privately', async context => {
  const chat = setup(context);
  chat.room.open();chat.click('#chat-consent-cloud');
  assert.equal(chat.node('#chat-send-label').textContent, '分享小想法');
  assert.equal(chat.node('#chat-web-icon').hidden, false);
  assert.equal(chat.node('#chat-send-toggle').hidden, false);
  await chat.submit('分享');
  assert.equal(chat.requests.filter(request => request.method === 'POST').length, 1);
  assert.equal(chat.values.has('luoty.chat.messages.v1'), false);
  assert.equal(chat.values.get('luoty.chat.own-messages.v1')[0].text, '分享');
  chat.local.events.get('click')();
  assert.equal(chat.node('#chat-send-label').textContent, '记在小天地');
  assert.equal(chat.node('#chat-web-icon').hidden, true);
  await chat.submit('私藏');
  assert.equal(chat.requests.filter(request => request.method === 'POST').length, 1);
  assert.equal(chat.values.get('luoty.chat.messages.v1')[0].text, '私藏');
});

test('malformed cached messages are not rendered', () => {
  assert.equal(Boolean(validMessage({ id: 'test', name: '云', text: '想法', time: NaN })), false);
  assert.equal(Boolean(validMessage({ id: 'test', name: '云', text: '想'.repeat(501), time: 1 })), false);
});

test('local mode shows own cloud-message backups but never other peoples cached messages', async context => {
  const mine = { id: 'own-cloud-message', name: '我', text: '自己曾经分享的想法', time: 1 };
  const other = { id: 'other-cloud-message', name: '别人', text: '缓存中的他人留言', time: 2 };
  const initial = new Map([
    ['luoty.chat.own-messages.v1', [mine]],
    ['luoty.chat.cloud-cache.v1', [other]],
    ['luoty.chat.messages.v1', [{ id: 'private-message', name: '我', text: '私藏想法', time: 3 }]]
  ]);
  const chat = setup(context, initial, [mine, other]);
  chat.room.open();chat.click('#chat-consent-local');
  assert.equal(chat.requests.length, 0);
  const displayed = chat.node('#messages').children.map(row => row.children[1]?.textContent);
  assert.deepEqual(displayed, [mine.text, '私藏想法']);
  await chat.submit('新增私藏');assert.equal(chat.requests.length, 0);
});

test('old own-message IDs recover only their own bodies when the user consents to cloud access', async context => {
  const mine = { id: 'legacy-own', name: '我', text: '旧版分享', time: 1 };
  const other = { id: 'not-mine', name: '别人', text: '别人的内容', time: 2 };
  const chat = setup(context, new Map([['luoty.chat.shared.v1', [mine.id]]]), [mine, other]);
  chat.room.open();chat.click('#chat-consent-cloud');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(chat.values.get('luoty.chat.own-messages.v1'), [mine]);
  globalThis.window.events.get('pageshow')({ persisted: true });
  chat.click('#chat-consent-local');
  assert.deepEqual(chat.node('#messages').children.map(row => row.children[1]?.textContent), [mine.text]);
  assert.equal(chat.requests.filter(request => request.method === 'GET').length, 1);
});

test('local submissions use the same word and URL restrictions without any network access', async context => {
  const chat = setup(context);
  chat.room.open();chat.click('#chat-consent-local');
  await chat.submit('https://example.org');
  assert.equal(chat.values.has('luoty.chat.messages.v1'), false);
  assert.match(chat.node('#message-input').validation, /网址/);
  await chat.submit('fuck');
  assert.equal(chat.values.has('luoty.chat.messages.v1'), false);
  await chat.submit('联系 me@example.org，@洛天依');
  assert.equal(chat.values.get('luoty.chat.messages.v1')[0].text, '联系 me#example.org，@洛天依');
  assert.equal(chat.requests.length, 0);
});
