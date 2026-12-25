/* 投手記録のスクショ読み取り。
   1. 見出しの青いマス（名前の列と投球回の列）を探して、表の位置と大きさを決める。左側だけの切り抜きでもよい
   2. 決まった大きさに直してから、投球回はゲーム内数字の見本と、名前は字形の見本（名簿の文字だけ）と照合する
   3. 文字認識（Tesseract）が使えるときは、その結果も合わせて名前を選ぶ */
import { DIGITS, FRACS } from './digits.js';
import { GLYPHS } from './glyphs.js';
import { same } from './core.js';

const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
const LANG = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/jpn@1.0.0/4.0.0_best_int';

/* ---- 表を探す ---- */
const isHead = (r, g, b) => b > 165 && r < 135 && g > 85 && g < 180 && b - r > 80 && b - g > 42;
export function findTable({ data: d, width: w, height: h }) {
  const hits = [], blue = (x, y) => { const i = (y * w + x) * 4; return isHead(d[i], d[i + 1], d[i + 2]); };
  for (let y = 0; y < h; y++) {
    const R = []; let s = -1;
    for (let x = 0; x <= w; x++) { const on = x < w && blue(x, y); if (on && s < 0) s = x; if (!on && s >= 0) { if (x - s > 24) R.push([s, x]); s = -1; } }
    /* 名前の列と投球回の列は、幅の比が約1.63で、すき間が狭い */
    for (let i = 0; i + 1 < R.length; i++) { const [a, b] = [R[i], R[i + 1]], n = a[1] - a[0], p = b[1] - b[0], g = b[0] - a[1]; if (n > 50 && n / p > 1.45 && n / p < 1.8 && g < n * .09) hits.push([y, a[0], a[1], b[0], b[1]]); }
  }
  /* 同じ位置の行をまとめ、見出しの高さが合うものを採用する（球数と打者の列も似た比だが、文字があるので高さが合わない） */
  const seen = new Set();
  for (const q of hits) {
    if (seen.has(q)) continue; const n = q[2] - q[1];
    const G = hits.filter(o => Math.abs(o[2] - q[2]) < n * .03 && Math.abs(o[4] - q[4]) < n * .03 && Math.abs(o[0] - q[0]) < n * .7); G.forEach(o => seen.add(o)); if (G.length < 2) continue;
    const med = k => G.map(o => o[k]).sort((a, b) => a - b)[G.length >> 1], x1 = med(2), x3 = med(4), nw = x1 - med(1); let x0 = med(1);
    const solid = y => { let c = 0, m = 0; for (let x = x0 + nw * .1 | 0; x < x1 - nw * .1; x += 2) { m++; c += blue(x, y); } return c > m * .9; };
    let top = q[0], bot = top; while (top > 0 && solid(top - 1)) top--; while (bot < h - 1 && solid(bot + 1)) bot++;
    /* 角が丸いので、左端は見出しの真ん中の高さで測り直す */
    const my = (top + bot) >> 1; if (blue(x0 + 2 | 0, my)) while (x0 > 0 && blue(x0 - 1, my)) x0--;
    const u = (x3 - x0) / 376, H = (bot - top + 1) / u; if (H > 85 && H < 135) return { x0, top, bot: bot + 1, u };
  }
  return null;
}

/* ---- 表を決まった大きさに直す（名前の列の左端が0、見出しの下端が0） ---- */
export const NW = 228, IX = 236, IW = 140, PITCH = 64, ROW0 = 8, MAXR = 12;
export function table(src, T) {
  const c = document.createElement('canvas'), H = ROW0 + PITCH * MAXR; c.width = IX + IW; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(src, T.x0, T.bot, c.width * T.u, H * T.u, 0, 0, c.width, H);
  return { c, d: x.getImageData(0, 0, c.width, H).data, w: c.width, h: H, end: (src.height - T.bot) / T.u };
}
/* 範囲の濃さ(0〜1)。数字は赤の成分、名前は一番明るい成分で見ると、背景の色に左右されない */
function ink(B, x0, y0, w, h, kind) {
  const o = new Float32Array(w * h), V = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y0) * B.w + x + x0) * 4, r = B.d[i]; V[y * w + x] = kind === 'n' ? Math.max(r, B.d[i + 1], B.d[i + 2]) : r; }
  const S = [...V].sort((a, b) => a - b), hi = S[Math.floor(S.length * .75)], lo = Math.min(hi - 90, S[Math.floor(S.length * .02)]);
  for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(1, (hi - V[i]) / (hi - lo)));
  return { o, w, h, contrast: hi - S[Math.floor(S.length * .02)] };
}
const box = ({ o, w, h }, a, b, th = .5) => { let t = h, u = 0, l = b, r = a; for (let y = 0; y < h; y++) for (let x = a; x < b; x++) if (o[y * w + x] > th) { t = Math.min(t, y); u = Math.max(u, y + 1); l = Math.min(l, x); r = Math.max(r, x + 1); } return u > t ? { l, r, t, u, w: r - l, h: u - t } : null; };
function segs({ o, w, h }, a, b, th = .5) { const S = []; let s = -1; for (let x = a; x <= b; x++) { let c = 0; if (x < b) for (let y = 0; y < h; y++) c += o[y * w + x] > th; if (c && s < 0) s = x; if (!c && s >= 0) { S.push([s, x]); s = -1; } } return S; }
/* 範囲を gw×gh のマスに平均して縮める */
export function grid({ o, w, h }, l, t, bw, bh, gw, gh) {
  const g = new Float32Array(gw * gh), K = 3;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { let s = 0; for (let v = 0; v < K; v++) for (let q = 0; q < K; q++) { const x = Math.floor(l + bw * (i + (q + .5) / K) / gw), y = Math.floor(t + bh * (j + (v + .5) / K) / gh); if (x >= 0 && x < w && y >= 0 && y < h) s += o[y * w + x]; } g[j * gw + i] = s / K / K; }
  return g;
}
export function ncc(a, b) { const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n; let s = 0, p = 0, q = 0; for (let i = 0; i < n; i++) { const u = a[i] - ma, v = b[i] - mb; s += u * v; p += u * u; q += v * v; } return s / (Math.sqrt(p * q) || 1); }

/* ---- 投球回 ---- */
export const DW = 12, DH = 18, FW = 10, FH = 14, CUT = 86;
export const ipInk = (B, r) => ink(B, IX + 2, ROW0 + PITCH * r + 3, IW - 6, 56, 'd');
export const digitAt = (I, a, b) => { const q = box(I, a, b); return q && { ...q, g: grid(I, q.l, q.t, q.w, q.h, DW, DH) }; };
/* 端数は「1/3・2/3・0/3」の左上にある小さい数字だけを見る */
export const fracAt = (I, dx = 0, dy = 0) => grid(I, 82 + dx, 3 + dy, 15, 26, FW, FH);
function best(set, f) { let k = null, s = -1, s2 = -1; for (const [n, ...T] of set) { const v = Math.max(...T.map(f)); if (v > s) { s2 = s; s = v; k = n; } else if (v > s2) s2 = v; } return { k, s, gap: s - s2 }; }
export function readIP(B, r) {
  const I = ipInk(B, r); if (I.contrast < 70) return null;
  let n = '', ok = true;
  for (const [a, b] of segs(I, 0, CUT - 3)) {
    const q = digitAt(I, a, b); if (!q || q.h < 34 || q.w < 7) continue;
    const m = best(DIGITS, t => ncc(q.g, t.g) - Math.abs(Math.log(q.w / q.h / t.r)) * .5); n += m.k; ok &&= m.s > .7 && m.gap > .05;
  }
  if (!n) return null;
  let f = 0; const F = box(I, CUT - 3, 118, .4);
  if (F && F.h > 24 && F.w > 14) { const V = []; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) V.push(fracAt(I, x, y)); const m = best(FRACS, t => Math.max(...V.map(v => ncc(v, t.g)))); f = +m.k; ok &&= m.s > .7 && m.gap > .05; }
  return { outs: +n * 3 + f, ok };
}

/* ---- 名前 ---- */
export const Q = 20;
export const nameInk = (B, r) => ink(B, 12, ROW0 + PITCH * r + 9, NW - 24, 49, 'n');
const soft = g => { const r = new Float32Array(Q * Q); for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { let s = 0, n = 0; for (let v = -1; v < 2; v++) for (let q = -1; q < 2; q++) { const x = i + q, y = j + v, e = (v ? 1 : 2) * (q ? 1 : 2); n += e; if (x >= 0 && x < Q && y >= 0 && y < Q) s += e * g[y * Q + x]; } r[j * Q + i] = s / n; } return r; };
/* 1文字を正方形に収めた形。stretch は横に詰まった長い名前用に、縦横それぞれいっぱいに広げる */
export function shape(I, a, b, stretch) { const q = box(I, a, b, .45); if (!q) return null; if (stretch) return soft(grid(I, q.l, q.t, q.w, q.h, Q, Q)); const L = Math.max(q.w, q.h), one = { ...I, o: I.o.map((v, i) => { const x = i % I.w; return x >= a && x < b ? v : 0; }) }; return soft(grid(one, q.l - (L - q.w) / 2, q.t - (L - q.h) / 2, L, L, Q, Q)); }
const TP = new Map(), glyph = (ch, stretch) => {
  const k = ch + (stretch ? 1 : 0); if (TP.has(k)) return TP.get(k); const s = GLYPHS[ch]; if (!s) { TP.set(k, null); return null; }
  let I = { o: Float32Array.from(s, c => parseInt(c, 16) / 15), w: Q, h: Q }, g; if (stretch) { const q = box(I, 0, Q, .35); g = q ? soft(grid(I, q.l, q.t, q.w, q.h, Q, Q)) : null; } else g = soft(I.o); TP.set(k, g); return g;
};
/* 等間隔に並ぶn文字の境目を、近くのいちばん薄い列に合わせる */
export function cuts(I, n) {
  const q = box(I, 0, I.w, .45); if (!q) return null; const p = q.w / n, col = x => { let s = 0; for (let y = 0; y < I.h; y++) s += I.o[y * I.w + x]; return s; }, C = [q.l];
  for (let i = 1; i < n; i++) { const c = q.l + p * i, R = p * .28; let b = c | 0, v = 1e9; for (let x = Math.ceil(c - R); x <= c + R; x++) { const z = col(x) + Math.abs(x - c) / R * .6; if (z < v) { v = z; b = x; } } C.push(b); }
  C.push(q.r); return C.slice(1).map((e, i) => [C[i], e]);
}
const KANA = { 二: 'ニ', 力: 'カ', 口: 'ロ', 夕: 'タ', 工: 'エ', 八: 'ハ', 卜: 'ト', 一: 'ー' };
const norm = s => [...same(s)].map(c => KANA[c] || c).join('');
function dist(a, b) { a = [...a]; b = [...b]; let p = b.map((_, i) => i + 1); p.unshift(0); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } return p[b.length]; }
export function pick(I, raw, list, prefer = []) {
  const C = {}, r = norm(raw), P = new Set(prefer), W = box(I, 0, I.w, .45), R = []; if (!W) return { name: '', sure: false };
  for (const n of new Set([...prefer, ...list])) {
    const cs = [...n.replace(/\s/g, '')], k = cs.length, st = k > 4; C[k] ??= (cuts(I, k) || []).map(([a, b]) => shape(I, a, b, st));
    if (C[k].length !== k || C[k].some(g => !g)) continue;
    let s = 0, m = 0; cs.forEach((c, i) => { const t = glyph(c, st); if (t) { s += ncc(C[k][i], t); m++; } }); if (m < k * .6) continue; s /= m;
    /* 文字数のわりに幅が合わない候補は下げる（1文字の名前が横長に見える、など） */
    const asp = W.w / W.h, pen = k === 1 ? Math.max(0, asp - 1.4) * .5 : k >= 2 ? Math.max(0, 1.5 - asp) * .5 : 0, v = r ? 1 - dist(r, norm(n)) / Math.max(r.length, [...norm(n)].length) : 0;
    R.push({ n, s, v, t: s - pen + v * (k > 4 ? .6 : .2) + (P.has(n) ? .03 : 0) });
  }
  R.sort((a, b) => b.t - a.t); const x = R[0], y = R.find(q => q.n !== x.n && same(q.n) !== same(x.n)); if (!x) return { name: raw, sure: false };
  /* 似た名前がないときは、間違った名前を入れずに空けておく */
  if (x.s < .7 && x.v < .7 && /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}々ー]{2,4}$/u.test(raw)) return { name: raw, sure: false, top: R.slice(0, 4) }; // 名簿にいない投手
  if (x.s < .5) return { name: x.v > .5 ? x.n : '', sure: false, top: R.slice(0, 4) };
  return { name: x.n, sure: x.s > .72 && x.t - (y ? y.t : 0) > .05, top: R.slice(0, 4) };
}

/* ---- 文字認識 ---- */
let worker;
export function warm() {
  return worker ||= (async () => {
    /* 文字認識のデータに届かない環境では、待たずに字の形だけの照合へ切り替える */
    if (!(await fetch(LANG + '/jpn.traineddata.gz', { method: 'HEAD' })).ok) throw new Error('文字認識のデータを読み込めませんでした');
    if (!window.Tesseract) await new Promise((ok, ng) => { const s = document.createElement('script'); s.src = TESS; s.onload = ok; s.onerror = () => ng(new Error('文字認識を読み込めませんでした')); document.head.append(s); });
    const w = await window.Tesseract.createWorker('jpn', 1, { langPath: LANG }); await w.setParameters({ tessedit_pageseg_mode: '7' }); return w;
  })();
}
const limit = (p, ms) => Promise.race([p, new Promise((_, ng) => setTimeout(() => ng(new Error('文字認識が時間内に終わりませんでした')), ms))]);
async function text(cv) { const w = await limit(warm(), 25000); return (await limit(w.recognize(cv), 10000)).data.text.replace(/\s/g, '').replace(/^[_|｜.。、,'"]+|[_|｜.。、,'"]+$/g, ''); }
/* 名前を白地に黒文字にして、字間を詰めた画像 */
function nameCanvas(I) {
  const S = []; for (const s of segs(I, 0, I.w, .45)) { const l = S[S.length - 1]; if (l && s[0] - l[1] < 7) l[1] = s[1]; else S.push([...s]); } if (!S.length) return null;
  const gap = 8, W = S.reduce((a, s) => a + s[1] - s[0] + gap, gap), c = document.createElement('canvas'); c.width = W; c.height = I.h; const x = c.getContext('2d'), D = x.createImageData(W, I.h); D.data.fill(255); let at = gap;
  for (const [a, b] of S) { for (let i = a; i < b; i++, at++) for (let j = 0; j < I.h; j++) { const k = (j * W + at) * 4; D.data[k] = D.data[k + 1] = D.data[k + 2] = 255 * (1 - I.o[j * I.w + i]); } at += gap; }
  x.putImageData(D, 0, 0); const o = document.createElement('canvas'), z = 1.15; o.width = W * z + 48; o.height = I.h * z + 48; const y = o.getContext('2d'); y.fillStyle = '#fff'; y.fillRect(0, 0, o.width, o.height); y.drawImage(c, 24, 24, W * z, I.h * z); return o;
}

/* ---- 画像の出し入れ ---- */
export async function toImage(blob) { const u = URL.createObjectURL(blob); try { const i = new Image(); i.src = u; await i.decode(); return i; } finally { setTimeout(() => URL.revokeObjectURL(u), 5000); } }
export function shrink(im, max, q = .8) { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); }
export function locate(im) {
  /* そのままの大きさで探し、見つからなければ拡大・縮小して探す */
  for (const k of [im.width > 2600 ? 2400 / im.width : 1, 2, 3, .6]) {
    if (im.width * k > 4000 || im.width * k < 120) continue; const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); const T = findTable(x.getImageData(0, 0, c.width, c.height)); if (T) return { c, T };
  }
  return null;
}
/* 戻り値: {rows:[{n,o,sure,img}], side:'先攻'|'後攻'|''} img は名前と投球回の部分の切り抜き */
export async function read(im, list, prefer) {
  const L = locate(im); if (!L) throw new Error('投手記録の表が見つかりませんでした。名前と投球回の見出し（青い部分）が写ったスクショか確認してください。');
  const { c, T } = L, B = table(c, T), rows = [];
  for (let r = 0; r < MAXR && ROW0 + PITCH * (r + .8) < B.end; r++) {
    const ip = readIP(B, r), I = nameInk(B, r), has = I.contrast > 120 && segs(I, 0, I.w, .5).length > 0; if (!ip && !has) break;
    const t = document.createElement('canvas'); t.width = B.w; t.height = PITCH; t.getContext('2d').drawImage(B.c, 0, -(ROW0 + PITCH * r));
    rows.push({ n: '', o: ip?.outs ?? 0, sure: !!ip?.ok && has, I: has ? I : null, img: t.toDataURL('image/jpeg', .8) });
  }
  if (!rows.length) throw new Error('投手の行を読み取れませんでした。手打ちで入力してください。');
  let ocr = true, side = '';
  for (const r of rows) {
    if (!r.I) continue; let t = ''; if (ocr) try { t = await text(nameCanvas(r.I)); } catch (e) { console.warn(e); ocr = false; }
    const f = pick(r.I, t, list, prefer); r.n = f.name; r.sure &&= f.sure; r.top = f.top; r.raw = t;
  }
  side = readSide(c, T);
  return { rows: rows.map(({ I, ...r }) => r), side };
}
/* 見出し「投手記録／先攻チーム」の「先」「後」。切り抜きで写っていなければ空のまま */
export function sideInk(c, T) {
  const x = T.x0 + 102 * T.u, y = T.top - 176 * T.u; if (y < 0 || x < 0) return null; const t = document.createElement('canvas'); t.width = 46; t.height = 46; const g = t.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(c, x, y, 46 * T.u, 46 * T.u, 0, 0, 46, 46); return ink({ d: g.getImageData(0, 0, 46, 46).data, w: 46, h: 46 }, 0, 0, 46, 46, 'd');
}
function readSide(c, T) { const I = sideInk(c, T); if (!I || I.contrast < 60) return ''; const s = shape(I, 0, 46); if (!s) return ''; const a = ncc(s, glyph('先')), b = ncc(s, glyph('後')); return Math.max(a, b) < .45 || Math.abs(a - b) < .1 ? '' : a > b ? '先攻' : '後攻'; }
