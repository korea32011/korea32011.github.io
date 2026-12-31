/* 올인슈 업무 프로그램 (정식) */
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const won = n => { n = +n || 0; return n >= 10000 ? Math.round(n / 10000).toLocaleString('ko-KR') + '만원' : n.toLocaleString('ko-KR') + '원'; };
const OPEN = ['요청', '진행 중', '보류'];
const KINDS = ['신규', '갱신', '장기재물', '장기인보험'];
const LONGK = ['장기재물', '장기인보험'];
const RES = ['통화 완료', '부재중', '문자·카톡 발송', '견적 요청', '갱신·체결 확정', '거절'];
const stc = st => 'st st-' + String(st).split(' ')[0];
const today = () => kstToday();
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dDiff = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(today() + 'T00:00:00Z')) / 864e5);
const md = iso => iso ? `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}` : '';
const kstDate = ts => ts ? new Date(new Date(ts).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : '';
const kstTime = ts => { if (!ts) return ''; const d = new Date(new Date(ts).getTime() + 9 * 3600e3).toISOString(); return `${+d.slice(5, 7)}/${+d.slice(8, 10)} ${d.slice(11, 16)}`; };
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

let API = null, ME = null, PEOPLE = [], ALLP = [];
let D = { customers: [], cases: [], quotes: [], logs: [], mails: [], files: [] };
const isAdmin = () => !!ME && ME.role === 'admin';
const nameOf = id => (PEOPLE.find(p => p.id === id) || {}).name || '(알 수 없음)';
const activePeople = () => PEOPLE.filter(p => p.active);
const byId = (t, id) => D[t].find(x => x.id === id);

let tt; const toast = s => { const t = $('toast'); t.textContent = s; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); };
const busy = on => $('busy').classList.toggle('hide', !on);
async function act(fn, okMsg) {
  busy(true);
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { console.error(e); toast(e.message || '처리하지 못했어요. 다시 시도해 주세요'); return undefined; }
  finally { busy(false); }
}

/* ---------- 시작 / 로그인 ---------- */
(async () => {
  const cfg = window.CFG || {};
  const demo = /[?&]demo\b/.test(location.search) || !cfg.url;
  API = demo ? demoAPI() : realAPI(cfg);
  if (demo) { $('demoBar').classList.remove('hide'); $('lg-demo').classList.remove('hide'); }
  let me = null;
  try { me = await API.session(); } catch (_) { /* */ }
  if (me) await start(me); else $('login').classList.remove('hide');
})();
try { const sid = localStorage.getItem('allinsu_id'); if (sid) { $('lg-id').value = sid; $('lg-save').checked = true; } } catch (_) { }
$('lg-form').onsubmit = async e => {
  e.preventDefault();
  const id = $('lg-id').value.trim(), pw = $('lg-pw').value;
  if (!id || !pw) { $('lg-err').textContent = '아이디와 비밀번호를 넣어 주세요'; return; }
  $('lg-err').textContent = ''; busy(true);
  try { const me = await API.login(id, pw); $('lg-pw').value = ''; try { if ($('lg-save').checked) localStorage.setItem('allinsu_id', id); else localStorage.removeItem('allinsu_id'); } catch (_) { } await start(me); }
  catch (er) { $('lg-err').textContent = er.message; }
  finally { busy(false); }
};
document.querySelectorAll('[data-demo]').forEach(b => b.onclick = () => { $('lg-id').value = b.dataset.demo; $('lg-pw').value = '1234'; $('lg-form').requestSubmit(); });
$('logoutBtn').onclick = async () => { await API.logout(); location.reload(); };

async function start(me) {
  ME = me; busy(true);
  try { PEOPLE = await API.people(); ALLP = await API.peopleAll().catch(() => PEOPLE); D = await API.loadAll(); }
  catch (e) { toast('데이터를 불러오지 못했어요: ' + e.message); }
  busy(false);
  $('login').classList.add('hide');
  $('who').textContent = isAdmin() ? `${ME.name} 지점장 · 관리자` : `${ME.name} 설계사`;
  $('boss').classList.toggle('hide', !isAdmin());
  resetForms(); renderAll(); go(location.hash.slice(1) || 'sum');
  checkRelay(); clearInterval(window.__rt); window.__rt = setInterval(() => { if (!document.hidden) pollMails(); }, 60e3);
}
async function reload() { D = await API.loadAll(); renderAll(); }
function renderAll() { renderSum(); renderToday(); renderLed(); renderCust(); fillDl(); }

/* ---------- 화면 이동 ---------- */
const PAGES = ['sum', 'today', 'led', 'cust', 'rec', 'blog'];
function go(p) {
  if (!PAGES.includes(p)) p = 'sum';
  PAGES.forEach(k => $('pg-' + k).classList.toggle('hide', k !== p));
  document.querySelectorAll('.nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.pg === p));
  document.querySelectorAll('.nav button').forEach(b => { if (b.dataset.pg === p) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  document.querySelector('main').classList.toggle('wide', p === 'led');
  if (p === 'blog') renderBlog();
  try { history.replaceState(null, '', '#' + p); } catch (_) { /* */ }
  window.scrollTo(0, 0);
}
document.querySelector('.nav').onclick = e => { const b = e.target.closest('[data-pg]'); if (b) go(b.dataset.pg); };

/* ---------- 실적 ---------- */
const monthKey = iso => (iso || '').slice(0, 7);
let mk = today().slice(0, 7), ptab = '요청';
const months = () => { const out = []; const [y, m] = today().split('-').map(Number); for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); out.push(d.toISOString().slice(0, 7)); } return out; };
const sumP = a => a.reduce((x, r) => x + (+r.premium || 0), 0);
function stats(key, rows) {
  const dn = rows.filter(r => r.status === '완료' && monthKey(r.contract_date || r.received) === key);
  const k = n => dn.filter(r => r.kind === n);
  const ren = rows.filter(r => r.kind === '갱신' && monthKey(r.received) === key && r.status !== '취소');
  return { newN: k('신규').length, newP: sumP(k('신규')), renN: k('갱신').length, renP: sumP(k('갱신')), lgN: k('장기재물').length, lgP: sumP(k('장기재물')), ibN: k('장기인보험').length, ibP: sumP(k('장기인보험')), due: ren.length, renDone: ren.filter(r => r.status === '완료').length, ropen: ren.filter(r => r.status === '요청' || r.status === '진행 중').length, rhold: ren.filter(r => r.status === '보류').length };
}
const inTeam = (c, uid) => Array.isArray(c && c.team) && c.team.some(t => t.id === (uid || ME.id));
const mineC = c => c.owner === ME.id || inTeam(c);
const caseMine = id => { const c = byId('cases', id); return !!c && mineC(c); };
const ownerShare = c => Math.max(0, 100 - (Array.isArray(c.team) ? c.team.reduce((a, t) => a + (+t.share || 0), 0) : 0));
const teamNames = c => (Array.isArray(c.team) ? c.team : []).map(t => nameOf(t.id)).join(', ');
const myCases = () => isAdmin() ? D.cases : D.cases.filter(mineC);
const dl = (a, b) => { if (b == null) return ''; const d = a - b; return d === 0 ? '<span>지난달과 같음</span>' : `<span class="${d > 0 ? 'up' : 'dn'}">지난달보다 ${d > 0 ? '+' : ''}${d}건</span>`; };
function renderSum() {
  const ms = months(), i = ms.indexOf(mk), rows = myCases(), d = stats(mk, rows), p = i > 0 ? stats(ms[i - 1], rows) : null, [y, m] = mk.split('-').map(Number);
  $('mlabel').textContent = `${y}년 ${m}월`; $('prev').disabled = i <= 0; $('next').disabled = i === ms.length - 1;
  const rate = d.due ? Math.round(d.renDone / d.due * 100) : null, open = rows.filter(r => OPEN.includes(r.status));
  $('head').textContent = (isAdmin() ? '팀 전체 · ' : '') + `${m}월 체결 ${d.newN + d.renN + d.lgN + d.ibN}건` + (rate != null ? `, 갱신율 ${rate}%` : '');
  const oc = k => open.filter(r => r.status === k).length;
  const rpc = replyMails().length;
  $('headsub').textContent = (rpc ? `고객 회신 ${rpc}건이 와 있어요. ` : '') + (open.length ? `처리 중인 접수 건이 ${open.length}건이에요 (요청 ${oc('요청')} · 진행 중 ${oc('진행 중')} · 보류 ${oc('보류')}). 요청 상태부터 연락하세요.` : '처리 중인 접수 건이 없어요.');
  $('kpi').innerHTML = [['new', '일반 신규', d.newN, d.newP, p && p.newN, '보험료'], ['ren', '일반 갱신', d.renN, d.renP, p && p.renN, '보험료'], ['lg', '장기재물', d.lgN, d.lgP, p && p.lgN, '월 보험료'], ['ib', '장기인보험', d.ibN, d.ibP, p && p.ibN, '월 보험료']].map(([k, l, n, pp, pv, pl]) => `<div class="card"><span class="kind ${k}">${l}</span><div class="big num">${n}<small>건</small></div><div class="prem">${pl} <b class="num">${won(pp)}</b></div><div class="delta">${dl(n, pv)}</div></div>`).join('');
  $('rate').innerHTML = rate != null ? `${rate}<small>%</small>` : '-';
  $('ratetxt').textContent = d.due ? `이번 달 갱신 접수 ${d.due}건 중 ${d.renDone}건 완료` : '이번 달 갱신 접수 건이 없어요';
  const parts = [['완료', d.renDone, 'var(--ok)'], ['요청·진행 중', d.ropen, 'var(--acc)'], ['보류', d.rhold, 'var(--warn)']];
  $('meter').innerHTML = d.due ? parts.map(([l, n, c]) => `<span title="${l} ${n}건" style="width:${n / d.due * 100}%;background:${c}"></span>`).join('') : '';
  $('legend').innerHTML = parts.map(([l, n, c]) => `<span><i style="background:${c}"></i>${l} <b class="num">${n}건</b></span>`).join('');
  $('progn').textContent = open.length ? `· ${open.length}건` : '';
  $('ptabs').innerHTML = OPEN.map(k => `<button data-k="${k}" aria-pressed="${k === ptab}">${k} ${oc(k)}</button>`).join('');
  const list = open.filter(r => r.status === ptab);
  $('plist').innerHTML = list.length ? list.map(r => `<div class="item" data-lid="${r.id}" style="cursor:pointer"><b>${esc(r.company)}</b><span class="meta">${md(r.received)} 접수 · ${esc(r.kind)} · ${esc(r.ins_type)}${r.request ? ' · ' + esc(r.request) : ''}</span><span class="when">${isAdmin() ? esc(nameOf(r.owner)) : md(r.received)}</span></div>`).join('') : `<p class="empty">${esc(ptab)} 상태인 건이 없어요.</p>`;
  if (isAdmin()) $('btab').innerHTML = activePeople().map(pp => { const rs = D.cases.filter(r => r.owner === pp.id || inTeam(r, pp.id)).map(r => { const w = (r.owner === pp.id ? ownerShare(r) : +((r.team || []).find(t => t.id === pp.id) || {}).share || 0) / 100; return w === 1 ? r : { ...r, premium: Math.round((+r.premium || 0) * w) }; }), st = stats(mk, rs), op = rs.filter(r => OPEN.includes(r.status)).length; return `<tr><td>${esc(pp.name)}</td><td class="num">${st.newN}</td><td class="num">${st.renN}</td><td class="num">${st.lgN}</td><td class="num">${st.ibN}</td><td class="num">${won(st.newP + st.renP)}</td><td class="num">${op}건</td></tr>`; }).join('');
}
$('prev').onclick = () => { const ms = months(); mk = ms[ms.indexOf(mk) - 1]; renderSum(); };
$('next').onclick = () => { const ms = months(); mk = ms[ms.indexOf(mk) + 1]; renderSum(); };
$('ptabs').onclick = e => { const b = e.target.closest('button'); if (b) { ptab = b.dataset.k; renderSum(); } };
$('plist').onclick = e => { const it = e.target.closest('[data-lid]'); if (it) openL(byId('cases', +it.dataset.lid)); };

/* ---------- 오늘 연락 ---------- */
const KN = { new: ['신규 문의', 'bn'], late: ['기한 지남', 'bl'], exp: ['만기 지남', 'bl'], d7: ['만기 D-7', 'b7'], d30: ['만기 D-30', 'b30'], d60: ['만기 D-60', 'b60'], fu: ['후속 연락', 'bf'] };
const TABS = [['all', '전체'], ['new', '신규 문의'], ['ren', '갱신 안내'], ['fu', '후속 연락'], ['late', '기한 지남']];
const inTab = (x, t) => t === 'all' || (t === 'ren' && (/^d/.test(x.k) || x.k === 'exp')) || x.k === t;
let ttab = 'all', curItem = null;
const hasRenewal = c => D.cases.some(x => x.renew_of === c.id && x.status !== '취소');
const contactedToday = caseId => D.logs.find(l => l.case_id === caseId && l.kind === '연락' && kstDate(l.created_at) === today());
function todayItems() {
  const t = today(), items = [], seen = new Set();
  for (const c of D.cases.filter(mineC)) {
    let k = null, why = '';
    if (c.status === '요청') { k = 'new'; why = `${md(c.received)} 접수${c.request ? ' · ' + c.request : ''}`; }
    else if (OPEN.includes(c.status) && c.next_contact && c.next_contact <= t) { k = c.next_contact < t ? 'late' : 'fu'; why = `다음 연락일 ${md(c.next_contact)}${c.request ? ' · ' + c.request : ''}`; }
    else if (c.status === '완료' && c.expiry && !LONGK.includes(c.kind) && !hasRenewal(c)) {
      const dd = dDiff(c.expiry);
      if (dd >= -30 && dd <= 60) { k = dd < 0 ? 'exp' : dd <= 7 ? 'd7' : dd <= 30 ? 'd30' : 'd60'; why = `${c.insurer || ''} ${c.ins_type || ''} · 연 ${won(c.premium)}${dd < 0 ? ` · 만기 ${-dd}일 지남` : ''}`; }
    }
    if (k) { items.push({ k, c, why, id: 'c' + c.id }); seen.add(c.customer_id); }
  }
  for (const cu of D.customers.filter(x => x.owner === ME.id && x.next_contact && x.next_contact <= t && !seen.has(x.id))) {
    items.push({ k: cu.next_contact < t ? 'late' : 'fu', cu, why: `다음 연락일 ${md(cu.next_contact)}${cu.memo ? ' · ' + cu.memo : ''}`, id: 'u' + cu.id });
  }
  return items;
}
const itemName = x => x.c ? x.c.company : x.cu.name;
const itemTel = x => x.c ? (x.c.phone || (byId('customers', x.c.customer_id) || {}).phone || '') : x.cu.phone || '';
const itemDone = x => x.c ? contactedToday(x.c.id) : D.logs.find(l => l.customer_id === x.cu.id && !l.case_id && l.kind === '연락' && kstDate(l.created_at) === today());
function msg(x) {
  const c = x.c || {}, nm = (c.contact || (x.cu && x.cu.ceo) || '').replace(/\s*(대표|원장|사장|관장)$/, '');
  const h = `안녕하세요 ${nm ? nm + ' 대표' : '고객'}님, 올인슈 ${ME.name} 설계사입니다.\n`;
  if (/^d|exp/.test(x.k)) return h + `${c.company}의 ${c.ins_type} 보험이 ${md(c.expiry)}에 만기${x.k === 'exp' ? '되었습니다' : '됩니다'}.\n갱신 전에 올해 보험료를 여러 보험사로 비교해 드리려고 해요. 면적이나 영업 내용에 바뀐 점이 있으면 편하실 때 알려주세요.`;
  if (x.k === 'new') return h + `문의 주신 ${c.ins_type} 건으로 연락드렸습니다.\n여러 보험사로 비교 견적을 내드리려고 하는데, 필요한 내용 몇 가지만 확인되면 바로 정리해서 보내드릴게요. 통화 편하신 시간 알려주세요.`;
  return h + `${c.ins_type ? '문의 주신 ' + c.ins_type + ' 건으로 ' : ''}연락드렸습니다. 통화 편하신 시간 알려주세요.`;
}
const replyMails = () => D.mails.filter(m => m.direction === 'in' && !m.done && (isAdmin() || m.owner === ME.id || (m.case_id && caseMine(m.case_id))));
function renderToday() {
  const TT = todayItems();
  const n = TT.length, d = TT.filter(itemDone).length, nw = TT.filter(x => x.k === 'new' && !itemDone(x)).length, d7 = TT.filter(x => x.k === 'd7' && !itemDone(x)).length, late = TT.filter(x => (x.k === 'late' || x.k === 'exp') && !itemDone(x)).length;
  $('thead').textContent = `오늘 연락할 고객 ${n - d}곳`;
  $('tsub').textContent = !n ? '오늘 연락할 건이 없어요. 새 문의는 기록 → 문의 접수에 넣어 주세요.' : d === n ? '오늘 연락은 모두 끝났어요.' : nw ? `아직 연락 못 한 신규 문의 ${nw}건이 있어요. 문의 고객은 빨리 연락할수록 체결률이 높으니 가장 먼저 연락하세요.` : `만기 일주일 남은 고객 ${d7}곳${late ? `, 기한 지난 건 ${late}곳` : ''}부터 연락하세요.`;
  $('tmeter').innerHTML = n ? `<span style="width:${d / n * 100}%;background:var(--ok)"></span>` : '';
  $('tcount').textContent = n ? `${d} / ${n} 완료` : '';
  const rs = replyMails();
  $('treply').innerHTML = rs.length ? `<div class="rbox"><b>고객 회신 ${rs.length}건 도착</b>${rs.map(m => { const c = byId('cases', m.case_id) || {}; const nf = D.files.filter(f => f.mail_id === m.id).length; return `<button class="lrow" data-reply="${m.id}"><div class="t"><span class="badge bn">${m.read ? '회신' : '새 회신'}</span><b>${esc(c.company || m.addr)}</b><span class="kd">${esc(c.ins_type || '')}</span></div><div class="m">${kstTime(m.created_at)} · 첨부 ${nf}개${isAdmin() ? ' · 담당 ' + esc(nameOf(m.owner)) : ''}</div></button>`; }).join('')}</div>` : '';
  $('ttabs').innerHTML = TABS.map(([k, l]) => `<button data-k="${k}" aria-pressed="${k === ttab}">${l} ${TT.filter(x => inTab(x, k)).length}</button>`).join('');
  const order = ['new', 'late', 'exp', 'd7', 'fu', 'd30', 'd60'];
  const list = TT.filter(x => inTab(x, ttab)).sort((a, b) => (!!itemDone(a) - !!itemDone(b)) || order.indexOf(a.k) - order.indexOf(b.k));
  $('tlist').innerHTML = list.length ? list.map(x => {
    const [kl, kc] = KN[x.k], r = itemDone(x), c = x.c, tel = itemTel(x), ren = /^d|exp/.test(x.k);
    return `<article class="pc${r ? ' done' : ''}">
  <div class="hd"><span class="badge ${kc}">${kl}</span><b>${esc(itemName(x))}</b><span class="ind">${esc(c ? c.kind + ' · ' + (c.ins_type || '') : (x.cu.biz || '고객'))}</span></div>
  <div class="mt">${c && c.contact ? `<span>${esc(c.contact)}</span> · ` : ''}${c && c.expiry && ren ? `<span>만기 ${md(c.expiry)}</span> · ` : ''}<span>${esc(x.why)}</span></div>
  ${r ? `<div class="res">✓ ${esc(r.body)}</div>` : ''}
  <div class="acts${ren ? ' four' : ''}">${tel ? `<a href="tel:${esc(tel)}">전화<small class="num">${esc(tel)}</small></a>` : '<button disabled>전화번호 없음</button>'}<button data-copy="${x.id}">카톡 문구 복사</button>${ren ? `<button data-renew="${c.id}">갱신 안내 메일</button>` : c ? `<button data-open="${c.id}">대장에서 열기</button>` : ''}<button class="pri" data-rec="${x.id}">${r ? '다시 기록' : '결과 기록'}</button></div>
  <details class="msg"><summary>보낼 문구 미리보기</summary><p>${esc(msg(x))}</p></details>
 </article>`;
  }).join('') : '<p class="empty">이 분류에는 오늘 연락할 고객이 없어요.</p>';
}
$('ttabs').onclick = e => { const b = e.target.closest('button'); if (b) { ttab = b.dataset.k; renderToday(); } };
$('treply').onclick = e => { const b = e.target.closest('[data-reply]'); if (!b) return; const m = byId('mails', +b.dataset.reply); const c = byId('cases', m.case_id); if (c) { go('led'); openL(c, 'reply'); } };
$('tlist').onclick = async e => {
  const cp = e.target.closest('[data-copy]'), rc = e.target.closest('[data-rec]'), rn = e.target.closest('[data-renew]'), op = e.target.closest('[data-open]');
  const find = id => todayItems().find(x => x.id === id);
  if (rn) { openRenew(byId('cases', +rn.dataset.renew)); return; }
  if (op) { go('led'); openL(byId('cases', +op.dataset.open)); return; }
  if (cp) { const x = find(cp.dataset.copy); try { await navigator.clipboard.writeText(msg(x)); toast('문구를 복사했어요. 카톡에 붙여넣으세요'); } catch (_) { cp.closest('.pc').querySelector('details').open = true; toast('복사가 막혀 있어요. 미리보기에서 길게 눌러 복사하세요'); } }
  if (rc) { const x = find(rc.dataset.rec); openResult({ caseId: x.c ? x.c.id : null, custId: x.c ? x.c.customer_id : x.cu.id, name: itemName(x), expiry: x.c && x.c.expiry }); }
};

/* 결과 기록 시트 */
let rsel = '', dsel = '', resCtx = null;
function dueOpts() { const o = [['내일', addDays(today(), 1)], ['3일 후', addDays(today(), 3)], ['1주 후', addDays(today(), 7)]]; if (resCtx && resCtx.expiry && dDiff(resCtx.expiry) > 1) o.push(['만기 전날', addDays(resCtx.expiry, -1)]); o.push(['없음', '']); return o; }
function chips() { $('sh-r').innerHTML = RES.map(v => `<button aria-pressed="${v === rsel}">${v}</button>`).join(''); $('sh-d').innerHTML = dueOpts().map(([l]) => `<button aria-pressed="${l === dsel}">${l}</button>`).join(''); }
function openResult(ctx) { resCtx = ctx; rsel = ''; dsel = ''; $('sh-m').value = ''; $('sh-t').textContent = `${ctx.name} 결과 기록`; chips(); $('sheet').classList.add('on'); $('dim').classList.add('on'); }
$('sh-r').onclick = e => { const b = e.target.closest('button'); if (b) { rsel = b.textContent; chips(); } };
$('sh-d').onclick = e => { const b = e.target.closest('button'); if (b) { dsel = b.textContent; chips(); } };
$('sh-s').onclick = async () => {
  if (!rsel) { toast('연락 결과를 골라주세요'); return; }
  const memo = $('sh-m').value.trim(); if (pii(memo)) { toast('주민번호·계좌번호로 보이는 숫자는 적을 수 없어요'); return; }
  const due = (dueOpts().find(([l]) => l === dsel) || [])[1];
  const x = resCtx; closeSheets();
  await act(async () => {
    const c = x.caseId ? byId('cases', x.caseId) : null;
    await API.ins('logs', { owner: c ? c.owner : (byId('customers', x.custId) || {}).owner || ME.id, case_id: x.caseId, customer_id: x.custId, kind: '연락', body: rsel + (memo ? ' · ' + memo : '') + (due ? ` · 다음 연락 ${md(due)}` : '') });
    if (dsel) { if (c && OPEN.includes(c.status)) await API.upd('cases', c.id, { next_contact: due || null }); else if (x.custId) await API.upd('customers', x.custId, { next_contact: due || null }); }
    await reload();
    if ($('pane').classList.contains('on') && curCust) openCust(byId('customers', curCust.id));
  }, '기록했어요');
};
function closeSheets() { ['sheet', 'msheet', 'aisheet', 'qsheet'].forEach(id => $(id).classList.remove('on')); $('dim').classList.remove('on'); }
$('dim').onclick = closeSheets;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheets(); });

/* ---------- 접수 대장 ---------- */
let lstf = '전체';
const wideMQ = matchMedia('(min-width:900px)');
wideMQ.addEventListener('change', () => renderLed());
function lrows() {
  const q = $('lq').value.trim().replace(/\s/g, ''), k = $('lkind').value, mo = $('lmon').value, ow = $('lown').value;
  return myCases().filter(r => (!k || r.kind === k) && (!mo || monthKey(r.received) === mo) && (!ow || r.owner === ow) && (!q || [r.company, r.ins_type, r.phone, r.request, r.contact, r.email, r.policy_no].join(' ').replace(/\s/g, '').includes(q)));
}
const hasReply = r => D.mails.some(m => m.case_id === r.id && m.direction === 'in' && !m.done);
function fillLedFilters() {
  const ms = months().reverse();
  const cur = $('lmon').value; $('lmon').innerHTML = '<option value="">전체 기간</option>' + ms.map(m => `<option value="${m}"${m === cur ? ' selected' : ''}>${+m.slice(5)}월 접수 (${m.slice(0, 4)})</option>`).join('');
  const co = $('lown').value; $('lown').innerHTML = '<option value="">담당자 전체</option>' + PEOPLE.map(p => `<option value="${p.id}"${p.id === co ? ' selected' : ''}>${esc(p.name)}${p.active ? '' : ' (중지)'}</option>`).join('');
  $('lown').classList.toggle('hide', !isAdmin());
}
function renderLed() {
  fillLedFilters();
  const base = lrows(), cnt = k => k === '전체' ? base.length : base.filter(r => r.status === k).length;
  const list = base.filter(r => lstf === '전체' || r.status === lstf).sort((a, b) => (b.received || '').localeCompare(a.received || '') || b.id - a.id);
  $('lhead').textContent = isAdmin() ? '접수 대장 · 전체' : '접수 대장 · 내 담당';
  const rc = base.filter(hasReply).length;
  $('lsub').textContent = (rc ? `고객 회신이 온 건이 ${rc}건 있어요. ` : '') + `요청 ${cnt('요청')}건은 아직 손대지 않은 건이에요. 줄을 누르면 진행상황과 증권 정보를 바꿀 수 있어요.`;
  $('lst').innerHTML = ['전체', ...OPEN, '완료'].map(k => `<button data-k="${k}" aria-pressed="${k === lstf}">${k} ${cnt(k)}</button>`).join('');
  if (!list.length) { $('lbody').innerHTML = '<p class="empty">조건에 맞는 접수 건이 없어요. 새 문의는 기록 → 문의 접수에서 넣어요.</p>'; return; }
  const prem = r => LONGK.includes(r.kind) ? `월 ${won(r.premium)}` : r.premium ? won(r.premium) : '';
  if (wideMQ.matches) {
    $('lbody').innerHTML = `<div class="scroll"><table class="ltab"><thead><tr><th>접수일</th><th>작성자</th><th>업무 담당자</th><th>진행상황</th><th>구분</th><th>보험종목</th><th>회사/담당자</th><th>연락처</th><th>이메일</th><th>요청/문의사항</th><th>증권번호</th><th>보험사</th><th>계약일자</th><th>보험료</th><th>갱신만기일</th></tr></thead><tbody>${list.map(r => `<tr class="click" data-lid="${r.id}"><td class="num">${md(r.received)}</td><td>${esc(nameOf(r.writer))}</td><td>${esc(nameOf(r.owner))}${r.team && r.team.length ? `<span class="tm" title="공동 담당: ${esc(teamNames(r))}">+${r.team.length}</span>` : ''}</td><td><span class="${stc(r.status)}">${esc(r.status)}</span>${hasReply(r) ? '<span class="rdot">회신</span>' : ''}</td><td>${esc(r.kind)}</td><td>${esc(r.ins_type)}</td><td class="co">${esc(r.company)}${r.contact ? ' / ' + esc(r.contact) : ''}</td><td class="num">${esc(r.phone)}</td><td>${esc(r.email)}</td><td class="req">${esc(r.request)}</td><td class="num">${esc(r.policy_no)}</td><td>${esc(r.insurer)}</td><td class="num">${esc(r.contract_date || '')}</td><td class="num r">${prem(r)}</td><td class="num">${esc(r.expiry || '')}</td></tr>`).join('')}</tbody></table></div>`;
  } else {
    $('lbody').innerHTML = list.map(r => `<button class="lrow" data-lid="${r.id}"><div class="t"><span class="${stc(r.status)}">${esc(r.status)}</span>${hasReply(r) ? '<span class="rdot">회신 도착</span>' : ''}<b>${esc(r.company)}</b><span class="kd">${esc(r.kind)} · ${esc(r.ins_type)}</span></div><div class="m">${md(r.received)} 접수 · 작성 ${esc(nameOf(r.writer))} · 담당 ${esc(nameOf(r.owner))}${r.phone ? ' · ' + esc(r.phone) : ''}</div>${r.request ? `<div class="q">${esc(r.request)}</div>` : ''}${r.status === '완료' ? `<div class="m">${esc(r.insurer)} · ${prem(r)}${r.expiry ? ' · 만기 ' + esc(r.expiry) : ''}</div>` : ''}</button>`).join('');
  }
}
$('lst').onclick = e => { const b = e.target.closest('button'); if (b) { lstf = b.dataset.k; renderLed(); } };
['lq', 'lkind', 'lmon', 'lown'].forEach(id => $(id).addEventListener('input', renderLed));
$('lbody').onclick = e => { const it = e.target.closest('[data-lid]'); if (it) openL(byId('cases', +it.dataset.lid)); };

/* 접수 건 상세 */
let curL = null;
const fill = (id, vals, sel = []) => { $(id).innerHTML = vals.map(v => `<button type="button" aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join(''); };
const picked = id => [...$(id).querySelectorAll('[aria-pressed=true]')].map(b => b.textContent);
document.querySelectorAll('#pg-rec .chips:not([data-pick]), #lpane .chips[data-one]').forEach(g => g.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (g.dataset.one) g.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); else b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); }));
const isLong = () => LONGK.includes(picked('lp-kind')[0] || '');
function lpLong() { const L = isLong(); $('lp-long').classList.toggle('hide', !L); $('lp-prem-l').textContent = L ? '월 보험료(원)' : '보험료(원)'; $('lp-exp-l').textContent = L ? '만기일' : '갱신만기일'; $('lp-exp-h').textContent = L ? '계약일자와 보장기간(년)을 넣으면 자동 입력돼요. 100세·종신 만기는 비워둬도 돼요.' : '계약일자를 넣으면 1년 뒤로 자동 입력돼요.'; }
function calcExp() { const v = $('lp-ctr').value; if (!v) return; const tv = $('lp-term').value; if (isLong() && /세|종신/.test(tv)) { $('lp-exp').value = ''; return; } const yrs = isLong() ? (+tv || 0) : 1; if (!yrs) return; const [y, m, d] = v.split('-'); $('lp-exp').value = `${+y + yrs}-${m}-${d}`; }
$('lp-kind').addEventListener('click', lpLong); $('lp-ctr').addEventListener('change', calcExp); $('lp-term').addEventListener('change', calcExp);
async function openFile(f) { const w = window.open('', '_blank'); try { const u = await API.url(f.path); if (w) w.location = u; else location.href = u; } catch (e) { if (w) w.close(); toast('파일을 열지 못했어요: ' + e.message); } }
const fileChips = (fs, del) => fs.length ? `<div class="flist">${fs.map(f => `<span><button type="button" class="f" data-fid="${f.id}">📎 ${esc(f.name)}</button>${del ? `<button type="button" class="x" data-fdel="${f.id}" aria-label="${esc(f.name)} 지우기">×</button>` : ''}</span>`).join('')}</div>` : '';
function quotesHTML(qs) {
  return qs.map(q => { const rows = (q.rows || []).slice().sort((a, b) => a.p - b.p), fs = D.files.filter(f => f.quote_id === q.id); return `<div class="qbox"><div class="meta">${kstTime(q.created_at)} · ${esc(nameOf(q.owner))} · ${rows.length}사 비교</div>
 <table>${rows.map((r, i) => `<tr><td${i ? '' : ' class="low"'}>${esc(r.i)}${i ? '' : ' (최저)'}</td><td class="num${i ? '' : ' low'}">연 ${won(r.p)}</td></tr>`).join('')}</table>
 ${q.memo ? `<div style="font-size:14px;margin-top:6px">${esc(q.memo)}</div>` : ''}${fs.length ? fileChips(fs) : '<div class="hint">첨부 파일 없음</div>'}</div>`; }).join('');
}
function histHTML(logs, mails) {
  const ev = [...logs.map(l => ({ t: l.created_at, h: `${esc(l.kind === '연락' ? '연락 · ' : l.kind === '견적' ? '견적 · ' : l.kind === '청구' ? '청구 · ' : '')}${esc(l.body)}`, by: nameOf(l.owner) })),
    ...mails.filter(m => m.direction === 'out').map(m => ({ t: m.created_at, h: `메일 ${m.status === 'error' ? '<b style="color:var(--warn)">발송 실패</b>' : m.status === 'queued' ? '<b style="color:var(--warn)">발송 대기</b>' : m.status === 'manual' ? '직접 발송' : '발송'} · ${esc(m.subject || '')}`, by: '', cls: 'mail' }))]
    .sort((a, b) => (b.t || '').localeCompare(a.t || ''));
  return ev.length ? `<ul class="tl">${ev.slice(0, 40).map(e => `<li${e.cls ? ` class="${e.cls}"` : ''}>${e.h}<small>${kstTime(e.t)}${e.by ? ' · ' + esc(e.by) : ''}</small></li>`).join('')}</ul>` : '<p class="empty">아직 기록이 없어요.</p>';
}
function openL(r, focus) {
  if (!r) return; curL = r; $('lp-name').textContent = r.company;
  fill('lp-st', [...OPEN, '완료'], [r.status]); fill('lp-kind', KINDS, [r.kind]); lpLong();
  $('lp-own').innerHTML = (isAdmin() ? activePeople() : PEOPLE.filter(p => p.id === r.owner)).map(p => `<option value="${p.id}"${p.id === r.owner ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  $('lp-own').disabled = !isAdmin();
  $('lp-ins').innerHTML = '<option value="">고르기</option>' + INS.map(x => `<option${x === r.insurer ? ' selected' : ''}>${x}</option>`).join('') + (r.insurer && !INS.includes(r.insurer) ? `<option selected>${esc(r.insurer)}</option>` : '');
  $('lp-meta').textContent = `${r.received} 접수 · 작성자 ${nameOf(r.writer)}${r.channel ? ' · ' + r.channel + ' 문의' : ''}${r.renew_of ? ' · 갱신 건' : ''}`;
  [['lp-type', 'ins_type'], ['lp-co', 'company'], ['lp-pic', 'contact'], ['lp-tel', 'phone'], ['lp-mail', 'email'], ['lp-req', 'request'], ['lp-insp', 'insurer_person'], ['lp-pol', 'policy_no'], ['lp-ctr', 'contract_date'], ['lp-exp', 'expiry'], ['lp-next', 'next_contact']].forEach(([id, k]) => $(id).value = r[k] || '');
  $('lp-prem').value = r.premium || ''; $('lp-pay').value = r.pay_years || ''; $('lp-term').value = r.term || '';
  $('lp-pdf-r').classList.add('hide'); $('lp-form').querySelectorAll('.auto').forEach(x => x.classList.remove('auto')); $('lp-form').querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  const qs = D.quotes.filter(q => q.case_id === r.id || (r.customer_id && q.customer_id === r.customer_id && !q.case_id));
  $('lp-quotes').innerHTML = qs.length ? `<div class="sec">비교견적</div>${quotesHTML(qs)}` : '';
  renderLpFiles(r);
  LT = (Array.isArray(r.team) ? r.team : []).map(t => ({ id: t.id, share: +t.share || 0 })); renderTeam(r);
  $('lp-tmemo').value = r.team_memo || '';
  $('lp-hist').innerHTML = `<div class="sec">기록</div>${histHTML(D.logs.filter(l => l.case_id === r.id), D.mails.filter(m => m.case_id === r.id))}`;
  renderReplyBox(r);
  $('lp-del').classList.toggle('hide', !isAdmin());
  $('lpane').classList.add('on'); $('lp-back').focus();
  if (focus === 'reply') setTimeout(() => { const s = $('lp-reply'); if (s) s.scrollIntoView({ block: 'start' }); }, 200);
}
$('lp-back').onclick = () => $('lpane').classList.remove('on');
/* ---------- 공동 담당 (협업) ---------- */
let LT = [];
function renderTeam(r) {
  const canEdit = isAdmin() || r.owner === ME.id, own = $('lp-own').value || r.owner;
  const others = activePeople().filter(p => p.id !== own && !LT.some(t => t.id === p.id));
  $('lp-team').innerHTML = `<div class="tmrow"><b>${esc(nameOf(own))}</b><span class="kd">주 담당</span><span class="num tmpct">${Math.max(0, 100 - LT.reduce((a, t) => a + (+t.share || 0), 0))}%</span></div>` +
    LT.map((t, i) => `<div class="tmrow"><b>${esc(nameOf(t.id))}</b><span class="kd">공동</span>${canEdit ? `<input class="tmin" data-ti="${i}" inputmode="numeric" value="${t.share}" aria-label="${esc(nameOf(t.id))} 배분 %"><span>%</span><button type="button" class="x" data-tdel="${i}" aria-label="빼기">×</button>` : `<span class="num tmpct">${t.share}%</span>`}</div>`).join('') +
    (canEdit && others.length ? `<div class="tmadd"><select id="lp-tsel"><option value="">+ 공동 담당자 추가</option>${others.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>` : '') +
    (canEdit ? '' : '<div class="hint">공동 담당자는 이 건을 같이 보고 고칠 수 있어요. 배분은 주 담당자나 지점장이 정해요.</div>');
  const sel = $('lp-tsel'); if (sel) sel.onchange = () => { if (!sel.value) return; LT.push({ id: sel.value, share: 0 }); renderTeam(r); };
}
$('lp-team').addEventListener('input', e => { const i = e.target.dataset.ti; if (i == null) return; LT[+i].share = +e.target.value.replace(/[^\d]/g, '') || 0; const p = document.querySelector('#lp-team .tmpct'); if (p) p.textContent = Math.max(0, 100 - LT.reduce((a, t) => a + (+t.share || 0), 0)) + '%'; });
$('lp-team').addEventListener('click', e => { const d = e.target.closest('[data-tdel]'); if (!d) return; LT.splice(+d.dataset.tdel, 1); renderTeam(curL); });
$('lp-own').addEventListener('change', () => { LT = LT.filter(t => t.id !== $('lp-own').value); renderTeam(curL); });

/* ---------- 증권·계약 서류 보관 ---------- */
function renderLpFiles(r) {
  const pol = D.files.filter(f => f.case_id === r.id && f.kind === '증권');
  const etc = D.files.filter(f => f.case_id === r.id && f.kind !== '증권' && !f.quote_id && !f.mail_id);
  $('lp-polfiles').innerHTML = pol.length ? pol.map(f => `<div class="pfrow"><span>📄 ${esc(f.name)}<small>${kstDate(f.created_at)} · ${esc(nameOf(f.owner))}</small></span><button type="button" data-fid="${f.id}">열기</button><button type="button" data-fdl="${f.id}">내려받기</button>${isAdmin() ? `<button type="button" class="x" data-fdel="${f.id}" aria-label="${esc(f.name)} 지우기">×</button>` : ''}</div>`).join('') : '<p class="hint" style="margin:4px 0 0">아직 보관한 증권이 없어요.</p>';
  $('lp-files').innerHTML = etc.length ? `<div class="sec">보관 파일</div>${fileChips(etc, isAdmin())}` : '';
}
async function dlFile(f) { try { const u = await API.url(f.path, f.name); const a = document.createElement('a'); a.href = u; a.download = f.name; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { toast('내려받지 못했어요: ' + e.message); } }
document.addEventListener('click', e => { const d = e.target.closest('[data-fdl]'); if (d) dlFile(byId('files', +d.dataset.fdl)); });
$('lp-polup').onchange = async () => {
  const fs = [...$('lp-polup').files]; $('lp-polup').value = ''; if (!fs.length) return; const r = curL;
  await act(async () => { for (const f of fs) { const up = await API.upload(f, { kind: '증권', case_id: r.id, customer_id: r.customer_id, owner: r.owner }); if (up) D.files.unshift(up); } renderLpFiles(r); }, `증권·계약 서류 ${fs.length}개를 보관했어요`);
};

$('lpane').addEventListener('click', e => { const f = e.target.closest('[data-fid]'); if (f) { openFile(byId('files', +f.dataset.fid)); return; } const d = e.target.closest('[data-fdel]'); if (d) { const fl = byId('files', +d.dataset.fdel); if (confirmDel(fl.name)) act(async () => { await API.removeFile(fl); await reload(); openL(byId('cases', curL.id)); }, '파일을 지웠어요'); } });
const confirmDel = name => { const ok = window.prompt(`"${name}"을(를) 지우려면 "삭제"라고 입력하세요`); return ok && ok.trim() === '삭제'; };
$('lp-form').onsubmit = async e => {
  e.preventDefault(); const r = curL, st = picked('lp-st')[0] || r.status, kind = picked('lp-kind')[0] || r.kind, L = LONGK.includes(kind);
  const p = +$('lp-prem').value.replace(/[^\d]/g, '') || 0;
  const need = [['lp-ins', !!$('lp-ins').value], ['lp-prem', p > 0], ['lp-ctr', !!$('lp-ctr').value]];
  if (L) need.push(['lp-pay', !!$('lp-pay').value], ['lp-term', !!$('lp-term').value]);
  let ok = true; $('lp-form').querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  if (st === '완료') need.forEach(([id, v]) => { if (!v) { $(id).closest('.fl').classList.add('bad'); ok = false; } });
  if (pii($('lp-req').value)) { $('lp-req').closest('.fl').classList.add('bad'); ok = false; }
  if (!ok) { toast(st === '완료' ? (L ? '장기 상품 완료는 보험사, 월 보험료, 계약일자, 납입·보장기간이 필요해요' : '완료로 저장하려면 보험사, 보험료, 계약일자가 필요해요') : '입력 내용을 확인해 주세요'); return; }
  const was = r.status;
  const patch = { status: st, kind, ins_type: $('lp-type').value.trim(), company: $('lp-co').value.trim() || r.company, contact: $('lp-pic').value.trim(), phone: $('lp-tel').value.trim(), email: $('lp-mail').value.trim(), request: $('lp-req').value.trim(), insurer: $('lp-ins').value || null, insurer_person: $('lp-insp').value.trim(), policy_no: $('lp-pol').value.trim(), premium: p, contract_date: $('lp-ctr').value || null, expiry: $('lp-exp').value || null, pay_years: $('lp-pay').value || null, term: $('lp-term').value || null, next_contact: $('lp-next').value || null };
  if (isAdmin()) patch.owner = $('lp-own').value;
  if (isAdmin() || r.owner === ME.id) { const own = patch.owner || r.owner; patch.team = LT.filter(t => t.id && t.id !== own).map(t => ({ id: t.id, share: Math.max(0, Math.min(100, +t.share || 0)) })); if (patch.team.reduce((a, t) => a + t.share, 0) > 100) { toast('공동 담당 배분이 100%를 넘어요'); return; } }
  patch.team_memo = $('lp-tmemo').value.trim() || null;
  if (pii(patch.team_memo || '')) { toast('협업 메모에 주민번호·계좌번호로 보이는 숫자가 있어요'); return; }
  if (st === '완료') patch.next_contact = null;
  await act(async () => {
    await API.upd('cases', r.id, patch);
    if (st === '완료' && was !== '완료') await API.ins('logs', { owner: patch.owner || r.owner, case_id: r.id, customer_id: r.customer_id, kind: '체결', body: `${kind} 체결 · ${patch.insurer} ${L ? '월' : '연'} ${won(p)}${patch.expiry ? ' · 만기 ' + patch.expiry : ''}` });
    else if (st !== was) await API.ins('logs', { owner: patch.owner || r.owner, case_id: r.id, customer_id: r.customer_id, kind: '상태', body: `진행상황 ${was} → ${st}` });
    await reload(); $('lpane').classList.remove('on');
  }, st === '완료' && was !== '완료' ? `${patch.company} 완료 처리. 이번 달 실적에 반영됐어요` : '저장했어요');
};
$('lp-del').onclick = () => { const r = curL; if (!confirmDel(r.company + ' 접수 건')) return; act(async () => { await API.del('cases', r.id); await reload(); $('lpane').classList.remove('on'); }, '접수 건을 지웠어요'); };

/* 증권 PDF */
$('lp-pdf').addEventListener('change', async () => {
  const f = $('lp-pdf').files[0]; $('lp-pdf').value = ''; if (!f) return; const box = $('lp-pdf-r'); box.classList.remove('hide'); box.textContent = '증권을 읽는 중이에요…';
  let o = {};
  try { const t = await pdfText(f); if (t.replace(/\s/g, '').length >= 30) o = parsePolicy(t); } catch (_) { /* */ }
  const got = [];
  document.querySelectorAll('#lp-st button').forEach(b => b.setAttribute('aria-pressed', b.textContent === '완료'));
  if (o.ins && markAuto('lp-ins', o.ins)) got.push('보험사');
  let kindNote = '';
  if (o.long && !isLong()) { const nk = o.life ? '장기인보험' : '장기재물'; document.querySelectorAll('#lp-kind button').forEach(b => b.setAttribute('aria-pressed', b.textContent === nk)); lpLong(); kindNote = ` 보험기간이 1년보다 길어서 구분을 <b>${nk}</b>(으)로 바꿨어요. 아니면 구분을 다시 골라 주세요.`; }
  if (markAuto('lp-pol', o.pol)) got.push(o.polLab && o.polLab !== '증권번호' ? `증권번호(${o.polLab})` : '증권번호');
  if (markAuto('lp-prem', o.prem)) got.push('보험료');
  if (markAuto('lp-ctr', o.ctr)) got.push('계약일자');
  if (markAuto('lp-exp', o.exp)) got.push('만기일'); else calcExp();
  if (isLong()) { if (markAuto('lp-pay', o.pay)) got.push('납입기간'); if (markAuto('lp-term', o.term)) got.push('보장기간'); }
  const up = await act(() => API.upload(f, { kind: '증권', case_id: curL.id, customer_id: curL.customer_id, owner: curL.owner }));
  if (up) { D.files.unshift(up); renderLpFiles(curL); }
  const alt = (o.polCand || []).length > 1 ? `<div class="polalt">증권번호 후보: ${o.polCand.map(c => `<button type="button" data-pol="${esc(c.v)}">${esc(c.lab)} ${esc(c.v)}</button>`).join('')}</div>` : '';
  box.innerHTML = (got.length ? `<b>${got.join(', ')}</b>을(를) 채웠어요. 파란 칸을 확인하고 저장을 누르세요.${up ? ' 증권 파일도 보관했어요.' : ''}` : `<b>내용을 자동으로 읽지 못했어요.</b> 직접 입력해 주세요.${up ? ' 증권 파일은 보관했어요.' : ''}`) + kindNote + alt;
});
$('lp-pdf-r').addEventListener('click', e => { const b = e.target.closest('[data-pol]'); if (!b) return; $('lp-pol').value = b.dataset.pol; $('lp-pol').classList.add('auto'); toast('증권번호를 바꿨어요'); });
function markAuto(id, v) { const el = $(id); if (v === undefined || v === null || v === '') return false; if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === String(v) || o.text === String(v))) return false; el.value = v; el.classList.add('auto'); el.addEventListener('input', () => el.classList.remove('auto'), { once: true }); return true; }

/* 고객 회신 */
const RULES = [[/사업자등록증|고유번호증/, /사업자|고유번호/], [/손익계산서|과세표준|과세증명|매출/, /손익|부가세|과세|매출/], [/설문서|질문서/, /설문|질문/], [/건축물대장|임대차|면적/, /건축물|임대차|면적/]];
const short = d => d.replace(/\s*[\[\(].*$/, '').replace(/:.*$/, '').trim();
function renderReplyBox(r) {
  const ms = D.mails.filter(m => m.case_id === r.id && m.direction === 'in').sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  if (!ms.length) { $('lp-reply').innerHTML = ''; return; }
  const docs = (r.docs_sent && r.docs_sent.docs) || [];
  $('lp-reply').innerHTML = ms.map((m, idx) => {
    const fs = D.files.filter(f => f.mail_id === m.id), chk = m.doc_check || {};
    const stOf = d => chk[d] === undefined ? 'q' : chk[d] ? 'y' : 'n';
    const q = docs.filter(d => stOf(d) === 'q'), miss = docs.filter(d => stOf(d) === 'n');
    return `<div class="sec">고객 회신 <span class="st st-완료" style="margin-left:6px">${m.done ? '처리 끝' : m.read ? '확인함' : '새 회신'}</span></div>
 <div class="rp"><div class="kd">${kstTime(m.created_at)} · ${esc(m.addr)}</div><b style="display:block;margin:4px 0">${esc(m.subject)}</b><p style="white-space:pre-wrap;margin:0">${esc((m.body || '').slice(0, 2000))}</p>
 <div class="lb2" style="margin-top:10px">받은 첨부파일 ${fs.length}개</div>${fileChips(fs)}
 ${docs.length && !m.done ? `<div class="lb2" style="margin-top:10px">요청한 서류 체크 <small style="font-weight:400;color:var(--mute)">파일을 열어보고 눌러서 받음/안 옴 체크</small></div><div class="ck">${docs.map(d => { const s = stOf(d); return `<button type="button" class="ckb ${s}" data-mid="${m.id}" data-doc="${esc(d)}"><span class="ic">${s === 'y' ? '✓' : s === 'n' ? '✗' : '?'}</span>${esc(short(d))}<small>${s === 'y' ? '받음' : s === 'n' ? '아직 안 옴' : '눌러서 체크'}</small></button>`; }).join('')}</div>` : ''}
 ${m.done ? '' : `<div class="acts" style="grid-template-columns:repeat(2,minmax(0,1fr))">${miss.length && !q.length ? `<button type="button" class="pri" data-more="${m.id}">빠진 서류 ${miss.length}개 다시 요청</button>` : q.length && docs.length ? `<button type="button" disabled class="pri" style="opacity:.5">서류 ${q.length}개 체크 남음</button>` : '<span></span>'}<button type="button" data-mdone="${m.id}"${!miss.length && !q.length ? ' class="pri"' : ''}>${docs.length ? '서류 다 받음 · 처리 끝' : '확인 끝'}</button></div>`}</div>`;
  }).join('');
  ms.filter(m => !m.read).forEach(m => { m.read = true; API.upd('mails', m.id, { read: true }).catch(() => { }); });
}
$('lp-reply').addEventListener('click', async e => {
  const d = e.target.closest('[data-doc]'), mo = e.target.closest('[data-more]'), dn = e.target.closest('[data-mdone]');
  if (d) { const m = byId('mails', +d.dataset.mid), chk = { ...(m.doc_check || {}) }, k = d.dataset.doc, s = chk[k] === undefined ? 'q' : chk[k] ? 'y' : 'n'; chk[k] = s !== 'y'; m.doc_check = chk; renderReplyBox(curL); API.upd('mails', m.id, { doc_check: chk }).catch(er => toast(er.message)); return; }
  if (mo) { const m = byId('mails', +mo.dataset.more); const miss = ((curL.docs_sent || {}).docs || []).filter(x => (m.doc_check || {})[x] === false); openMail(curL, 'more', miss); return; }
  if (dn) { const m = byId('mails', +dn.dataset.mdone); await act(async () => { await API.upd('mails', m.id, { done: true, read: true }); await API.ins('logs', { owner: curL.owner, case_id: curL.id, customer_id: curL.customer_id, kind: '메일', body: '고객 회신 처리 끝 (서류 수령)' }); await reload(); openL(byId('cases', curL.id)); }, '처리 끝으로 표시했어요'); }
});
$('mailChk').onclick = () => act(async () => {
  const before = replyMails().length; await reload(); const st = await checkRelay(); const n = replyMails().length - before;
  if (!st.alive) toast('사무실 PC가 꺼져 있어 회신을 가져오지 못하고 있어요' + (st.ago != null ? ` (마지막 연결 ${st.ago}분 전)` : ''));
  else toast((n > 0 ? `새 고객 회신 ${n}건이 있어요. ` : '새로 온 고객 회신이 없어요. ') + (st.imapAgo != null ? `메일함 확인 ${st.imapAgo}분 전` : ''));
});

/* ---------- 사무실 PC 메일 중계 상태 ---------- */
const mineQ = st => D.mails.filter(m => m.direction === 'out' && m.status === st && (isAdmin() || m.owner === ME.id));
let RELAY = { alive: true };
async function checkRelay() {
  let v = null; try { v = await API.setting('relay_seen'); } catch (_) { }
  const ago = v && v.at ? Math.floor((Date.now() - Date.parse(v.at)) / 60e3) : null;
  const imapAgo = v && v.imap_at ? Math.floor((Date.now() - Date.parse(v.imap_at)) / 60e3) : null;
  RELAY = { alive: ago != null && ago < 3, ago, imapAgo, v };
  const q = mineQ('queued').length, e = mineQ('error').length, bar = $('relayBar');
  let txt = '', bad = false;
  if (e) { txt = `메일 ${e}건을 보내지 못했어요.`; bad = true; }
  if (q && !RELAY.alive) txt = `사무실 PC가 꺼져 있어 메일 ${q}건이 발송 대기 중이에요.` + (e ? ` 실패 ${e}건.` : '');
  else if (!txt && !RELAY.alive && isAdmin()) txt = '사무실 PC 메일 중계가 꺼져 있어요' + (ago != null ? ` (마지막 연결 ${ago < 120 ? ago + '분' : Math.floor(ago / 60) + '시간'} 전)` : ' (아직 연결 안 됨)') + '. 메일이 나가지 않아요.';
  $('relayTxt').textContent = txt; bar.classList.toggle('hide', !txt); bar.classList.toggle('bad', bad || (!RELAY.alive && q > 0));
  $('relayBtn').classList.toggle('hide', !(q || e));
  return RELAY;
}
let polling = false;
async function pollMails() {
  if (polling || !ME) return;
  polling = true;
  try {
    const prevQ = new Set(mineQ('queued').map(m => m.id)), prevIn = new Set(D.mails.filter(m => m.direction === 'in').map(m => m.id)), prevF = new Set(D.files.map(f => f.id));
    const [mails, files] = await Promise.all([API.mails(), API.files()]);
    D.mails = mails; D.files = files;
    // 새 고객 회신·첨부가 들어왔으면 화면을 바로 다시 그려요 (첨부는 회신보다 조금 늦게 올 수 있어요)
    const newIn = replyMails().filter(m => !prevIn.has(m.id)), newF = files.filter(f => f.mail_id && !prevF.has(f.id));
    if (newIn.length || newF.length) {
      renderAll();
      if (curL && $('lpane').classList.contains('on') && [...newIn, ...newF].some(x => x.case_id === curL.id)) renderReplyBox(curL);
    }
    const sent = D.mails.filter(m => prevQ.has(m.id) && m.status === 'sent').length, fail = D.mails.filter(m => prevQ.has(m.id) && m.status === 'error').length;
    if (sent || fail) { renderAll(); toast(fail ? `메일 ${fail}건을 보내지 못했어요. 위 알림에서 확인해 주세요` : `대기하던 메일 ${sent}건이 발송됐어요`); }
    if (newIn.length) { const c = byId('cases', newIn[0].case_id) || {}; toast(`새 고객 회신이 왔어요: ${c.company || newIn[0].addr}${newIn.length > 1 ? ` 외 ${newIn.length - 1}건` : ''}`); }
    await checkRelay();
  } catch (_) { } finally { polling = false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && ME) pollMails(); });
$('relayBtn').onclick = () => openQueue();
$('q-close').onclick = () => closeSheets();
function openQueue() {
  const list = [...mineQ('error'), ...mineQ('queued')];
  $('q-info').textContent = RELAY.alive ? '실패한 메일은 "다시 보내기"를 누르거나 네이트에서 직접 보내세요.' : '사무실 PC가 켜지면 대기 메일은 자동으로 나가요. 급하면 "네이트에서 직접 보내기"를 누르세요.';
  $('q-list').innerHTML = list.length ? list.map(m => `<div class="qm"><div class="t">${m.status === 'error' ? '<b style="color:var(--warn)">실패</b>' : '<b style="color:var(--warn)">대기</b>'} · ${esc((byId('cases', m.case_id) || {}).company || '')} ${esc(m.subject || '')}</div>
    <div class="s">${esc(m.addr)} · ${kstTime(m.created_at)}${m.file_ids && m.file_ids.length ? ` · 첨부 ${m.file_ids.length}개` : ''}${m.error ? `<br>사유: ${esc(m.error)}` : ''}</div>
    <div class="b">${m.status === 'error' ? `<button data-q="retry" data-id="${m.id}">다시 보내기</button>` : ''}<button data-q="nate" data-id="${m.id}">네이트에서 직접 보내기</button><button data-q="copy" data-id="${m.id}">본문 복사</button></div></div>`).join('') : '<p class="hint">보내지 못한 메일이 없어요.</p>';
  $('qsheet').classList.add('on'); $('dim').classList.add('on');
}
$('q-list').addEventListener('click', async e => {
  const b = e.target.closest('button[data-q]'); if (!b) return;
  const m = D.mails.find(x => x.id === +b.dataset.id); if (!m) return;
  const txt = `받는 사람: ${m.addr}\n제목: ${m.subject || ''}\n\n${m.body || ''}`;
  if (b.dataset.q === 'copy') { try { await navigator.clipboard.writeText(txt); toast('받는 사람·제목·본문을 복사했어요'); } catch (_) { toast('복사하지 못했어요'); } return; }
  if (b.dataset.q === 'retry') { await act(async () => { await API.upd('mails', m.id, { status: 'queued', error: null }); D.mails = await API.mails(); await checkRelay(); openQueue(); }, RELAY.alive ? '다시 보내기를 요청했어요' : '대기 목록에 넣었어요. 사무실 PC가 켜지면 나가요'); return; }
  if (b.dataset.q === 'nate') {
    try { await navigator.clipboard.writeText(txt); } catch (_) { }
    window.open('https://mail.nate.com', '_blank', 'noopener');
    if (window.confirm('네이트 메일 창을 열었어요. 받는 사람·제목·본문은 복사해 뒀어요 (붙여넣기).' + (m.file_ids && m.file_ids.length ? ` 첨부 ${m.file_ids.length}개는 접수 건에서 내려받아 붙여 주세요.` : '') + '\n\n네이트에서 보낸 뒤 [확인]을 누르면 "직접 발송"으로 기록하고 대기에서 빼요.')) {
      await act(async () => {
        await API.upd('mails', m.id, { status: 'manual', error: null });
        if (m.case_id) await API.ins('logs', { owner: m.owner, case_id: m.case_id, customer_id: m.customer_id, kind: '메일', body: `메일 직접 발송 (네이트에서) · ${m.addr}` });
        await reload(); await checkRelay(); openQueue();
      }, '직접 발송으로 기록했어요');
    }
  }
});

/* ---------- 메일 보내기 ---------- */
let MS = null; // {mode, c, tpl, docsOn:[], att:Set(file id), extra:[file rows]}
const normName = s => String(s || '').toLowerCase().replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[\s_+\-\[\]\(\)]/g, '');
const forms = () => D.files.filter(f => f.kind === '양식');
const formFor = name => { const n = String(name).normalize('NFC'); return forms().find(f => String(f.name).normalize('NFC') === n) || forms().find(f => normName(String(f.name).normalize('NFC')) === normName(n)); };
const rawTpl = () => MS.mode === 'doc' && MS.tpl && MS.tpl.b; // 네이트 원문 그대로 쓰는 양식
function mailBody() {
  const c = MS.c, who = ME.name;
  if (MS.mode === 'renew') {
    const sel = RENEW_D.filter(d => MS.docsOn.includes(d)), nm = (c.contact || '').trim();
    return `안녕하세요, ${nm ? nm + '님' : c.company + ' 담당자님'}.\n보험대리점 올인슈 ${who}입니다.\n\n${c.company}에 가입하신 보험의 만기가 다가와 갱신 안내드립니다.\n\n■ 현재 계약\n- 보험사: ${c.insurer || ''}\n- 보험 종류: ${c.ins_type || ''}\n- 만기일: ${c.expiry || ''}\n- 현재 보험료: 연 ${won(c.premium)}\n\n■ 확인 부탁드릴 내용\n${sel.map(d => '- ' + d).join('\n')}\n\n변경사항이 없으면 "변경 없음"으로 회신 주셔도 됩니다. 확인되는 대로 보험사별 갱신 견적을 비교해서 보내드리겠습니다.\n\n감사합니다.\n올인슈 ${who} 드림`;
  }
  if (MS.mode === 'free') return `안녕하세요, ${c.contact || c.company + ' 담당자'}님.\n보험대리점 올인슈 ${who}입니다.\n\n\n\n감사합니다.\n올인슈 ${who} 드림`;
  if (rawTpl()) return MS.tpl.b;
  const t = MS.tpl || GEN, sel = t.d.filter(d => MS.docsOn.includes(d)), at = attNames();
  const intro = MS.mode === 'more' ? '보내주신 서류 잘 받았습니다. 아래 서류만 추가로 보내주시면 바로 진행하겠습니다.' : `문의 주신 ${t.n || c.ins_type} 관련 필요서류 안내드립니다.`;
  return `안녕하세요, ${c.contact || c.company + ' 담당자'}님.\n보험대리점 올인슈 ${who}입니다.\n\n${intro}\n\n■ 요청서류\n${sel.map(d => '- ' + d).join('\n')}\n` + (t.x && MS.mode !== 'more' ? `\n${t.x}\n` : '') + (at.length ? `\n■ 첨부파일\n${at.map(a => '- ' + a).join('\n')}\n` : '') + `\n확인하시어 회신 주시면 보험사별 보험료 비교하여 안내드리겠습니다.\n\n감사합니다.\n올인슈 ${who} 드림`;
}
function attCands() {
  const out = [], seen = new Set();
  const add = (f, label) => { if (!f || seen.has(f.id)) return; seen.add(f.id); out.push({ f, label: label || f.name }); };
  if (MS.mode === 'doc' && MS.tpl) MS.tpl.a.forEach(a => add(formFor(a), a));
  MS.extra.forEach(f => add(f));
  D.files.filter(f => f.case_id === MS.c.id && (f.kind === '견적' || f.kind === '증권' || f.kind === '기타')).forEach(f => add(f));
  return out;
}
const attNames = () => attCands().filter(x => MS.att.has(x.f.id)).map(x => x.f.name);
function mailRefresh(keepText) {
  const t = MS.tpl || GEN;
  $('ms-tplw').classList.toggle('hide', MS.mode !== 'doc');
  $('ms-docsw').classList.toggle('hide', MS.mode === 'free');
  $('ms-docsl').textContent = rawTpl() ? '회신 때 확인할 서류 (본문은 안 바뀌어요. 아래에서 직접 고치세요)' : '필요서류 (눌러서 빼거나 넣기)';
  const docList = MS.mode === 'renew' ? RENEW_D : MS.mode === 'more' ? MS.docsOn.concat(t.d.filter(d => !MS.docsOn.includes(d))) : t.d;
  $('ms-docs').innerHTML = docList.map(d => `<button type="button" aria-pressed="${MS.docsOn.includes(d)}">${esc(d)}</button>`).join('');
  const cands = attCands(), missingForms = MS.mode === 'doc' && MS.tpl ? MS.tpl.a.filter(a => !formFor(a)) : [];
  $('ms-att').innerHTML = (cands.length ? cands.map(x => `<button type="button" class="f" data-att="${x.f.id}" aria-pressed="${MS.att.has(x.f.id)}">📎 ${esc(x.f.name)}</button>`).join('') : '') + (missingForms.length ? `<span class="hint" style="display:block;width:100%">양식 파일이 아직 없어요: ${missingForms.map(esc).join(', ')} ${isAdmin() ? '(설정 → 메일 첨부 양식 파일에서 올리면 자동 첨부돼요)' : '(지점장에게 양식 파일을 올려 달라고 하세요)'}</span>` : '') + (!cands.length && !missingForms.length ? '<span class="hint">첨부파일 없음</span>' : '');
  if (!keepText) {
    $('ms-sub').value = MS.mode === 'renew' ? `[올인슈] ${MS.c.company} ${MS.c.ins_type || ''} 갱신 안내드립니다 (만기 ${md(MS.c.expiry)})` : MS.mode === 'more' ? `[올인슈] ${(MS.tpl || { n: MS.c.ins_type }).n || MS.c.ins_type} 추가 서류 요청드립니다.` : MS.mode === 'free' ? `[올인슈] ${MS.c.company} 안내드립니다.` : t.s || `[올인슈] ${t.n || MS.c.ins_type} 필요서류 안내드립니다.`;
    $('ms-body').value = mailBody();
  }
}
function openMail(c, mode, docs) {
  const t = mode === 'renew' ? null : tplFor(c.ins_type);
  MS = { mode, c, tpl: t, docsOn: mode === 'renew' ? [...RENEW_D] : docs ? [...docs] : [...(t || GEN).d], att: new Set(), extra: [] };
  if (mode === 'doc' && t) t.a.forEach(a => { const f = formFor(a); if (f) MS.att.add(f.id); });
  $('ms-t').textContent = { doc: '필요서류 메일', renew: '갱신 안내 메일', more: '추가 서류 요청 메일', free: '메일 쓰기' }[mode];
  $('ms-tpl').value = t ? String(TPL.indexOf(t)) : '';
  $('ms-to').value = c.email || '';
  $('ms-from').textContent = API.demo ? '체험 모드라 실제로 보내지지 않고 기록만 남아요.' : '보내기를 누르면 올인슈 네이트 메일 주소로 바로 발송되고, 대장에 기록이 남아요.';
  mailRefresh();
  $('msheet').classList.add('on'); $('dim').classList.add('on');
  if (mode === 'doc' && !t) toast('맞는 양식을 못 찾았어요. 위에서 양식을 골라주세요');
  else if (!c.email) toast('이메일 주소가 없어요. 받는 사람에 넣어 주세요');
}
$('ms-tpl').innerHTML = '<option value="">기본 양식</option>' + TPL.map((t, i) => `<option value="${i}">${esc(t.n)}</option>`).join('');
$('ms-tpl').onchange = () => { MS.tpl = $('ms-tpl').value === '' ? null : TPL[+$('ms-tpl').value]; const t = MS.tpl || GEN; MS.docsOn = [...t.d]; MS.att = new Set([...MS.att].filter(id => !forms().some(f => f.id === id))); t.a.forEach(a => { const f = formFor(a); if (f) MS.att.add(f.id); }); mailRefresh(); };
$('ms-docs').onclick = e => { const b = e.target.closest('button'); if (!b) return; const d = b.textContent; MS.docsOn = MS.docsOn.includes(d) ? MS.docsOn.filter(x => x !== d) : [...MS.docsOn, d]; const s = $('ms-sub').value; mailRefresh(!!rawTpl()); $('ms-sub').value = s; };
$('ms-att').onclick = e => { const b = e.target.closest('[data-att]'); if (!b) return; const id = +b.dataset.att; MS.att.has(id) ? MS.att.delete(id) : MS.att.add(id); const s = $('ms-sub').value; mailRefresh(!!rawTpl()); $('ms-sub').value = s; };
$('ms-up').onchange = async () => { const fs = [...$('ms-up').files]; $('ms-up').value = ''; for (const f of fs) { const up = await act(() => API.upload(f, { kind: '기타', case_id: MS.c.id, customer_id: MS.c.customer_id, owner: MS.c.owner })); if (up) { D.files.unshift(up); MS.extra.push(up); MS.att.add(up.id); } } const s = $('ms-sub').value; mailRefresh(!!rawTpl()); $('ms-sub').value = s; };
$('ms-x').onclick = closeSheets;
document.querySelectorAll('#msheet [data-cp]').forEach(b => b.onclick = async () => { const el = $(b.dataset.cp), v = el.value; try { await navigator.clipboard.writeText(v); toast('복사했어요. 네이트 메일에 붙여넣으세요'); } catch (_) { el.select(); toast('복사가 막혀 있어요. 칸을 길게 눌러 복사하세요'); } });
async function prepRenewCase() {
  // 갱신 안내: 갱신 접수 건을 만들고 그 건으로 메일을 보내요
  const o = MS.c;
  if (MS.mode !== 'renew') return o;
  if (MS.renewCase) return MS.renewCase;
  const exist = D.cases.find(x => x.renew_of === o.id && x.status !== '취소');
  const rc = exist || await API.ins('cases', { owner: o.owner, writer: ME.id, customer_id: o.customer_id, status: '진행 중', kind: '갱신', ins_type: o.ins_type, company: o.company, contact: o.contact, phone: o.phone, email: $('ms-to').value.trim(), insurer: o.insurer, renew_of: o.id, request: `만기 ${o.expiry} · ${o.insurer || ''} 연 ${won(o.premium)} · 갱신 안내` });
  MS.renewCase = rc; return rc;
}
$('ms-done').onclick = async () => {
  const to = $('ms-to').value.trim();
  if (!isEmail(to)) { toast('받는 사람 이메일 주소를 확인해 주세요'); $('ms-to').focus(); return; }
  if (pii($('ms-body').value)) { toast('본문에 주민번호·계좌번호로 보이는 숫자가 있어요'); return; }
  const label = { doc: '필요서류 메일', renew: '갱신 안내 메일', more: '추가 서류 요청 메일', free: '메일' }[MS.mode];
  const r = await act(async () => {
    const target = await prepRenewCase();
    const res = await API.fn('mail-send', { case_id: target.id, to, subject: $('ms-sub').value, body: $('ms-body').value, file_ids: [...MS.att], docs: MS.mode === 'free' ? [] : MS.docsOn, label });
    return { res, target };
  });
  if (!r) { await reload().catch(() => { }); return; }
  closeSheets(); await reload(); toast(r.res && r.res.relay === false ? `사무실 PC가 꺼져 있어 ${label}이 대기 중이에요. 켜지면 자동으로 나가요` : `${label} 발송을 요청했어요. 1분 안에 나가요`); checkRelay();
  if (MS.mode !== 'renew' && $('lpane').classList.contains('on')) openL(byId('cases', r.target.id));
};
$('ms-manual').onclick = async () => {
  const label = { doc: '필요서류 메일', renew: '갱신 안내 메일', more: '추가 서류 요청 메일', free: '메일' }[MS.mode];
  await act(async () => {
    const target = await prepRenewCase();
    const patch = { docs_sent: { at: new Date().toISOString(), docs: MS.mode === 'free' ? [] : MS.docsOn, files: attNames(), manual: true } };
    if (target.status === '요청') patch.status = '진행 중'; const to = $('ms-to').value.trim(); if (!target.email && isEmail(to)) patch.email = to;
    await API.upd('cases', target.id, patch);
    await API.ins('logs', { owner: target.owner, case_id: target.id, customer_id: target.customer_id, kind: '메일', body: `${label} 직접 발송 (네이트에서)` });
    closeSheets(); await reload();
  }, '직접 보낸 것으로 기록했어요');
};
$('lp-mailbtn').onclick = () => { syncLpForMail(); openMail(curL, 'doc'); };
$('lp-freemail').onclick = () => { syncLpForMail(); openMail(curL, 'free'); };
function syncLpForMail() { const m = $('lp-mail').value.trim(), t = $('lp-type').value.trim(), p = $('lp-pic').value.trim(); if (m) curL.email = m; if (t) curL.ins_type = t; if (p) curL.contact = p; }
function openRenew(c) { if (c) openMail(c, 'renew'); }

/* ---------- 내 고객 ---------- */
let shown = 30, curCust = null;
function custInfo(cu) {
  const cs = D.cases.filter(c => c.customer_id === cu.id);
  const live = cs.filter(c => c.status === '완료' && c.expiry && !LONGK.includes(c.kind) && !hasRenewal(c)).sort((a, b) => a.expiry.localeCompare(b.expiry));
  const next = live.find(c => dDiff(c.expiry) >= -30) || null;
  return { cs, next, open: cs.filter(c => OPEN.includes(c.status)).length };
}
function custList() {
  const q = $('q').value.trim().replace(/\s/g, ''), fe = $('f-exp').value, fo = $('f-own').value;
  return D.customers.filter(c => (isAdmin() ? (!fo || c.owner === fo) : c.owner === ME.id) && (!q || [c.name, c.ceo, c.phone, c.biz].join('').replace(/\s/g, '').includes(q)))
    .map(c => ({ c, i: custInfo(c) }))
    .filter(({ i }) => !fe || (fe === 'none' ? !i.next : i.next && dDiff(i.next.expiry) <= +fe * 30))
    .sort((a, b) => (a.i.next ? a.i.next.expiry : '9999').localeCompare(b.i.next ? b.i.next.expiry : '9999') || a.c.name.localeCompare(b.c.name));
}
function renderCust() {
  const all = D.customers.filter(c => isAdmin() || c.owner === ME.id), list = custList(), m1 = all.filter(c => { const n = custInfo(c).next; return n && dDiff(n.expiry) <= 30; }).length;
  $('chead').textContent = isAdmin() ? `전체 고객 ${all.length}곳` : `내 고객 ${all.length}곳`;
  $('csub').textContent = `한 달 안에 만기되는 고객이 ${m1}곳이에요.` + (isAdmin() ? ' 고객을 눌러 담당자를 바꿀 수 있어요.' : '');
  const co = $('f-own').value; $('f-own').innerHTML = '<option value="">담당자 전체</option>' + PEOPLE.map(p => `<option value="${p.id}"${p.id === co ? ' selected' : ''}>${esc(p.name)}</option>`).join(''); $('f-own').classList.toggle('hide', !isAdmin());
  $('ccount').textContent = `${list.length}곳`;
  $('clist').innerHTML = list.length ? list.slice(0, shown).map(({ c, i }) => { const n = i.next, dd = n ? dDiff(n.expiry) : null; return `<button class="cr" data-cid="${c.id}"><b>${esc(c.name)}</b><span class="meta">${esc(c.biz || '')}${n ? ' · ' + esc(n.insurer || '') + ' ' + esc(n.ins_type || '') : ''}${i.open ? ` · 진행 중 ${i.open}건` : ''}${isAdmin() ? ' · 담당 ' + esc(nameOf(c.owner)) : ''}</span><span class="r">${n ? `<b class="num${dd <= 30 ? ' soon' : ''}">만기 ${md(n.expiry)}</b><span class="num">${dd < 0 ? `${-dd}일 지남` : 'D-' + dd}</span>` : '<span class="num">계약 없음</span>'}</span></button>`; }).join('') : '<p class="empty" style="padding:16px">조건에 맞는 고객이 없어요.</p>';
  $('cmore').classList.toggle('hide', list.length <= shown); $('cmore').textContent = `더 보기 (${list.length - shown}곳 남음)`;
}
['q', 'f-exp', 'f-own'].forEach(id => $(id).addEventListener('input', () => { shown = 30; renderCust(); }));
$('cmore').onclick = () => { shown += 30; renderCust(); };
$('clist').onclick = e => { const b = e.target.closest('[data-cid]'); if (b) openCust(byId('customers', +b.dataset.cid)); };
$('p-back').onclick = () => { $('pane').classList.remove('on'); curCust = null; };
function openCust(cu) {
  if (!cu) return; curCust = cu; const i = custInfo(cu); $('p-name').textContent = cu.name;
  const qs = D.quotes.filter(q => q.customer_id === cu.id), fs = D.files.filter(f => f.customer_id === cu.id && f.kind !== '회신' && f.kind !== '증권' && !f.quote_id), pol = D.files.filter(f => f.customer_id === cu.id && f.kind === '증권');
  $('p-body').innerHTML = `<div class="acts" style="margin:0 0 14px">${cu.phone ? `<a href="tel:${esc(cu.phone)}">전화<small class="num">${esc(cu.phone)}</small></a>` : '<button disabled>전화번호 없음</button>'}<button id="p-new">새 문의 접수</button><button class="pri" id="p-rec">결과 기록</button></div>
 <section class="card"><h2>기본 정보</h2><form class="fm" id="p-form" novalidate style="border:0;padding:0">
  <div class="two"><div class="fl"><label for="p-nm">고객명</label><input id="p-nm" value="${esc(cu.name)}"></div><div class="fl"><label for="p-ceo">대표자/담당자</label><input id="p-ceo" value="${esc(cu.ceo || '')}"></div></div>
  <div class="two"><div class="fl"><label for="p-tel">연락처</label><input id="p-tel" type="tel" value="${esc(cu.phone || '')}"></div><div class="fl"><label for="p-em">이메일</label><input id="p-em" inputmode="email" value="${esc(cu.email || '')}"></div></div>
  <div class="two"><div class="fl"><label for="p-biz">업종</label><input id="p-biz" value="${esc(cu.biz || '')}"></div><div class="fl"><label for="p-nx">다음 연락일</label><input id="p-nx" type="date" value="${esc(cu.next_contact || '')}"></div></div>
  <div class="fl"><label for="p-memo">메모</label><textarea id="p-memo">${esc(cu.memo || '')}</textarea></div>
  ${isAdmin() ? `<div class="fl"><label for="p-own">담당자</label><select id="p-own">${activePeople().map(p => `<option value="${p.id}"${p.id === cu.owner ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select><div class="hint">바꾸면 이 고객의 접수 건도 같이 넘어가요.</div></div>` : `<div class="hint">담당자 ${esc(nameOf(cu.owner))} · ${esc(cu.source || '')}</div>`}
  <button class="save" type="submit">고객 정보 저장</button></form></section>
 <section class="card" style="margin-top:12px"><h2>계약·접수 ${i.cs.length}건</h2>${i.cs.length ? i.cs.sort((a, b) => (b.received || '').localeCompare(a.received || '')).map(c => `<button class="lrow" data-open="${c.id}" style="margin-top:8px"><div class="t"><span class="${stc(c.status)}">${esc(c.status)}</span><b>${esc(c.kind)} · ${esc(c.ins_type || '')}</b></div><div class="m">${md(c.received)} 접수${c.insurer ? ' · ' + esc(c.insurer) : ''}${c.premium ? ' · ' + (LONGK.includes(c.kind) ? '월 ' : '연 ') + won(c.premium) : ''}${c.expiry ? ' · 만기 ' + esc(c.expiry) : ''}</div></button>`).join('') : '<p class="empty">접수 건이 없어요.</p>'}</section>
 ${qs.length ? `<section class="card" style="margin-top:12px"><h2>비교견적</h2>${quotesHTML(qs)}</section>` : ''}
 ${pol.length ? `<section class="card" style="margin-top:12px"><h2>증권·계약 서류 ${pol.length}개</h2>${pol.map(f => `<div class="pfrow"><span>📄 ${esc(f.name)}<small>${kstDate(f.created_at)}${f.case_id ? ' · ' + esc(((byId('cases', f.case_id) || {}).ins_type) || '') : ''}</small></span><button type="button" data-fid="${f.id}">열기</button><button type="button" data-fdl="${f.id}">내려받기</button></div>`).join('')}</section>` : ''}
 ${fs.length ? `<section class="card" style="margin-top:12px"><h2>보관 파일</h2>${fileChips(fs)}</section>` : ''}
 <section class="card" style="margin-top:12px"><h2>연락 이력</h2>${histHTML(D.logs.filter(l => l.customer_id === cu.id), D.mails.filter(m => m.customer_id === cu.id))}</section>`;
  $('pane').classList.add('on'); $('p-back').focus();
  $('p-rec').onclick = () => openResult({ caseId: null, custId: cu.id, name: cu.name });
  $('p-new').onclick = () => { $('pane').classList.remove('on'); go('rec'); setRtab('lead'); $('l-name').value = cu.name; $('l-ceo').value = cu.ceo || ''; $('l-tel').value = cu.phone || ''; $('l-mail').value = cu.email || ''; $('l-biz').value = cu.biz || ''; leadNameHint(); $('l-type').focus(); };
  $('p-form').onsubmit = async e => {
    e.preventDefault(); const nm = $('p-nm').value.trim(); if (!nm) { toast('고객명을 넣어 주세요'); return; }
    if (pii($('p-memo').value)) { toast('메모에 주민번호·계좌번호로 보이는 숫자가 있어요'); return; }
    const patch = { name: nm, ceo: $('p-ceo').value.trim(), phone: $('p-tel').value.trim(), email: $('p-em').value.trim(), biz: $('p-biz').value.trim(), next_contact: $('p-nx').value || null, memo: $('p-memo').value.trim() };
    const newOwner = isAdmin() ? $('p-own').value : cu.owner;
    if (newOwner !== cu.owner) patch.owner = newOwner;
    await act(async () => { await API.upd('customers', cu.id, patch); if (patch.owner) for (const c of D.cases.filter(c => c.customer_id === cu.id)) await API.upd('cases', c.id, { owner: newOwner }); await reload(); openCust(byId('customers', cu.id)); }, '고객 정보를 저장했어요');
  };
  $('p-body').onclick = e => { const o = e.target.closest('[data-open]'); if (o) { openL(byId('cases', +o.dataset.open)); return; } const f = e.target.closest('[data-fid]'); if (f) openFile(byId('files', +f.dataset.fid)); };
}

/* ---------- 기록 ---------- */
const COV_CH = ['카톡', '전화', '문자', '메일', '기타'], COV_SRC = ['블로그', '소개', '기존 고객', '기타'];
function setRtab(f) { document.querySelectorAll('#rtabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === f)); ['lead', 'quote', 'claim'].forEach(k => $('f-' + k).classList.toggle('hide', k !== f)); }
$('rtabs').onclick = e => { const b = e.target.closest('button'); if (b) setRtab(b.dataset.f); };
function fillDl() {
  const cs = D.customers.filter(c => isAdmin() || c.owner === ME.id);
  $('dl-cust').innerHTML = cs.map(c => `<option value="${esc(c.name)}">${esc([c.ceo, c.phone].filter(Boolean).join(' · '))}${isAdmin() ? ' · ' + esc(nameOf(c.owner)) : ''}</option>`).join('');
  $('dl-type').innerHTML = [...new Set(TYPES)].map(t => `<option value="${esc(t)}">`).join('');
}
function resetForms() {
  fill('l-kind', KINDS, ['신규']);
  $('l-own').innerHTML = (isAdmin() ? activePeople() : [ME]).map(p => `<option value="${p.id}"${p.id === ME.id ? ' selected' : ''}>${esc(p.name)}</option>`).join(''); $('l-own').disabled = !isAdmin();
  fill('l-typeq', QUICK); fill('l-src', COV_SRC, ['블로그']); fill('l-ch', COV_CH, ['카톡']); fill('c-st', ['접수', '서류 안내', '보험사 심사', '지급 완료'], ['접수']);
  ['l-type', 'l-name', 'l-ceo', 'l-tel', 'l-mail', 'l-biz', 'l-memo'].forEach(id => $(id).value = ''); $('l-name-h').textContent = '';
  $('q-rows').innerHTML = ''; addQRow(); addQRow(); $('q-cust').value = ''; $('q-memo').value = ''; $('q-file').value = '';
  $('c-cust').value = ''; $('c-what').value = ''; $('c-date').value = today(); $('c-file').value = '';
}
$('l-typeq').onclick = e => { const b = e.target.closest('button'); if (b) { $('l-type').value = b.textContent; $('l-type').closest('.fl').classList.remove('bad'); } };
const findCust = name => { const n = String(name || '').trim().replace(/\s/g, ''); return n ? D.customers.find(c => c.name.replace(/\s/g, '') === n && (isAdmin() || c.owner === ME.id)) : null; };
function leadNameHint() { const c = findCust($('l-name').value); $('l-name-h').textContent = c ? `기존 고객이에요 (${nameOf(c.owner)} 담당). 이 고객에게 새 접수 건으로 붙여요.` : ''; if (c) { if (!$('l-tel').value) $('l-tel').value = c.phone || ''; if (!$('l-mail').value) $('l-mail').value = c.email || ''; if (!$('l-ceo').value) $('l-ceo').value = c.ceo || ''; if (!$('l-biz').value) $('l-biz').value = c.biz || ''; } }
$('l-name').addEventListener('change', leadNameHint);
const okMsg = (id, html) => { const o = $(id); o.innerHTML = html; o.classList.add('on'); setTimeout(() => o.classList.remove('on'), 9000); };
$('f-lead').onsubmit = async e => {
  e.preventDefault(); const f = $('f-lead'); f.querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  const bad = id => { $(id).closest('.fl').classList.add('bad'); return false; };
  let ok = true; const type = $('l-type').value.trim(), name = $('l-name').value.trim(), tel = $('l-tel').value.trim(), mail = $('l-mail').value.trim(), memo = $('l-memo').value.trim();
  if (!type) ok = bad('l-type'); if (!name) ok = bad('l-name'); if (!tel) ok = bad('l-tel'); if (mail && !isEmail(mail)) ok = bad('l-mail'); if (pii(memo)) ok = bad('l-memo');
  if (!ok) { toast('빨간 칸을 확인해 주세요'); return; }
  const owner = $('l-own').value || ME.id;
  const r = await act(async () => {
    let cu = findCust(name);
    if (!cu) cu = await API.ins('customers', { owner, name, ceo: $('l-ceo').value.trim(), phone: tel, email: mail, biz: $('l-biz').value.trim(), source: picked('l-src')[0] || '' });
    else { const patch = {}; if (!cu.email && mail) patch.email = mail; if (!cu.phone && tel) patch.phone = tel; if (Object.keys(patch).length) await API.upd('customers', cu.id, patch); }
    const c = await API.ins('cases', { owner, writer: ME.id, customer_id: cu.id, channel: picked('l-ch')[0] || '', kind: picked('l-kind')[0] || '신규', ins_type: type, company: name, contact: $('l-ceo').value.trim(), phone: tel, email: mail, request: memo, status: '요청' });
    await reload(); return c;
  });
  if (!r) return;
  okMsg('ok-lead', `${esc(name)} 접수를 대장에 올렸어요. <button type="button" class="hb2" id="ok-open" style="margin-left:6px">대장에서 열기</button>${mail ? ' <button type="button" class="hb2" id="ok-mail">필요서류 메일</button>' : ''}`);
  $('ok-open').onclick = () => { go('led'); openL(byId('cases', r.id)); };
  if ($('ok-mail')) $('ok-mail').onclick = () => { go('led'); openL(byId('cases', r.id)); openMail(byId('cases', r.id), 'doc'); };
  ['l-type', 'l-name', 'l-ceo', 'l-tel', 'l-mail', 'l-biz', 'l-memo'].forEach(id => $(id).value = ''); $('l-name-h').textContent = '';
};
function addQRow() { const d = document.createElement('div'); d.className = 'qrow'; d.innerHTML = `<select aria-label="보험사"><option value="">보험사</option>${INS.map(x => `<option>${x}</option>`).join('')}</select><input inputmode="numeric" placeholder="연 보험료(원)" aria-label="연 보험료"><button type="button" aria-label="이 줄 빼기">×</button>`; d.querySelector('button').onclick = () => d.remove(); $('q-rows').appendChild(d); }
$('q-add').onclick = addQRow;
$('f-quote').onsubmit = async e => {
  e.preventDefault(); const f = $('f-quote'); f.querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  const cu = findCust($('q-cust').value); const rows = [...$('q-rows').children].map(d => ({ i: d.querySelector('select').value, p: +d.querySelector('input').value.replace(/[^\d]/g, '') })).filter(x => x.i && x.p > 0).sort((a, b) => a.p - b.p);
  let ok = true; if (!cu) { $('q-cust').closest('.fl').classList.add('bad'); ok = false; } if (!rows.length) { $('q-err').closest('.fl').classList.add('bad'); ok = false; }
  const memo = $('q-memo').value.trim(); if (pii(memo)) { toast('메모에 주민번호·계좌번호로 보이는 숫자가 있어요'); return; }
  if (!ok) { toast('빨간 칸을 확인해 주세요'); return; }
  const files = [...$('q-file').files];
  const cs = D.cases.filter(c => c.customer_id === cu.id && OPEN.includes(c.status)).sort((a, b) => b.id - a.id)[0] || null;
  const r = await act(async () => {
    const q = await API.ins('quotes', { owner: cu.owner, customer_id: cu.id, case_id: cs ? cs.id : null, rows, memo });
    for (const fl of files) await API.upload(fl, { kind: '견적', quote_id: q.id, customer_id: cu.id, case_id: cs ? cs.id : null, owner: cu.owner });
    await API.ins('logs', { owner: cu.owner, customer_id: cu.id, case_id: cs ? cs.id : null, kind: '견적', body: `${rows.length}사 비교 · 최저 ${rows[0].i} 연 ${won(rows[0].p)}${files.length ? ` · 파일 ${files.length}개` : ''}${memo ? ' · ' + memo : ''}` });
    await reload(); return q;
  });
  if (!r) return;
  okMsg('ok-quote', `${esc(cu.name)} 견적 저장. 최저는 ${esc(rows[0].i)} 연 ${won(rows[0].p)}이에요. 내 고객 → ${esc(cu.name)}의 '비교견적'에서 다시 볼 수 있어요${cs ? ' (접수 대장에서도)' : ''}.`);
  $('q-rows').innerHTML = ''; addQRow(); addQRow(); $('q-cust').value = ''; $('q-memo').value = ''; $('q-file').value = '';
};
$('f-claim').onsubmit = async e => {
  e.preventDefault(); const f = $('f-claim'); f.querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  const cu = findCust($('c-cust').value), what = $('c-what').value.trim(); let ok = true;
  if (!cu) { $('c-cust').closest('.fl').classList.add('bad'); ok = false; } if (!what) { $('c-what').closest('.fl').classList.add('bad'); ok = false; }
  if (pii(what)) { toast('주민번호·계좌번호로 보이는 숫자는 적을 수 없어요'); return; }
  if (!ok) { toast('빨간 칸을 확인해 주세요'); return; }
  const files = [...$('c-file').files];
  const r = await act(async () => {
    const lg = await API.ins('logs', { owner: cu.owner, customer_id: cu.id, kind: '청구', body: `사고일 ${$('c-date').value || '-'} · ${picked('c-st')[0] || '접수'} · ${what}${files.length ? ` · 파일 ${files.length}개` : ''}` });
    for (const fl of files) await API.upload(fl, { kind: '청구', customer_id: cu.id, owner: cu.owner });
    await reload(); return lg;
  });
  if (!r) return;
  okMsg('ok-claim', `${esc(cu.name)} 청구 접수를 연락 이력에 남겼어요.`); $('c-cust').value = ''; $('c-what').value = ''; $('c-file').value = '';
};

/* ---------- 설정 / 계정 관리 ---------- */
$('setBtn').onclick = async () => {
  $('ap-admin').classList.toggle('hide', !isAdmin()); $('apane').classList.add('on'); $('ap-back').focus();
  if (isAdmin()) { renderAcct(); renderForms(); await renderAiUse(); }
};
$('ap-back').onclick = () => $('apane').classList.remove('on');
$('pw-form').onsubmit = async e => {
  e.preventDefault(); const a = $('pw-1').value, b = $('pw-2').value; $('pw-form').querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  if (a.length < 6) { $('pw-1').closest('.fl').classList.add('bad'); return; } if (a !== b) { $('pw-2').closest('.fl').classList.add('bad'); return; }
  await act(() => API.changePw(a), '비밀번호를 바꿨어요. 다음 로그인부터 새 비밀번호를 쓰세요'); $('pw-1').value = ''; $('pw-2').value = '';
};
function renderAcct() {
  $('ap-list').innerHTML = (ALLP.length ? ALLP : PEOPLE).map(p => `<div class="arow${p.active ? '' : ' off'}"><div><b>${esc(p.name)}</b> <span class="kd">${esc(p.login)} · ${p.role === 'admin' ? '관리자' : '조직원'}${p.active ? '' : ' · 사용 중지'}</span></div>${p.id === ME.id ? '<span class="kd">나</span>' : `<div class="ab"><button type="button" data-ren="${p.id}">이름</button><button type="button" data-pw="${p.id}">비밀번호 초기화</button><button type="button" data-act="${p.id}">${p.active ? '사용 중지' : '다시 사용'}</button></div>`}</div>`).join('');
}
$('ap-list').onclick = async e => {
  const pw = e.target.closest('[data-pw]'), ac = e.target.closest('[data-act]'), rn = e.target.closest('[data-ren]');
  if (pw) { const p = ALLP.find(x => x.id === pw.dataset.pw); const np = window.prompt(`${p.name}님의 새 임시 비밀번호 (6자 이상)`); if (!np) return; if (np.length < 6) { toast('6자 이상으로 정해 주세요'); return; } await act(() => API.fn('admin-users', { action: 'reset', id: p.id, password: np }), `${p.name}님 비밀번호를 바꿨어요. 본인에게 알려주세요`); }
  if (ac) { const p = ALLP.find(x => x.id === ac.dataset.act); if (p.active && !window.confirm(`${p.name}님 계정을 사용 중지할까요? 바로 로그인이 막혀요.`)) return; await act(async () => { await API.fn('admin-users', { action: 'active', id: p.id, active: !p.active }); PEOPLE = await API.people(); ALLP = await API.peopleAll().catch(() => PEOPLE); renderAcct(); }, p.active ? '사용 중지했어요' : '다시 쓸 수 있게 했어요'); }
  if (rn) { const p = ALLP.find(x => x.id === rn.dataset.ren); const nm = window.prompt('바꿀 이름', p.name); if (!nm || !nm.trim()) return; await act(async () => { await API.fn('admin-users', { action: 'rename', id: p.id, name: nm.trim() }); PEOPLE = await API.people(); ALLP = await API.peopleAll().catch(() => PEOPLE); renderAcct(); renderAll(); }, '이름을 바꿨어요'); }
};
$('ap-form').onsubmit = async e => {
  e.preventDefault(); const f = $('ap-form'); f.querySelectorAll('.fl.bad').forEach(x => x.classList.remove('bad'));
  const name = $('ap-name').value.trim(), login = $('ap-id').value.trim().toLowerCase(), pw = $('ap-pw').value; let ok = true;
  if (!name) { $('ap-name').closest('.fl').classList.add('bad'); ok = false; } if (!/^[a-z0-9._-]{2,20}$/.test(login)) { $('ap-id').closest('.fl').classList.add('bad'); ok = false; } if (pw.length < 6) { $('ap-pw').closest('.fl').classList.add('bad'); ok = false; }
  if (!ok) return;
  const r = await act(async () => { await API.fn('admin-users', { action: 'create', login, name, password: pw }); PEOPLE = await API.people(); ALLP = await API.peopleAll().catch(() => PEOPLE); renderAcct(); resetForms(); return true; }, `${name}님 계정을 만들었어요. 아이디 ${login}, 임시 비밀번호를 알려주세요`);
  if (r) { $('ap-name').value = ''; $('ap-id').value = ''; $('ap-pw').value = ''; }
};
async function renderAiUse() {
  $('ap-ai').innerHTML = '<span class="hint">불러오는 중…</span>';
  try {
    const since = new Date(`${today().slice(0, 7)}-01T00:00:00+09:00`).toISOString();
    const us = await API.aiUsage(since), lim = await API.setting('ai_limit');
    $('ap-lim').value = lim ?? 100;
    const tot = us.reduce((t, u) => t + (+u.cost || 0), 0);
    const rows = PEOPLE.map(p => { const m = us.filter(u => u.user_id === p.id), n = k => m.filter(u => u.kind === k).length; return { p, fast: n('fast'), deep: n('deep') + n('terms') + n('blog'), ext: n('ext'), c: m.reduce((t, u) => t + (+u.cost || 0), 0) }; });
    $('ap-ai').innerHTML = `<div style="font-size:15px;margin-bottom:6px">예상 사용 <b>US$${tot.toFixed(2)}</b> / 월 크레딧 US$100 (${tot.toFixed(1)}%)</div>` + rows.map(r => `<div class="kd" style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:1px solid var(--line)"><span>${esc(r.p.name)}</span><span>빠른 답 ${r.fast} · 자세히·약관·블로그 ${r.deep} · 내 앱 ${r.ext} · $${r.c.toFixed(3)}</span></div>`).join('');
  } catch (e) { $('ap-ai').innerHTML = `<span class="hint">불러오지 못했어요: ${esc(e.message)}</span>`; }
}
$('ap-lim').addEventListener('change', () => { const v = Math.max(1, Math.min(1000, +$('ap-lim').value || 100)); act(() => API.setSetting('ai_limit', v), `1인 하루 ${v}번으로 정했어요`); });
function renderForms() { const fs = forms(); $('ap-forms').innerHTML = fs.length ? `<div class="flist">${fs.map(f => `<span><button type="button" class="f" data-fid="${f.id}">📎 ${esc(f.name)}</button><button type="button" class="x" data-fdel="${f.id}" aria-label="${esc(f.name)} 지우기">×</button></span>`).join('')}</div>` : '<p class="empty">아직 올린 양식 파일이 없어요.</p>'; }
$('ap-forms').onclick = e => { const f = e.target.closest('[data-fid]'); if (f) { openFile(byId('files', +f.dataset.fid)); return; } const d = e.target.closest('[data-fdel]'); if (d) { const fl = byId('files', +d.dataset.fdel); if (confirmDel(fl.name)) act(async () => { await API.removeFile(fl); await reload(); renderForms(); }, '양식 파일을 지웠어요'); } };
$('ap-form-nate').onclick = async () => {
  if (!RELAY.alive) { toast('사무실 PC 메일 중계가 꺼져 있어요. 켜진 뒤에 다시 눌러 주세요'); return; }
  if (!window.confirm('네이트 보낸메일함에서 최근 6개월 "필요서류" 메일의 첨부파일을 양식으로 가져올까요?\n\n고객 개인 서류(증권·사업자등록증 등)가 섞여 있으면 가져온 뒤 × 로 지워 주세요. 양식은 조직원 모두가 볼 수 있어요.')) return;
  await act(async () => {
    await API.setSetting('forms_import', { status: 'requested', by: ME.id, at: new Date().toISOString(), days: 180, match: '필요서류', max: 40 });
    $('ap-form-nate').disabled = true; $('ap-form-nate-h').textContent = '사무실 PC가 보낸메일함을 읽고 있어요. 1~3분 걸려요…';
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const v = await API.setting('forms_import');
      if (v && (v.status === 'done' || v.status === 'error')) {
        $('ap-form-nate').disabled = false;
        await reload(); renderForms();
        if (v.status === 'error') { $('ap-form-nate-h').textContent = '가져오지 못했어요: ' + (v.error || ''); toast('양식을 가져오지 못했어요'); }
        else { const n = (v.added || []).length; $('ap-form-nate-h').textContent = n ? `${n}개를 가져왔어요: ${(v.added || []).join(', ')}` : '새로 가져올 첨부파일이 없었어요 (이미 있는 이름은 건너뜀).'; toast(n ? `양식 ${n}개를 가져왔어요. 필요 없는 건 × 로 지우세요` : '새로 가져올 첨부파일이 없었어요'); }
        return;
      }
    }
    $('ap-form-nate').disabled = false; $('ap-form-nate-h').textContent = '아직 진행 중이에요. 잠시 뒤 새로고침해서 확인해 주세요.';
  });
};
$('ap-form-file').onchange = async () => { const fs = [...$('ap-form-file').files]; $('ap-form-file').value = ''; await act(async () => { for (const f of fs) await API.upload(f, { kind: '양식' }); await reload(); renderForms(); }, `양식 파일 ${fs.length}개를 올렸어요`); };

/* ---------- AI 질문 ---------- */
let aiHist = [], aiBusy = false, aiMode = 'gen', aiLeftN = null, lastTerms = null;
function aiCtx() { const r = curL && $('lpane').classList.contains('on') ? curL : null; return r ? { label: `${r.kind} · ${r.ins_type || ''}${r.request ? ' · ' + r.request.slice(0, 40) : ''}`, text: `[지금 상담 중인 건] 구분: ${r.kind} / 보험종목: ${r.ins_type || ''} / 진행상황: ${r.status} / 요청사항: ${r.request || '없음'}`.replace(/(?<!\d)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g, '[연락처]').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[이메일]') } : null; }
function aiAdd(cls, t) { const d = document.createElement('div'); d.className = cls; d.textContent = t; $('ai-log').appendChild(d); d.scrollIntoView({ block: 'nearest' }); return d; }
const showLeft = () => { $('ai-left').textContent = aiLeftN == null ? '' : `오늘 남은 질문 ${Math.max(0, aiLeftN)}`; };
async function callAI(mode, payload, el) {
  el.classList.add('wait'); el.textContent = mode === 'fast' ? '생각하는 중…' : '자세히 찾아보는 중…';
  try { const r = await API.fn('ai', { mode, ...payload }); el.classList.remove('wait'); el.textContent = r.text; aiLeftN = r.left; showLeft(); return r.text; }
  catch (e) { el.classList.remove('wait'); el.textContent = e.message || '답을 받지 못했어요. 다시 물어봐 주세요'; return null; }
}
async function aiAsk(q, shown, deep) {
  q = q.trim(); if (!q || aiBusy) return; if (pii(q)) { toast('주민번호·계좌번호로 보이는 숫자는 보낼 수 없어요'); return; }
  aiBusy = true; aiAdd('ab-q', shown || q); $('ai-q').value = ''; const a = aiAdd('ab-a', '');
  const c = aiCtx(), use = c && $('ai-ctx').checked;
  aiHist.push({ role: 'user', content: (use ? c.text + '\n\n' : '') + '질문: ' + q });
  const t = await callAI(deep ? 'deep' : 'fast', { system: AI_SYS, messages: aiHist.slice(-10) }, a);
  if (t) { aiHist.push({ role: 'assistant', content: t }); if (!deep) { const mb = document.createElement('button'); mb.type = 'button'; mb.className = 'aimore'; mb.textContent = '더 자세히 (Sonnet)'; mb.onclick = () => { mb.remove(); aiAsk('방금 답을 더 자세히 설명해줘. 근거, 예외, 보험사에 확인할 점까지. 그래도 통화 중이니 10줄 안으로.', '더 자세히', true); }; $('ai-log').appendChild(mb); } }
  else aiHist.pop();
  aiBusy = false;
}
function srcHTML(hits) { const d = document.createElement('details'); d.className = 'tsrc'; d.innerHTML = `<summary>찾은 약관 원문 ${hits.length}곳</summary>` + hits.map((h, i) => `<div><b>[${i + 1}] ${esc(h.term_name)} · ${h.page}쪽${h.art ? ' · ' + esc(h.art) : ''}</b>\n${esc(String(h.tx).slice(0, 700))}</div>`).join(''); return d; }
async function termsAsk(q) {
  q = q.trim(); if (!q || aiBusy) return; if (pii(q)) { toast('주민번호·계좌번호로 보이는 숫자는 보낼 수 없어요'); return; }
  aiBusy = true; aiAdd('ab-q', '[약관] ' + q); $('ai-q').value = '';
  try {
    const words = termWords(q); if (!words.length) { aiAdd('ab-a', '찾을 단어가 없어요. 예: "면책", "자기부담금", "보상하지 않는 손해"처럼 물어봐 주세요.'); return; }
    const hits = await API.searchTerms(words); lastTerms = { q, hits };
    if (!hits.length) { aiAdd('ab-a', '넣어 둔 약관에서 관련 내용을 찾지 못했어요. 다른 단어로 물어보거나, 해당 약관을 보관함에 추가해 주세요.'); return; }
    const a = aiAdd('ab-a', ''); $('ai-log').insertBefore(srcHTML(hits), a.nextSibling);
    const ctx = hits.map((h, i) => `[${i + 1}] ${h.term_name} ${h.page}쪽 ${h.art || ''}\n${h.tx}`).join('\n\n');
    const prompt = `너는 보험 설계사를 돕는 약관 도우미야. 아래 [약관 원문]에 있는 내용만 근거로 답해. 원문에 없으면 "넣어 둔 약관에서는 확인되지 않아요. 보험사 확인 필요"라고 말해. 지어내지 마.\n형식: 결론 1~2줄 → 근거(어느 조항인지 [번호]로) → 주의할 점 1줄. 통화 중이니 8줄 안으로. 고객에게 그대로 말할 문장이 있으면 "고객에게:"로 덧붙여.\n\n[약관 원문]\n${ctx}\n\n질문: ${q}`;
    await callAI('terms', { prompt }, a);
  } catch (e) { aiAdd('ab-a', '약관을 찾지 못했어요: ' + e.message); }
  finally { aiBusy = false; }
}
async function refreshTermCount() { try { const ts = await API.terms(); $('ai-tcount').textContent = `보관된 약관 ${ts.length}개`; return ts; } catch (_) { return []; } }
function setAiMode(m) {
  aiMode = m; $('ai-mode').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('ai-tinfo').classList.toggle('hide', m !== 'terms'); if (m === 'terms') refreshTermCount();
  $('ai-quick').innerHTML = (m === 'terms' ? T_QUICK : AI_QUICK).map(x => `<button type="button">${esc(x)}</button>`).join('');
  $('ai-q').placeholder = m === 'terms' ? '예: 영업배상에서 손님 물건 파손은 보상돼요?' : '예: 필라테스 학원 영업배상 보상한도는 보통 얼마로 해요?';
}
const ask = q => aiMode === 'terms' ? termsAsk(q) : aiAsk(q);
$('aiFab').onclick = () => { const c = aiCtx(); $('ai-ctxw').classList.toggle('hide', !c); if (c) $('ai-ctxt').textContent = '지금 보는 건 함께 보내기: ' + c.label; setAiMode(aiMode); showLeft(); $('aisheet').classList.add('on'); $('dim').classList.add('on'); setTimeout(() => $('ai-q').focus(), 100); };
$('ai-mode').onclick = e => { const b = e.target.closest('[data-m]'); if (b) setAiMode(b.dataset.m); };
$('ai-quick').onclick = e => { const b = e.target.closest('button'); if (b) ask(b.textContent); };
$('ai-form').onsubmit = e => { e.preventDefault(); ask($('ai-q').value); };
$('ai-q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($('ai-q').value); } });
$('ai-x').onclick = closeSheets;
$('ai-tmgr').onclick = openTerms;
function aiExtPrompt(q) {
  if (aiMode === 'terms') { const hs = (lastTerms && lastTerms.q === q ? lastTerms.hits : []).slice(0, 3); return '아래 보험 약관 원문만 근거로 짧게 답해줘. 원문에 없으면 모른다고 해줘.\n\n' + hs.map((h, i) => `[${i + 1}] ${h.term_name} ${h.page}쪽 ${h.art || ''}\n${String(h.tx).slice(0, 600)}`).join('\n\n') + '\n\n질문: ' + q; }
  const c = aiCtx(), use = c && $('ai-ctx').checked; return AI_SYS + '\n\n' + (use ? c.text + '\n\n' : '') + '질문: ' + q;
}
document.querySelector('.aiext').onclick = e => {
  const b = e.target.closest('[data-ext]'); if (!b) return;
  let q = $('ai-q').value.trim(); if (!q) { const l = [...document.querySelectorAll('#ai-log .ab-q')].pop(); q = l ? l.textContent.replace(/^\[약관\] /, '') : ''; }
  if (!q) { toast('먼저 질문을 입력해 주세요'); $('ai-q').focus(); return; }
  if (pii(q)) { toast('주민번호·계좌번호로 보이는 숫자는 보낼 수 없어요'); return; }
  const p = encodeURIComponent(aiExtPrompt(q)); API.logExt().catch(() => { });
  window.open(b.dataset.ext === 'claude' ? 'https://claude.ai/new?q=' + p : 'https://chatgpt.com/?q=' + p, '_blank', 'noopener');
};

/* 약관 보관함 */
async function renderTerms() {
  const ts = await refreshTermCount();
  $('tp-list').innerHTML = ts.length ? ts.map(t => `<div class="trow"><div><b>${esc(t.name)}</b><div class="meta">${t.pages || '-'}쪽 · ${esc(nameOf(t.uploaded_by))} · ${kstDate(t.created_at)}</div></div>${t.uploaded_by === ME.id || isAdmin() ? `<button type="button" data-tdel="${t.id}">빼기</button>` : ''}</div>`).join('') : '<p class="empty">아직 넣은 약관이 없어요.</p>';
}
function openTerms() { renderTerms(); $('tpane').classList.add('on'); $('tp-back').focus(); }
$('tp-back').onclick = () => $('tpane').classList.remove('on');
$('tp-file').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = '';
  for (const f of fs) {
    try {
      const pages = await pdfPages(f, (i, n) => { $('tp-status').textContent = `${f.name} 읽는 중… ${i}/${n}쪽`; });
      const nm = f.name.replace(/\.pdf$/i, ''); const chunks = chunkTerms(nm, pages);
      if (!chunks.length) { toast(`${f.name}: 글자를 못 읽었어요 (스캔본일 수 있어요)`); continue; }
      $('tp-status').textContent = `${f.name} 저장하는 중… (${chunks.length}조각)`;
      await API.addTerm(nm, pages.length, chunks); await renderTerms();
    } catch (er) { toast(`${f.name}을 넣지 못했어요: ${er.message}`); }
  }
  $('tp-status').textContent = '다 넣었어요. AI 질문 → 약관에서 찾기로 물어보세요.';
};
$('tp-list').onclick = e => { const b = e.target.closest('[data-tdel]'); if (!b) return; const nm = b.closest('.trow').querySelector('b').textContent; if (!window.confirm(`"${nm}" 약관을 보관함에서 뺄까요? 조직원 모두에게서 빠져요.`)) return; act(async () => { await API.delTerm(+b.dataset.tdel); await renderTerms(); }, '약관을 뺐어요'); };

/* ---------- 블로그 소재 ---------- */
let blF = '전체';
function blogText(b) { return `[소재] ${b.t}\n(${b.when})\n- ${b.facts.join('\n- ')}\n누구에게: ${b.who}\n글 방향: ${b.angle}\n출처: ${b.src.map(s => s[0] + ' ' + s[1]).join(' / ')}`; }
function renderBlog() {
  const cats = ['전체', ...new Set(BLOG.map(b => b.cat))];
  $('bl-f').innerHTML = cats.map(c => `<button type="button" aria-pressed="${c === blF}">${esc(c)}</button>`).join('');
  $('bl-list').innerHTML = BLOG.map((b, i) => blF !== '전체' && b.cat !== blF ? '' : `<div class="card" style="margin-bottom:10px;padding:14px">
  <div style="font-size:12px;color:var(--mute)">${esc(b.cat)} · ${esc(b.when)}${b.hot ? ' · <b style="color:var(--acc)">새 이슈</b>' : ''}</div>
  <div style="font-weight:800;font-size:16px;margin:4px 0 8px">${esc(b.t)}</div>
  <ul style="margin:0 0 8px 18px;padding:0;font-size:14px;line-height:1.55">${b.facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
  <div style="font-size:14px"><b>누구에게:</b> ${esc(b.who)}<br><b>글 방향:</b> ${esc(b.angle)}</div>
  <div style="font-size:13px;margin-top:8px">출처: ${b.src.map(s => `<a href="${s[1]}" target="_blank" rel="noopener">${esc(s[0])}</a>`).join(' · ')}</div>
  <div style="display:flex;gap:6px;margin-top:10px"><button type="button" class="bbtn" data-bo="${i}" style="flex:1">AI 글 뼈대</button><button type="button" class="bbtn g" data-bc="${i}" style="flex:1">소재 복사</button></div></div>`).join('');
  $('bl-src').innerHTML = BLOG_SRC.map(s => `<a href="${s[2]}" target="_blank" rel="noopener" class="card" style="display:block;padding:12px;margin-bottom:8px;text-decoration:none;color:inherit"><b>${esc(s[0])}</b><div style="font-size:13px;color:var(--mute)">${esc(s[1])}</div></a>`).join('');
}
$('bl-f').onclick = e => { const x = e.target.closest('button'); if (x) { blF = x.textContent; renderBlog(); } };
$('bl-list').onclick = async e => {
  const o = e.target.closest('[data-bo]'), c = e.target.closest('[data-bc]');
  if (c) { try { await navigator.clipboard.writeText(blogText(BLOG[c.dataset.bc])); toast('소재를 복사했어요'); } catch (_) { toast('복사가 안 돼요'); } return; }
  if (o) {
    const b = BLOG[o.dataset.bo]; aiMode = 'gen'; aiHist = []; $('ai-log').innerHTML = ''; $('aiFab').onclick(); $('ai-ctxw').classList.add('hide');
    if (aiBusy) return; aiBusy = true; aiAdd('ab-q', '블로그 글 뼈대: ' + b.t); const a = aiAdd('ab-a', '');
    await callAI('blog', { prompt: `아래 소재로 네이버 블로그 글 뼈대를 잡아줘. 소상공인이 읽는 글이야. 형식: 제목 후보 3개, 도입 2줄, 소제목 4~5개와 각 소제목에 쓸 핵심 1줄, 마지막에 상담 유도 문장 1개. 아래 사실 외의 숫자는 지어내지 말고, 필요하면 "원문 확인"이라고 표시해.\n\n${blogText(b)}` }, a);
    aiBusy = false;
  }
};

/* ---------- 앱 설치 (휴대폰·PC) ---------- */
let deferred = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('inst').classList.remove('hide'); });
$('inst').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('inst').classList.add('hide'); };
if ('serviceWorker' in navigator && !/[?&]demo\b/.test(location.search)) navigator.serviceWorker.register('sw.js').catch(() => { });

/* ---------- 엑셀 백업 ---------- */
function backupRows() {
  const cs = myCases().slice().sort((a, b) => (a.received || '').localeCompare(b.received || '') || a.id - b.id);
  const led = cs.map(r => ({ '접수일': r.received, '작성자': nameOf(r.writer), '업무 담당자': nameOf(r.owner), '진행상황': r.status, '구분': r.kind, '보험종목': r.ins_type || '', '회사명': r.company, '고객 담당자': r.contact || '', '연락처': r.phone || '', '이메일': r.email || '', '요청/문의사항': r.request || '', '증권번호': r.policy_no || '', '보험사': r.insurer || '', '보험사 담당': r.insurer_person || '', '계약일자': r.contract_date || '', '보험료': +r.premium || 0, '갱신만기일': r.expiry || '', '납입기간': r.pay_years || '', '보장기간': r.term || '', '다음 연락일': r.next_contact || '', '공동 담당': (r.team || []).map(t => nameOf(t.id) + ' ' + (t.share || 0) + '%').join(', '), '협업 메모': r.team_memo || '' }));
  const cus = D.customers.filter(c => isAdmin() || c.owner === ME.id).map(c => ({ '고객명': c.name, '대표자/담당자': c.ceo || '', '연락처': c.phone || '', '이메일': c.email || '', '업종': c.biz || '', '알게 된 경로': c.source || '', '담당자': nameOf(c.owner), '다음 연락일': c.next_contact || '', '메모': c.memo || '', '등록일': kstDate(c.created_at) }));
  const cname = id => (byId('customers', id) || {}).name || '';
  const qs = D.quotes.map(q => ({ '날짜': kstDate(q.created_at), '고객': cname(q.customer_id), '담당자': nameOf(q.owner), '비교 결과': (q.rows || []).slice().sort((a, b) => a.p - b.p).map(r => `${r.i} ${r.p}`).join(' / '), '메모': q.memo || '' }));
  const lg = D.logs.slice().sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')).map(l => ({ '일시': kstTime(l.created_at), '날짜': kstDate(l.created_at), '고객': cname(l.customer_id) || ((byId('cases', l.case_id) || {}).company || ''), '종류': l.kind, '내용': l.body, '담당자': nameOf(l.owner) }));
  const ml = D.mails.map(m => ({ '일시': kstTime(m.created_at), '방향': m.direction === 'out' ? '보냄' : '받음', '주소': m.addr || '', '제목': m.subject || '', '상태': m.status || '', '회사': (byId('cases', m.case_id) || {}).company || '' }));
  const fl = D.files.map(f => ({ '파일명': f.name, '종류': f.kind, '고객': cname(f.customer_id) || ((byId('cases', f.case_id) || {}).company || ''), '올린 날짜': kstDate(f.created_at) }));
  return { led, cus, qs, lg, ml, fl };
}
$('bk-btn').onclick = () => {
  if (!window.XLSX) { toast('엑셀 도구를 불러오는 중이에요. 잠시 후 다시 눌러 주세요'); return; }
  const r = backupRows(), wb = XLSX.utils.book_new();
  const add = (rows, name, w) => { const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '내용': '없음' }]); if (w) ws['!cols'] = w.map(x => ({ wch: x })); XLSX.utils.book_append_sheet(wb, ws, name); };
  add(r.led, '접수 대장', [11, 8, 9, 8, 9, 16, 18, 12, 14, 22, 36, 16, 10, 10, 11, 11, 11, 8, 8, 11]);
  add(r.cus, '고객', [18, 14, 14, 22, 12, 12, 9, 11, 30, 11]);
  add(r.qs, '비교견적', [11, 18, 9, 40, 30]);
  add(r.lg, '연락 기록', [12, 11, 18, 8, 50, 9]);
  add(r.ml, '메일', [12, 6, 24, 40, 8, 18]);
  add(r.fl, '보관 파일 목록', [30, 8, 18, 11]);
  const fn = `올인슈 업무 백업_${isAdmin() ? '전체' : ME.name}_${today()}.xlsx`;
  XLSX.writeFile(wb, fn);
  try { localStorage.setItem('allinsu_bk_' + ME.id, today()); } catch (_) { /* */ }
  showBkLast(); toast('엑셀 백업을 내려받았어요. 다운로드 폴더를 확인하세요');
};
function showBkLast() { let d = null; try { d = localStorage.getItem('allinsu_bk_' + ME.id); } catch (_) { /* */ } $('bk-last').textContent = d ? `이 기기에서 마지막으로 받은 날: ${d}` : '아직 이 기기에서 백업을 받은 적이 없어요.'; }
$('setBtn').addEventListener('click', showBkLast);
