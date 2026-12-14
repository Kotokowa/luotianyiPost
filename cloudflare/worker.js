import { moderateMessage } from '../src/moderation.js';

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
    const headers = { Vary: 'Origin' };
    if (origin && allowed.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
    if (origin && !allowed.includes(origin)) return json({ error: 'Origin not allowed' }, 403, headers);
    const url = new URL(request.url);
    if (url.pathname !== '/messages') return json({ error: 'Not found' }, 404, headers);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
    try {
      if (request.method === 'GET') {
        const after = url.searchParams.get('after');
        if (after !== null && (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after)))) return json({ error: 'Invalid cursor' }, 400, headers);
        const query = after === null
          ? env.DB.prepare('SELECT id, name, text, time FROM messages ORDER BY time DESC, id DESC LIMIT 150')
          : env.DB.prepare('SELECT id, name, text, time FROM messages WHERE time > ?1 ORDER BY time DESC, id DESC LIMIT 150').bind(Number(after));
        const { results } = await query.all();
        if (after !== null && !results.length) return new Response(null, { status: 204, headers: { ...headers, 'Cache-Control': 'no-store' } });
        const cursor = results[0]?.time ?? 0;
        return json({ messages: results.reverse(), cursor }, 200, headers);
      }
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { ...headers, Allow: 'GET, POST, OPTIONS' });
      if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Expected JSON' }, 415, headers);
      if (Number(request.headers.get('Content-Length')) > 8192) return json({ error: 'Message too large' }, 413, headers);
      const body = await request.text();
      if (body.length > 8192) return json({ error: 'Message too large' }, 413, headers);
      let data;
      try { data = JSON.parse(body); } catch { return json({ error: 'Invalid JSON' }, 400, headers); }
      if (!data || typeof data.id !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(data.id) || typeof data.name !== 'string' || typeof data.text !== 'string') return json({ error: 'Invalid message' }, 400, headers);
      const rawName = data.name.trim(), rawText = data.text.trim();
      if (!rawName || rawName.length > 16 || !rawText || rawText.length > 500) return json({ error: 'Invalid message' }, 400, headers);
      const checked = moderateMessage({ name: rawName, text: rawText });
      if (checked.error) return json({ error: checked.error, field: checked.field }, 400, headers);
      const { name, text } = checked;
      await env.DB.prepare(`
        INSERT INTO messages (id, name, text, time)
        VALUES (?1, ?2, ?3, MAX(?4, COALESCE((SELECT MAX(time) + 1 FROM messages), 0)))
        ON CONFLICT(id) DO NOTHING
      `).bind(data.id, name, text, Date.now()).run();
      const message = await env.DB.prepare('SELECT id, name, text, time FROM messages WHERE id = ?1').bind(data.id).first();
      return json({ message }, 200, headers);
    } catch { return json({ error: 'Cloud unavailable' }, 503, headers); }
  }
};
