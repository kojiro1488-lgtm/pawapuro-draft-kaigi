/* 大会データの保存と共有。Netlify Blobs に大会ごとに1件、スクショは別に保存する。 */
import { getStore } from '@netlify/blobs';
import { create, apply, Bad } from '../../taikai/core.js';

export const config = { path: '/api/taikai' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const rand = n => { const a = 'abcdefghjkmnpqrstuvwxyz23456789', o = []; while (o.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && o.length < n) o.push(a[b % 31]); return o.join(''); };
const hash = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const okId = s => /^[a-z0-9]{10}$/.test(s || '');
const pub = ({ kh, log, ...S }) => S;

export default async req => {
  const db = getStore({ name: 'taikai', consistency: 'strong' }), u = new URL(req.url);
  try {
    if (req.method === 'GET') {
      if (u.searchParams.has('ping')) return json({ ok: true });
      const id = u.searchParams.get('id'), shot = u.searchParams.get('shot'); if (!okId(id)) return json({ error: '大会が見つかりません。' }, 404);
      if (shot) {
        const b = /^[a-z0-9]{12}$/.test(shot) && await db.get(`shot/${id}/${shot}`, { type: 'arrayBuffer' });
        return b ? new Response(b, { headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=31536000, immutable' } }) : new Response('', { status: 404 });
      }
      const S = await db.get(`t/${id}`, { type: 'json' }); if (!S) return json({ error: '大会が見つかりません。' }, 404);
      return json(+u.searchParams.get('rev') === S.rev ? { same: true } : { state: pub(S) });
    }
    if (req.method !== 'POST') return json({ error: '使えない操作です。' }, 405);
    const raw = await req.text(); if (raw.length > 700000) return json({ error: 'データが大きすぎます。' }, 413);
    let q; try { q = JSON.parse(raw); } catch { return json({ error: '送信内容を読めませんでした。' }, 400); }
    if (q.a === 'create') {
      const id = rand(10), key = rand(20), S = create(q.spec); S.kh = await hash(key);
      await db.setJSON(`t/${id}`, S, { onlyIfNew: true }); return json({ id, key, state: pub(S) });
    }
    if (!okId(q.id)) return json({ error: '大会が見つかりません。' }, 404);
    if (q.a === 'shot') {
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(q.data || ''), b = m && Buffer.from(m[1], 'base64');
      if (!b || b[0] !== 0xff || b[1] !== 0xd8) return json({ error: '画像を読めませんでした。' }, 400);
      if (!await db.getMetadata(`t/${q.id}`)) return json({ error: '大会が見つかりません。' }, 404);
      const s = rand(12); await db.set(`shot/${q.id}/${s}`, new Blob([b])); return json({ shot: s });
    }
    if (q.a === 'op') {
      /* 同時に送られても結果が消えないよう、読んだ版のままのときだけ保存し、保存後に自分の操作が残っているかも確かめる */
      const mark = rand(8);
      for (let i = 0; i < 8; i++) {
        const c = await db.getWithMetadata(`t/${q.id}`, { type: 'json' }); if (!c) return json({ error: '大会が見つかりません。' }, 404);
        const S = apply(c.data, q.op, !!q.key && await hash(String(q.key)) === c.data.kh);
        S.log = [...(c.data.log || []), mark].slice(-40);
        const w = await db.setJSON(`t/${q.id}`, S, { onlyIfMatch: c.etag }); 
        if (w.modified) { await new Promise(r => setTimeout(r, 120)); const n = await db.get(`t/${q.id}`, { type: 'json' }); if (n?.log?.includes(mark)) return json({ state: pub(n) }); }
        await new Promise(r => setTimeout(r, 40 + Math.random() * 200 * (i + 1)));
      }
      return json({ error: '混み合っています。もう一度送ってください。' }, 409);
    }
    return json({ error: '不明な操作です。' }, 400);
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, 400);
    console.error(e); return json({ error: 'サーバーで問題が起きました。少し待ってからもう一度お試しください。' }, 500);
  }
};
