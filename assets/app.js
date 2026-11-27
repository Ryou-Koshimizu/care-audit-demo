/*
 * 画面の組み立てと操作。判定そのものは engine.js（ルール）だけが行う。
 * 状態は localStorage に保存する（使えないブラウザでは、このページを開いている間だけ保持）。
 */
(function () {
  'use strict';
  var D = window.DEMO_DATA;
  var E = window.AuditEngine;
  var KEY = 'care-audit-demo:v1';
  var USER = D.meta.user;
  var BASE = D.meta.baseDate;
  var storageOk = true;

  var LAB_CLS = { '適合': 'ok', '助言': 'adv', '要改善': 'imp', '不適合': 'ng', '判定不能・要確認': 'unk' };
  var LAB_MARK = { '適合': '○', '助言': '△', '要改善': '▲', '不適合': '×', '判定不能・要確認': '？' };
  var REC_LABEL = { contract: '契約書・アセスメント記録', jyuyo: '重要事項説明書の同意書', plan: '個別支援計画書', mon: 'モニタリング記録',
    rec: 'サービス提供記録', bill: '利用実績（請求）', work: '勤務実績表', staff: '職員名簿', cert: '研修修了証' };
  var KIND_DESC = { contract: '契約期間、アセスメントの有無と実施日', jyuyo: '重要事項説明の同意日・署名', plan: '作成・説明・同意・交付の日付、計画期間、署名',
    monitoring: 'モニタリングの実施日', records: 'サービスを提供した日', billing: '請求した日', work: '職員ごとの勤務日数・勤務時間',
    roster: '職種・勤務形態・研修や資格の記載', cert: '研修名・修了年度・氏名' };
  var METHOD = { ocr: 'OCR（文字の読み取り）', table: '表のデータ（OCRなし）', text: '文書の文字（OCRなし）' };
  var KIND_NAME = { instruction: '事業所への改善の依頼', append: '記録の補完（新しい版を追加）', ocr: '読み取り値の確認' };

  /* ---------- 状態 ---------- */
  function seedLog() {
    return D.offices.map(function (o) {
      var n = D.docs.filter(function (d) { return d.office === o.id; }).length;
      return { at: D.meta.importedAt, who: USER, officeId: o.id, action: '書類を取り込み', target: o.name, detail: n + '件（デモ用のサンプル書類・読み取り済み）' };
    });
  }
  function defaultState() {
    return { officeId: 'A', runs: {}, prevLabels: {}, versions: {}, ocrChecks: {}, decisions: {}, ruleVersions: {}, refVersions: {},
      log: seedLog(), showAll: false, labelFilter: '', logScope: 'office', editRule: 'R-03', editRef: 'REF-01', cmp: null };
  }
  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (raw) {
        var s = JSON.parse(raw);
        var d = defaultState();
        Object.keys(s).forEach(function (k) { d[k] = s[k]; });
        return d;
      }
    } catch (e) { storageOk = false; }
    return defaultState();
  }
  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); storageOk = true; }
    catch (e) { storageOk = false; }
  }
  var state = load();

  /* ---------- こまごま ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function slash(iso) { return E.slash(iso); }
  function now() {
    var d = new Date();
    try {
      return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) { return d.toISOString().replace('T', ' ').slice(0, 19); }
  }
  function hid(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return 'k' + h.toString(36); }
  function office(id) { id = id || state.officeId; return D.offices.filter(function (o) { return o.id === id; })[0] || D.offices[0]; }
  function officeLabel(o) { return o.name + '（' + o.typeName + '）'; }
  function overlays() { return { ocrChecks: state.ocrChecks, versions: state.versions }; }
  function dataset(oid) { return E.buildDataset(D, oid, overlays()); }
  function allRules() { return E.mergeRules(D.rules, state.ruleVersions); }
  function rulesNow() { return E.rulesAt(allRules(), BASE); }
  function lab(label, small) {
    return '<span class="lab lab-' + LAB_CLS[label] + (small ? ' lab-sm' : '') + '"><span class="lab-mark" aria-hidden="true">' + LAB_MARK[label] + '</span>' + esc(label) + '</span>';
  }
  function stamp(dec, small) {
    var rej = dec.status === '差し戻し';
    var d = (dec.at || '').slice(2, 10).replace(/\//g, '.');
    return '<span class="stamp' + (rej ? ' is-reject' : '') + (small ? ' stamp-sm' : '') + '" role="img" aria-label="' + esc((rej ? '差し戻し ' : '承認 ') + dec.at + ' ' + dec.by) + '">' +
      '<span class="s-top">' + (rej ? '差戻' : '承認') + '</span><span class="s-mid">' + esc(d) + '</span><span class="s-bot">監査担当</span></span>';
  }
  function recOwner(recKey) {
    var id = recKey.split(':')[1];
    var p = D.users.filter(function (u) { return u.id === id; })[0] || D.staff.filter(function (s) { return s.id === id; })[0];
    return p ? p.name : id;
  }
  function recLabel(recKey) { return (REC_LABEL[recKey.split(':')[0]] || recKey) + '（' + recOwner(recKey) + '）'; }
  function recOffice(recKey) { var id = recKey.split(':')[1]; return id.split('-')[0]; }
  function origField(recKey, k) {
    for (var i = 0; i < D.docs.length; i++) {
      var e = D.docs[i].entries.filter(function (x) { return x.recKey === recKey; })[0];
      if (e) return { doc: D.docs[i], field: e.fields[k] };
    }
    return null;
  }
  function addLog(action, target, detail, officeId) {
    state.log.push({ at: now(), who: USER, officeId: officeId === undefined ? state.officeId : officeId, action: action, target: target || '', detail: detail || '' });
    if (state.log.length > 400) state.log = state.log.slice(-400);
  }
  function announce(msg) {
    var el = document.getElementById('live');
    el.textContent = '';
    window.setTimeout(function () { el.textContent = msg; }, 30);
  }
  function inputSig(oid) {
    var v = {}; Object.keys(state.versions).forEach(function (k) { if (recOffice(k) === oid) v[k] = state.versions[k].length; });
    var c = Object.keys(state.ocrChecks).filter(function (k) { return k.split('-')[0] === oid; }).sort().map(function (k) { return k + '=' + state.ocrChecks[k].value; });
    var rs = rulesNow(); var r = Object.keys(rs).map(function (id) { return id + ':' + rs[id].version.no; });
    return JSON.stringify([v, c, r]);
  }
  function docRecords(ds, doc) {
    var out = [];
    ds.users.concat(ds.staff).forEach(function (p) {
      ['contract', 'jyuyo', 'plan', 'mon', 'records', 'billing', 'roster', 'work', 'cert'].forEach(function (k) {
        var r = p[k];
        if (r && r.doc.id === doc.id) out.push({ person: p, rec: r });
      });
    });
    return out;
  }
  function countUnconfirmed(oid, docId) {
    var ds = dataset(oid), n = 0;
    ds.docs.forEach(function (doc) {
      if (docId && doc.id !== docId) return;
      docRecords(ds, doc).forEach(function (x) { Object.keys(x.rec.fields).forEach(function (k) { if (x.rec.fields[k].status === 'unconfirmed') n++; }); });
    });
    return n;
  }
  function lastRun(oid) { return state.runs[oid || state.officeId] || null; }
  function pendingProposals(oid) {
    var run = lastRun(oid);
    if (!run) return [];
    return run.result.results.filter(function (f) { return f.proposal && !state.decisions[f.proposal.key]; });
  }
  function sortFindings(list) {
    var order = {}; D.rules.forEach(function (r, i) { order[r.id] = i; });
    return list.slice().sort(function (a, b) {
      return (E.SORT[a.label] - E.SORT[b.label]) || (order[a.ruleId] - order[b.ruleId]) || (a.target.id < b.target.id ? -1 : 1);
    });
  }
  function paramSummary(ruleId, p) {
    if (ruleId === 'R-03') return '間隔 ' + p.months + 'か月・助言は期限の' + p.adviceDays + '日前から';
    if (ruleId === 'R-07') return '必要数 B型 ' + Number(p.required.shuro_b).toFixed(1) + '／生活介護 ' + Number(p.required.seikatsu).toFixed(1) + '／共同生活援助 ' + Number(p.required.gh).toFixed(1) + '・常勤の所定 月' + p.fullTimeHours + '時間・助言の余裕 ' + Number(p.margin).toFixed(2);
    return '数値の設定なし';
  }

  /* ---------- 監査の実行 ---------- */
  function runAudit(oid) {
    var prev = lastRun(oid);
    var result = E.runAudit(D, oid, overlays(), rulesNow());
    if (prev) {
      var m = {}; prev.result.results.forEach(function (r) { m[r.id] = r.label; });
      state.prevLabels[oid] = { at: prev.at, labels: m };
    } else state.prevLabels[oid] = null;
    state.runs[oid] = { at: now(), sig: inputSig(oid), result: result };
    var c = result.counts;
    addLog('監査を実行', office(oid).name, E.LABELS.map(function (l) { return l + ' ' + c[l]; }).join('・'), oid);
    save();
    return result;
  }

  /* ---------- 画面：ナビ ---------- */
  function renderNav(r) {
    var oid = state.officeId;
    var unc = countUnconfirmed(oid);
    var pend = pendingProposals(oid).length;
    var steps = [
      ['import', '1', '書類の取込', 'PDF・画像・Excel・Word・CSV', ''],
      ['ocr', '2', '読み取り結果', 'OCR（デモは読み取り済み）', unc ? '要確認 ' + unc : ''],
      ['audit', '3', '監査結果', 'ルールで判定', ''],
      ['proposals', '4', '修正案の承認', '担当者が確認', pend ? '未対応 ' + pend : ''],
      ['report', '5', 'レポート', '印刷・CSV', '']
    ];
    var admin = [['rules', '表', 'ルール表', '基準・適用開始日・改定'], ['refs', '資', '参照資料', 'デモ用の要約サンプル'], ['log', '記', '操作ログ', 'だれが・いつ・何を']];
    function link(name, mark, isStep, title, sub, badge) {
      var cur = r.name === name ? ' aria-current="page"' : '';
      return '<li><a href="#/' + name + '"' + cur + '>' + (isStep ? '<span class="step-no" aria-hidden="true">' + mark + '</span>' : '<span class="nav-icon" aria-hidden="true">' + mark + '</span>') +
        '<span class="nav-text"><span>' + esc(title) + '</span><small>' + esc(sub) + '</small>' +
        (badge ? '<span class="nav-badge">' + esc(badge) + '</span>' : '') + '</span></a></li>';
    }
    var h = '<p class="nav-group">監査の流れ</p><ol class="steps">' + steps.map(function (s) { return link(s[0], s[1], true, s[2], s[3], s[4]); }).join('') + '</ol>';
    h += '<p class="nav-group">管理</p><ul>' + admin.map(function (s) { return link(s[0], s[1], false, s[2], s[3], ''); }).join('') + '</ul>';
    h += '<p class="nav-foot">監査基準日 <span class="num">' + slash(BASE) + '</span><br>対象月 ' + esc(D.meta.targetMonthLabel) + (storageOk ? '' : '<br><strong>この環境では保存できないため、再読み込みで初期状態に戻ります。</strong>') + '</p>';
    var nav = document.getElementById('sidenav');
    nav.innerHTML = h;
    /* 狭い画面では横に並ぶので、今の画面のタブが見える位置まで横にずらす（縦には動かさない） */
    var cur = nav.querySelector('[aria-current="page"]');
    if (cur && nav.scrollWidth > nav.clientWidth + 4) {
      nav.scrollLeft = Math.max(0, cur.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft - 16);
    }
  }
  function renderOfficeSelect() {
    var sel = document.getElementById('office-select');
    sel.innerHTML = D.offices.map(function (o) { return '<option value="' + o.id + '"' + (o.id === state.officeId ? ' selected' : '') + '>' + esc(officeLabel(o)) + '</option>'; }).join('');
  }
  function pageHead(title, lead, extra) {
    var o = office();
    return '<div class="page-head"><div><h1 tabindex="-1">' + esc(title) + '</h1>' + (lead ? '<p class="lead">' + lead + '</p>' : '') +
      '<p class="context"><span>事業所 <b>' + esc(officeLabel(o)) + '</b></span><span>監査基準日 <b class="num">' + slash(BASE) + '</b></span><span>対象月 <b>' + esc(D.meta.targetMonthLabel) + '</b></span></p></div>' + (extra || '') + '</div>';
  }
  function principles() {
    return '<ul class="principles" aria-label="このツールの決まり">' +
      '<li><b>判定はルールで行います</b>ルール表の基準をそのまま当てはめます。AIや文案が判定を変えることはありません。</li>' +
      '<li><b>AIは担当者を支える役です</b>書類の読み取りと修正案の文案づくりを助けます。決めるのは担当者です。</li>' +
      '<li><b>過去の記録は書き換えません</b>承認したものだけを新しい版として追加し、元の版と修正履歴を残します。</li></ul>';
  }

  /* ---------- 画面1：書類の取込 ---------- */
  function screenImport() {
    var o = office();
    var ds = dataset(o.id);
    var flow = [
      ['1', '書類の取込', '事業所の担当者', 'サンプル書類（架空）を使用', 'sim', ''],
      ['2', '読み取り（OCR）', 'OCR／生成AI', '読み取り済みのデータを使用', 'sim', ''],
      ['3', '監査項目ごとの抽出', '生成AI＋ルール', '抽出済みのデータを使用', 'sim', ''],
      ['4', '判定', 'ルール（決まった基準）', 'ブラウザの中で実際に計算', 'real', 'f-rule'],
      ['5', '根拠の提示と修正案', '根拠はルール・文案は生成AI → 担当者が承認', '根拠は実際の計算・文案は定型文', 'mix', 'f-rule'],
      ['6', 'レポート出力', '担当者', '印刷とCSVは実際に動く', 'real', 'f-human']
    ];
    var h = pageHead('書類の取込', '事業所から届いた書類を取り込み、監査に使うデータに変えます。下の流れの 1〜6 を順に進めます。');
    h += '<section class="panel" aria-labelledby="flow-h"><div class="section-head"><h2 id="flow-h">監査の流れと、このデモで動いているところ</h2></div><ol class="flow">' +
      flow.map(function (f) {
        var demo = f[4] === 'real' ? '<span class="demo-real">実際に動く</span>：' : f[4] === 'mix' ? '<span class="demo-real">一部は実際に動く</span>：' : '<span class="demo-sim">模擬</span>：';
        return '<li class="' + f[5] + '"><span class="f-no">' + f[0] + '</span><h3>' + esc(f[1]) + '</h3><dl><dt>担当</dt><dd class="who">' + esc(f[2]) + '</dd><dt>このデモでは</dt><dd>' + demo + esc(f[3]) + '</dd></dl></li>';
      }).join('') + '</ol></section>';
    h += '<section class="panel">' + principles() + '</section>';

    h += '<section class="section" aria-labelledby="docs-h"><div class="section-head"><h2 id="docs-h">取り込んだ書類（' + ds.docs.length + '件）</h2><span class="small muted">取込日時 <span class="num">' + esc(D.meta.importedAt) + '</span>（架空）</span></div>';
    h += '<p class="note"><span class="note-tag">デモ</span><span>デモでは読み取り済みのデータを使っています。本番ではOCR／生成AIで抽出します。</span></p>';
    h += '<div class="tbl-frame stack-frame" style="margin-top:12px"><table class="tbl stack"><caption class="sr-only">取り込んだ書類の一覧</caption><thead><tr><th scope="col">形式</th><th scope="col">書類</th><th scope="col">読み取る項目</th><th scope="col">対象</th><th scope="col">読み取りの方法</th><th scope="col">状態</th></tr></thead><tbody>';
    ds.docs.forEach(function (doc) {
      var recs = docRecords(ds, doc);
      var unc = countUnconfirmed(o.id, doc.id);
      var staffDoc = doc.kind === 'work' || doc.kind === 'roster' || doc.kind === 'cert';
      h += '<tr><td data-label="形式"><span class="fmt fmt-' + esc(doc.fmt) + '">' + esc(doc.fmt) + '</span></td>' +
        '<td data-label="書類"><a class="docname" href="#/ocr/' + encodeURIComponent(doc.id) + '">' + esc(doc.name) + '</a><span class="target">' + esc(doc.size) + '</span></td>' +
        '<td data-label="読み取る項目">' + esc(KIND_DESC[doc.kind]) + '</td>' +
        '<td data-label="対象">' + (staffDoc ? '職員' : '利用者') + recs.length + '名分</td>' +
        '<td data-label="読み取りの方法">' + esc(METHOD[doc.method]) + '</td>' +
        '<td data-label="状態"><span class="chip chip-ok">読み取り済み（デモ）</span>' + (unc ? ' <span class="chip chip-warn">要確認 ' + unc + '件</span>' : '') + '</td></tr>';
    });
    h += '</tbody></table></div></section>';

    h += '<section class="section"><div class="dropzone"><p>本番では、ここに PDF・画像・Excel・Word・CSV のファイルを置いて取り込みます。<br>デモではファイルを受け付けず、上のサンプル書類（架空）を使います。</p>' +
      '<button type="button" class="btn" disabled aria-disabled="true">ファイルを選ぶ（デモでは使えません）</button></div></section>';
    h += '<div class="actions end section"><a class="btn" href="#/ocr">2. 読み取り結果を見る</a><a class="btn btn-primary" href="#/audit">3. 監査結果へ進む</a></div>';
    return h;
  }

  /* ---------- 画面2：読み取り結果 ---------- */
  function confHtml(f) {
    if (f.table) return '<span class="muted small">表のデータ</span>';
    var pct = Math.round(f.orig.c * 100);
    var low = f.orig.c < D.meta.ocrThreshold;
    return '<span class="conf"><span class="conf-bar' + (low ? ' low' : '') + '" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' + pct + '%</span>';
  }
  function statusHtml(f) {
    switch (f.status) {
      case 'ok': return '<span class="chip chip-ok">読み取り済み</span>';
      case 'missing': return '<span class="chip">空欄</span>';
      case 'unconfirmed': return '<span class="chip chip-warn">要確認（人が確認）</span>';
      case 'confirmed': return '<span class="chip chip-accent">確認済み（人）</span>';
      case 'appended': return '<span class="chip chip-accent">版' + f.version + 'で追加</span>';
    }
    return '';
  }
  function screenOcr(arg) {
    var o = office();
    var ds = dataset(o.id);
    var doc = ds.docs.filter(function (d) { return d.id === arg; })[0];
    if (!doc) {
      doc = ds.docs.filter(function (d) { return countUnconfirmed(o.id, d.id) > 0; })[0] || ds.docs[0];
    }
    var h = pageHead('読み取り結果', '書類から読み取った値と、読み取りの信頼度です。信頼度が低い値は、人が原本と照らして確認するまで判定に使いません。');
    h += '<p class="note"><span class="note-tag">デモ</span><span>デモでは読み取り済みのデータを使っています。本番ではOCR／生成AIで抽出します。信頼度が ' + Math.round(D.meta.ocrThreshold * 100) + '% 未満の値は「要確認（人が確認）」になります。</span></p>';
    h += '<div class="ocr-layout section"><div>';
    h += '<div class="doc-select field"><label for="doc-select">書類を選ぶ</label><select id="doc-select">' + ds.docs.map(function (d) {
      var u = countUnconfirmed(o.id, d.id);
      return '<option value="' + esc(d.id) + '"' + (d.id === doc.id ? ' selected' : '') + '>' + esc(d.name + (u ? '（要確認 ' + u + '件）' : '')) + '</option>';
    }).join('') + '</select></div>';
    h += '<ul class="doclist" aria-label="書類">' + ds.docs.map(function (d) {
      var u = countUnconfirmed(o.id, d.id);
      return '<li><a href="#/ocr/' + encodeURIComponent(d.id) + '"' + (d.id === doc.id ? ' aria-current="true"' : '') + '><span class="fmt fmt-' + esc(d.fmt) + '">' + esc(d.fmt) + '</span><span class="dn">' + esc(d.name) + '</span>' +
        '<span class="ds">' + esc(METHOD[d.method]) + (u ? '・<b>要確認 ' + u + '件</b>' : '') + '</span></a></li>';
    }).join('') + '</ul></div>';

    h += '<section class="panel" aria-labelledby="doc-h"><div class="section-head"><h2 id="doc-h"><span class="fmt fmt-' + esc(doc.fmt) + '">' + esc(doc.fmt) + '</span> ' + esc(doc.name) + '</h2>' +
      '<span class="small muted">' + esc(doc.size) + '・' + esc(METHOD[doc.method]) + '・取込 <span class="num">' + esc(D.meta.importedAt) + '</span></span></div>';
    docRecords(ds, doc).forEach(function (x) {
      var rec = x.rec;
      var keys = Object.keys(rec.fields);
      h += '<div class="entry"><h3>' + esc(x.person.name) + (rec.versions.length ? ' <span class="chip chip-accent">新しい版あり（版' + (rec.versions.length + 1) + '）</span>' : '') + '</h3>';
      if (!keys.length) { h += '<p class="muted small">' + esc(rec.note || '読み取る項目はありません') + '</p></div>'; return; }
      h += '<div class="tbl-frame stack-frame"><table class="tbl stack"><caption class="sr-only">' + esc(x.person.name + 'の読み取り結果') + '</caption><thead><tr><th scope="col">項目</th><th scope="col">書類の文字</th><th scope="col">判定に使う値</th><th scope="col">信頼度</th><th scope="col">状態</th><th scope="col">読み取り箇所</th></tr></thead><tbody>';
      keys.forEach(function (k) {
        var f = rec.fields[k];
        var fkey = doc.id + '|' + x.person.id + '|' + k;
        var val = f.status === 'unconfirmed' ? E.display(f.v, ds.month) + '（候補）' : f.status === 'missing' ? '—' : E.display(f.v, ds.month);
        var extra = '';
        if (f.status === 'confirmed') extra = '<span class="verline">読み取り値 ' + esc(E.display(f.orig.v)) + ' → 確認した値 ' + esc(E.display(f.v)) + '（' + esc(f.check.by) + '・' + esc(f.check.at) + '）</span>';
        if (f.status === 'appended') extra = '<span class="verline">版1（原本）：' + esc(E.display(f.orig.v)) + ' → 版' + f.version + '：' + esc(E.display(f.v)) + '<br>出典：' + esc(f.src) + '</span>';
        h += '<tr' + (f.status === 'unconfirmed' ? ' class="need-check"' : '') + '><td data-label="項目"><b>' + esc(f.label) + '</b></td>' +
          '<td data-label="書類の文字">' + (f.table ? '<span class="muted">—</span>' : '<span class="raw">' + esc(f.orig.raw == null ? '' : f.orig.raw) + '</span>') + '</td>' +
          '<td data-label="判定に使う値"><span class="num">' + esc(val) + '</span>' + extra + '</td>' +
          '<td data-label="信頼度">' + confHtml(f) + '</td>' +
          '<td data-label="状態">' + statusHtml(f) + '</td>' +
          '<td data-label="読み取り箇所">' + esc(f.loc) + '</td></tr>';
        if (f.status === 'unconfirmed') {
          var id = 'oc-' + hid(fkey);
          var isDate = typeof f.v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.v);
          h += '<tr class="need-check"><td colspan="6" class="full"><form class="confirm-form" data-form="ocr-confirm" data-key="' + esc(fkey) + '">' +
            '<div><label for="' + id + '">原本を見て確かめた「' + esc(f.label) + '」</label><input id="' + id + '" name="value" type="' + (isDate ? 'date' : 'text') + '" value="' + esc(f.v) + '" required></div>' +
            '<button class="btn btn-primary btn-small" type="submit">この値で確認済みにする</button>' +
            '<p class="small muted" style="flex-basis:100%">読み取った文字「<span class="raw">' + esc(f.orig.raw) + '</span>」は残したまま、確認した値と確認した人・日時を記録します。</p></form></td></tr>';
        }
      });
      h += '</tbody></table></div>';
      if (rec.versions.length) {
        h += '<div style="margin-top:10px"><p class="small"><b>この記録の版</b>（元の版は消さずに残しています）</p><ol class="vchain" style="margin-top:6px"><li><b>版1</b> 原本（取込 ' + esc(D.meta.importedAt) + '）</li>' +
          rec.versions.map(function (v) {
            return '<li class="v-new"><b>版' + v.no + '</b> ' + esc(v.title || '修正案') + ' を承認して追加（' + esc(v.by) + '・' + esc(v.at) + '）</li>';
          }).join('') + '</ol></div>';
      }
      h += '</div>';
    });
    h += '</section></div>';
    return h;
  }

  /* ---------- 計算と根拠の表示 ---------- */
  function calHtml(month, clsFn, label) {
    var p = month.split('-').map(Number);
    var first = new Date(Date.UTC(p[0], p[1] - 1, 1)).getUTCDay();
    var last = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate();
    var h = '<div class="cal" role="img" aria-label="' + esc(label) + '">';
    '日月火水木金土'.split('').forEach(function (w) { h += '<span class="wd" aria-hidden="true">' + w + '</span>'; });
    for (var i = 0; i < first; i++) h += '<span aria-hidden="true"></span>';
    for (var d = 1; d <= last; d++) h += '<span class="' + (clsFn(d) || 'd-none') + '" aria-hidden="true">' + d + '</span>';
    return h + '</div>';
  }
  function calcHtml(f) {
    var c = f.calc;
    if (!c) return '';
    var x = '';
    if (c.type === 'dates') {
      var bad = {};
      c.violations.forEach(function (v) { bad[v.a] = 1; bad[v.b] = 1; });
      x += '<div class="dstrip" role="list" aria-label="手続きの日付（左から順に、前の日付が後の日付より遅くないこと）">' + c.steps.map(function (s, i) {
        return (i ? '<span class="sep" aria-hidden="true">≤</span>' : '') + '<span role="listitem" class="dstep ' + (bad[i] ? 'bad' : !s.v ? 'gap' : '') + '">' + esc(s.label) + '<b>' + (s.v ? slash(s.v) : s.status === 'unconfirmed' ? '確認待ち' : '空欄') + '</b></span>';
      }).join('') + '</div>';
      x += '<p style="margin-top:6px">利用者の署名：' + (c.signature ? (c.signature.v ? esc(c.signature.v) : '確認待ち') : '—') + '</p>';
      if (c.violations.length) x += '<ul class="hist">' + c.violations.map(function (v) { return '<li>' + esc(v.text) + '</li>'; }).join('') + '</ul>';
      x += '<p class="muted" style="margin-top:6px">すべての組み合わせ（' + (c.steps.length * (c.steps.length - 1) / 2) + '通り）で、前の手続きの日付が後の手続きの日付より遅くないかを比べています。</p>';
    } else if (c.type === 'monitoring') {
      x += '<p class="eq">' + esc(c.lastLabel) + ' ' + slash(c.last) + ' ＋ ' + c.months + 'か月 ＝ 期限 ' + slash(c.due) + '</p>';
      x += '<p class="eq">監査基準日 ' + slash(c.base) + ' から期限まで：' + (c.remain >= 0 ? '残り' + c.remain + '日' : (-c.remain) + '日超過') + '</p>';
      x += '<p class="muted">期限の' + c.adviceDays + '日前からは「助言」、期限を過ぎたら「要改善」。</p>';
      if (c.dates.length) x += '<p>実施日：' + c.dates.map(slash).join('、') + '</p>';
      c.gaps.forEach(function (g) { x += '<p>' + slash(g.from) + ' → ' + slash(g.to) + '：期限 ' + slash(g.due) + ' を超えて実施</p>'; });
    } else if (c.type === 'days') {
      x += calHtml(c.month, function (d) {
        var b = c.billed.indexOf(d) >= 0, r = c.recorded.indexOf(d) >= 0;
        return b && !r ? 'd-ng' : b ? 'd-ok' : '';
      }, '請求 ' + c.billed.length + '日、提供記録 ' + c.recorded.length + '日、記録のない請求日 ' + c.lacking.length + '日');
      x += '<p class="legend"><span><i style="background:var(--ok-bg);outline:1px solid var(--ok-line)"></i>請求あり・記録あり</span><span><i style="background:var(--ng)"></i>請求あり・記録なし</span></p>';
      x += '<p class="eq">請求 ' + c.billed.length + '日 − 記録あり ' + (c.billed.length - c.lacking.length) + '日 ＝ 記録のない日 ' + c.lacking.length + '日</p>';
    } else if (c.type === 'period') {
      x += calHtml(c.month, function (d) {
        var b = c.billed.indexOf(d) >= 0;
        return b && c.outside.indexOf(d) >= 0 ? 'd-imp' : b ? 'd-ok' : '';
      }, '請求 ' + c.billed.length + '日のうち計画期間外 ' + c.outside.length + '日');
      x += '<p class="legend"><span><i style="background:var(--ok-bg);outline:1px solid var(--ok-line)"></i>計画期間内の提供</span><span><i style="background:var(--imp-bg);outline:1px solid var(--imp-line)"></i>計画期間外の提供</span></p>';
      x += '<p class="eq">計画期間 ' + slash(c.start) + ' 〜 ' + slash(c.end) + '／期間外 ' + c.outside.length + '日</p>';
    } else if (c.type === 'pair') {
      var ok = c.a.v <= c.b.v;
      x += '<p class="eq">' + esc(c.a.label) + ' ' + slash(c.a.v) + ' ≤ ' + esc(c.b.label) + ' ' + slash(c.b.v) + ' → ' + (ok ? '満たす' : '満たさない') + '</p>';
    } else if (c.type === 'fte') {
      x += '<p>対象の職種（' + esc(c.typeName) + '）：' + esc(c.roles.join('・')) + '</p>';
      x += '<ul class="fte" aria-label="職員ごとの常勤換算">' + c.rows.map(function (r) {
        var calc = r.counted ? (r.fte == null ? '勤務時間が不明' : r.hours + ' ÷ ' + c.fullTimeHours + ' ＝ <b>' + r.fte + '</b>') : '数えない';
        return '<li' + (r.counted ? '' : ' class="row-muted"') + '><span><b>' + esc(r.name) + '</b> ' + esc(r.role) + '・' + esc(r.employment) + '<span class="fte-h">' + (r.hours == null ? '勤務時間 不明' : '勤務 ' + r.hours + '時間') + '</span></span><span class="num">' + calc + '</span></li>';
      }).join('') + '<li class="fte-total"><span><b>合計</b>（対象の職種）<span class="fte-h">勤務 ' + c.sumHours + '時間</span></span><span class="num">' + c.sumHours + ' ÷ ' + c.fullTimeHours + ' ＝ <b>' + c.fte + '</b></span></li></ul>';
      x += '<p class="eq" style="margin-top:6px">常勤換算 ' + c.fte + ' − 必要数 ' + c.required + ' ＝ ' + (Number(c.diff) >= 0 ? '+' : '') + c.diff + '（助言を出す余裕：' + c.margin + ' 未満）</p>';
      x += '<p class="muted">常勤換算 ＝ 対象の職種の勤務時間の合計 ÷ 常勤の所定時間（月' + c.fullTimeHours + '時間）。小数第3位以下は切り捨て（デモの設定）。</p>';
    } else if (c.type === 'staff') {
      x += '<ul class="hist">' + c.rows.map(function (r) {
        return '<li>' + esc(r.name) + '：' + esc(r.employment) + '・研修/資格の記載：' + (r.qual ? esc(r.qual) + (r.qualStatus === 'appended' ? '（版' + r.version + 'で追加・出典 ' + esc(r.src) + '）' : '') : '<b>空欄</b>') + '</li>';
      }).join('') + '</ul>';
    }
    return '<details class="calc"><summary>計算と根拠を見る</summary><div class="calc-box">' + x + '</div></details>';
  }
  function locsHtml(f) {
    var ls = (f.locations || []).filter(Boolean);
    if (!ls.length) return '<span class="muted">—</span>';
    /* 同じ書類の箇所はまとめて、書類名は1回だけ出す */
    var groups = [], byDoc = {};
    ls.forEach(function (l) {
      if (!byDoc[l.doc]) { byDoc[l.doc] = { doc: l.doc, items: [] }; groups.push(byDoc[l.doc]); }
      byDoc[l.doc].items.push(l);
    });
    function item(l) {
      var tag = l.status === 'appended' ? ' <span class="chip chip-accent">版' + l.version + '</span>' : l.status === 'confirmed' ? ' <span class="chip chip-accent">人が確認</span>' : l.status === 'unconfirmed' ? ' <span class="chip chip-warn">要確認</span>' : '';
      return '<li><b>' + esc(l.field) + '</b> <span class="num">' + esc(l.value) + '</span>' + tag + (l.where ? '<span class="lw">' + esc(l.where) + '</span>' : '') + '</li>';
    }
    var shown = 0, LIMIT = 4, head = '', rest = '';
    groups.forEach(function (g) {
      var a = [], b = [];
      g.items.forEach(function (l) { if (shown < LIMIT) { a.push(item(l)); shown++; } else b.push(item(l)); });
      if (a.length) head += '<li class="lg"><span class="ld">' + esc(g.doc) + '</span><ul class="locs-in">' + a.join('') + '</ul></li>';
      if (b.length) rest += '<li class="lg"><span class="ld">' + esc(g.doc) + '</span><ul class="locs-in">' + b.join('') + '</ul></li>';
    });
    var more = ls.length - shown;
    return '<ul class="locs">' + head + '</ul>' + (more ? '<details class="calc"><summary>ほか ' + more + '件</summary><ul class="locs">' + rest + '</ul></details>' : '');
  }
  function missingHtml(f) {
    if (!f.missing || !f.missing.length || f.label !== '判定不能・要確認') return '';
    return '<ul class="missing"><li class="missing-title">不足・確認待ちのデータ</li>' + f.missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>';
  }
  function decisionChip(p) {
    var d = state.decisions[p.key];
    if (!d) return '<span class="chip chip-warn">未対応</span>';
    return d.status === '承認' ? '<span class="chip chip-ok">承認済み</span>' : '<span class="chip chip-ng">差し戻し</span>';
  }
  function propCell(f) {
    if (!f.proposal) return '<span class="muted">—（修正の必要なし）</span>';
    var p = f.proposal;
    return '<div class="prop-cell"><span class="pt">' + esc(p.title) + '</span><span class="ptxt">' + esc(KIND_NAME[p.kind]) + '</span>' + decisionChip(p) +
      '<a class="open-prop" href="#/proposals/' + hid(p.key) + '">修正案を開く</a></div>';
  }

  /* ---------- 画面3：監査結果 ---------- */
  function screenAudit() {
    var o = office();
    var run = lastRun();
    var rs = rulesNow();
    var revised = Object.keys(rs).filter(function (id) { return rs[id].rule.versions.length > 1; });
    var h = pageHead('監査結果', '取り込んだ書類のデータに、ルール表の基準をそのまま当てはめて判定します。');
    h += '<section class="panel">' + principles() + '</section>';
    h += '<section class="panel" aria-labelledby="run-h"><div class="runbar"><div><h2 id="run-h" style="font-size:17px">' + (run ? '前回の実行：<span class="num">' + esc(run.at) + '</span>' : 'まだ監査を実行していません') + '</h2>' +
      '<p class="meta">ルール表は、監査基準日（' + slash(BASE) + '）に有効な版を使います' + (revised.length ? '（' + revised.map(function (id) { return id + ' は版' + rs[id].version.no; }).join('、') + '）' : '') + '。ルール ' + Object.keys(rs).length + '件 × 利用者・事業所ごと。</p></div>' +
      '<button type="button" class="btn btn-primary" data-action="run">' + (run ? 'もう一度実行する' : '監査を実行する') + '</button></div>';
    if (run && run.sig !== inputSig(o.id)) {
      h += '<p class="note warn" style="margin-top:12px"><span class="note-tag">更新あり</span><span>前回の実行のあとに、記録の版・読み取り値の確認・ルール表のどれかが更新されました。もう一度実行すると、最新の内容で判定します。</span></p>';
    }
    h += '</section>';
    if (!run) {
      h += '<section class="panel"><h2>実行すると確かめること</h2><div class="tbl-frame stack-frame"><table class="tbl stack"><thead><tr><th scope="col">ルール</th><th scope="col">監査項目</th><th scope="col">条件（デモ用のサンプル基準）</th></tr></thead><tbody>' +
        Object.keys(rs).map(function (id) { var R = rs[id]; return '<tr><td data-label="ルール" class="rid">' + id + '</td><td data-label="監査項目">' + esc(R.rule.item) + '</td><td data-label="条件">' + esc(E.fillText(R.rule.cond, R.params)) + '</td></tr>'; }).join('') +
        '</tbody></table></div></section>';
      return h;
    }
    var res = run.result;
    var prev = state.prevLabels[o.id];
    var changed = prev ? res.results.filter(function (r) { return prev.labels[r.id] && prev.labels[r.id] !== r.label; }) : [];
    var needHuman = res.counts['判定不能・要確認'];
    var issues = res.results.length - res.counts['適合'];
    h += '<div class="summary"><section class="panel" aria-labelledby="sum-h"><div class="section-head"><h2 id="sum-h">判定の内訳（全' + res.results.length + '項目）</h2>' +
      (state.labelFilter ? '<button type="button" class="linkbtn small" data-action="filter" data-label="">絞り込みを外す</button>' : '') + '</div><div class="counts" role="group" aria-label="判定で絞り込む">' +
      E.LABELS.map(function (l) {
        return '<button type="button" class="count-btn' + (res.counts[l] ? '' : ' is-zero') + '" data-action="filter" data-label="' + esc(l) + '" aria-pressed="' + (state.labelFilter === l) + '">' + lab(l, true) + '<span class="n">' + res.counts[l] + '</span><span class="sr-only">件</span></button>';
      }).join('') + '</div>' +
      (changed.length ? '<p class="small" style="margin-top:10px"><span class="chip chip-accent">前回から変わった判定 ' + changed.length + '件</span> 表の左端に線が入っています。</p>' : '') + '</section>';
    var saved = D.meta.minutesBefore - D.meta.minutesTarget;
    var total = saved * D.meta.officesTotal;
    h += '<section class="panel estimate" aria-labelledby="est-h"><h3 id="est-h">時間の目安（試算）</h3>' +
      '<p>ご依頼文の数字：現地での監査 1事業所あたり約' + D.meta.minutesBefore + '分（移動を除く）→ 目標 約' + D.meta.minutesTarget + '分</p>' +
      '<p style="margin-top:6px">目標どおりなら 1事業所あたり <span class="big">' + saved + '分</span> の短縮、' + D.meta.officesTotal + '事業所で <span class="big">約' + (total / 60).toLocaleString('ja-JP') + '時間</span>（1巡あたり、移動時間は含まず）</p>' +
      '<p class="fine">ご依頼文の目標値をもとにした計算で、このデモで計った時間ではありません。担当者に残る作業は、指摘 ' + issues + '件の確認と、人の確認が必要な ' + needHuman + '件の確認です。</p></section></div>';

    var list = sortFindings(res.results);
    var shown = state.labelFilter ? list.filter(function (r) { return r.label === state.labelFilter; }) : state.showAll ? list : list.filter(function (r) { return r.label !== '適合'; });
    h += '<div class="filterbar"><h2 style="font-size:17px">' + (state.labelFilter ? '「' + esc(state.labelFilter) + '」の項目' : state.showAll ? 'すべての項目' : '適合以外の項目') + '（' + shown.length + '件）</h2>' +
      '<label class="check"><input type="checkbox" data-action="show-all"' + (state.showAll ? ' checked' : '') + (state.labelFilter ? ' disabled' : '') + '> 適合の項目も表示する（' + res.counts['適合'] + '件）</label></div>';
    h += '<p class="note"><span class="note-tag">デモ</span><span>根拠のルールは<b>デモ用のサンプル基準</b>で、実在の法令の条文ではありません。修正案の文はデモでは定型文です（本番では生成AIが文案を作り、担当者が確認します）。</span></p>';
    if (!shown.length) {
      h += '<p class="panel" style="margin-top:12px">表示する項目はありません。</p>';
      return h;
    }
    h += '<div class="tbl-frame stack-frame" style="margin-top:12px"><table class="tbl stack results"><caption class="sr-only">監査結果</caption><thead><tr><th scope="col" style="width:19%">監査項目</th><th scope="col" style="width:12%">判定</th><th scope="col" style="width:29%">根拠（ルールID＋サンプル基準）</th><th scope="col" style="width:20%">該当箇所</th><th scope="col" style="width:20%">修正案</th></tr></thead><tbody>';
    shown.forEach(function (f) {
      var before = prev && prev.labels[f.id];
      var isChanged = before && before !== f.label;
      h += '<tr' + (isChanged ? ' class="is-changed"' : '') + '><td data-label="監査項目"><span class="rid">' + esc(f.ruleId) + '</span> ' + esc(f.item) + '<span class="target">' + esc(f.target.name) + '</span></td>' +
        '<td data-label="判定">' + lab(f.label) + (isChanged ? '<span class="prev">前回：' + esc(before) + '</span>' : '') + '</td>' +
        '<td data-label="根拠"><b>' + esc(f.summary) + '</b><span class="basis">' + esc(f.basis) + '・版' + f.ruleVersion.no + '</span>' + missingHtml(f) + calcHtml(f) + '</td>' +
        '<td data-label="該当箇所">' + locsHtml(f) + '</td>' +
        '<td data-label="修正案">' + propCell(f) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<div class="actions end section"><a class="btn" href="#/proposals">4. 修正案の承認へ</a><a class="btn" href="#/report">5. レポートを見る</a></div>';
    return h;
  }

  /* ---------- 画面4：修正案の承認 ---------- */
  function propCard(f) {
    var p = f.proposal;
    var d = state.decisions[p.key];
    var id = hid(p.key);
    var h = '<article class="prop" id="' + id + '" aria-labelledby="' + id + '-h"><div class="prop-head">' + lab(f.label, true) + '<span class="rid">' + esc(f.ruleId) + '</span>' +
      '<h3 id="' + id + '-h">' + esc(f.item) + '：' + esc(f.target.name) + '</h3><span class="chip">' + esc(KIND_NAME[p.kind]) + '</span></div>' +
      '<p class="prop-why"><span class="muted">判定の理由：</span>' + esc(f.summary) + '</p>';
    h += '<div class="prop-body"><div><h4>修正案：' + esc(p.title) + '<span class="chip chip-accent">文はデモの定型文</span></h4>';
    if (d) {
      h += '<p class="prop-text">' + esc(d.text) + '</p>';
    } else if (p.kind === 'instruction') {
      h += '<label class="sr-only" for="' + id + '-t">事業所への依頼の文（編集できます）</label><textarea id="' + id + '-t" data-text-for="' + esc(p.key) + '">' + esc(p.text) + '</textarea><p class="prop-effect">文は担当者が直してから承認できます。</p>';
    } else {
      h += '<p class="prop-text">' + esc(p.text) + '</p>';
    }
    if (p.kind === 'append' && p.patchView) {
      h += '<div class="table-wrap" style="margin-top:10px"><table class="tbl diff"><caption class="sr-only">承認すると追加する内容</caption><thead><tr><th scope="col">項目</th><th scope="col">今の版</th><th scope="col">承認後の新しい版</th><th scope="col">出典</th></tr></thead><tbody>' +
        p.patchView.map(function (r) { return '<tr><td>' + esc(r.label) + '</td><td class="before">' + esc(r.before) + '</td><td class="after"><b>' + esc(r.after) + '</b></td><td>' + esc(r.src) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    var effect = p.kind === 'append' ? '承認すると、元の記録（版1）は残したまま、新しい版として追加します。監査を実行し直すと新しい版で判定します。'
      : p.kind === 'instruction' ? '承認すると、事業所への改善の依頼として確定します。記録は変更しません（過去の記録は書き換えません）。'
        : 'この項目は承認ではなく、「読み取り結果」の画面で人が値を確かめると判定に使えるようになります。';
    h += '<p class="prop-effect">' + effect + '</p></div>';
    if (d) {
      h += '<div class="decided">' + stamp(d) + '</div>';
    }
    h += '</div>';
    if (d) {
      h += '<div class="prop-foot"><p class="small">' + (d.status === '承認' ? '承認' : '差し戻し') + '：' + esc(d.by) + '・<span class="num">' + esc(d.at) + '</span>' +
        (d.versionNo ? '／' + esc(recLabel(d.recKey)) + ' に<b>版' + d.versionNo + '</b>を追加' : '') + (d.comment ? '<br>差し戻しの理由：' + esc(d.comment) : '') + '</p>' +
        (d.status === '差し戻し' ? '<button type="button" class="btn btn-small" data-action="reopen" data-key="' + esc(p.key) + '">もう一度検討する</button>' : '') + '</div>';
    } else if (p.kind === 'ocr') {
      h += '<div class="prop-foot"><a class="btn btn-primary" href="#/ocr/' + encodeURIComponent(p.docId || '') + '">読み取り結果で確認する</a></div>';
    } else {
      h += '<div class="prop-foot"><button type="button" class="btn btn-primary" data-action="approve" data-key="' + esc(p.key) + '">承認する</button>' +
        '<div class="reason"><label for="' + id + '-r">差し戻しの理由（差し戻すときは必須）</label><input type="text" id="' + id + '-r" data-reason-for="' + esc(p.key) + '" aria-describedby="' + id + '-e"><p class="err" id="' + id + '-e" role="alert"></p></div>' +
        '<button type="button" class="btn btn-reject" data-action="reject" data-key="' + esc(p.key) + '">差し戻す</button></div>';
    }
    return h + '</article>';
  }
  function historyRows(oid) {
    var rows = [];
    Object.keys(state.versions).filter(function (k) { return recOffice(k) === oid; }).forEach(function (rk) {
      state.versions[rk].forEach(function (v) {
        Object.keys(v.patch).forEach(function (k) {
          var o = origField(rk, k);
          rows.push({ recKey: rk, v: v, key: k, label: (D.fieldLabels[k] || k), before: o && o.field ? E.display(o.field.v) : '（項目なし）', after: E.display(v.patch[k].v), src: v.patch[k].src });
        });
      });
    });
    return rows;
  }
  function historyTable(rows, withStamp) {
    if (!rows.length) return '<p class="muted small">まだ修正はありません。修正案を承認すると、ここに「だれが・いつ・何を」追加したかが残ります。</p>';
    return '<div class="tbl-frame stack-frame"><table class="tbl stack"><caption class="sr-only">修正履歴</caption><thead><tr><th scope="col">記録</th><th scope="col">版</th><th scope="col">項目</th><th scope="col">版1（原本）</th><th scope="col">追加した値</th><th scope="col">出典</th><th scope="col">承認</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td data-label="記録">' + esc(recLabel(r.recKey)) + '</td><td data-label="版" class="num nw">版1 → 版' + r.v.no + '</td><td data-label="項目" class="nw">' + esc(r.label) + '</td><td data-label="版1（原本）" class="nw">' + esc(r.before) + '</td>' +
          '<td data-label="追加した値" class="nw"><b>' + esc(r.after) + '</b></td><td data-label="出典">' + esc(r.src) + '</td><td data-label="承認"><span style="display:inline-flex;gap:8px;align-items:center">' + (withStamp ? stamp({ status: '承認', at: r.v.at, by: r.v.by }, true) : '') + '<span>' + esc(r.v.by) + '<br><span class="num small">' + esc(r.v.at) + '</span></span></span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function screenProposals() {
    var o = office();
    var run = lastRun();
    var h = pageHead('修正案の承認', '判定が「適合」でない項目ごとの修正案です。担当者が読んで、承認するか差し戻します。');
    h += '<p class="note"><span class="note-tag">デモ</span><span>デモでは定型文で表示。本番では生成AIが文案を作成し、担当者が確認します。</span></p>';
    h += '<p class="note"><span class="note-tag">決まり</span><span>文案は判定を変えません。判定が変わるのは、ルール表の改定か、承認された記録の新しい版・人が確認した読み取り値で、監査を実行し直したときだけです。</span></p>';
    if (!run) {
      h += '<section class="panel section"><p>まだ監査を実行していません。先に「監査結果」で監査を実行してください。</p><div class="actions" style="margin-top:12px"><a class="btn btn-primary" href="#/audit">監査結果へ</a></div></section>';
      return h;
    }
    var withP = sortFindings(run.result.results.filter(function (f) { return f.proposal; }));
    var pending = withP.filter(function (f) { return !state.decisions[f.proposal.key]; });
    var decidedHere = withP.filter(function (f) { return state.decisions[f.proposal.key]; });
    var inRun = {}; withP.forEach(function (f) { inRun[f.proposal.key] = 1; });
    var past = Object.keys(state.decisions).map(function (k) { return state.decisions[k]; }).filter(function (d) { return d.officeId === o.id && !inRun[d.key]; });

    h += '<section class="section" aria-labelledby="pend-h"><div class="section-head"><h2 id="pend-h">未対応の修正案（' + pending.length + '件）</h2><span class="small muted">' + esc(run.at) + ' の実行結果から</span></div>';
    h += pending.length ? pending.map(propCard).join('') : '<p class="panel">未対応の修正案はありません。</p>';
    h += '</section>';
    if (decidedHere.length) {
      h += '<section class="section" aria-labelledby="done-h"><div class="section-head"><h2 id="done-h">対応済み（' + decidedHere.length + '件）</h2></div>' + decidedHere.map(propCard).join('') + '</section>';
    }
    if (past.length) {
      h += '<section class="section" aria-labelledby="past-h"><div class="section-head"><h2 id="past-h">承認済みで、実行し直したあと適合になった項目（' + past.length + '件）</h2></div>' +
        past.map(function (d) {
          return '<article class="prop"><div class="prop-head">' + lab(d.label, true) + '<span class="rid">' + esc(d.ruleId) + '</span><h3>' + esc(d.item) + '：' + esc(d.targetName) + '</h3><span class="chip">' + esc(KIND_NAME[d.kind]) + '</span></div>' +
            '<div class="prop-body"><div><p class="prop-text">' + esc(d.text) + '</p><p class="prop-effect">' + esc(d.status) + '：' + esc(d.by) + '・' + esc(d.at) + (d.versionNo ? '／' + esc(recLabel(d.recKey)) + ' に版' + d.versionNo + 'を追加' : '') + '</p></div>' + stamp(d) + '</div></article>';
        }).join('') + '</section>';
    }
    h += '<section class="panel" aria-labelledby="hist-h"><div class="section-head"><h2 id="hist-h">修正履歴（' + esc(o.name) + '）</h2><span class="small muted">元の版は「読み取り結果」でいつでも見られます</span></div>' + historyTable(historyRows(o.id), true) + '</section>';
    return h;
  }

  /* ---------- 画面5：レポート ---------- */
  function screenReport() {
    var o = office();
    var run = lastRun();
    var h = pageHead('レポート', '監査の結果を報告書の形にまとめます。印刷するとこの部分だけが出ます。',
      run ? '<div class="actions report-actions"><button type="button" class="btn" data-action="csv">CSVをダウンロード</button><button type="button" class="btn btn-primary" data-action="print">印刷する</button></div>' : '');
    if (!run) {
      h += '<section class="panel"><p>まだ監査を実行していません。先に「監査結果」で監査を実行してください。</p><div class="actions" style="margin-top:12px"><a class="btn btn-primary" href="#/audit">監査結果へ</a></div></section>';
      return h;
    }
    var res = run.result;
    var list = sortFindings(res.results);
    var issues = list.filter(function (r) { return r.label !== '適合'; });
    var oks = list.filter(function (r) { return r.label === '適合'; });
    var rs = allRules();
    h += '<article class="report" aria-label="監査報告書"><h1>内部監査報告書</h1><p class="r-demo">架空のデータによるデモです。ルールはデモ用のサンプル基準で、実在の法令の条文ではありません。</p>';
    h += '<dl class="r-meta"><dt>事業所</dt><dd>' + esc(o.name) + '（' + esc(o.typeName) + '・定員' + o.capacity + '名）</dd><dt>監査基準日</dt><dd class="num">' + slash(BASE) + '</dd><dt>対象月</dt><dd>' + esc(D.meta.targetMonthLabel) + '</dd>' +
      '<dt>監査の実行</dt><dd class="num">' + esc(run.at) + '</dd><dt>監査担当</dt><dd>' + esc(USER) + '</dd>' +
      '<dt>使ったルールの版</dt><dd>' + Object.keys(res.rulesUsed).map(function (id) { return id + ' 版' + res.rulesUsed[id].no + '（' + slash(res.rulesUsed[id].effectiveFrom) + '〜）'; }).join('、') + '</dd></dl>';
    h += '<h2>1. 判定の内訳</h2><div class="table-wrap"><table class="tbl"><thead><tr>' + E.LABELS.map(function (l) { return '<th scope="col">' + lab(l, true) + '</th>'; }).join('') + '<th scope="col">合計</th></tr></thead><tbody><tr>' +
      E.LABELS.map(function (l) { return '<td class="num">' + res.counts[l] + '件</td>'; }).join('') + '<td class="num">' + res.results.length + '件</td></tr></tbody></table></div>';
    h += '<h2>2. 指摘事項（' + issues.length + '件）</h2>';
    h += issues.length ? '<div class="tbl-frame stack-frame"><table class="tbl stack"><colgroup><col style="width:16%"><col style="width:11%"><col style="width:28%"><col style="width:20%"><col style="width:25%"></colgroup><thead><tr><th scope="col">監査項目</th><th scope="col">判定</th><th scope="col">理由と根拠</th><th scope="col">該当箇所</th><th scope="col">修正案と状態</th></tr></thead><tbody>' +
      issues.map(function (f) {
        var d = f.proposal && state.decisions[f.proposal.key];
        return '<tr><td data-label="監査項目"><span class="rid">' + esc(f.ruleId) + '</span> ' + esc(f.item) + '<span class="target">' + esc(f.target.name) + '</span></td><td data-label="判定">' + lab(f.label, true) + '</td>' +
          '<td data-label="理由と根拠">' + esc(f.summary) + '<span class="basis">' + esc(f.basis) + '</span>' + (f.missing && f.missing.length && f.label === '判定不能・要確認' ? '<span class="basis">不足：' + esc(f.missing.join('／')) + '</span>' : '') + '</td>' +
          '<td data-label="該当箇所">' + reportLocs(f) + '</td>' +
          '<td data-label="修正案と状態">' + (f.proposal ? esc(d ? d.text : f.proposal.text) + '<br>' + (d ? '<span style="display:inline-flex;gap:8px;align-items:center;margin-top:6px">' + stamp(d, true) + '<span class="small">' + esc(d.status) + '・' + esc(d.at) + '</span></span>' : '<span class="chip chip-warn">未対応</span>') : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p>指摘事項はありません。</p>';
    h += '<h2>3. 適合した項目（' + oks.length + '件）</h2><div class="tbl-frame stack-frame"><table class="tbl stack"><thead><tr><th scope="col">監査項目</th><th scope="col">対象</th><th scope="col">確かめた内容</th></tr></thead><tbody>' +
      oks.map(function (f) { return '<tr><td data-label="監査項目"><span class="rid">' + esc(f.ruleId) + '</span> ' + esc(f.item) + '</td><td data-label="対象">' + esc(f.target.name) + '</td><td data-label="確かめた内容">' + esc(f.summary) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    h += '<h2>4. 修正履歴（承認して追加した版）</h2>' + historyTable(historyRows(o.id), false);
    h += '<div class="seal-row" aria-label="確認欄"><div class="seal-box"><span>監査担当</span><div></div></div><div class="seal-box"><span>確認者</span><div></div></div><div class="seal-box"><span>管理者</span><div></div></div></div>';
    h += '<p class="r-foot">この報告書は、取り込んだ書類のデータにルール表（デモ用のサンプル基準・' + rs.length + '件）を当てはめた結果です。判定はルールだけで決まり、修正案の文は判定を変えません。修正は元の記録を残したまま新しい版として追加しています。</p></article>';
    return h;
  }

  function reportLocs(f) {
    var groups = [], byDoc = {};
    (f.locations || []).filter(Boolean).forEach(function (l) {
      if (!byDoc[l.doc]) { byDoc[l.doc] = { doc: l.doc, items: [] }; groups.push(byDoc[l.doc]); }
      byDoc[l.doc].items.push(l);
    });
    return '<ul class="rlocs">' + groups.map(function (g) {
      return '<li><span class="ld">' + esc(g.doc) + '</span>' + g.items.map(function (l) {
        return '<span class="ri">' + esc(l.field) + ' ' + esc(l.value) + (l.where ? '（' + esc(l.where) + '）' : '') + '</span>';
      }).join('') + '</li>';
    }).join('') + '</ul>';
  }

  /* ---------- 管理：ルール表 ---------- */
  function screenRules() {
    var rs = allRules();
    var h = pageHead('ルール表', '判定に使う基準です。数値の基準は、新しい適用開始日をつけた版として改定でき、前の版も残ります。');
    h += '<p class="note"><span class="note-tag">デモ</span><span>ここにあるルールと参照はすべて<b>デモ用のサンプル基準</b>で、実在の法令・通知の条文ではありません。本番では、お客様の実際の運営基準・人員配置基準などをもとにルールを作り、お客様と一緒に確認してから登録します。</span></p>';
    h += '<section class="section"><div class="tbl-frame stack-frame"><table class="tbl stack"><caption class="sr-only">ルール表</caption><thead><tr><th scope="col">ID</th><th scope="col">項目</th><th scope="col">条件</th><th scope="col">判定</th><th scope="col">参照（サンプル）</th><th scope="col">適用開始日</th><th scope="col">改定履歴</th></tr></thead><tbody>';
    rs.forEach(function (r) {
      var cur = E.versionAt(r, BASE);
      var future = r.versions.filter(function (v) { return v.effectiveFrom > BASE; });
      h += '<tr><td data-label="ID" class="rid">' + esc(r.id) + '</td><td data-label="項目"><b>' + esc(r.item) + '</b></td><td data-label="条件">' + esc(E.fillText(r.cond, cur.params)) + '</td>' +
        '<td data-label="判定">' + esc(E.fillText(r.judge, cur.params)) + '</td><td data-label="参照"><a href="#/refs">' + esc(r.ref) + '</a></td>' +
        '<td data-label="適用開始日"><span class="num">' + slash(cur.effectiveFrom) + '</span>（版' + cur.no + '・監査基準日に有効）' +
        future.map(function (v) { return '<br><span class="chip chip-accent">予定</span> <span class="num">' + slash(v.effectiveFrom) + '</span>から版' + v.no; }).join('') + '</td>' +
        '<td data-label="改定履歴"><details class="hist-d"><summary>' + r.versions.length + '版</summary><ol class="hist">' + r.versions.map(function (v) {
          return '<li><b>版' + v.no + '</b>（' + slash(v.effectiveFrom) + '〜）' + esc(v.note) + '<br><span class="muted">' + esc(paramSummary(r.id, v.params)) + '／' + esc(v.by) + '・' + esc(v.at) + '</span></li>';
        }).join('') + '</ol></details></td></tr>';
    });
    h += '</tbody></table></div></section>';

    var editable = rs.filter(function (r) { return r.editable; });
    var er = editable.filter(function (r) { return r.id === state.editRule; })[0] || editable[0];
    var latest = E.latestVersion(er);
    var defDate = E.addMonths(latest.effectiveFrom > BASE ? latest.effectiveFrom : BASE, 5).slice(0, 8) + '01';
    h += '<section class="panel" aria-labelledby="edit-h"><h2 id="edit-h">数値の基準を改定する</h2>' +
      '<form data-form="rule-save" novalidate><div class="form-grid"><div class="field"><label for="edit-rule">ルール</label><select id="edit-rule" name="rule">' +
      editable.map(function (r) { return '<option value="' + r.id + '"' + (r.id === er.id ? ' selected' : '') + '>' + esc(r.id + ' ' + r.item) + '</option>'; }).join('') + '</select><p class="hint">今の最新：版' + latest.no + '（' + slash(latest.effectiveFrom) + '〜）</p></div>';
    er.editable.forEach(function (p) {
      var id = 'pv-' + p.key.replace(/\./g, '-');
      h += '<div class="field"><label for="' + id + '">' + esc(p.label) + '</label><input type="number" id="' + id + '" name="' + esc(p.key) + '" min="' + p.min + '" max="' + p.max + '" step="' + p.step + '" value="' + esc(E.getPath(latest.params, p.key)) + '" required></div>';
    });
    h += '<div class="field"><label for="pv-from">新しい適用開始日</label><input type="date" id="pv-from" name="effectiveFrom" value="' + defDate + '" required><p class="hint">いまの最新の版（' + slash(latest.effectiveFrom) + '）より後の日付。監査基準日（' + slash(BASE) + '）より後なら、通常の監査は今の版のままです。</p></div>' +
      '<div class="field" style="grid-column:1/-1"><label for="pv-note">改定の理由（制度改正など）</label><input type="text" id="pv-note" name="note" required placeholder="例：社内基準の見直しにより間隔を3か月に変更（デモ）"></div></div>' +
      '<p class="err" id="rule-err" role="alert"></p><div class="actions" style="margin-top:8px"><button type="submit" class="btn btn-primary">新しい版として登録する</button><span class="small muted">前の版は消さずに残ります。</span></div></form></section>';

    h += compareSection(rs);
    return h;
  }
  function compareSection(rs) {
    var multi = rs.filter(function (r) { return r.versions.length > 1; });
    var h = '<section class="panel" id="cmp" aria-labelledby="cmp-h"><h2 id="cmp-h">改定の前後で判定がどう変わるか</h2>';
    if (!multi.length) return h + '<p>比べられる版がまだありません。</p></section>';
    var c = state.cmp || {};
    var r = multi.filter(function (x) { return x.id === c.ruleId; })[0] || multi.filter(function (x) { return x.id === 'R-03'; })[0] || multi[0];
    var vs = r.versions;
    var a = vs.filter(function (v) { return v.no === c.a; })[0] || E.versionAt(r, BASE) || vs[0];
    var b = vs.filter(function (v) { return v.no === c.b; })[0] || E.latestVersion(r);
    if (a.no === b.no && vs.length > 1) a = vs.filter(function (v) { return v.no !== b.no; }).slice(-1)[0];
    var oid = c.officeId || state.officeId;
    function vopt(sel) { return vs.map(function (v) { return '<option value="' + v.no + '"' + (v.no === sel.no ? ' selected' : '') + '>版' + v.no + '（' + slash(v.effectiveFrom) + '〜）' + esc(paramSummary(r.id, v.params)) + '</option>'; }).join(''); }
    h += '<div class="form-grid"><div class="field"><label for="cmp-rule">ルール</label><select id="cmp-rule" data-cmp="ruleId">' + multi.map(function (x) { return '<option value="' + x.id + '"' + (x.id === r.id ? ' selected' : '') + '>' + esc(x.id + ' ' + x.item) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="cmp-a">改定前の版</label><select id="cmp-a" data-cmp="a">' + vopt(a) + '</select></div>' +
      '<div class="field"><label for="cmp-b">改定後の版</label><select id="cmp-b" data-cmp="b">' + vopt(b) + '</select></div>' +
      '<div class="field"><label for="cmp-office">事業所</label><select id="cmp-office" data-cmp="officeId">' + D.offices.map(function (o) { return '<option value="' + o.id + '"' + (o.id === oid ? ' selected' : '') + '>' + esc(officeLabel(o)) + '</option>'; }).join('') + '</select></div></div>';
    var resA = E.runAudit(D, oid, overlays(), E.rulesWith(rs, BASE, r.id, a.no));
    var resB = E.runAudit(D, oid, overlays(), E.rulesWith(rs, BASE, r.id, b.no));
    var rows = E.compareRuns(resA, resB).filter(function (x) { return x.ruleId === r.id; });
    var ch = rows.filter(function (x) { return x.changed; });
    var cur = E.versionAt(r, BASE);
    h += '<p class="small muted" style="margin-top:10px">どちらも同じ記録（監査基準日 ' + slash(BASE) + ' 時点）に当てはめています。通常の監査が使うのは、監査基準日に有効な<b>版' + cur.no + '</b>です。</p>';
    h += '<div class="cmp-sum"><span>改定前：<b>版' + a.no + '</b>（' + slash(a.effectiveFrom) + '〜）</span><span>改定後：<b>版' + b.no + '</b>（' + slash(b.effectiveFrom) + '〜）</span><span>判定が変わる項目：<b>' + ch.length + '件</b>／' + rows.length + '件</span></div>';
    h += '<div class="tbl-frame stack-frame"><table class="tbl stack"><caption class="sr-only">改定の前後の判定</caption><thead><tr><th scope="col">対象</th><th scope="col">改定前（版' + a.no + '）</th><th scope="col">改定後（版' + b.no + '）</th><th scope="col">改定後の理由</th></tr></thead><tbody>' +
      rows.map(function (x) {
        return '<tr' + (x.changed ? ' class="is-changed"' : '') + '><td data-label="対象">' + esc(x.target.name) + (x.changed ? ' <span class="chip chip-accent">変わる</span>' : '') + '</td><td data-label="改定前">' + lab(x.before.label, true) + '</td>' +
          '<td data-label="改定後">' + lab(x.after.label, true) + '</td><td data-label="改定後の理由">' + esc(x.after.summary) + '</td></tr>';
      }).join('') + '</tbody></table></div></section>';
    return h;
  }

  /* ---------- 管理：参照資料 ---------- */
  function allRefs() {
    return D.refs.map(function (r) {
      var c = E.clone(r);
      (state.refVersions[r.id] || []).forEach(function (v) { c.versions.push(E.clone(v)); });
      c.versions.sort(function (a, b) { return a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : a.no - b.no; });
      return c;
    });
  }
  function screenRefs() {
    var refs = allRefs();
    var h = pageHead('参照資料（デモ用の要約サンプル）', 'ルールの根拠として参照する資料の要約です。版ごとに適用開始日と改定履歴を残します。');
    h += '<p class="note"><span class="note-tag">デモ</span><span>ここにある文はデモ用に作った要約で、実在の法令・通知の文面ではありません。本番では、お客様の実際の運営基準・人員配置基準などから作り、お客様と確認してから登録します。</span></p>';
    refs.forEach(function (r) {
      var cur = E.versionAt(r, BASE) || r.versions[0];
      var future = r.versions.filter(function (v) { return v.effectiveFrom > BASE; });
      h += '<section class="panel" aria-labelledby="' + r.id + '-h"><div class="section-head"><h2 id="' + r.id + '-h"><span class="rid">' + esc(r.id) + '</span> ' + esc(r.title) + '</h2><span class="small muted">版' + cur.no + '（' + slash(cur.effectiveFrom) + '〜・監査基準日に有効）</span></div>' +
        '<ul class="ref-body">' + cur.body.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' +
        (future.length ? '<p class="small" style="margin-top:8px">' + future.map(function (v) { return '<span class="chip chip-accent">予定</span> ' + slash(v.effectiveFrom) + 'から版' + v.no + '：' + esc(v.note); }).join('<br>') + '</p>' : '') +
        '<details class="hist-d" style="margin-top:10px"><summary>改定履歴（' + r.versions.length + '版）</summary><ol class="hist">' + r.versions.map(function (v) { return '<li><b>版' + v.no + '</b>（' + slash(v.effectiveFrom) + '〜）' + esc(v.note) + '<span class="muted">／' + esc(v.by) + '・' + esc(v.at) + '</span></li>'; }).join('') + '</ol></details></section>';
    });
    var er = refs.filter(function (r) { return r.id === state.editRef; })[0] || refs[0];
    var latest = er.versions[er.versions.length - 1];
    var defDate = E.addMonths(latest.effectiveFrom > BASE ? latest.effectiveFrom : BASE, 5).slice(0, 8) + '01';
    h += '<section class="panel" aria-labelledby="refedit-h"><h2 id="refedit-h">参照資料を改定する</h2><form data-form="ref-save" novalidate><div class="form-grid">' +
      '<div class="field"><label for="ref-id">資料</label><select id="ref-id" name="ref">' + refs.map(function (r) { return '<option value="' + r.id + '"' + (r.id === er.id ? ' selected' : '') + '>' + esc(r.id + ' ' + r.title) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="ref-from">新しい適用開始日</label><input type="date" id="ref-from" name="effectiveFrom" value="' + defDate + '" required></div>' +
      '<div class="field" style="grid-column:1/-1"><label for="ref-body">本文（1行に1項目）</label><textarea id="ref-body" name="body" rows="5">' + esc(latest.body.join('\n')) + '</textarea></div>' +
      '<div class="field" style="grid-column:1/-1"><label for="ref-note">改定の理由</label><input type="text" id="ref-note" name="note" required placeholder="例：制度改正に合わせて2.を更新（デモ）"></div></div>' +
      '<p class="err" id="ref-err" role="alert"></p><div class="actions" style="margin-top:8px"><button type="submit" class="btn btn-primary">新しい版として登録する</button><span class="small muted">前の版は消さずに残ります。</span></div></form></section>';
    return h;
  }

  /* ---------- 管理：操作ログ ---------- */
  function screenLog() {
    var o = office();
    var list = state.log.slice().reverse();
    if (state.logScope === 'office') list = list.filter(function (e) { return e.officeId === o.id || e.officeId === ''; });
    var h = pageHead('操作ログ', 'だれが・いつ・何を見たか、判定したか、承認したかの記録です。ログは追記だけで、消したり書き換えたりしません。');
    h += '<div class="filterbar"><h2 style="font-size:17px">' + list.length + '件（新しい順）</h2><div class="field" style="display:flex;gap:8px;align-items:center"><label for="log-scope" style="margin:0;white-space:nowrap">表示</label><select id="log-scope"><option value="office"' + (state.logScope === 'office' ? ' selected' : '') + '>この事業所と全体の操作</option><option value="all"' + (state.logScope === 'all' ? ' selected' : '') + '>すべての事業所</option></select></div></div>';
    h += '<div class="tbl-frame stack-frame"><table class="tbl stack"><caption class="sr-only">操作ログ</caption><thead><tr><th scope="col">日時</th><th scope="col">操作した人</th><th scope="col">操作</th><th scope="col">対象</th><th scope="col">内容</th></tr></thead><tbody>' +
      list.map(function (e) {
        var on = e.officeId ? office(e.officeId).name : '全体';
        return '<tr><td data-label="日時" class="num nw">' + esc(e.at) + '</td><td data-label="操作した人" class="nw">' + esc(e.who) + '</td><td data-label="操作" class="nw"><b>' + esc(e.action) + '</b></td><td data-label="対象">' + esc(e.target) + (state.logScope === 'all' && e.target.indexOf(on) !== 0 ? '<span class="target">' + esc(on) + '</span>' : '') + '</td><td data-label="内容">' + esc(e.detail) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    return h;
  }

  /* ---------- 表示の切り替え ---------- */
  function route() {
    var hsh = (window.location.hash || '').replace(/^#\/?/, '');
    var parts = hsh.split('/');
    var name = parts[0] || 'import';
    if (['import', 'ocr', 'audit', 'proposals', 'report', 'rules', 'refs', 'log'].indexOf(name) < 0) name = 'import';
    return { name: name, arg: parts[1] ? decodeURIComponent(parts[1]) : '' };
  }
  var lastKey = null;
  var TITLES = { import: '書類の取込', ocr: '読み取り結果', audit: '監査結果', proposals: '修正案の承認', report: 'レポート', rules: 'ルール表', refs: '参照資料', log: '操作ログ' };
  function render(opts) {
    opts = opts || {};
    var r = route();
    var key = r.name + '/' + r.arg + '/' + state.officeId;
    var routeChanged = key !== lastKey;
    if (routeChanged && (r.name === 'ocr' || r.name === 'report' || r.name === 'audit')) {
      var target = r.name === 'ocr' ? (D.docs.filter(function (d) { return d.id === r.arg && d.office === state.officeId; })[0] || {}).name || '書類の一覧' : office().name;
      var last = state.log[state.log.length - 1];
      var action = TITLES[r.name] + 'を閲覧';
      if (!last || last.action !== action || last.target !== target) { addLog(action, target, ''); save(); }
    }
    renderOfficeSelect();
    renderNav(r);
    var main = document.getElementById('main');
    var html = r.name === 'ocr' ? screenOcr(r.arg) : r.name === 'audit' ? screenAudit() : r.name === 'proposals' ? screenProposals(r.arg)
      : r.name === 'report' ? screenReport() : r.name === 'rules' ? screenRules() : r.name === 'refs' ? screenRefs() : r.name === 'log' ? screenLog() : screenImport();
    main.innerHTML = html;
    document.title = TITLES[r.name] + '｜内部監査支援ツール（デモ）';
    if (opts.focus) {
      var el = main.querySelector(opts.focus);
      if (el) { if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.setAttribute('tabindex', '-1'); el.focus(); el.scrollIntoView({ block: 'center' }); }
    } else if (routeChanged && lastKey !== null) {
      if (r.name === 'proposals' && r.arg) {
        var card = document.getElementById(r.arg);
        if (card) { card.classList.add('is-focus'); card.setAttribute('tabindex', '-1'); card.focus(); card.scrollIntoView({ block: 'start' }); }
      } else {
        window.scrollTo(0, 0);
        var h1 = main.querySelector('h1'); if (h1) h1.focus({ preventScroll: true });
      }
    } else if (routeChanged && r.name === 'proposals' && r.arg) {
      var c2 = document.getElementById(r.arg);
      if (c2) { c2.classList.add('is-focus'); c2.scrollIntoView({ block: 'start' }); }
    }
    lastKey = key;
  }

  /* ---------- 操作 ---------- */
  function findFinding(key) {
    var run = lastRun();
    if (!run) return null;
    return run.result.results.filter(function (f) { return f.proposal && f.proposal.key === key; })[0] || null;
  }
  function approve(key) {
    var f = findFinding(key);
    if (!f || state.decisions[key] || f.proposal.kind === 'ocr') return;
    var p = f.proposal;
    var ta = document.querySelector('[data-text-for="' + cssEsc(key) + '"]');
    var text = ta && ta.value.trim() ? ta.value.trim() : p.text;
    var at = now();
    var dec = { key: key, officeId: f.officeId, ruleId: f.ruleId, item: f.item, targetName: f.target.name, label: f.label, kind: p.kind, title: p.title, text: text, status: '承認', at: at, by: USER, comment: '' };
    var detail;
    if (p.kind === 'append') {
      var list = state.versions[p.recKey] || [];
      var v = E.makeVersion(list, p, { at: at, by: USER });
      state.versions[p.recKey] = list.concat([v]);
      dec.versionNo = v.no; dec.recKey = p.recKey;
      detail = recLabel(p.recKey) + ' に版' + v.no + 'を追加（元の版1は残す）';
    } else {
      detail = '事業所への改善の依頼として確定（記録は変更なし）';
    }
    state.decisions[key] = dec;
    addLog('修正案を承認', f.ruleId + ' ' + f.target.name, detail);
    save();
    render({ focus: '#' + hid(key) });
    announce('承認しました。' + detail + (p.kind === 'append' ? '。監査を実行し直すと新しい版で判定します。' : ''));
  }
  function reject(key) {
    var f = findFinding(key);
    if (!f || state.decisions[key]) return;
    var input = document.querySelector('[data-reason-for="' + cssEsc(key) + '"]');
    var reason = input ? input.value.trim() : '';
    if (!reason) {
      var err = document.getElementById(hid(key) + '-e');
      if (err) err.textContent = '差し戻しの理由を書いてください。';
      if (input) input.focus();
      return;
    }
    var ta = document.querySelector('[data-text-for="' + cssEsc(key) + '"]');
    state.decisions[key] = { key: key, officeId: f.officeId, ruleId: f.ruleId, item: f.item, targetName: f.target.name, label: f.label, kind: f.proposal.kind, title: f.proposal.title,
      text: ta && ta.value.trim() ? ta.value.trim() : f.proposal.text, status: '差し戻し', at: now(), by: USER, comment: reason };
    addLog('修正案を差し戻し', f.ruleId + ' ' + f.target.name, '理由：' + reason);
    save();
    render({ focus: '#' + hid(key) });
    announce('差し戻しました。');
  }
  function reopen(key) {
    var d = state.decisions[key];
    if (!d || d.status !== '差し戻し') return;
    delete state.decisions[key];
    addLog('差し戻しを再検討', d.ruleId + ' ' + d.targetName, '前回の差し戻し：' + d.at + '（理由：' + d.comment + '）');
    save();
    render({ focus: '#' + hid(key) });
  }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'); }

  function csvCell(v) { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function buildCsv(oid) {
    var o = office(oid);
    var run = lastRun(oid);
    if (!run) return null;
    var head = ['事業所', 'サービス種別', '監査基準日', '対象月', 'ルールID', 'ルールの版', '監査項目', '対象', '判定', '判定の理由', '根拠（デモ用のサンプル基準）', '不足・確認待ちのデータ', '該当箇所', '修正案（デモは定型文）', '修正案の状態', '承認・差し戻しの日時', '担当者'];
    var lines = [head.map(csvCell).join(',')];
    sortFindings(run.result.results).forEach(function (f) {
      var d = f.proposal && state.decisions[f.proposal.key];
      lines.push([o.name, o.typeName, BASE, D.meta.targetMonthLabel, f.ruleId, '版' + f.ruleVersion.no, f.item, f.target.name, f.label, f.summary, f.basis,
        f.label === '判定不能・要確認' ? (f.missing || []).join('／') : '',
        (f.locations || []).filter(Boolean).map(function (l) { return l.doc + '／' + (l.where || '') + '：' + l.field + ' ' + l.value; }).join('／'),
        f.proposal ? (d ? d.text : f.proposal.text) : '', f.proposal ? (d ? d.status : '未対応') : '', d ? d.at : '', d ? d.by : ''].map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function downloadCsv() {
    var o = office();
    var text = buildCsv(o.id);
    if (!text) return;
    var name = '監査結果_' + o.name + '_' + BASE + '.csv';
    try {
      var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      window.setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    } catch (e) { announce('この環境ではダウンロードできませんでした。'); return; }
    addLog('CSVを出力', o.name, name + '（' + lastRun().result.results.length + '項目）');
    save();
    renderNav(route());
    announce(name + ' をダウンロードしました。');
  }

  function saveRule(form) {
    var err = document.getElementById('rule-err');
    var rs = allRules();
    var r = rs.filter(function (x) { return x.id === form.rule.value; })[0];
    var latest = E.latestVersion(r);
    var params = E.clone(latest.params);
    var problems = [];
    r.editable.forEach(function (p) {
      var el = form.elements[p.key];
      var n = Number(el.value);
      if (el.value === '' || isNaN(n) || n < p.min || n > p.max) problems.push(p.label + 'は ' + p.min + '〜' + p.max + ' の数で入力してください。');
      else E.setPath(params, p.key, n);
    });
    var from = form.effectiveFrom.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) problems.push('新しい適用開始日を入力してください。');
    else if (from <= latest.effectiveFrom) problems.push('新しい適用開始日は、いまの最新の版の適用開始日（' + slash(latest.effectiveFrom) + '）より後にしてください。');
    var note = form.note.value.trim();
    if (!note) problems.push('改定の理由を入力してください。');
    if (problems.length) { err.textContent = problems.join(' '); return; }
    var no = r.versions.reduce(function (m, v) { return Math.max(m, v.no); }, 0) + 1;
    var v = { no: no, effectiveFrom: from, params: params, note: note, by: USER, at: now() };
    state.ruleVersions[r.id] = (state.ruleVersions[r.id] || []).concat([v]);
    state.cmp = { ruleId: r.id, a: (E.versionAt(r, BASE) || latest).no, b: no, officeId: state.officeId };
    addLog('ルールを改定', r.id + ' ' + r.item, '版' + no + '（' + slash(from) + '〜）' + paramSummary(r.id, params) + '／理由：' + note, '');
    save();
    render({ focus: '#cmp-h' });
    announce(r.id + ' の版' + no + 'を登録しました。下の表で改定の前後を比べられます。');
  }
  function saveRef(form) {
    var err = document.getElementById('ref-err');
    var refs = allRefs();
    var r = refs.filter(function (x) { return x.id === form.ref.value; })[0];
    var latest = r.versions[r.versions.length - 1];
    var from = form.effectiveFrom.value;
    var body = form.body.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var note = form.note.value.trim();
    var problems = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) problems.push('新しい適用開始日を入力してください。');
    else if (from <= latest.effectiveFrom) problems.push('新しい適用開始日は、いまの最新の版（' + slash(latest.effectiveFrom) + '）より後にしてください。');
    if (!body.length) problems.push('本文を入力してください。');
    if (!note) problems.push('改定の理由を入力してください。');
    if (problems.length) { err.textContent = problems.join(' '); return; }
    var no = r.versions.reduce(function (m, v) { return Math.max(m, v.no); }, 0) + 1;
    state.refVersions[r.id] = (state.refVersions[r.id] || []).concat([{ no: no, effectiveFrom: from, note: note, by: USER, at: now(), body: body }]);
    addLog('参照資料を改定', r.id + ' ' + r.title, '版' + no + '（' + slash(from) + '〜）／理由：' + note, '');
    save();
    render({ focus: '#' + r.id + '-h' });
    announce(r.id + ' の版' + no + 'を登録しました。');
  }
  function confirmOcr(form) {
    var key = form.getAttribute('data-key');
    var value = form.elements.value.value.trim();
    if (!value) { form.elements.value.focus(); return; }
    var parts = key.split('|');
    var doc = D.docs.filter(function (d) { return d.id === parts[0]; })[0];
    var orig = doc.entries.filter(function (e) { return e.target === parts[1]; })[0].fields[parts[2]];
    state.ocrChecks[key] = { value: value, at: now(), by: USER, original: orig.v, raw: orig.raw };
    var label = D.fieldLabels[parts[2]] || parts[2];
    var who = (D.users.filter(function (u) { return u.id === parts[1]; })[0] || D.staff.filter(function (s) { return s.id === parts[1]; })[0] || {}).name || parts[1];
    addLog('読み取り値を確認', doc.name + '／' + who + '／' + label, '読み取った文字「' + orig.raw + '」→ 確認した値 ' + E.display(value) + (value === orig.v ? '（候補のとおり）' : '（候補 ' + E.display(orig.v) + ' から直した）'));
    save();
    /* 確認した書類を開いたままにする（URL に書類を固定） */
    try { window.history.replaceState(null, '', '#/ocr/' + encodeURIComponent(doc.id)); } catch (e) { /* file:// などで使えない場合はそのまま */ }
    lastKey = 'ocr/' + doc.id + '/' + state.officeId;
    render({ focus: '#doc-h' });
    announce(label + 'を確認済みにしました。監査を実行し直すと判定に使います。');
  }
  function resetDemo() {
    if (!window.confirm('デモのデータを初期状態に戻しますか？\n監査の結果・承認・修正履歴・ルールの改定・操作ログが消えます。')) return;
    try { window.localStorage.removeItem(KEY); } catch (e) { /* 保存できない環境 */ }
    state = defaultState();
    addLog('デモを初期状態に戻す', '全体', '', '');
    save();
    lastKey = null;
    if (window.location.hash && window.location.hash !== '#/import') window.location.hash = '#/import';
    else render();
    announce('デモのデータを初期状態に戻しました。');
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-action]');
    if (!t || t.tagName === 'INPUT') return;
    var a = t.getAttribute('data-action');
    if (a === 'reset') resetDemo();
    else if (a === 'run') {
      var res = runAudit(state.officeId);
      render({ focus: '#sum-h' });
      announce('監査を実行しました。' + E.LABELS.map(function (l) { return l + ' ' + res.counts[l] + '件'; }).join('、'));
    } else if (a === 'filter') {
      var l = t.getAttribute('data-label');
      state.labelFilter = state.labelFilter === l ? '' : l;
      save(); render({ focus: l ? '[data-action="filter"][data-label="' + cssEsc(l) + '"]' : '#sum-h' });
    } else if (a === 'approve') approve(t.getAttribute('data-key'));
    else if (a === 'reject') reject(t.getAttribute('data-key'));
    else if (a === 'reopen') reopen(t.getAttribute('data-key'));
    else if (a === 'print') { addLog('レポートを印刷', office().name, ''); save(); renderNav(route()); window.print(); }
    else if (a === 'csv') downloadCsv();
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'office-select') {
      state.officeId = t.value; state.labelFilter = '';
      addLog('事業所を切り替え', office().name, '');
      save();
      var r = route();
      if (r.name === 'ocr' && r.arg) { window.location.hash = '#/ocr'; return; }
      if (r.name === 'proposals' && r.arg) { window.location.hash = '#/proposals'; return; }
      render();
      announce(officeLabel(office()) + 'に切り替えました。');
    } else if (t.id === 'doc-select') {
      window.location.hash = '#/ocr/' + encodeURIComponent(t.value);
    } else if (t.getAttribute('data-action') === 'show-all') {
      state.showAll = t.checked; save(); render({ focus: '[data-action="show-all"]' });
    } else if (t.hasAttribute('data-cmp')) {
      var c = state.cmp || {};
      var rs = allRules();
      var multi = rs.filter(function (x) { return x.versions.length > 1; });
      var cur = { ruleId: document.getElementById('cmp-rule').value, a: Number(document.getElementById('cmp-a').value), b: Number(document.getElementById('cmp-b').value), officeId: document.getElementById('cmp-office').value };
      if (t.getAttribute('data-cmp') === 'ruleId') {
        var r2 = multi.filter(function (x) { return x.id === cur.ruleId; })[0];
        cur.b = E.latestVersion(r2).no;
        cur.a = (E.versionAt(r2, BASE) || r2.versions[0]).no;
      }
      state.cmp = cur; save();
      render({ focus: '#' + t.id });
    } else if (t.id === 'edit-rule') {
      state.editRule = t.value; save(); render({ focus: '#edit-rule' });
    } else if (t.id === 'ref-id') {
      state.editRef = t.value; save(); render({ focus: '#ref-id' });
    } else if (t.id === 'log-scope') {
      state.logScope = t.value; save(); render({ focus: '#log-scope' });
    }
  });
  document.addEventListener('submit', function (ev) {
    var f = ev.target.closest('form[data-form]');
    if (!f) return;
    ev.preventDefault();
    var kind = f.getAttribute('data-form');
    if (kind === 'ocr-confirm') confirmOcr(f);
    else if (kind === 'rule-save') saveRule(f);
    else if (kind === 'ref-save') saveRef(f);
  });
  window.addEventListener('hashchange', function () { render(); });

  /* 試験用に一部を外から見えるようにする（画面の動作には使わない） */
  window.__auditDemo = { buildCsv: buildCsv, getState: function () { return state; } };

  render();
})();
