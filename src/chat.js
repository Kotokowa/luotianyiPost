import { CHAT_API } from './chat-config.js';
import { moderateMessage } from './moderation.js';

const chatKey = 'luoty.chat.messages.v1';
const ownKey = 'luoty.chat.shared.v1';
const ownMessagesKey = 'luoty.chat.own-messages.v1';
const nicknameKey = 'luoty.chat.nickname.v1';
const pollInterval = 5000;

const nicknamePrefixes = [
  '追风', '听雨', '看海', '数星星', '踏浪', '捡贝壳', '晒太阳', '等日出',
  '爱唱歌', '弹琴', '哼小调', '写歌', '打节拍', '跳舞', '听歌', '吹口哨',
  '贪吃', '偷吃糖', '烤面包', '喝奶茶', '吃夜宵', '泡茶', '煮面', '等开饭',
  '犯困', '打盹', '做梦', '睡不醒', '打哈欠', '伸懒腰', '发呆', '慢悠悠',
  '迷路', '散步', '远行', '冒险', '兜风', '搭便车', '放风筝', '荡秋千',
  '画画', '折纸', '写诗', '寄信', '读故事', '拍照', '种花', '吹泡泡',
  '软乎乎', '圆滚滚', '暖洋洋', '毛茸茸', '甜丝丝', '亮闪闪', '静悄悄', '轻飘飘',
  '好奇', '害羞', '爱笑', '淘气', '勇敢', '温柔', '乐呵呵', '蹦蹦跳'
];
const nicknameSuffixes = [
  '小云朵', '小星星', '月牙', '小太阳', '雨滴', '雪花', '彩虹', '流星',
  '小笼包', '汤圆', '小馒头', '糯米团', '饭团', '小年糕', '布丁', '泡芙',
  '棉花糖', '小饼干', '甜甜圈', '可颂', '奶黄包', '小丸子', '曲奇', '蛋挞',
  '小猫', '柴犬', '垂耳兔', '小熊', '小狐狸', '小松鼠', '小刺猬', '小浣熊',
  '海獭', '小海豹', '鲸鱼', '小企鹅', '水母', '小海豚', '小金鱼', '海星',
  '小麻雀', '白鸽', '小黄鸭', '小鹿', '羊驼', '猫头鹰', '小熊猫', '仓鼠',
  '小音符', '八音盒', '琴键', '小铃铛', '风铃', '小鼓手', '小歌手', '调音师',
  '小柠檬', '小橘子', '水蜜桃', '小草莓', '小蘑菇', '蒲公英', '向日葵', '四叶草'
];

export function randomNickname(random = Math.random) {
  const pick = words => words[Math.floor(random() * words.length)];
  return `${pick(nicknamePrefixes)}的${pick(nicknameSuffixes)}`;
}

export function validMessage(value) {
  return value && typeof value.id === 'string' && value.id.length <= 100 && typeof value.name === 'string' && value.name.length <= 16 && typeof value.text === 'string' && value.text.length <= 500 && Number.isSafeInteger(value.time) && value.time >= 0;
}

export function initChatRoom(dialog, { storage, endpoint = CHAT_API, request = fetch } = {}) {
  const find = selector => dialog.querySelector(selector);
  const content = find('#chat-content');
  const consent = find('#chat-consent');
  const form = find('#chat-form');
  const input = find('#message-input');
  const nickname = find('#nickname');
  const send = find('#chat-send');
  const toggle = find('#chat-send-toggle');
  const menu = find('#chat-send-menu');
  const log = find('#messages');
  const spinner = find('#chat-loading');
  const saved = storage.read(chatKey, []);
  let localMessages = Array.isArray(saved) ? saved.filter(validMessage) : [];
  const storedOwnMessages = storage.read(ownMessagesKey, []);
  let ownMessages = Array.isArray(storedOwnMessages) ? storedOwnMessages.filter(validMessage) : [];
  let cloudMessages = [];
  let cursor = null, pollDelay = pollInterval, background = false;
  const storedOwn = storage.read(ownKey, []);
  const ownIds = new Set([...(Array.isArray(storedOwn) ? storedOwn.filter(value => typeof value === 'string') : []), ...ownMessages.map(message => message.id)]);
  const storedName = storage.read(nicknameKey, '');
  nickname.placeholder = randomNickname();
  nickname.value = typeof storedName === 'string' && storedName !== '路过的小云朵' ? storedName.slice(0, 16) : '';
  let clientId;
  try { clientId = sessionStorage.getItem('luoty.chat.client') || crypto.randomUUID();sessionStorage.setItem('luoty.chat.client', clientId); }
  catch { clientId = crypto.randomUUID(); }
  let choice = null, mode = 'local', active = false, busy = false, polling = null, loading = null, pending = null;
  let channel;
  try { channel = new BroadcastChannel('luoty-chat');channel.onmessage = event => receiveLocal(event.data); } catch {}

  function render() {
    if (!active) return;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const messages = [...new Map([...localMessages, ...ownMessages, ...(choice === 'cloud' ? cloudMessages : [])].map(message => [message.id, message])).values()].sort((first, second) => first.time - second.time || first.id.localeCompare(second.id));
    log.replaceChildren();
    if (!messages.length) {
      const empty = document.createElement('div');empty.className = 'empty-chat';
      const flower = document.createElement('span');flower.textContent = '✿';
      const text = document.createElement('div');text.textContent = '第一朵小心情，等你来种下。';
      empty.append(flower, text);log.append(empty);
    }
    for (const message of messages) {
      const row = document.createElement('div');row.className = `message${message.client === clientId || ownIds.has(message.id) ? ' own' : ''}`;
      const meta = document.createElement('div');meta.className = 'message-meta';
      meta.textContent = `${message.name} · ${new Date(message.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
      const text = document.createElement('p');text.className = 'message-text';text.textContent = message.text;
      row.append(meta, text);log.append(row);
    }
    if (nearBottom) log.scrollTop = log.scrollHeight;
  }

  function receiveLocal(message) {
    if (!validMessage(message) || localMessages.some(value => value.id === message.id)) return;
    localMessages = [...localMessages, message].sort((first, second) => first.time - second.time);
    storage.write(chatKey, localMessages);render();
  }

  function rememberOwn(messages) {
    const own = messages.filter(message => ownIds.has(message.id));
    if (!own.length) return;
    ownMessages = [...new Map([...ownMessages, ...own].map(message => [message.id, message])).values()];
    storage.write(ownMessagesKey, ownMessages);
  }

  function setMode(value) {
    mode = choice === 'cloud' && value === 'cloud' ? 'cloud' : 'local';
    find('#chat-send-label').textContent = mode === 'cloud' ? '分享小想法' : '记在小天地';
    find('#chat-web-icon').toggleAttribute('hidden', mode !== 'cloud');
    toggle.hidden = choice !== 'cloud';
    menu.hidden = true;toggle.setAttribute('aria-expanded', 'false');
    find('#chat-location').textContent = choice === 'cloud' ? '云边小窝' : '本机小窝';
    updateLoading();
    input.setCustomValidity('');
  }

  function updateLoading() {
    const visible = choice === 'cloud' && active && loading !== null && !background;
    spinner.hidden = !visible;
    log.setAttribute('aria-busy', String(visible));
  }

  async function api(method, body) {
    if (!endpoint) throw new Error('云端暂时无法连接');
    const query = method === 'GET' && cursor !== null ? `?after=${cursor}` : '';
    const response = await request(`${endpoint.replace(/\/$/, '')}/messages${query}`, {
      method, credentials: 'omit', signal: AbortSignal.timeout(15000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(response.status === 400 && typeof data?.error === 'string' ? data.error : '云端暂时无法连接');
    }
    return response.status === 204 ? null : response.json();
  }

  async function refresh(silent = false) {
    if (choice !== 'cloud' || !active || document.hidden) return;
    if (loading) {
      if (!silent) { background = false;updateLoading(); }
      return;
    }
    clearTimeout(polling);
    background = silent && cursor !== null;
    const current = loading = api('GET');
    updateLoading();
    try {
      const data = await current;
      if (loading !== current || choice !== 'cloud') return;
      pollDelay = pollInterval;
      if (!data || !Array.isArray(data.messages)) return;
      const received = data.messages.filter(validMessage);
      if (Number.isSafeInteger(data.cursor) && data.cursor >= (cursor ?? 0)) cursor = data.cursor;
      else pollDelay = 30000;
      const known = new Set(cloudMessages.map(message => message.id));
      const additions = received.filter(message => !known.has(message.id));
      if (!additions.length) return;
      rememberOwn(additions);
      cloudMessages = [...cloudMessages, ...additions].sort((first, second) => first.time - second.time || first.id.localeCompare(second.id)).slice(-150);
      render();
    } catch {
      if (loading === current) pollDelay = Math.min(pollDelay * 2, 60000);
    } finally {
      if (loading === current) {
        loading = null;updateLoading();
        if (active && choice === 'cloud' && !document.hidden) polling = setTimeout(() => void refresh(true), pollDelay);
      }
    }
  }

  function choose(value) {
    choice = value === 'cloud' ? 'cloud' : 'local';
    content.inert = false;consent.hidden = true;
    setMode(choice);render();
    if (choice === 'cloud') void refresh();
    input.focus({ preventScroll: true });
  }

  find('#chat-consent-cloud').addEventListener('click', () => choose('cloud'));
  find('#chat-consent-local').addEventListener('click', () => choose('local'));
  toggle.addEventListener('click', () => {
    menu.hidden = !menu.hidden;toggle.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) menu.querySelector('button').focus();
  });
  for (const button of menu.querySelectorAll('button')) button.addEventListener('click', () => { setMode(button.dataset.chatMode);send.focus(); });
  dialog.addEventListener('click', event => {
    if (!event.target.closest('.chat-send-group')) { menu.hidden = true;toggle.setAttribute('aria-expanded', 'false'); }
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();event.stopPropagation();setMode(mode);toggle.focus();
    }
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  nickname.addEventListener('input', () => nickname.setCustomValidity(''));
  find('#nickname-edit').addEventListener('click', () => { nickname.focus();nickname.select(); });
  send.addEventListener('click', () => { input.setCustomValidity('');nickname.setCustomValidity(''); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const originalText = input.value.trim();
    const originalName = nickname.value.trim() || nickname.placeholder;
    if (!originalText || originalText.length > 500 || originalName.length > 16) return;
    const checked = moderateMessage({ name: originalName, text: originalText });
    if (checked.error) {
      const field = checked.field === 'name' ? nickname : input;
      field.setCustomValidity(checked.error);field.reportValidity();return;
    }
    const { name, text } = checked;
    nickname.value = nickname.value.trim() ? name : '';
    storage.write(nicknameKey, nickname.value);
    const share = choice === 'cloud' && mode === 'cloud';
    if (!pending || pending.text !== text || pending.name !== name || pending.share !== share) pending = { id: crypto.randomUUID(), name, text, share };
    const message = { id: pending.id, name, text, time: Date.now() };
    busy = true;send.disabled = true;toggle.disabled = true;
    try {
      if (share) {
        const data = await api('POST', { id: message.id, name, text });
        if (!validMessage(data.message)) throw new Error('云端暂时无法连接');
        cloudMessages = [...cloudMessages.filter(value => value.id !== data.message.id), data.message].slice(-150);
        ownIds.add(data.message.id);
        storage.write(ownKey, [...ownIds]);rememberOwn([data.message]);render();
      } else {
        message.client = clientId;receiveLocal(message);channel?.postMessage(message);
      }
      pending = null;
      if (input.value.trim() === originalText) input.value = '';
      log.scrollTop = log.scrollHeight;
      if (active) input.focus();
    } catch (error) {
      input.setCustomValidity(error.message || '云端暂时无法连接');
      if (active) input.reportValidity();
    } finally { busy = false;send.disabled = false;toggle.disabled = false; }
  });
  window.addEventListener('storage', event => {
    if (event.key === chatKey) {
      const messages = storage.read(chatKey, []);
      if (Array.isArray(messages)) { localMessages = messages.filter(validMessage);render(); }
    }
    if (event.key === ownMessagesKey) {
      const messages = storage.read(ownMessagesKey, []);
      if (Array.isArray(messages)) { ownMessages = messages.filter(validMessage);for (const message of ownMessages) ownIds.add(message.id);render(); }
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(polling);else void refresh(); });
  window.addEventListener('pagehide', () => { active = false;clearTimeout(polling);loading = null;updateLoading(); });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    clearTimeout(polling);loading = null;cursor = null;pollDelay = pollInterval;
    choice = null;cloudMessages = [];active = dialog.open;
    content.inert = true;consent.hidden = false;setMode('local');render();
    if (active && dialog.contains(consent)) find('#chat-consent-cloud').focus({ preventScroll: true });
    else if (!dialog.contains(consent)) choose('local');
  });
  new MutationObserver(() => {
    if (choice === null && (!dialog.contains(consent) || consent.hidden)) choose('local');
  }).observe(dialog, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  setMode('local');render();

  return {
    open() {
      active = true;
      if (choice === null && !dialog.contains(consent)) choose('local');
      content.inert = choice === null;
      consent.hidden = choice !== null;
      render();log.scrollTop = log.scrollHeight;
      if (choice === null) find('#chat-consent-cloud').focus({ preventScroll: true });
      else void refresh();
      updateLoading();
    },
    close() { active = false;clearTimeout(polling);menu.hidden = true;toggle.setAttribute('aria-expanded', 'false');updateLoading(); }
  };
}
