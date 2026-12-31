/* 데이터 연결: 실제 서버(Supabase) 또는 체험 모드(이 기기 안에서만) */
const LOGIN_EMAIL = id => `${String(id).trim().toLowerCase()}@allinsu.app`;
const TABLES = ['customers', 'cases', 'quotes', 'logs', 'mails', 'files'];
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

function realAPI(cfg) {
  const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true } });
  let uid = null;
  const chk = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  const api = {
    demo: false,
    get uid() { return uid; },
    async session() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      uid = data.session.user.id;
      try { const me = await api.me(); return me.active ? me : null; } catch (_) { return null; }
    },
    async me() { return chk(await sb.from('profiles').select('*').eq('id', uid).single()); },
    async login(id, pw) {
      const r = await sb.auth.signInWithPassword({ email: LOGIN_EMAIL(id), password: pw });
      if (r.error) throw new Error(/banned/i.test(r.error.message) ? '사용 중지된 계정이에요. 지점장에게 문의하세요' : '아이디 또는 비밀번호가 맞지 않아요');
      uid = r.data.user.id;
      const me = await api.me();
      if (!me.active) { await sb.auth.signOut(); throw new Error('사용 중지된 계정이에요. 지점장에게 문의하세요'); }
      return me;
    },
    async logout() { await sb.auth.signOut(); uid = null; },
    async changePw(pw) { chk(await sb.auth.updateUser({ password: pw })); },
    async people() { return chk(await sb.from('profiles').select('*').neq('login', 'relay').order('created_at')); },
    async peopleAll() { return chk(await sb.from('profiles').select('*').order('created_at')); },
    async files() { return chk(await sb.from('files').select('*').order('id', { ascending: false }).limit(10000)); },
    async mails() { return chk(await sb.from('mails').select('*').order('id', { ascending: false })); },
    async loadAll() {
      const out = {};
      await Promise.all(TABLES.map(async t => { out[t] = chk(await sb.from(t).select('*').order('id', { ascending: false }).limit(10000)); }));
      return out;
    },
    async ins(t, row) { return chk(await sb.from(t).insert(row).select().single()); },
    async upd(t, id, patch) { return chk(await sb.from(t).update(patch).eq('id', id).select().single()); },
    async del(t, id) { chk(await sb.from(t).delete().eq('id', id)); },
    async upload(file, meta) {
      const ext = ((file.name || '').match(/\.([a-z0-9]{1,6})$/i) || [, 'bin'])[1].toLowerCase();
      const folder = meta.kind === '양식' ? 'forms' : uid;
      const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      chk(await sb.storage.from('files').upload(path, file, { contentType: file.type || 'application/octet-stream' }));
      return api.ins('files', { ...meta, owner: meta.owner || uid, path, name: file.name, size: file.size });
    },
    async removeFile(f) { await sb.storage.from('files').remove([f.path]); await api.del('files', f.id); },
    async url(path, dl) { return chk(await sb.storage.from('files').createSignedUrl(path, 3600, dl ? { download: dl } : undefined)).signedUrl; },
    async fn(name, body) {
      const { data, error } = await sb.functions.invoke(name, { body });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); msg = j.error || msg; } catch (_) { /* */ }
        throw new Error(msg);
      }
      if (data && data.error) throw new Error(data.error);
      return data;
    },
    async terms() { return chk(await sb.from('terms').select('*').order('id')); },
    async addTerm(name, pages, chunks) {
      const t = await api.ins('terms', { name, pages });
      for (let i = 0; i < chunks.length; i += 200) {
        chk(await sb.from('term_chunks').insert(chunks.slice(i, i + 200).map(c => ({ term_id: t.id, page: c.p, art: c.art, tx: c.tx, flat: c.flat }))));
      }
      return t;
    },
    async delTerm(id) { await api.del('terms', id); },
    async searchTerms(words) { return chk(await sb.rpc('search_terms', { words, lim: 5 })); },
    async aiUsage(sinceISO) { return chk(await sb.from('ai_usage').select('*').gte('created_at', sinceISO).limit(20000)); },
    async logExt() { await sb.from('ai_usage').insert({ user_id: uid, kind: 'ext', cost: 0 }); },
    async setting(k) { const d = chk(await sb.from('settings').select('value').eq('key', k).maybeSingle()); return d ? d.value : null; },
    async setSetting(k, v) { chk(await sb.from('settings').upsert({ key: k, value: v })); },
  };
  return api;
}

/* 체험 모드: 서버 없이 이 브라우저 안에서만 돌아가요 (새로고침하면 처음으로) */
function demoAPI() {
  const P = [
    { id: 'u-oke', login: 'oke', name: '오케', role: 'admin', active: true },
    { id: 'u-hana', login: 'hana', name: '김하나', role: 'member', active: true },
    { id: 'u-seojun', login: 'seojun', name: '박서준', role: 'member', active: true },
    { id: 'u-sumin', login: 'sumin', name: '이수민', role: 'member', active: true },
  ];
  const PW = { oke: '1234', hana: '1234', seojun: '1234', sumin: '1234' };
  let uid = null, seq = 1000;
  const now = () => new Date().toISOString();
  const day = n => { const d = new Date(Date.now() + 9 * 3600e3 + n * 864e5); return d.toISOString().slice(0, 10); };
  const D = { customers: [], cases: [], quotes: [], logs: [], mails: [], files: [], ai_usage: [], terms: [], term_chunks: [], settings: {} };
  const cust = (owner, name, ceo, biz, phone, email) => { const c = { id: ++seq, owner, name, ceo, biz, phone, email, source: '블로그', created_at: now() }; D.customers.push(c); return c; };
  const kase = (c, o) => { const r = { id: ++seq, owner: c.owner, writer: c.owner, customer_id: c.id, received: day(o.ago ? -o.ago : 0), channel: '카톡', status: '요청', kind: '신규', company: c.name, contact: c.ceo, phone: c.phone, email: c.email, premium: 0, created_at: now(), ...o }; delete r.ago; D.cases.push(r); return r; };
  // 예시 데이터
  const h = 'u-hana', s = 'u-seojun', m = 'u-sumin';
  let c;
  c = cust(h, '(주)새롬테크', '박지은 대리', '제조업', '010-5550-0201', 'saerom@example.com'); kase(c, { ins_type: '행사배상책임', request: '사내 체육대회 300명, 실내 체육관', ago: 1 });
  c = cust(h, '하늘스포츠센터', '정 관장', '체육시설', '010-5550-0202', 'sky@example.com'); kase(c, { ins_type: '체육시설업자배상책임', request: '회원 400명, 면적 660㎡', status: '진행 중', ago: 4, docs_sent: { at: now(), docs: ['사업자등록증', '면적 확인 서류 [건축물대장 또는 임대차계약서]', '체육시설업 신고증명서', '설문서 [첨부파일 참조]'], files: [] } });
  c = cust(h, '걸포 다정식당', '최 사장', '음식점', '010-5550-0203', 'dajeong@example.com'); kase(c, { kind: '신규', ins_type: '화재보험', status: '완료', insurer: '현대해상', premium: 486000, contract_date: day(-358), expiry: day(7), ago: 360 });
  c = cust(h, '구래 미소학원', '임 원장', '학원', '010-5550-0204', 'miso@example.com'); kase(c, { kind: '갱신', ins_type: '학원배상책임', status: '완료', insurer: '삼성화재', premium: 296000, contract_date: day(-340), expiry: day(25), ago: 342 });
  c = cust(h, '사우 행복약국', '약사 대표', '약국', '010-5550-0205', 'pharm@example.com'); kase(c, { kind: '장기재물', ins_type: '장기화재보험', status: '완료', insurer: 'DB손보', premium: 45000, contract_date: day(-6), expiry: day(3646), pay_years: '10', term: '10', ago: 6 });
  c = cust(h, '풍무 해든세탁', '윤 대표', '세탁업', '010-5550-0206', 'haeden@example.com'); kase(c, { kind: '신규', ins_type: '화재보험', status: '완료', insurer: 'KB손보', premium: 274000, contract_date: day(-310), expiry: day(55), ago: 312 });
  c = cust(h, '장수철강', '', '철거업', '010-5550-0207', ''); kase(c, { ins_type: '영업배상책임', request: '철거업 영업배상', status: '보류', ago: 12, next_contact: day(-1) });
  c = cust(s, '블루웨이브', '이 대표', '수상레저', '010-5550-0301', 'blue@example.com'); kase(c, { ins_type: '수상레저', status: '완료', insurer: '삼성화재', premium: 310000, contract_date: day(-3), expiry: day(362), ago: 5 });
  c = cust(s, '제일사인', '', '옥외광고', '010-5550-0302', 'sign@example.com'); kase(c, { ins_type: '옥외광고물배상', request: '옥상 간판 3개', ago: 0 });
  c = cust(m, '늘봄요양원', '원장', '복지시설', '010-5550-0401', 'nulbom@example.com'); kase(c, { ins_type: '복지시설배상책임', request: '타사 가입 중, 가격 비교', ago: 2 });
  c = cust(m, '해오름빌딩', '관리소장', '건물관리', '02-555-0402', 'haeoreum@example.com'); kase(c, { kind: '갱신', ins_type: '시설소유관리자배상', status: '완료', insurer: 'KB손보', premium: 350000, contract_date: day(-8), expiry: day(357), ago: 9 });
  const clone = x => JSON.parse(JSON.stringify(x));
  const me = () => P.find(p => p.id === uid);
  const inT = r => Array.isArray(r.team) && r.team.some(x => x.id === uid);
  const caseVis = id => { const c = D.cases.find(x => x.id === id); return !!c && (c.owner === uid || inT(c)); };
  const vis = t => D[t].filter(r => me().role === 'admin' || r.owner === uid || (t === 'files' && r.kind === '양식') || (t === 'cases' && inT(r)) || (['logs', 'mails', 'files'].includes(t) && r.case_id && caseVis(r.case_id)));
  const api = {
    demo: true,
    get uid() { return uid; },
    async session() { return null; },
    async me() { return clone(me()); },
    async login(id, pw) {
      const p = P.find(x => x.login === String(id).trim().toLowerCase());
      if (!p || PW[p.login] !== pw) throw new Error('아이디 또는 비밀번호가 맞지 않아요');
      if (!p.active) throw new Error('사용 중지된 계정이에요. 지점장에게 문의하세요');
      uid = p.id; return clone(p);
    },
    async logout() { uid = null; },
    async changePw(pw) { PW[me().login] = pw; },
    async people() { return clone(P); },
    async peopleAll() { return clone(P); },
    async files() { return clone(vis('files')).sort((x, y) => y.id - x.id); },
    async mails() { return clone(vis('mails')).sort((x, y) => y.id - x.id); },
    async loadAll() { const o = {}; TABLES.forEach(t => { o[t] = clone(vis(t)).sort((a, b) => b.id - a.id); }); return o; },
    async ins(t, row) { const r = { id: ++seq, owner: uid, created_at: now(), ...row }; if (t === 'cases') r.writer = r.writer || uid; D[t].push(r); return clone(r); },
    async upd(t, id, patch) { const r = D[t].find(x => x.id === id); Object.assign(r, patch, { updated_at: now() }); return clone(r); },
    async del(t, id) { D[t] = D[t].filter(x => x.id !== id); },
    async upload(file, meta) { const r = await api.ins('files', { ...meta, owner: meta.owner || uid, path: URL.createObjectURL(file), name: file.name, size: file.size }); return r; },
    async removeFile(f) { await api.del('files', f.id); },
    async url(path) { return path; },
    async fn(name, b) {
      await new Promise(r => setTimeout(r, 500));
      if (name === 'mail-send') {
        const cs = D.cases.find(x => x.id === b.case_id);
        const m = await api.ins('mails', { owner: cs ? cs.owner : uid, case_id: b.case_id || null, customer_id: cs ? cs.customer_id : null, direction: 'out', addr: b.to, subject: b.subject, body: b.body, docs: b.docs || null, status: 'sent', read: true });
        if (cs) {
          cs.docs_sent = { at: now(), docs: b.docs || [], files: (b.file_ids || []).map(i => (D.files.find(f => f.id === i) || {}).name).filter(Boolean), mail_id: m.id };
          if (cs.status === '요청') cs.status = '진행 중'; if (!cs.email) cs.email = b.to;
          await api.ins('logs', { owner: cs.owner, case_id: cs.id, customer_id: cs.customer_id, kind: '메일', body: `${b.label || '메일'} 발송 · ${b.to}` });
        }
        return { ok: true, mail: m, relay: true };
      }
      if (name === 'mail-check') {
        let added = 0;
        for (const cs of D.cases.filter(x => x.docs_sent && (me().role === 'admin' || x.owner === uid))) {
          if (D.mails.some(x => x.direction === 'in' && x.case_id === cs.id)) continue;
          const docs = cs.docs_sent.docs || [];
          const mm = await api.ins('mails', { owner: cs.owner, case_id: cs.id, customer_id: cs.customer_id, direction: 'in', addr: cs.email, subject: `RE: [올인슈] ${cs.ins_type} 필요서류 안내드립니다.`, body: '요청하신 서류 보내드립니다. 하나는 다음 주에 보낼게요.', status: 'received', read: false, done: false });
          for (const d of docs.slice(0, Math.max(1, docs.length - 1))) {
            const blob = new Blob(['체험 모드 예시 파일입니다.'], { type: 'text/plain' });
            await api.ins('files', { owner: cs.owner, case_id: cs.id, customer_id: cs.customer_id, mail_id: mm.id, kind: '회신', path: URL.createObjectURL(blob), name: d.replace(/\s*[\[\(].*$/, '').replace(/\s/g, '') + '.pdf', size: 1000 });
          }
          await api.ins('logs', { owner: cs.owner, case_id: cs.id, customer_id: cs.customer_id, kind: '메일', body: '고객 회신 도착' });
          added++;
        }
        return { ok: true, added };
      }
      if (name === 'ai') {
        const used = D.ai_usage.filter(x => x.user_id === uid && x.kind !== 'ext' && x.created_at.slice(0, 10) === new Date().toISOString().slice(0, 10)).length;
        if (used >= 100) throw new Error('오늘 AI 질문 100번을 다 썼어요');
        const cost = b.mode === 'fast' ? 0.0004 : 0.008;
        D.ai_usage.push({ id: ++seq, user_id: uid, kind: b.mode, cost, created_at: now() });
        const t = b.mode === 'terms' ? '체험 모드 예시 답이에요.\n결론: 찾은 약관 조항 [1]을 근거로 답하는 방식이에요.\n실제 프로그램에서는 넣어 둔 약관 원문만 근거로 답해요.' : b.mode === 'blog' ? '체험 모드 예시예요. 실제 프로그램에서는 제목 후보 3개, 도입, 소제목 4~5개, 상담 유도 문장을 만들어줘요.' : '체험 모드 예시 답이에요. 실제 프로그램에서는 통화 중 바로 읽을 수 있게 3~6줄로 답해요.\n고객에게: "확인해서 바로 안내드릴게요."\n보험료·인수 여부는 보험사 확인 필요.';
        return { text: t, left: 99 - used };
      }
      if (name === 'admin-users') {
        if (me().role !== 'admin') throw new Error('관리자만 할 수 있어요');
        if (b.action === 'create') { if (P.some(p => p.login === b.login)) throw new Error('이미 있는 아이디예요'); const p = { id: 'u-' + b.login, login: b.login, name: b.name, role: 'member', active: true }; P.push(p); PW[b.login] = b.password; return { ok: true, id: p.id }; }
        if (b.action === 'reset') { const p = P.find(x => x.id === b.id); PW[p.login] = b.password; return { ok: true }; }
        if (b.action === 'active') { P.find(x => x.id === b.id).active = !!b.active; return { ok: true }; }
        if (b.action === 'rename') { P.find(x => x.id === b.id).name = b.name; return { ok: true }; }
      }
      throw new Error('체험 모드에서 안 되는 기능이에요');
    },
    async terms() { return clone(D.terms); },
    async addTerm(name, pages, chunks) { const t = { id: ++seq, name, pages, uploaded_by: uid, created_at: now() }; D.terms.push(t); chunks.forEach(c => D.term_chunks.push({ id: ++seq, term_id: t.id, page: c.p, art: c.art, tx: c.tx, flat: c.flat })); return clone(t); },
    async delTerm(id) { D.terms = D.terms.filter(t => t.id !== id); D.term_chunks = D.term_chunks.filter(c => c.term_id !== id); },
    async searchTerms(words) {
      return D.term_chunks.map(c => { let sc = 0; words.forEach(w => { const n = c.flat.split(w).length - 1; if (n) sc += 10 + Math.min(n, 4); }); return { id: c.id, term_name: (D.terms.find(t => t.id === c.term_id) || {}).name, page: c.page, art: c.art, tx: c.tx, score: sc }; })
        .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
    },
    async aiUsage() { return clone(D.ai_usage); },
    async logExt() { D.ai_usage.push({ id: ++seq, user_id: uid, kind: 'ext', cost: 0, created_at: now() }); },
    async setting(k) { if (k === 'relay_seen') return { at: new Date().toISOString() }; return D.settings[k] ?? null; },
    async setSetting(k, v) { D.settings[k] = v; },
  };
  return api;
}
