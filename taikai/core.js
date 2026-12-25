/* 大会のルールと計算。画面（ブラウザ）とサーバー（Netlify Functions）の両方で同じものを使う。 */

export const FORMATS = { ko: 'トーナメント', league: 'リーグ戦', group: '予選リーグ → 決勝トーナメント' };
export const RULE = { sp: 1, outs: 3, rp: 1 }; // 先発は次の1試合禁止／救援は3アウト(1回)以下ならOK、超えたら次の1試合禁止
export class Bad extends Error {}
const bad = m => { throw new Bad(m); };

/* ---- 入力の整形 ---- */
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const int = (v, a, b, d) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && v !== '' && v !== null ? Math.min(b, Math.max(a, n)) : d; };
const rule = r => ({ sp: int(r?.sp, 0, 3, 1), outs: int(r?.outs, 0, 27, 3), rp: int(r?.rp, 0, 3, 1) });

/* 名前の字体のゆれ（髙橋/高橋、澤田/沢田など）を同じとみなす */
const VAR = { 髙: '高', 﨑: '崎', 嵜: '崎', 廣: '広', 澤: '沢', 濱: '浜', 濵: '浜', 斎: '斉', 齋: '斉', 齊: '斉', 邉: '辺', 邊: '辺', 國: '国', 嶋: '島', 櫻: '桜', 眞: '真', 德: '徳', 龍: '竜', 惠: '恵', 榮: '栄', 藏: '蔵' };
export const same = s => [...String(s).replace(/\s/g, '').normalize('NFKC')].map(c => VAR[c] || c).join('');
export const ipText = o => { const i = Math.floor(o / 3), f = o % 3; return f ? `${i}回${f}/3` : `${i}回`; };

/* ---- 組み合わせ ---- */
function roundRobin(ids) {
  const a = [...ids]; if (a.length % 2) a.push(null);
  const n = a.length, out = [];
  for (let r = 0; r < n - 1; r++) {
    const R = [];
    for (let i = 0; i < n / 2; i++) { const x = a[i], y = a[n - 1 - i]; if (x !== null && y !== null) R.push((r + i) % 2 ? [y, x] : [x, y]); }
    out.push(R); a.splice(1, 0, a.pop());
  }
  return out;
}
function seedOrder(size) { let o = [1]; while (o.length < size) { const s = o.length * 2 + 1; o = o.flatMap(v => [v, s - v]); } return o; }
export const koName = (left, r) => left === 1 ? '決勝' : left === 2 ? '準決勝' : left === 4 ? '準々決勝' : `${r + 1}回戦`;

function bracket(seeds, third) {
  let size = 2; while (size < seeds.length) size *= 2;
  let slots = seedOrder(size).map(s => seeds[s - 1] || null); const out = [];
  for (let r = 0; slots.length > 1; r++) {
    const next = [], left = slots.length / 2;
    for (let i = 0; i < left; i++) {
      const a = slots[i * 2], b = slots[i * 2 + 1];
      if (a && b) { const id = `k${r + 1}-${i + 1}`; out.push({ id, s: 'k', r, p: i, name: koName(left, r) + (left > 1 ? ` 第${i + 1}試合` : ''), a, b }); next.push({ w: id }); }
      else next.push(a || b);
    }
    if (left === 1 && third) { const [x, y] = slots; if (x.w && y.w) out.splice(-1, 0, { id: 'k3', s: 'k', r, p: 1, third: true, name: '3位決定戦', a: { l: x.w }, b: { l: y.w } }); }
    slots = next;
  }
  return { size, matches: out };
}
/* 予選の同じ組どうしが、なるべく後のラウンドまで当たらない並びにする */
function crossSeeds(G, A) {
  const S = []; for (let r = 0; r < A; r++) for (let g = 0; g < G; g++) S.push({ q: [g, r] });
  let size = 2; while (size < S.length) size *= 2;
  const pos = []; seedOrder(size).forEach((s, i) => pos[s - 1] = i);
  const cost = () => { let c = 0; for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) if (S[i].q[0] === S[j].q[0]) { let m = 0, x = pos[i], y = pos[j]; while (x !== y) { x >>= 1; y >>= 1; m++; } c += 100 / 8 ** m; } return c; };
  let c = cost();
  for (let go = true; go;) {
    go = false;
    for (let r = 1; r < A; r++) for (let i = r * G; i < r * G + G; i++) for (let j = i + 1; j < r * G + G; j++) { [S[i], S[j]] = [S[j], S[i]]; const d = cost(); if (d < c - 1e-12) { c = d; go = true; } else [S[i], S[j]] = [S[j], S[i]]; }
  }
  return S;
}

export function create(spec, rnd = Math.random) {
  const format = FORMATS[spec?.format] ? spec.format : bad('大会形式を選んでください。');
  let teams = (Array.isArray(spec.teams) ? spec.teams : []).map(t => ({ n: str(t?.n, 24), t: str(t?.t, 24) })).filter(t => t.n);
  if (teams.length < 2) bad('参加者を2人以上入力してください。');
  if (teams.length > 32) bad('参加者は32人までです。');
  if (new Set(teams.map(t => t.n)).size < teams.length) bad('同じ名前の参加者がいます。区別できる名前にしてください。');
  if (spec.shuffle) for (let i = teams.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [teams[i], teams[j]] = [teams[j], teams[i]]; }
  const N = teams.length, o = spec.opts || {}, opts = { third: !!o.third, double: !!o.double, reset: !!o.reset, rule: rule(o.rule) };
  let groups = [], matches = [], size = 0;
  if (format === 'ko') ({ size, matches } = bracket(teams.map((_, t) => ({ t })), opts.third));
  else {
    const G = format === 'league' ? 1 : int(o.groups, 2, 8, 2), A = int(o.adv, 1, 4, 1);
    if (N < G * 2) bad(`${G}組に分けるには${G * 2}人以上必要です。`);
    if (format === 'group' && Math.floor(N / G) < A) bad('決勝トーナメントに進む人数が、1組の人数より多くなっています。');
    if (format === 'league' && N > 16) bad('リーグ戦は16人までです。');
    groups = Array.from({ length: G }, () => []); teams.forEach((_, i) => groups[i % G].push(i));
    if (format === 'group') { opts.groups = G; opts.adv = A; }
    const rounds = groups.map(g => { const r = roundRobin(g); return opts.double ? [...r, ...r.map(R => R.map(([a, b]) => [b, a]))] : r; });
    for (let r = 0; r < Math.max(...rounds.map(x => x.length)); r++) rounds.forEach((R, g) => (R[r] || []).forEach(([a, b], i) => matches.push({ id: `g${g}-${r + 1}-${i + 1}`, s: 'g', g, r, name: (G > 1 ? 'ABCDEFGH'[g] + '組 ' : '') + `第${r + 1}節`, a: { t: a }, b: { t: b } })));
    if (format === 'group') { const k = bracket(crossSeeds(G, A), opts.third); size = k.size; matches.push(...k.matches); }
  }
  return { v: 1, rev: 1, seq: 0, title: str(spec.title, 40) || '大会', format, opts, teams, groups, size, matches, res: {}, tie: {}, at: Date.now() };
}

/* ---- 順位 ---- */
export function standings(S, g) {
  const ids = S.groups[g], row = {}, M = S.matches.filter(m => m.s === 'g' && m.g === g);
  ids.forEach(i => row[i] = { i, n: 0, w: 0, l: 0, d: 0, pt: 0, f: 0, a: 0, df: 0 });
  const add = (R, m) => {
    const x = S.res[m.id]; if (!x) return; const A = R[m.a.t], B = R[m.b.t]; if (!A || !B) return;
    A.n++; B.n++; A.f += x.sa; A.a += x.sb; B.f += x.sb; B.a += x.sa;
    if (x.win === 'd') { A.d++; B.d++; A.pt++; B.pt++; } else { const [W, L] = x.win === 'a' ? [A, B] : [B, A]; W.w++; L.l++; W.pt += 3; }
  };
  M.forEach(m => add(row, m)); ids.forEach(i => row[i].df = row[i].f - row[i].a);
  const done = M.every(m => S.res[m.id]), by = (L, f) => { const o = new Map(); [...L].sort((x, y) => f(y) - f(x)).forEach(r => { const k = f(r); o.has(k) ? o.get(k).push(r) : o.set(k, [r]); }); return [...o.values()]; };
  /* 勝ち点 → 直接対決の勝ち点 → 得失点差 → 総得点 → 主催者が決めた順 */
  const out = [], man = S.tie[g] || []; let open = false;
  for (const P of by(Object.values(row), r => r.pt)) {
    const h = {}; P.forEach(r => h[r.i] = { n: 0, w: 0, l: 0, d: 0, pt: 0, f: 0, a: 0 }); M.forEach(m => add(h, m));
    for (const H of by(P, r => h[r.i].pt)) for (const D of by(H, r => r.df)) for (const F of by(D, r => r.f)) {
      const at = out.length + 1, tied = F.length > 1, set = tied && F.every(r => man.includes(r.i));
      if (set) F.sort((x, y) => man.indexOf(x.i) - man.indexOf(y.i));
      if (tied && !set && at <= (S.opts.adv || 1)) open = true;
      F.forEach((r, k) => out.push({ ...r, rank: set ? at + k : at, tied: tied && !set, group: F.map(q => q.i) }));
    }
  }
  return { rows: out, done, open: done && open };
}

/* ---- 今の状態をまとめる ---- */
export function view(S) {
  const st = S.groups.map((_, g) => standings(S, g)), by = {}, L = 'ABCDEFGH';
  const slot = s => {
    if ('t' in s) return { t: s.t };
    if (s.q) { const x = st[s.q[0]]; return x.done && !x.open ? { t: x.rows[s.q[1]].i } : { lab: `${L[s.q[0]]}組${s.q[1] + 1}位` }; }
    const m = by[s.w || s.l], r = S.res[m.id];
    if (!r || m.A.t === undefined || m.B.t === undefined) return { lab: `${m.name}の${s.w ? '勝者' : '敗者'}` };
    return { t: (r.win === 'a') === !!s.w ? m.A.t : m.B.t };
  };
  const ms = S.matches.map((m, i) => { const v = { ...m, i, A: slot(m.a), B: slot(m.b), res: S.res[m.id] || null }; by[m.id] = v; v.ready = v.A.t !== undefined && v.B.t !== undefined; return v; });
  let champ = null;
  if (S.format === 'league') { if (st[0].done && !st[0].open) champ = st[0].rows[0].i; }
  else { const f = ms.find(m => m.s === 'k' && !m.third && m.id === finalId(S)); if (f?.res && f.ready) champ = f.res.win === 'a' ? f.A.t : f.B.t; }
  const next = S.teams.map((_, t) => ms.find(m => !m.res && (m.A.t === t || m.B.t === t)) || null);
  return { st, ms, by, champ, next, left: ms.filter(m => !m.res).length };
}
const finalId = S => S.matches.filter(m => m.s === 'k' && !m.third).at(-1)?.id;

/* ---- 登板禁止 ---- */
export function banLen(S, p) { const R = S.opts.rule; return p.s ? R.sp : p.o > R.outs ? R.rp : 0; }
/* その試合に出るとき使えない投手。直近に終わった試合（不戦勝・不戦敗は数えない）から判定する */
export function bans(S, V, team, m) {
  const cap = m?.res ? m.res.seq : Infinity;
  const H = V.ms.filter(x => x.res && !x.res.ff && x.res.seq < cap && (x.A.t === team || x.B.t === team) && !(S.opts.reset && m?.s === 'k' && x.s !== 'k')).sort((a, b) => b.res.seq - a.res.seq);
  const out = [], ok = [], seen = new Set(), depth = Math.max(S.opts.rule.sp, S.opts.rule.rp, 1); let missing = null;
  H.slice(0, depth).forEach((x, k) => {
    const side = x.A.t === team ? 'a' : 'b', P = x.res.pit[side]; if (!P.length && k === 0) missing = x;
    for (const p of P) { const key = same(p.n), n = banLen(S, p); if (seen.has(key)) continue; if (n > k) { seen.add(key); out.push({ ...p, from: x.id, left: n - k }); } else if (k === 0) ok.push(p); }
  });
  return { ban: out, ok: ok.filter(p => !seen.has(same(p.n))), missing, last: H[0] || null };
}
export function broken(S, V, m) {
  if (!m.res) return [];
  return ['a', 'b'].flatMap(k => { const t = m[k.toUpperCase()].t, B = bans(S, V, t, m).ban.map(p => same(p.n)); return m.res.pit[k].filter(p => B.includes(same(p.n))).map(p => ({ t, n: p.n })); });
}

/* ---- 操作 ---- */
const locked = (S, m) => m.s === 'g' ? S.matches.some(x => x.s === 'k' && S.res[x.id]) : S.matches.some(x => S.res[x.id] && [x.a, x.b].some(s => s.w === m.id || s.l === m.id));
const pitchers = L => (Array.isArray(L) ? L : []).slice(0, 15).map(p => ({ n: str(p?.n, 20), o: int(p?.o, 0, 81, 0) })).filter(p => p.n).map((p, i) => ({ ...p, s: i === 0 }));

export function apply(S0, op, admin) {
  const S = structuredClone(S0), need = () => admin || bad('この操作は主催者だけができます。');
  if (op?.type === 'report') {
    const m = view(S).by[op.m] || bad('試合が見つかりません。'), r = op.r || {}, old = S.res[m.id];
    if (!m.ready) bad('まだ対戦相手が決まっていません。');
    if (old && op.prev !== old.rv) bad('ほかの人が先に結果を入力しました。最新の内容を確認してください。');
    const ff = !!r.ff, sa = ff ? 0 : int(r.sa, 0, 99, null), sb = ff ? 0 : int(r.sb, 0, 99, null);
    if (sa === null || sb === null) bad('両チームの得点を入力してください。');
    const win = !ff && sa !== sb ? (sa > sb ? 'a' : 'b') : ['a', 'b'].includes(r.win) ? r.win : m.s === 'g' && !ff ? 'd' : bad('勝ったチームを選んでください。');
    if (old && (old.win !== win || (m.s === 'g' && (old.sa !== sa || old.sb !== sb))) && locked(S, m)) bad('この結果をもとにした次の試合がもう終わっています。勝敗を変えるには、先に次の試合の結果を取り消してください。');
    const shot = v => /^[a-z0-9]{6,40}$/.test(v || '') ? v : '';
    S.res[m.id] = { first: r.first === 'b' ? 'b' : 'a', sa, sb, win, ff, pit: ff ? { a: [], b: [] } : { a: pitchers(r.pit?.a), b: pitchers(r.pit?.b) }, shot: ff ? { a: '', b: '' } : { a: shot(r.shot?.a), b: shot(r.shot?.b) }, by: str(r.by, 24), at: Date.now(), seq: old ? old.seq : ++S.seq, rv: (old?.rv || 0) + 1 };
  } else if (op?.type === 'clear') {
    need(); const m = S.matches.find(x => x.id === op.m); if (!m || !S.res[m.id]) bad('取り消す結果がありません。');
    if (locked(S, m)) bad('次の試合の結果が入っています。先にそちらを取り消してください。'); delete S.res[m.id];
  } else if (op?.type === 'tie') {
    need(); const g = int(op.g, 0, 7, 0), ids = S.groups[g] || bad('組が見つかりません。'); if (S.matches.some(x => x.s === 'k' && S.res[x.id])) bad('決勝トーナメントが始まっているので、順位は変えられません。');
    const L = (Array.isArray(op.order) ? op.order : []).filter((v, i, a) => ids.includes(v) && a.indexOf(v) === i); S.tie[g] = [...(S.tie[g] || []).filter(v => !L.includes(v)), ...L];
  } else if (op?.type === 'edit') {
    need(); if ('title' in op) S.title = str(op.title, 40) || S.title; if (op.rule) S.opts.rule = rule(op.rule); if ('reset' in op) S.opts.reset = !!op.reset;
    if (Array.isArray(op.teams)) { const T = S.teams.map((t, i) => ({ n: str(op.teams[i]?.n, 24) || t.n, t: str(op.teams[i]?.t, 24) })); if (new Set(T.map(t => t.n)).size < T.length) bad('同じ名前の参加者がいます。'); S.teams = T; }
  } else bad('不明な操作です。');
  S.rev++; return S;
}
