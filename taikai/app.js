import { FORMATS, RULE, create, apply, view, bans, broken, banLen, ipText, same } from './core.js';
import { PITCHERS, OB } from './pitchers.js';
import { read, warm, toImage, shrink } from './ocr.js';

const $ = id => document.getElementById(id), app = $('app'), dlg = $('dlg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem('taikai:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('taikai:' + k, JSON.stringify(v)); return true; } catch { return false; } }, del(k) { try { localStorage.removeItem('taikai:' + k); } catch { } } };
const toast = t => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 3200); };
$('names').innerHTML = [...PITCHERS, ...OB].map(n => `<option value="${esc(n)}">`).join('');

/* ================= 保存先：サーバーがあれば共有、なければこの端末だけ ================= */
const API = '/api/taikai', mem = {};
async function call(path, body) {
  let r; try { r = await fetch(API + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); } catch { throw new Error('通信できませんでした。電波の状態を確認して、もう一度お試しください。'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || '通信に失敗しました。'), { status: r.status }); return j;
}
const rid = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const remote = {
  shared: true,
  create: spec => call('', { a: 'create', spec }),
  load: (id, rev) => call(`?id=${encodeURIComponent(id)}&rev=${rev || 0}`),
  op: (id, key, op) => call('', { a: 'op', id, key, op }),
  shot: async (id, data) => (await call('', { a: 'shot', id, data })).shot,
  shotUrl: (id, s) => `${API}?id=${encodeURIComponent(id)}&shot=${encodeURIComponent(s)}`,
};
const local = {
  shared: false,
  async create(spec) { const id = rid(10), state = create(spec); mem[id] = state; ls.set('t:' + id, state); return { id, key: 'local', state }; },
  async load(id, rev) { const s = ls.get('t:' + id, mem[id]); if (!s) throw Object.assign(new Error('大会が見つかりません。'), { status: 404 }); return s.rev === rev ? { same: true } : { state: s }; },
  async op(id, key, op) { const s = apply(ls.get('t:' + id, mem[id]), op, true); mem[id] = s; ls.set('t:' + id, s); return { state: s }; },
  async shot(id, data) { const k = rid(12); mem['s:' + k] = data; ls.set(`s:${id}:${k}`, data); return k; },
  shotUrl: (id, s) => { const d = mem['s:' + s] || ls.get(`s:${id}:${s}`, ''); return /^data:image\/jpeg;base64,/.test(d) ? d : ''; },
};
let db = local;

/* ================= 画面の状態 ================= */
let cur = null; // {id,key,S,V}
let tab = 'm', timer = 0;
const known = () => ls.get('list', []);
const remember = (id, key, title) => { const L = known(), o = L.find(x => x.id === id); ls.set('list', [{ id, key: key || o?.key || '', title, at: Date.now() }, ...L.filter(x => x.id !== id)].slice(0, 30)); };
const admin = () => !!cur?.key;
const nm = t => cur.S.teams[t].n, full = t => { const x = cur.S.teams[t]; return x.t ? `${x.n}（${x.t}）` : x.n; };
const me = () => { const v = ls.get('me:' + cur.id, -1); return v >= 0 && v < cur.S.teams.length ? v : -1; };
const link = key => `${location.origin}${location.pathname}?t=${cur.id}${key ? '#k=' + cur.key : ''}`;
async function copy(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast('コピーできませんでした。文字を選んでコピーしてください。'); } }

function setState(S) { cur.S = S; cur.V = view(S); remember(cur.id, cur.key, S.title); }
async function open(id, key) {
  try { const r = await db.load(id); cur = { id, key: key || known().find(x => x.id === id)?.key || '' }; setState(r.state); tab = 'm'; if (db.shared) history.replaceState(null, '', `?t=${id}`); draw(); poll(); }
  catch (e) { cur = null; home(e.message); }
}
/* ほかの人の入力を取り込む。終わった大会や、見ていないときは確認しない */
function poll() { clearTimeout(timer); if (cur && db.shared) timer = setTimeout(sync, cur.V.left ? 8000 : 60000); }
async function sync() {
  clearTimeout(timer); if (!cur || !db.shared) return; if (document.hidden) return;
  const id = cur.id; try { const r = await db.load(id, cur.S.rev); if (cur?.id === id && r.state && r.state.rev > cur.S.rev) { setState(r.state); draw(); if (form) staleCheck(); } $('note').hidden = true; } catch (e) { note(e.message); } poll();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
const note = t => { $('note').textContent = t; $('note').hidden = false; };
async function doOp(op, msg) { const r = await db.op(cur.id, cur.key, op); setState(r.state); draw(); if (msg) toast(msg); poll(); }

/* ================= 作成画面 ================= */
const ART = {
  ko: '<path d="M6 8h34v14h30M6 36h34V22M6 48h0M154 8h-34v14H90M154 36h-34V22M70 22h20M80 22v22"/>',
  league: '<path d="M30 6h100v44H30zM30 17h100M30 28h100M30 39h100M55 6v44M80 6v44M105 6v44M30 6l100 44"/>',
  group: '<path d="M6 4h44v20H6zM6 14h44M28 4v20M6 32h44v20H6zM6 42h44M28 32v20M50 14h30v28H50M80 28h22M106 14h46v28h-46z"/>',
};
let mk = Object.assign({ title: '', format: 'group', names: Array(8).fill(''), shuffle: true, groups: 2, adv: 1, third: false, double: false, reset: false, rule: { ...RULE } }, ls.get('draft', {}));
{ /* ドラフト会議などから参加者を渡す入口: ?names=A,B,C&title=大会名 */
  const q = new URLSearchParams(location.search), n = (q.get('names') || '').split(/[,\n、]/).map(s => s.trim()).filter(Boolean).slice(0, 32);
  if (n.length) mk.names = n; if (q.get('title')) mk.title = q.get('title').slice(0, 40);
}
const sel = (id, v, L) => `<select id="${id}">${L.map(([k, t]) => `<option value="${k}"${String(k) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
const chk = (id, v, t) => `<label class="chk"><input type="checkbox" id="${id}"${v ? ' checked' : ''}>${t}</label>`;
const ruleForm = r => `<div class="opt two"><label><span class="lb">先発投手</span>${sel('rsp', r.sp, [[1, '次の試合は登板禁止'], [2, '次の2試合は登板禁止'], [3, '次の3試合は登板禁止'], [0, '制限なし']])}</label>
<label><span class="lb">救援投手が続けて投げられる回数</span>${sel('ro', r.outs, [[0, '登板したら不可'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(o => [o, ipText(o) + '以下なら可'])])}</label>
<label><span class="lb">その回数を超えた救援投手</span>${sel('rrp', r.rp, [[1, '次の試合は登板禁止'], [2, '次の2試合は登板禁止'], [3, '次の3試合は登板禁止'], [0, '制限なし']])}</label></div>`;
const readRule = () => ({ sp: +$('rsp').value, outs: +$('ro').value, rp: +$('rrp').value });
const ruleText = r => `先発は${r.sp ? `次の${r.sp > 1 ? r.sp : ''}試合は登板禁止` : '制限なし'}。救援は${r.rp ? `${r.outs ? ipText(r.outs) + '以下なら次も登板でき、超えると' : '登板すると'}次の${r.rp > 1 ? r.rp : ''}試合は登板禁止` : '制限なし'}。`;

function home(err) {
  cur = null; clearTimeout(timer); $('ttl').textContent = 'パワプロ 大会運営'; $('sub').textContent = 'トーナメント・リーグ戦・予選リーグ＋決勝に対応'; $('hb').innerHTML = ''; document.title = 'パワプロ 大会運営';
  const L = known();
  app.innerHTML = `${err ? `<p class="err" role="alert" style="margin-bottom:14px">${esc(err)}</p>` : ''}<div class="mk"><section class="box stackv"><h2>大会を作る</h2>
<label><span class="lb">大会名</span><input id="mt" maxlength="40" placeholder="例：第1回 ドラフト杯" value="${esc(mk.title)}"></label>
<fieldset><legend>大会形式</legend><div class="fmt">${Object.entries(FORMATS).map(([k, t]) => `<label><input type="radio" name="fmt" value="${k}"${mk.format === k ? ' checked' : ''}><svg viewBox="0 0 160 56" aria-hidden="true">${ART[k]}</svg><b>${t}</b></label>`).join('')}</div></fieldset>
<fieldset><legend>参加者（<span id="mc"></span>人）</legend><div class="nl" id="nl"></div><div class="row"><button class="sub" id="add">参加者を増やす</button>${chk('ms', mk.shuffle, '組み合わせを抽選で決める')}</div><p class="hint">改行で区切った名簿を1つ目の欄に貼り付けると、まとめて入ります。抽選しないときは、上から順に組み合わせます。</p></fieldset></section>
<section class="stackv"><div class="box stackv"><h2>試合の決まり</h2><div class="opt" id="fo"></div>${ruleForm(mk.rule)}<p class="sum" id="ms1"></p><p class="err" id="me1" role="alert" hidden></p><button class="big" id="go">大会を作る</button></div>
${L.length ? `<div class="box stackv"><h2>この端末で開いた大会</h2><ul class="tl">${L.map(x => `<li><button data-o="${esc(x.id)}">${esc(x.title)}<small>${x.key ? '主催' : '参加'}・${new Date(x.at).toLocaleDateString('ja-JP')}</small></button></li>`).join('')}</ul></div>` : ''}</section></div>`;
  names(); fopts();
  const save = () => { mk.title = $('mt').value; mk.shuffle = $('ms').checked; mk.rule = readRule(); for (const [k, i] of [['third', 'o3'], ['double', 'o2'], ['reset', 'or']]) if ($(i)) mk[k] = $(i).checked; if ($('og')) { mk.groups = +$('og').value; mk.adv = +$('oa').value; } ls.set('draft', mk); sum(); };
  app.oninput = e => { const i = e.target.dataset?.n; if (i !== undefined) mk.names[i] = e.target.value; if (e.target.name === 'fmt') { mk.format = e.target.value; fopts(); } save(); };
  app.onpaste = e => { const i = e.target.dataset?.n; if (i === undefined) return; const t = e.clipboardData.getData('text').split(/\r?\n|\t/).map(s => s.trim()).filter(Boolean); if (t.length < 2) return; e.preventDefault(); t.forEach((v, k) => { if (+i + k < 32) mk.names[+i + k] = v.slice(0, 24); }); names(); save(); };
  app.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.o) return open(b.dataset.o);
    if (b.dataset.x !== undefined) { mk.names.splice(b.dataset.x, 1); names(); save(); }
    if (b.id === 'add' && mk.names.length < 32) { mk.names.push(''); names(); save(); $('nl').lastElementChild.querySelector('input').focus(); }
    if (b.id === 'go') {
      b.disabled = true; $('me1').hidden = true;
      try { const r = await db.create(spec()); mk.title = ''; ls.set('draft', mk); cur = { id: r.id, key: r.key }; setState(r.state); tab = 'm'; if (db.shared) history.replaceState(null, '', `?t=${r.id}`); draw(); poll(); scrollTo(0, 0); toast('大会を作りました'); if (db.shared) share(true); }
      catch (x) { $('me1').textContent = x.message; $('me1').hidden = false; b.disabled = false; }
    }
  };
  sum();
}
const spec = () => ({ title: mk.title, format: mk.format, shuffle: mk.shuffle, teams: mk.names.filter(n => n.trim()).map(n => ({ n })), opts: { third: mk.third, double: mk.double, reset: mk.reset, groups: mk.groups, adv: mk.adv, rule: mk.rule } });
function names() { $('nl').innerHTML = mk.names.map((n, i) => `<div><span>${i + 1}</span><input id="n${i}" data-n="${i}" maxlength="24" value="${esc(n)}" aria-label="参加者${i + 1}の名前" autocomplete="off"><button data-x="${i}" aria-label="参加者${i + 1}を消す"${mk.names.length < 3 ? ' disabled' : ''}>×</button></div>`).join(''); $('add').disabled = mk.names.length >= 32; }
function fopts() {
  const f = mk.format, o = [];
  if (f === 'group') o.push(`<div class="opt two"><label><span class="lb">予選の組数</span>${sel('og', mk.groups, [2, 3, 4, 5, 6, 7, 8].map(n => [n, n + '組']))}</label><label><span class="lb">決勝に進む人数</span>${sel('oa', mk.adv, [1, 2, 3, 4].map(n => [n, `各組${n}人`]))}</label></div>`);
  if (f !== 'ko') o.push(chk('o2', mk.double, '同じ相手と2回ずつ戦う'));
  if (f !== 'league') o.push(chk('o3', mk.third, '3位決定戦を行う'));
  if (f === 'group') o.push(chk('or', mk.reset, '決勝トーナメントに入るとき、登板禁止をリセットする'));
  $('fo').innerHTML = o.join('');
}
function sum() {
  const n = mk.names.filter(s => s.trim()).length; $('mc').textContent = n; let t;
  try {
    const S = create({ ...spec(), shuffle: false }), k = S.matches.filter(m => m.s === 'k').length, per = S.teams.map((_, i) => S.matches.filter(m => m.a.t === i && m.s === 'g' || m.b.t === i && m.s === 'g').length), g = Math.max(...per, 0);
    const sz = S.groups.map(x => x.length), a = Math.min(...sz), b = Math.max(...sz), rounds = k ? Math.max(...S.matches.filter(m => m.s === 'k').map(m => m.r)) + 1 : 0;
    t = `${n}人${S.format === 'group' ? `を${S.groups.length}組（1組${a === b ? a : `${a}〜${b}`}人）に分け、` : 'で'}全${S.matches.length}試合。1人最大${g + rounds}試合です。`;
  } catch (e) { t = e.message; }
  $('ms1').textContent = t;
}

/* ================= 大会画面 ================= */
const pill = p => `<li>${esc(p.n)}<small>${p.s ? '先発' : '救援'} ${ipText(p.o)}${p.left > 1 ? `・あと${p.left}試合` : ''}</small></li>`;
function banBox(t, m, head = full(t)) {
  const B = bans(cur.S, cur.V, t, m);
  return `<div class="bl"><h3>${esc(head)}</h3>${B.ban.length ? `<ul class="ps">${B.ban.map(pill).join('')}</ul>` : `<p>${B.missing ? '' : B.last ? '登板禁止の投手はいません' : '最初の試合なので、全員登板できます'}</p>`}${B.missing ? `<p class="al">前の試合の使用投手がまだ入力されていません</p>` : ''}${B.ok.length ? `<p class="okp">前の試合で投げたが登板できる：${B.ok.map(p => esc(p.n)).join('、')}</p>` : ''}</div>`;
}
function draw() {
  if (!cur) return; const { S, V } = cur, y = me(), oldScroll = app.querySelector('.scroll.b')?.scrollLeft;
  $('ttl').textContent = S.title; document.title = S.title; $('sub').textContent = `${FORMATS[S.format]}・${S.teams.length}人・${V.left ? `残り${V.left}試合` : '全試合終了'}`;
  $('hb').innerHTML = `${db.shared ? '<button data-a="share">参加者に共有</button>' : ''}<button data-a="home">大会一覧</button>`;
  const T = [['m', '試合'], ['t', S.format === 'ko' ? 'トーナメント表' : S.format === 'league' ? '順位表' : '順位・トーナメント表'], ['b', '登板禁止投手'], ...(admin() ? [['s', '設定']] : [])];
  if (!T.some(x => x[0] === tab)) tab = 'm';
  const nx = y >= 0 ? V.next[y] : null;
  let top = V.champ !== null ? `<div class="champ" style="margin-bottom:14px"><small>優勝</small>${esc(full(V.champ))}</div>` : '';
  const op = nx && (nx.A.t === y ? nx.B : nx.A);
  top += `<section class="me"><label>あなたは<select id="who"><option value="-1">選んでください</option>${S.teams.map((t, i) => `<option value="${i}"${i === y ? ' selected' : ''}>${esc(t.n)}</option>`).join('')}</select></label>${y < 0 ? '<p>自分の名前を選ぶと、次の試合と登板できない投手がここに出ます。</p>' : nx ? `<div class="vs"><small>次の試合：${esc(nx.name)}</small>${op.t !== undefined ? 'vs ' + esc(full(op.t)) : '対戦相手は決まっていません'}</div><div class="duo">${banBox(y, nx, 'あなたが使えない投手')}${op.t !== undefined ? banBox(op.t, nx, `${nm(op.t)} が使えない投手`) : ''}</div>${nx.ready ? `<div class="row"><button data-m="${nx.id}">この試合の結果を入力する</button></div>` : ''}` : `<div class="vs">${V.left && S.format !== 'league' && V.ms.some(m => m.s === 'k' && !m.ready) ? 'ほかの試合の結果を待っています' : 'あなたの試合はすべて終わりました'}</div>`}</section>`;
  app.innerHTML = top + `<div class="tabs" role="tablist">${T.map(([k, t]) => `<button role="tab" data-t="${k}" aria-selected="${k === tab}">${t}</button>`).join('')}</div><section>${{ m: tabM, t: tabT, b: tabB, s: tabS }[tab]()}</section>`;
  const sc = app.querySelector('.scroll.b'); if (sc && oldScroll) sc.scrollLeft = oldScroll;
  app.oninput = null; app.onpaste = null;
  app.onchange = e => { if (e.target.id === 'who') { ls.set('me:' + cur.id, +e.target.value); draw(); } };
  app.onclick = click;
}
const side = (v, w) => v.t !== undefined ? `<span class="n${w ? ' w' : ''}">${esc(nm(v.t))}</span>` : `<span class="n u">${esc(v.lab)}</span>`;
function mCard(m, y) {
  const r = m.res, bk = broken(cur.S, cur.V, m), nop = r && !r.ff && (!r.pit.a.length || !r.pit.b.length);
  return `<button class="m${m.A.t === y || m.B.t === y ? ' mine' : ''}" data-m="${m.id}"${m.ready ? '' : ' disabled'}>${side(m.A, r?.win === 'a')}<span class="sc${r && !r.ff ? '' : ' p'}">${r ? r.ff ? '不戦勝' : `${r.sa} - ${r.sb}` : m.ready ? '結果を入力' : 'vs'}</span>${side(m.B, r?.win === 'b')}<span class="c"><span>${esc(m.name)}${r?.win === 'd' ? '・引き分け' : ''}${r && !r.ff && r.sa === r.sb && r.win !== 'd' ? `・${esc(nm(m[r.win.toUpperCase()].t))}の勝ち` : ''}</span>${bk.length ? `<span class="al">登板禁止の投手を使用</span>` : nop ? '<span class="al">使用投手が未入力</span>' : ''}</span></button>`;
}
function tabM() {
  const G = new Map(), y = me();
  for (const m of cur.V.ms) { const k = m.s === 'g' ? `第${m.r + 1}節` : m.third ? '3位決定戦' : m.name.split(' ')[0]; G.has(k) ? G.get(k).push(m) : G.set(k, [m]); }
  return [...G].map(([k, L]) => `<div class="rd"><h3>${k}</h3><div class="ml">${L.map(m => mCard(m, y)).join('')}</div></div>`).join('');
}
function table(g) {
  const { S, V } = cur, x = V.st[g], adv = S.format === 'group' ? S.opts.adv : 1, L = 'ABCDEFGH', tie = x.open && admin() ? x.rows.filter(r => r.tied && r.rank <= adv) : [];
  return `<div class="box stackv"><h3>${S.groups.length > 1 ? L[g] + '組' : '順位表'}</h3><div class="scroll"><table><thead><tr><th>順位</th><th>参加者</th><th>勝</th><th>敗</th><th>分</th><th>勝ち点</th><th>得失点</th></tr></thead><tbody>${x.rows.map((r, i) => `<tr class="${i < adv && r.n ? 'up' : ''}"><td>${r.rank}</td><td>${esc(nm(r.i))}</td><td>${r.w}</td><td>${r.l}</td><td>${r.d}</td><td>${r.pt}</td><td>${r.df > 0 ? '+' : ''}${r.df}</td></tr>`).join('')}</tbody></table></div>${x.open ? `<p class="al">成績が完全に並んでいます。${admin() ? '上に来る人から順に押してください。' : '主催者が順位を決めるのを待っています。'}</p>` : ''}${tie.length ? `<div class="row" data-tie="${g}">${tie[0].group.map(i => `<button class="sub" data-ti="${i}">${esc(nm(i))}</button>`).join('')}</div>` : ''}</div>`;
}
function bracketHtml() {
  const { S, V } = cur, K = V.ms.filter(m => m.s === 'k' && !m.third), R = Math.max(...K.map(m => m.r)) + 1, rows = S.size / 2, third = V.ms.find(m => m.third); let h = '';
  const card = m => `<button data-m="${m.id}"${m.ready ? '' : ' disabled'} aria-label="${esc(m.name)}">${['A', 'B'].map(k => { const v = m[k], w = m.res?.win === k.toLowerCase(); return `<span class="t${w ? ' w' : ''}${v.t === undefined ? ' u' : ''}"><span>${esc(v.t !== undefined ? nm(v.t) : v.lab)}</span><b>${m.res ? m.res.ff ? w ? '不戦勝' : '' : m.res['s' + k.toLowerCase()] : ''}</b></span>`; }).join('')}</button>`;
  for (let r = 0; r < R; r++) {
    const any = K.find(m => m.r === r); h += `<div class="h" style="grid-column:${r + 1};grid-row:1">${any ? any.name.split(' ')[0] : ''}</div>`;
    for (const m of K.filter(m => m.r === r)) {
      const sp = 2 ** r, at = `grid-column:${r + 1};grid-row:${m.p * sp + 2}/span ${sp}`, inn = r && [m.a, m.b].some(s => s.w);
      h += `<div class="ln${m.p % 2 ? ' dn' : ''}${inn ? ' in' : ''}${r === R - 1 ? ' end' : ''}" style="${at}"></div><div class="bm" style="${at}">${card(m)}</div>`;
    }
  }
  return `<div class="box stackv"><h3>${S.format === 'group' ? '決勝トーナメント' : 'トーナメント表'}</h3><div class="scroll b"><div class="br" style="grid-template-columns:repeat(${R},minmax(172px,220px));grid-template-rows:auto repeat(${rows},minmax(44px,auto))">${h}</div></div>${third ? `<div><span class="lb">3位決定戦</span><div class="bm" style="max-width:320px">${card(third)}</div></div>` : ''}</div>`;
}
function tabT() {
  const { S } = cur, g = S.groups.map((_, i) => table(i)).join('');
  return `<div class="stackv">${g ? `<div class="gs${S.groups.length > 1 ? ' many' : ''}">${g}</div><p class="hint">順位は、勝ち点（勝ち3・引き分け1）、直接対決、得失点差、総得点の順で決まります。それでも並んだら主催者が決めます。</p>` : ''}${S.format !== 'league' ? bracketHtml() : ''}</div>`;
}
const banText = () => { const { S, V } = cur; return [`【${S.title}】次の試合で使えない投手`, ...S.teams.map((t, i) => { const m = V.next[i]; if (!m) return ''; const B = bans(S, V, i, m); return `${t.n}：${B.ban.length ? B.ban.map(p => p.n).join('、') : B.missing ? '使用投手が未入力' : 'なし'}`; }).filter(Boolean)].join('\n'); };
function tabB() {
  const { S, V } = cur, L = S.teams.map((_, i) => i).filter(i => V.next[i]);
  return `<div class="stackv"><div class="row"><p style="flex:1 1 260px">${ruleText(S.opts.rule)}</p>${L.length ? '<button class="sub" data-a="ban">一覧をコピー</button>' : ''}</div>${L.length ? `<div class="gs many">${L.map(i => banBox(i, V.next[i])).join('')}</div>` : '<p>残っている試合はありません。</p>'}</div>`;
}
function tabS() {
  const { S } = cur;
  return `<div class="mk"><div class="box stackv"><h3>大会名と参加者</h3><label><span class="lb">大会名</span><input id="et" maxlength="40" value="${esc(S.title)}"></label><div class="stackv" style="gap:8px">${S.teams.map((t, i) => `<div class="opt" style="grid-template-columns:1fr 1fr;gap:6px"><input id="en${i}" maxlength="24" value="${esc(t.n)}" aria-label="参加者${i + 1}の名前"><input id="eg${i}" maxlength="24" value="${esc(t.t)}" placeholder="チーム名（任意）" aria-label="参加者${i + 1}のチーム名"></div>`).join('')}</div><button data-a="saveT">名前を保存</button></div>
<div class="stackv"><div class="box stackv"><h3>登板禁止の基準</h3>${ruleForm(S.opts.rule)}${S.format === 'group' ? chk('er', S.opts.reset, '決勝トーナメントに入るとき、登板禁止をリセットする') : ''}<p class="hint">変えると、すでに終わった試合の投手にも新しい基準を当てはめて判定し直します。</p><button data-a="saveR">基準を保存</button></div>${db.shared ? `<div class="box stackv"><h3>共有</h3>${links(true)}</div>` : ''}</div></div>`;
}
const links = ad => `<div class="lkb"><span class="lb" style="margin:0">参加者用のURL（結果の入力ができます）</span><input readonly id="l1" value="${esc(link())}"><button class="sub" data-a="c1">コピー</button></div>${ad && admin() ? `<div class="lkb"><span class="lb" style="margin:0">主催者用のURL（ほかの端末で設定や取り消しをするとき用。参加者には送らないでください）</span><input readonly id="l2" value="${esc(link(true))}"><button class="sub" data-a="c2">コピー</button></div>` : ''}`;
function share(fresh) { form = null; dlg.innerHTML = `<div class="dh"><h2 id="dt">${fresh ? '参加者にURLを送りましょう' : '参加者に共有'}</h2><button data-a="close">閉じる</button></div><div class="db">${links(true)}</div>`; dlg.showModal(); }

let tieSel = [];
async function click(e) {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.t) { tab = d.t; draw(); return; }
  if (d.m) return openForm(d.m);
  if (d.ti) {
    const g = +b.parentElement.dataset.tie, all = [...b.parentElement.querySelectorAll('button')].map(x => +x.dataset.ti); tieSel = tieSel.filter(i => all.includes(i)); tieSel.push(+d.ti); b.disabled = true;
    const rest = all.filter(i => !tieSel.includes(i)); if (rest.length <= 1) { const order = [...tieSel, ...rest]; tieSel = []; try { await doOp({ type: 'tie', g, order }, '順位を決めました'); } catch (x) { toast(x.message); draw(); } } return;
  }
  act(d.a, b);
}
async function act(a, b) {
  if (a === 'home') { if (db.shared) history.replaceState(null, '', location.pathname); $('note').hidden = db.shared; home(); }
  if (a === 'share') share();
  if (a === 'close') dlg.close();
  if (a === 'c1') copy(link(), '参加者用のURLをコピーしました');
  if (a === 'c2') copy(link(true), '主催者用のURLをコピーしました');
  if (a === 'ban') copy(banText(), '登板禁止投手の一覧をコピーしました');
  if (a === 'saveT' || a === 'saveR') { b.disabled = true; try { await doOp(a === 'saveT' ? { type: 'edit', title: $('et').value, teams: cur.S.teams.map((_, i) => ({ n: $('en' + i).value, t: $('eg' + i).value })) } : { type: 'edit', rule: readRule(), reset: !!$('er')?.checked }, '保存しました'); } catch (x) { toast(x.message); b.disabled = false; } }
}
$('hb').onclick = e => { const b = e.target.closest('button'); if (b) act(b.dataset.a, b); };

/* ================= 結果入力 ================= */
let form = null;
const emptySide = () => ({ rows: [], shot: '', data: '', msg: '', busy: false, side: '' });
function openForm(id) {
  const m = cur.V.by[id]; if (!m?.ready) return; const r = m.res;
  form = { id, prev: r?.rv, first: r?.first || 'a', sa: r && !r.ff ? r.sa : '', sb: r && !r.ff ? r.sb : '', win: r?.win || '', ff: !!r?.ff, a: emptySide(), b: emptySide(), err: '', stale: false };
  if (r) for (const k of ['a', 'b']) { form[k].rows = r.pit[k].map(p => ({ n: p.n, o: p.o, sure: true })); form[k].shot = r.shot[k]; }
  for (const k of ['a', 'b']) if (!form[k].rows.length) form[k].rows.push({ n: '', o: 0, sure: true });
  drawForm(); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; warm().catch(() => { });
}
dlg.addEventListener('close', () => { form = null; dlg.innerHTML = ''; });
function staleCheck() { const m = cur.V.by[form.id]; if (m.res?.rv !== form.prev && !form.stale) { form.stale = true; form.err = 'ほかの人がこの試合の結果を入力しました。いったん閉じて、最新の内容を確認してください。'; drawForm(); } }
const order = () => form.first === 'a' ? ['a', 'b'] : ['b', 'a'];
const winner = m => { const { sa, sb, ff, win } = form; if (ff) return win === 'a' || win === 'b' ? win : ''; if (sa === '' || sb === '') return ''; return +sa > +sb ? 'a' : +sb > +sa ? 'b' : m.s === 'g' ? 'd' : win === 'a' || win === 'b' ? win : ''; };
const judge = (k, i) => {
  i = +i;
  const m = cur.V.by[form.id], p = form[k].rows[i], o = []; if (!p.n.trim()) return p.sure ? '' : '<span class="ng">名前を読み取れませんでした。画像を見て入力してください</span>';
  if (bans(cur.S, cur.V, m[k.toUpperCase()].t, m).ban.some(q => same(q.n) === same(p.n))) o.push('<span class="ng">この試合は登板禁止の投手です</span>');
  if (!p.sure) o.push('読み取りに自信がありません。名前と回を確認してください');
  const n = banLen(cur.S, { ...p, s: i === 0 }); o.push(`${i ? '救援' : '先発'}：${n ? `<span class="ng">次の${n > 1 ? n : ''}試合は登板禁止</span>` : '次の試合も登板できます'}`);
  return o.join('<br>');
};
const rowHtml = (k, i) => { const p = form[k].rows[i], w = Math.floor(p.o / 3); return `<div class="pr${p.sure ? '' : ' q'}" data-k="${k}" data-i="${i}">${p.img ? `<img class="cut" src="${esc(p.img)}" alt="スクショの${+i + 1}行目">` : ''}<input id="p${k}${i}" list="names" maxlength="20" value="${esc(p.n)}" placeholder="${i ? '救援投手' : '先発投手'}" aria-label="${i + 1}人目の投手名" autocomplete="off"><select aria-label="投球回" data-w>${Array.from({ length: 19 }, (_, n) => `<option value="${n}"${n === w ? ' selected' : ''}>${n}回</option>`).join('')}</select><select aria-label="投球回の端数" data-f>${['0/3', '1/3', '2/3'].map((t, n) => `<option value="${n}"${n === p.o % 3 ? ' selected' : ''}>${t}</option>`).join('')}</select><button class="x" data-del aria-label="${i + 1}人目を消す">×</button><p class="j">${judge(k, i)}</p></div>`; };
function panel(k, half) {
  const m = cur.V.by[form.id], x = form[k], src = x.data || (x.shot && db.shotUrl(cur.id, x.shot));
  return `<div class="pt" data-p="${k}"><h3><span class="half">${half}</span>${esc(nm(m[k.toUpperCase()].t))}</h3><label class="dz">${src ? `<img src="${esc(src)}" alt="${half}の投手記録">` : `<span>投手記録のスクショを選ぶ</span><small>貼り付け（Ctrl+V）、ドラッグでも入ります</small><small>名前と投球回が写っていれば、切り抜きでも読めます</small>`}<input type="file" id="f${k}" accept="image/*" multiple aria-label="${half}の投手記録スクショ"></label><p class="${x.bad ? 'ng' : 'hint'}" role="status">${esc(x.busy ? '読み取っています…' : x.msg)}</p><div>${x.rows.map((_, i) => rowHtml(k, i)).join('')}</div><button class="sub" data-add>投手を追加</button></div>`;
}
function drawForm() {
  if (!form) return; const { S, V } = cur, m = V.by[form.id], [f, s] = order(), W = winner(m), y = dlg.scrollTop, act0 = document.activeElement?.id;
  const box = (k, half) => `<div class="${W === k ? 'w' : ''}" data-s="${k}">${form.ff ? '' : `<span class="half">${half}</span>`}<b>${esc(full(m[k.toUpperCase()].t))}</b>${form.ff ? '' : `<input id="s${k}" inputmode="numeric" pattern="[0-9]*" maxlength="2" value="${esc(form['s' + k])}" aria-label="${esc(nm(m[k.toUpperCase()].t))}の得点">`}</div>`;
  const pickW = form.ff || (m.s === 'k' && form.sa !== '' && +form.sa === +form.sb);
  dlg.innerHTML = `<div class="dh"><h2 id="dt">${esc(m.name)}</h2><button data-a="close">閉じる</button></div><div class="db"><div class="duo">${banBox(m.A.t, m, `${nm(m.A.t)} が使えない投手`)}${banBox(m.B.t, m, `${nm(m.B.t)} が使えない投手`)}</div>
${form.ff ? '' : `<div><span class="lb">先攻はどちら？</span><div class="seg">${['a', 'b'].map(k => `<button data-first="${k}" aria-pressed="${form.first === k}">${esc(nm(m[k.toUpperCase()].t))}</button>`).join('')}</div></div>`}
<div class="sb">${box(f, '先攻')}${box(s, '後攻')}</div>${pickW ? `<div><span class="lb">${form.ff ? '不戦勝になったのは？' : '同点です。勝ったのは？'}</span><div class="seg">${['a', 'b'].map(k => `<button data-win="${k}" aria-pressed="${form.win === k}">${esc(nm(m[k.toUpperCase()].t))}</button>`).join('')}</div></div>` : ''}
${chk('ff', form.ff, '試合をせずに不戦勝にする')}
${form.ff ? '<p class="hint">不戦勝の試合は登板禁止の判定に数えません。前の試合の登板禁止は、次に行う試合まで残ります。</p>' : `<div class="duo">${panel(f, '先攻')}${panel(s, '後攻')}</div><p class="hint">一番上の投手を先発として判定します。スクショは2枚まとめて選んでも大丈夫です。</p>`}
<p class="err" id="fe" role="alert"${form.err ? '' : ' hidden'}>${esc(form.err)}</p><div class="ft"><button class="big" data-save${form.a.busy || form.b.busy || form.stale ? ' disabled' : ''}>${m.res ? '結果を直す' : '結果を登録する'}</button>${m.res && admin() ? '<button class="bad" data-clear>結果を取り消す</button>' : ''}</div></div>`;
  dlg.scrollTop = y; if (act0) $(act0)?.focus({ preventScroll: true });
}
dlg.addEventListener('input', e => {
  if (!form) return; const t = e.target, r = t.closest('.pr');
  if (r) { const { k, i } = r.dataset, p = form[k].rows[i]; if (t.matches('input')) p.n = t.value; else p.o = +r.querySelector('[data-w]').value * 3 + +r.querySelector('[data-f]').value; p.sure = true; r.classList.remove('q'); r.querySelector('.j').innerHTML = judge(k, i); return; }
  if (t.id === 'sa' || t.id === 'sb') { t.value = t.value.normalize('NFKC').replace(/\D/g, ''); form[t.id] = t.value; form.win = ''; drawForm(); const n = $(t.id); n.setSelectionRange?.(9, 9); return; }
  if (t.id === 'ff') { form.ff = t.checked; form.win = ''; drawForm(); return; }
  if (t.type === 'file') { take([...t.files], t.id[1]); t.value = ''; }
});
dlg.addEventListener('click', async e => {
  if (e.target === dlg) return; const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (d.a) return act(d.a, b); if (!form) return;
  if (d.first) { if (form.first !== d.first) { form.first = d.first; drawForm(); } }
  else if (d.win) { form.win = d.win; drawForm(); }
  else if ('add' in d) { const k = b.closest('.pt').dataset.p; form[k].rows.push({ n: '', o: 0, sure: true }); drawForm(); $(`p${k}${form[k].rows.length - 1}`).focus(); }
  else if ('del' in d) { const { k, i } = b.closest('.pr').dataset; form[k].rows.splice(i, 1); if (!form[k].rows.length) form[k].rows.push({ n: '', o: 0, sure: true }); drawForm(); }
  else if ('save' in d) save();
  else if ('clear' in d) { if (b.dataset.sure) { b.disabled = true; try { await doOp({ type: 'clear', m: form.id }, '結果を取り消しました'); dlg.close(); } catch (x) { form.err = x.message; drawForm(); } } else { b.dataset.sure = 1; b.textContent = 'もう一度押すと取り消します'; } }
});
dlg.addEventListener('dragover', e => { const z = e.target.closest?.('.pt'); if (z) { e.preventDefault(); z.querySelector('.dz').classList.add('on'); } });
dlg.addEventListener('dragleave', e => e.target.closest?.('.pt')?.querySelector('.dz').classList.remove('on'));
dlg.addEventListener('drop', e => { const z = e.target.closest?.('.pt'); if (z) { e.preventDefault(); take([...e.dataTransfer.files], z.dataset.p); } });
document.addEventListener('paste', e => { if (!form || form.ff) return; const F = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (!F.length) return; e.preventDefault(); const k = order(); take(F, form[k[0]].data || form[k[0]].shot ? k[1] : k[0]); });

/* スクショを受け取り、読み取って行に入れる。2枚目はもう片方のチームへ */
async function take(files, k) {
  const F = files.filter(f => f.type.startsWith('image/')).slice(0, 2), me0 = form; if (!F.length) { form[k].msg = '画像ファイルを選んでください。'; form[k].bad = true; return drawForm(); }
  await Promise.all(F.map((f, i) => one(f, i ? (k === 'a' ? 'b' : 'a') : k, me0)));
  if (form !== me0) return; const [f, s] = order(), x = form[f], z = form[s];
  /* 画面の見出し（先攻チーム／後攻チーム）と入れた場所が逆なら入れ替える */
  if ((x.side === '後攻' || z.side === '先攻') && x.side !== '先攻' && z.side !== '後攻') { form[f] = z; form[s] = x; for (const q of [f, s]) if (form[q].side) { form[q].msg = 'スクショの見出しに合わせて、先攻と後攻を入れ替えました。' + form[q].msg; } }
  else if (x.side && x.side === z.side) { const q = x.side === '先攻' ? s : f; form[q].msg = `このスクショは${x.side}チームの画面のようです。画像を確認してください。`; form[q].bad = true; }
  drawForm();
}
async function one(file, k, f0) {
  const x = Object.assign(emptySide(), { busy: true, rows: f0[k].rows }); f0[k] = x; drawForm();
  try {
    const im = await toImage(file); x.data = shrink(im, 1280, .72); if (form === f0) drawForm();
    const m = cur.V.by[f0.id], t = m[k.toUpperCase()].t, used = cur.V.ms.filter(q => q.res && (q.A.t === t || q.B.t === t)).flatMap(q => q.res.pit[q.A.t === t ? 'a' : 'b'].map(p => p.n));
    const r = await read(im, [...PITCHERS, ...OB], [...new Set(used)]); x.rows = r.rows; x.side = r.side;
    const n = r.rows.filter(p => !p.sure).length; x.msg = `${r.rows.length}人を読み取りました。${n ? '黄色の行は、上の画像と見比べて直してください。' : '上の画像と見比べて、名前と回が合っているか確認してください。'}`;
  } catch (e) { x.bad = true; x.msg = /見つかりません|読み取れません/.test(e.message) ? e.message : '画像を読み込めませんでした。別の画像を選ぶか、手打ちで入力してください。'; }
  x.busy = false; if (form === f0) drawForm();
}
async function save() {
  const F = form, m = cur.V.by[F.id]; F.err = '';
  if (!F.ff && (F.sa === '' || F.sb === '')) F.err = '両チームの得点を入力してください。'; else if (!winner(m)) F.err = '勝ったチームを選んでください。';
  if (!F.err && !F.ff && ['a', 'b'].some(k => F[k].rows.some(p => !p.n.trim() && (p.o || p.img)))) F.err = '名前が空の投手がいます。名前を入れるか、×で行を消してください。';
  if (F.err) { drawForm(); $('fe').scrollIntoView({ block: 'nearest' }); return; }
  const b = dlg.querySelector('[data-save]'); b.disabled = true; b.textContent = '登録しています…';
  try {
    const shot = {}; if (!F.ff) for (const k of ['a', 'b']) { if (F[k].data && !F[k].shot) F[k].shot = await db.shot(cur.id, F[k].data); shot[k] = F[k].shot; }
    await doOp({ type: 'report', m: F.id, prev: F.prev, r: { first: F.first, sa: F.sa, sb: F.sb, win: winner(m), ff: F.ff, pit: { a: F.a.rows.map(({ n, o }) => ({ n, o })), b: F.b.rows.map(({ n, o }) => ({ n, o })) }, shot, by: me() >= 0 ? nm(me()) : '' } }, '結果を登録しました');
    if (form === F) dlg.close();
  } catch (e) { F.err = e.message; if (form === F) drawForm(); else toast(e.message); }
}

/* ================= 起動 ================= */
const keyInHash = () => /^#k=([a-z0-9]{20})$/.exec(location.hash)?.[1];
addEventListener('hashchange', () => { const k = keyInHash(), id = new URLSearchParams(location.search).get('t'); if (k && id && db.shared) open(id, k); });
{
  const q = new URLSearchParams(location.search), id = q.get('t'), key = keyInHash();
  try { const r = await call('?ping'); if (r.ok) db = remote; } catch { }
  if (!db.shared) note('お試し版です。大会はこの端末の中だけに保存され、ほかの人とは共有されません。');
  if (id && db.shared) await open(id, key); else home();
}
