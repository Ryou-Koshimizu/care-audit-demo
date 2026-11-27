/*
 * 判定のしくみ（ルールエンジン）。
 * 判定はここにあるルールだけで決まります。文案（修正案）は判定を変えません。
 * 画面（DOM）に触らない純粋な関数だけで書いてあり、Node でもそのまま試験できます。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AuditEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LABELS = ['適合', '助言', '要改善', '不適合', '判定不能・要確認'];
  /* 表で上に出す順（重いものから） */
  var SORT = { '不適合': 0, '判定不能・要確認': 1, '要改善': 2, '助言': 3, '適合': 4 };
  var SABIKAN = 'サービス管理責任者';

  /* ---------- 日付と数のこまごま ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parse(iso) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  function toISO(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  /* n か月後の同じ日。月末を超える日は月末にそろえる（例：8/31 の1か月後は 9/30） */
  function addMonths(iso, n) {
    var p = iso.split('-').map(Number);
    var m = p[1] - 1 + n;
    var y = p[0] + Math.floor(m / 12);
    var mm = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
    return toISO(Date.UTC(y, mm, Math.min(p[2], last)));
  }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function slash(iso) { return iso ? iso.replace(/-/g, '/') : '（空欄）'; }
  function dayISO(month, day) { return month + '-' + pad(day); }
  function md(month, day) { return Number(month.split('-')[1]) + '/' + day; }
  function isISO(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function fixed(x, n) { return (Math.round(x * Math.pow(10, n)) / Math.pow(10, n)).toFixed(n); }
  function hundredths(x100) { return (x100 / 100).toFixed(2); }
  function getPath(obj, path) {
    return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
  }
  function setPath(obj, path, value) {
    var ks = path.split('.'); var o = obj;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = value;
    return obj;
  }
  function listDays(month, arr, max) {
    max = max || 8;
    var s = arr.slice(0, max).map(function (d) { return md(month, d); }).join('・');
    return arr.length > max ? s + ' ほか' + (arr.length - max) + '日' : s;
  }
  function display(v, month) {
    if (v == null || v === '') return '（空欄）';
    if (isISO(v)) return slash(v);
    if (Array.isArray(v)) return v.length + '日（' + listDays(month || '2026-10', v, 6) + '）';
    return String(v);
  }

  /* ---------- ルール表と版 ---------- */
  /* 元のルール表に、画面で追加した改定（版）を足して返す。元のルール表は書き換えない */
  function mergeRules(seedRules, extra) {
    extra = extra || {};
    return seedRules.map(function (r) {
      var c = clone(r);
      (extra[r.id] || []).forEach(function (v) { c.versions.push(clone(v)); });
      c.versions.sort(function (a, b) { return a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : a.no - b.no; });
      return c;
    });
  }
  /* その日に有効な版：適用開始日がその日以前のうち、いちばん新しいもの */
  function versionAt(rule, date) {
    var hit = null;
    rule.versions.forEach(function (v) { if (v.effectiveFrom <= date && (!hit || v.effectiveFrom >= hit.effectiveFrom)) hit = v; });
    return hit;
  }
  function latestVersion(rule) {
    return rule.versions.reduce(function (a, v) { return !a || v.effectiveFrom > a.effectiveFrom || (v.effectiveFrom === a.effectiveFrom && v.no > a.no) ? v : a; }, null);
  }
  function entryFor(rule, version) { return { rule: rule, version: version, params: version ? version.params : {} }; }
  function rulesAt(rules, date) {
    var out = {};
    rules.forEach(function (r) { var v = versionAt(r, date); if (v) out[r.id] = entryFor(r, v); });
    return out;
  }
  /* 1つのルールだけ指定の版に差し替えたルールの組（改定の前後の比べっこ用） */
  function rulesWith(rules, date, ruleId, versionNo) {
    var set = rulesAt(rules, date);
    var r = rules.filter(function (x) { return x.id === ruleId; })[0];
    if (r) {
      var v = r.versions.filter(function (x) { return x.no === versionNo; })[0];
      if (v) set[ruleId] = entryFor(r, v);
    }
    return set;
  }
  function fillText(tpl, params) {
    return String(tpl).replace(/\{([\w.]+)\}/g, function (m, k) { var v = getPath(params || {}, k); return v == null ? m : String(v); });
  }
  function basisText(R) {
    return R.rule.id + '（デモ用のサンプル基準：' + fillText(R.rule.cond, R.params) + '）';
  }

  /* ---------- 取り込んだ書類から、判定に使うデータを組み立てる ---------- */
  /*
   * overlays.ocrChecks : 人が確認した読み取り値 { "<書類ID>|<対象>|<項目>": { value, at, by } }
   * overlays.versions  : 承認で追加した記録の版 { "<記録キー>": [ { no, patch: { 項目: { v, src } }, at, by, proposalKey } ] }
   * 原本（版1）は data.docs のまま変えない。上の2つを重ねて「今の値」を作る。
   */
  function buildDataset(data, officeId, overlays) {
    overlays = overlays || {};
    var checks = overlays.ocrChecks || {};
    var versions = overlays.versions || {};
    var th = data.meta.ocrThreshold;
    var labels = data.fieldLabels;
    var office = data.offices.filter(function (o) { return o.id === officeId; })[0];
    if (!office) throw new Error('unknown office ' + officeId);
    var docs = data.docs.filter(function (d) { return d.office === officeId; });
    var byKind = {};
    docs.forEach(function (d) { if (!byKind[d.kind]) byKind[d.kind] = d; });

    function rec(kind, target) {
      var doc = byKind[kind];
      if (!doc) return null;
      var entry = doc.entries.filter(function (e) { return e.target === target; })[0];
      if (!entry) return null;
      var vlist = versions[entry.recKey] || [];
      var keys = Object.keys(entry.fields);
      vlist.forEach(function (v) { Object.keys(v.patch).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
      var fields = {};
      keys.forEach(function (k) {
        var o = entry.fields[k] || { v: null, c: 1, loc: '', raw: null };
        var f = {
          key: k, label: labels[k] || k, docId: doc.id, docName: doc.name, target: target, recKey: entry.recKey,
          orig: { v: o.v, c: o.c, raw: o.raw, loc: o.loc },
          v: o.v, c: o.c, raw: o.raw, loc: o.loc, table: !!o.table, version: 1, src: null, check: null
        };
        if (f.v == null || f.v === '') f.status = 'missing';
        else if (f.c < th) f.status = 'unconfirmed';
        else f.status = 'ok';
        var chk = checks[doc.id + '|' + target + '|' + k];
        if (chk) { f.v = chk.value; f.status = 'confirmed'; f.check = chk; }
        vlist.forEach(function (v) {
          if (v.patch[k]) { f.v = v.patch[k].v; f.status = 'appended'; f.version = v.no; f.src = v.patch[k].src; }
        });
        f.usable = f.status === 'ok' || f.status === 'confirmed' || f.status === 'appended';
        fields[k] = f;
      });
      return { doc: doc, entry: entry, recKey: entry.recKey, fields: fields, versions: vlist, note: entry.note || '' };
    }

    var users = data.users.filter(function (u) { return u.office === officeId; }).map(function (u) {
      return { id: u.id, name: u.name, contract: rec('contract', u.id), jyuyo: rec('jyuyo', u.id), plan: rec('plan', u.id),
        mon: rec('monitoring', u.id), records: rec('records', u.id), billing: rec('billing', u.id) };
    });
    var staff = data.staff.filter(function (s) { return s.office === officeId; }).map(function (s) {
      return { id: s.id, name: s.name, roster: rec('roster', s.id), work: rec('work', s.id), cert: rec('cert', s.id) };
    });
    return { office: office, meta: data.meta, baseDate: data.meta.baseDate, month: data.meta.targetMonth, users: users, staff: staff, docs: docs, byKind: byKind };
  }

  /* ---------- 判定の結果の形 ---------- */
  function finding(ds, R, target, label, code, summary, extra) {
    var f = {
      id: ds.office.id + '|' + R.rule.id + '|' + target.id,
      officeId: ds.office.id, ruleId: R.rule.id, item: R.rule.item,
      ruleVersion: { no: R.version.no, effectiveFrom: R.version.effectiveFrom },
      basis: basisText(R), target: target, label: label, code: code, summary: summary,
      locations: [], missing: [], calc: null, proposal: null
    };
    Object.keys(extra || {}).forEach(function (k) { f[k] = extra[k]; });
    if (f.proposal) f.proposal.key = f.id + '|' + code;
    return f;
  }
  function loc(field, month) {
    if (!field) return null;
    return { doc: field.docName, docId: field.docId, where: field.loc, field: field.label, value: Array.isArray(field.v) ? field.v.length + '日分' : display(field.v, month),
      status: field.status, version: field.version, src: field.src };
  }
  function missingText(field, label) {
    if (!field) return label + '（書類が見当たらない）';
    if (field.status === 'missing') return field.label + '（空欄・' + field.docName + ' ' + field.loc + '）';
    if (field.status === 'unconfirmed') return field.label + '（読み取りの信頼度 ' + Math.round(field.c * 100) + '%・人の確認待ち）';
    return field.label;
  }
  function userTarget(u) { return { type: 'user', id: u.id, name: u.name }; }
  function officeTarget(ds) { return { type: 'office', id: ds.office.id, name: ds.office.name + '（事業所全体）' }; }

  /* ---------- R-01 書類の有無 ---------- */
  function r01(ds, u, R) {
    var c = u.contract;
    var items = [
      ['契約書', c && c.fields.contract],
      ['アセスメント記録', c && c.fields.assessment],
      ['個別支援計画書', u.plan ? { usable: true, v: 'あり', label: '個別支援計画書', docName: u.plan.doc.name, docId: u.plan.doc.id, loc: '', status: 'ok' } : null]
    ];
    var absent = [], unknown = [], locs = [];
    items.forEach(function (it) {
      var f = it[1];
      if (!f) { absent.push(it[0]); return; }
      if (f.docName) locs.push({ doc: f.docName, docId: f.docId, where: f.loc || '該当ページ', field: it[0], value: display(f.v), status: f.status });
      if (!f.usable) unknown.push(missingText(f, it[0]));
      else if (f.v === 'なし') absent.push(it[0]);
    });
    var t = userTarget(u);
    if (absent.length) {
      return finding(ds, R, t, '不適合', 'absent', absent.join('・') + 'が見当たりません', {
        locations: locs,
        proposal: { kind: 'instruction', title: '書類の提出を依頼する',
          text: u.name + 'の' + absent.join('・') + 'が、取り込んだ書類の中にありません。事業所に所在を確かめ、作成済みであれば追加で提出してもらいます。作成していない場合は作成し、作成日はさかのぼらずに記録してもらいます。' } });
    }
    if (unknown.length) {
      return finding(ds, R, t, '判定不能・要確認', 'unconfirmed', '書類の有無を確かめられない項目があります', { locations: locs, missing: unknown,
        proposal: { kind: 'ocr', title: '読み取り値を人が確認する', text: '読み取りの信頼度が低い項目があります。「読み取り結果」の画面で原本と照らして確かめてください。', docId: c && c.doc.id } });
    }
    return finding(ds, R, t, '適合', 'ok', '契約書・アセスメント記録・個別支援計画書がそろっています', { locations: locs });
  }

  /* ---------- R-02 個別支援計画：順序と署名 ---------- */
  var PLAN_ORDER = ['created', 'explained', 'consent', 'delivered', 'start'];
  function r02(ds, u, R) {
    var t = userTarget(u);
    var p = u.plan;
    if (!p) return finding(ds, R, t, '判定不能・要確認', 'noplan', '個別支援計画書が見当たりません', { missing: ['個別支援計画書'] });
    var steps = PLAN_ORDER.map(function (k) { var f = p.fields[k]; return { key: k, label: f ? f.label : k, v: f && f.usable ? f.v : null, field: f }; });
    var missing = [];
    steps.forEach(function (s) { if (!s.field || !s.field.usable) missing.push(missingText(s.field, s.label)); });
    var sig = p.fields.signature;
    var locs = steps.map(function (s) { return loc(s.field, ds.month); }).filter(Boolean);
    if (sig) locs.push(loc(sig, ds.month));
    var violations = [];
    for (var i = 0; i < steps.length; i++) {
      for (var j = i + 1; j < steps.length; j++) {
        if (steps[i].v && steps[j].v && steps[i].v > steps[j].v) violations.push({ a: i, b: j, text: steps[i].label + '（' + slash(steps[i].v) + '）が' + steps[j].label + '（' + slash(steps[j].v) + '）より後' });
      }
    }
    var calc = { type: 'dates', steps: steps.map(function (s) { return { label: s.label, v: s.v, status: s.field ? s.field.status : 'missing' }; }), violations: violations,
      signature: sig ? { v: sig.usable ? sig.v : null, status: sig.status } : null };
    var sigNone = sig && sig.usable && sig.v === 'なし';
    if (!sig || !sig.usable) missing.push(missingText(sig, '利用者の署名'));

    if (sigNone || violations.length) {
      var reasons = [];
      if (violations.length) reasons.push(violations.map(function (v) { return v.text; }).join('、'));
      if (sigNone) reasons.push('利用者の署名欄が空欄');
      var text;
      if (sigNone && !violations.length) {
        text = u.name + 'の個別支援計画書（' + sig.loc + '）の署名欄が空欄です。改めて計画を説明して署名をもらい、署名した日の日付を記入してもらいます。日付をさかのぼって記入しないよう事業所に伝えます。';
      } else {
        text = u.name + 'の個別支援計画で、' + reasons.join('。また、') + 'になっています。記録の日付は書き換えず、経緯（いつ・なぜ遅れたか）を追記してもらいます。次の計画からは、計画開始日より前に説明・同意・交付を終える手順にします。';
      }
      return finding(ds, R, t, '不適合', violations.length ? 'order' : 'signature', reasons.join('。') + 'です', {
        locations: locs, missing: missing, calc: calc,
        proposal: { kind: 'instruction', title: violations.length ? '手順の見直しを依頼する' : '署名の取り直しを依頼する', text: text } });
    }
    if (missing.length) {
      var unconf = steps.filter(function (s) { return s.field && s.field.status === 'unconfirmed'; });
      var blank = steps.filter(function (s) { return s.field && s.field.status === 'missing'; });
      var receipt = p.fields.receipt;
      var proposal;
      if (unconf.length) {
        proposal = { kind: 'ocr', title: '読み取り値を人が確認する', docId: p.doc.id,
          text: unconf.map(function (s) { return s.label; }).join('・') + 'の読み取りの信頼度が ' + Math.round(unconf[0].field.c * 100) + '% と低いため、判定に使っていません。「読み取り結果」の画面で原本と照らして値を確かめてください。確かめたあとに監査を実行し直すと判定されます。' };
      } else if (blank.length === 1 && blank[0].key === 'delivered' && receipt && receipt.usable) {
        proposal = { kind: 'append', title: '空欄の交付日を補う', recKey: p.recKey,
          patch: { delivered: { v: receipt.v, src: p.doc.name + ' ' + receipt.loc } },
          patchView: [{ label: blank[0].label, before: '（空欄）', after: slash(receipt.v), src: p.doc.name + ' ' + receipt.loc }],
          text: '個別支援計画書の交付日の欄が空欄です。同じ書類の ' + receipt.loc + ' に ' + slash(receipt.v) + ' とあるため、この日付を交付日として補います。元の版（空欄のまま）は残し、新しい版として追加します。' };
      } else {
        proposal = { kind: 'instruction', title: '空欄の日付の確認を依頼する',
          text: blank.map(function (s) { return s.label; }).join('・') + 'が空欄です。原本や控えで日付を確かめてもらい、確かめられた場合だけ、確かめた書類を添えて追記してもらいます。' };
      }
      return finding(ds, R, t, '判定不能・要確認', unconf.length ? 'unconfirmed' : 'missing', '判定に必要な日付がそろっていません', {
        locations: locs, missing: missing, calc: calc, proposal: proposal });
    }
    return finding(ds, R, t, '適合', 'ok', '作成から計画開始まで順序どおりで、署名もあります', { locations: locs, calc: calc });
  }

  /* ---------- R-03 モニタリングの間隔 ---------- */
  function r03(ds, u, R) {
    var t = userTarget(u);
    var N = Number(R.params.months), A = Number(R.params.adviceDays);
    var base = ds.baseDate;
    var mf = u.mon ? Object.keys(u.mon.fields).filter(function (k) { return /^m\d+$/.test(k); }).map(function (k) { return u.mon.fields[k]; }) : [];
    var locs = mf.map(function (f) { return loc(f, ds.month); });
    var unconf = mf.filter(function (f) { return !f.usable; });
    if (unconf.length) {
      return finding(ds, R, t, '判定不能・要確認', 'unconfirmed', 'モニタリングの実施日を確かめられません', { locations: locs, missing: unconf.map(function (f) { return missingText(f); }),
        proposal: { kind: 'ocr', title: '読み取り値を人が確認する', docId: u.mon.doc.id, text: 'モニタリング記録の実施日の読み取りが確かではありません。「読み取り結果」の画面で原本と照らして確かめてください。' } });
    }
    var dates = mf.map(function (f) { return f.v; }).filter(function (x) { return x <= base; }).sort();
    var gaps = [];
    for (var i = 1; i < dates.length; i++) {
      var due0 = addMonths(dates[i - 1], N);
      if (dates[i] > due0) gaps.push({ from: dates[i - 1], to: dates[i], due: due0 });
    }
    var last, lastLabel;
    var startF = u.plan && u.plan.fields.start;
    if (dates.length) { last = dates[dates.length - 1]; lastLabel = '前回のモニタリング'; }
    else if (startF && startF.usable) { last = startF.v; lastLabel = '計画開始日（モニタリングはまだなし）'; locs.push(loc(startF, ds.month)); }
    else {
      return finding(ds, R, t, '判定不能・要確認', 'missing', '起点になる日付がありません', { missing: ['モニタリング記録、または計画開始日'],
        proposal: { kind: 'instruction', title: '記録の提出を依頼する', text: 'モニタリング記録と個別支援計画書の提出を依頼します。' } });
    }
    var due = addMonths(last, N);
    var remain = daysBetween(base, due);
    var calc = { type: 'monitoring', dates: dates, last: last, lastLabel: lastLabel, months: N, adviceDays: A, due: due, base: base, remain: remain, gaps: gaps };
    if (remain < 0 || gaps.length) {
      var sum = remain < 0 ? '期限（' + slash(due) + '）を' + (-remain) + '日過ぎています'
        : slash(gaps[0].from) + '〜' + slash(gaps[0].to) + 'の間が' + N + 'か月を超えています';
      var text = remain < 0
        ? (dates.length ? '前回のモニタリング（' + slash(last) + '）から' + N + 'か月を超えています（期限 ' + slash(due) + '）。' : '計画開始日（' + slash(last) + '）から' + N + 'か月を超えていますが、モニタリングの記録がありません（期限 ' + slash(due) + '）。') + '速やかに実施して記録し、遅れた理由も残してもらいます。次回の予定日を先に決めておく運用を提案します。'
        : slash(gaps[0].from) + ' から ' + slash(gaps[0].to) + ' までの間が' + N + 'か月を超えていました。今後は期限の前に実施の予定を立てる運用を提案します。';
      return finding(ds, R, t, '要改善', remain < 0 ? 'overdue' : 'gap', sum, { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '実施と運用の見直しを依頼する', text: text } });
    }
    if (remain <= A) {
      return finding(ds, R, t, '助言', 'soon', '次の期限（' + slash(due) + '）まで残り' + remain + '日です', { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '実施の予定を確かめる', text: '次の期限は ' + slash(due) + '（残り' + remain + '日）です。実施日を予定に入れておくよう事業所に伝えます。' } });
    }
    return finding(ds, R, t, '適合', 'ok', '次の期限は' + slash(due) + '（残り' + remain + '日）です', { locations: locs, calc: calc });
  }

  /* ---------- R-04 提供記録と請求 ---------- */
  function r04(ds, u, R) {
    var t = userTarget(u);
    var b = u.billing && u.billing.fields.billedDays;
    var r = u.records && u.records.fields.recordDays;
    var locs = [loc(b, ds.month), loc(r, ds.month)].filter(Boolean);
    var miss = [];
    if (!b || !b.usable) miss.push(missingText(b, '請求のある日（利用実績・請求）'));
    if (!r || !r.usable) miss.push(missingText(r, 'サービス提供記録'));
    if (miss.length) return finding(ds, R, t, '判定不能・要確認', 'missing', '突き合わせに必要なデータがありません', { locations: locs, missing: miss,
      proposal: { kind: 'instruction', title: '書類の提出を依頼する', text: '対象月の利用実績（請求）とサービス提供記録の提出を依頼します。' } });
    var lacking = b.v.filter(function (d) { return r.v.indexOf(d) < 0; });
    var calc = { type: 'days', month: ds.month, billed: b.v.slice(), recorded: r.v.slice(), lacking: lacking };
    if (lacking.length) {
      var list = listDays(ds.month, lacking, 10);
      return finding(ds, R, t, '不適合', 'lacking', '請求のある' + b.v.length + '日のうち、' + list + ' の提供記録がありません', { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '記録の所在の確認を依頼する',
          text: list + ' は請求がありますが、サービス提供記録が見当たりません。記録の所在を事業所に確かめます。提供の事実が確かめられない日は、請求の内容を見直してもらいます。記録を後から作る場合は、作った日の日付で作ってもらいます。' } });
    }
    return finding(ds, R, t, '適合', 'ok', '請求のある' + b.v.length + '日すべてに提供記録があります', { locations: locs, calc: calc });
  }

  /* ---------- R-05 計画期間外の提供 ---------- */
  function r05(ds, u, R) {
    var t = userTarget(u);
    var p = u.plan;
    var b = u.billing && u.billing.fields.billedDays;
    var st = p && p.fields.start, en = p && p.fields.end;
    var locs = [loc(st, ds.month), loc(en, ds.month), loc(b, ds.month)].filter(Boolean);
    var miss = [];
    if (!st || !st.usable) miss.push(missingText(st, '計画開始日'));
    if (!en || !en.usable) miss.push(missingText(en, '計画終了日'));
    if (!b || !b.usable) miss.push(missingText(b, '請求のある日'));
    if (miss.length) return finding(ds, R, t, '判定不能・要確認', 'missing', '計画期間か請求の日が分かりません', { locations: locs, missing: miss,
      proposal: { kind: 'instruction', title: '書類の提出を依頼する', text: '個別支援計画書（計画期間の分かるページ）と利用実績（請求）の提出を依頼します。' } });
    var outside = b.v.filter(function (d) { var x = dayISO(ds.month, d); return x < st.v || x > en.v; });
    var calc = { type: 'period', month: ds.month, start: st.v, end: en.v, billed: b.v.slice(), outside: outside };
    if (outside.length) {
      var monthStart = dayISO(ds.month, 1);
      var sum = en.v < monthStart
        ? '計画期間（〜' + slash(en.v) + '）が切れたあと、' + Number(ds.month.split('-')[1]) + '月に' + outside.length + '日提供しています'
        : '計画期間（' + slash(st.v) + '〜' + slash(en.v) + '）の外で' + outside.length + '日提供しています';
      return finding(ds, R, t, '要改善', 'outside', sum, { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '計画の作成を依頼する',
          text: '計画期間（' + slash(st.v) + '〜' + slash(en.v) + '）の外で ' + outside.length + '日（' + listDays(ds.month, outside, 6) + '）の提供と請求があります。速やかに次の計画を作ってもらいます（作成日・同意日はさかのぼりません）。計画が切れる1か月前に知らせる運用を提案します。' } });
    }
    return finding(ds, R, t, '適合', 'ok', '請求のある日はすべて計画期間（〜' + slash(en.v) + '）の内です', { locations: locs, calc: calc });
  }

  /* ---------- R-06 重要事項の説明と同意 ---------- */
  function r06(ds, u, R) {
    var t = userTarget(u);
    var j = u.jyuyo;
    var cs = u.contract && u.contract.fields.contractStart;
    if (!j) return finding(ds, R, t, '不適合', 'absent', '重要事項説明書の同意書が見当たりません', { locations: [loc(cs, ds.month)].filter(Boolean),
      proposal: { kind: 'instruction', title: '同意書の提出を依頼する', text: u.name + 'の重要事項説明書の同意書が見当たりません。所在を確かめ、ない場合は改めて説明して同意を得て、同意した日の日付で記録してもらいます。' } });
    var cd = j.fields.consentJ, sg = j.fields.signatureJ;
    var locs = [loc(cd, ds.month), loc(sg, ds.month), loc(cs, ds.month)].filter(Boolean);
    if (sg && sg.usable && sg.v === 'なし') {
      return finding(ds, R, t, '不適合', 'signature', '同意書の署名欄が空欄です', { locations: locs,
        proposal: { kind: 'instruction', title: '署名の取り直しを依頼する', text: '重要事項説明書の同意書の署名欄が空欄です。改めて説明して署名をもらい、署名した日の日付で記録してもらいます（日付はさかのぼりません）。' } });
    }
    var miss = [];
    if (!cd || !cd.usable) miss.push(missingText(cd, '重要事項説明の同意日'));
    if (!cs || !cs.usable) miss.push(missingText(cs, '利用開始日'));
    if (miss.length) return finding(ds, R, t, '判定不能・要確認', 'missing', '比べる日付がそろっていません', { locations: locs, missing: miss,
      proposal: { kind: 'instruction', title: '日付の確認を依頼する', text: '空欄の日付を原本で確かめてもらいます。' } });
    var calc = { type: 'pair', a: { label: '重要事項説明の同意日', v: cd.v }, b: { label: '利用開始日', v: cs.v } };
    if (cd.v > cs.v) {
      var n = daysBetween(cs.v, cd.v);
      return finding(ds, R, t, '要改善', 'late', '同意日（' + slash(cd.v) + '）が利用開始日（' + slash(cs.v) + '）より' + n + '日後です', { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '経緯の記録と手順の見直しを依頼する',
          text: '重要事項説明の同意日（' + slash(cd.v) + '）が利用開始日（' + slash(cs.v) + '）より後です。記録の日付は書き換えず、経緯を追記してもらいます。今後は利用開始の前に説明と同意を終える手順にします。' } });
    }
    return finding(ds, R, t, '適合', 'ok', '同意日（' + slash(cd.v) + '）は利用開始日（' + slash(cs.v) + '）以前です', { locations: locs, calc: calc });
  }

  /* ---------- R-07 人員配置（常勤換算） ---------- */
  function r07(ds, R) {
    var t = officeTarget(ds);
    var P = R.params;
    var type = ds.office.type;
    var roles = (P.roles && P.roles[type]) || [];
    var req = Number(getPath(P, 'required.' + type));
    var H = Number(P.fullTimeHours);
    var rows = [], miss = [], locs = [];
    ds.staff.forEach(function (s) {
      var role = s.roster && s.roster.fields.role;
      var emp = s.roster && s.roster.fields.employment;
      var hours = s.work && s.work.fields.hours;
      if (!role || !role.usable) { miss.push(s.name + '：職種（職員名簿）'); return; }
      var counted = roles.indexOf(role.v) >= 0;
      if (counted && (!hours || !hours.usable)) miss.push(s.name + '：' + ds.month.split('-')[1].replace(/^0/, '') + '月の勤務時間（勤務実績表）');
      var h = hours && hours.usable ? Number(hours.v) : null;
      rows.push({ name: s.name, role: role.v, employment: emp && emp.usable ? emp.v : '（不明）', hours: h, counted: counted, fte: counted && h != null ? fixed(h / H, 3) : null });
      if (counted) { locs.push(loc(hours, ds.month)); }
    });
    if (rows.length) locs.unshift({ doc: ds.byKind.roster ? ds.byKind.roster.name : '職員名簿', where: '職種・勤務形態の列', field: '職種', value: roles.join('・') + 'を数える', status: 'ok' });
    var sumHours = rows.filter(function (r) { return r.counted && r.hours != null; }).reduce(function (a, r) { return a + r.hours; }, 0);
    var fte100 = Math.floor(sumHours * 100 / H + 1e-9);
    var req100 = Math.round(req * 100);
    var margin100 = Math.round(Number(P.margin) * 100);
    var diff100 = fte100 - req100;
    var calc = { type: 'fte', rows: rows, roles: roles, sumHours: sumHours, fullTimeHours: H, fte: hundredths(fte100), required: req.toFixed(1), diff: hundredths(diff100), margin: Number(P.margin).toFixed(2), typeName: ds.office.typeName };
    if (miss.length) {
      return finding(ds, R, t, '判定不能・要確認', 'missing', '常勤換算を計算するデータが足りません', { locations: locs, missing: miss, calc: calc,
        proposal: { kind: 'instruction', title: '書類の提出を依頼する', text: miss.join('、') + 'が分からないため計算できません。勤務実績表・職員名簿の追加提出を依頼します。' } });
    }
    if (diff100 < 0) {
      return finding(ds, R, t, '不適合', 'short', '常勤換算 ' + calc.fte + ' が必要数 ' + calc.required + ' に ' + hundredths(-diff100) + ' 足りません', { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '人員配置の見直しを依頼する',
          text: '常勤換算が ' + calc.fte + ' で、必要数 ' + calc.required + ' に ' + hundredths(-diff100) + ' 足りません。勤務の組み方の見直しか職員の追加を検討してもらい、改善の予定を報告してもらいます。' } });
    }
    if (diff100 < margin100) {
      return finding(ds, R, t, '助言', 'thin', '常勤換算 ' + calc.fte + '。必要数 ' + calc.required + ' は満たしていますが、余裕は ' + calc.diff + ' です', { locations: locs, calc: calc,
        proposal: { kind: 'instruction', title: '勤務表の作り方を確かめる',
          text: '必要数 ' + calc.required + ' は満たしていますが、余裕は ' + calc.diff + ' です。休みが重なると下回るおそれがあるため、勤務表を作る時点で常勤換算を確かめるよう伝えます。' } });
    }
    return finding(ds, R, t, '適合', 'ok', '常勤換算 ' + calc.fte + '（必要数 ' + calc.required + '）', { locations: locs, calc: calc });
  }

  /* ---------- R-08 サービス管理責任者 ---------- */
  function r08(ds, R) {
    var t = officeTarget(ds);
    var miss = [], locs = [];
    var unknownRole = ds.staff.filter(function (s) { return !(s.roster && s.roster.fields.role && s.roster.fields.role.usable); });
    unknownRole.forEach(function (s) { miss.push(s.name + '：職種（職員名簿）'); });
    var cands = ds.staff.filter(function (s) { var r = s.roster && s.roster.fields.role; return r && r.usable && r.v === SABIKAN; });
    if (!cands.length) {
      if (miss.length) return finding(ds, R, t, '判定不能・要確認', 'missing', '職員の職種が分からない人がいます', { missing: miss });
      return finding(ds, R, t, '不適合', 'none', 'サービス管理責任者が職員名簿にいません', {
        proposal: { kind: 'instruction', title: '配置の確認を依頼する', text: '職員名簿にサービス管理責任者が見当たりません。配置の状況を確かめ、名簿の追加提出か配置の計画を報告してもらいます。' } });
    }
    var ok = null, notFull = null, noQual = [];
    cands.forEach(function (s) {
      var emp = s.roster.fields.employment, q = s.roster.fields.qual;
      locs.push(loc(emp, ds.month)); locs.push(loc(q, ds.month));
      if (!q || !q.usable) { noQual.push(s); return; }
      if (emp && emp.usable && emp.v === '常勤') { if (!ok) ok = s; }
      else if (!notFull) notFull = s;
    });
    var calc = { type: 'staff', rows: cands.map(function (s) {
      var q = s.roster.fields.qual, e = s.roster.fields.employment;
      return { name: s.name, employment: e && e.usable ? e.v : '（不明）', qual: q && q.usable ? q.v : null, qualStatus: q ? q.status : 'missing', version: q ? q.version : 1, src: q ? q.src : null };
    }) };
    if (ok) {
      return finding(ds, R, t, '適合', 'ok', ok.name + '（常勤・' + ok.roster.fields.qual.v + '）', { locations: locs, calc: calc });
    }
    if (noQual.length) {
      var s = noQual[0];
      var cert = s.cert;
      var withCert = cert && cert.fields.year && cert.fields.year.usable && cert.fields.course && cert.fields.course.usable;
      noQual.forEach(function (x) { miss.push(x.name + '：' + SABIKAN + '研修の修了の記載（職員名簿の「研修・資格」欄が空欄）'); });
      if (withCert) miss.push('参考：' + cert.doc.name + ' から「' + cert.fields.course.v + '・' + cert.fields.year.v + '」を読み取り済み（名簿にはまだ反映していません）');
      var proposal = withCert ? {
        kind: 'append', title: '研修修了の記載を名簿に補う', recKey: s.roster.recKey,
        patch: { qual: { v: cert.fields.course.v + ' 修了（' + cert.fields.year.v + '）', src: cert.doc.name + '（' + cert.fields.year.loc + '）' } },
        patchView: [{ label: '研修・資格の記載（' + s.name + '）', before: '（空欄）', after: cert.fields.course.v + ' 修了（' + cert.fields.year.v + '）', src: cert.doc.name }],
        text: '職員名簿の' + s.name + 'の「研修・資格」欄が空欄です。取り込んだ研修修了証（' + cert.doc.name + '）から「' + cert.fields.course.v + '・' + cert.fields.year.v + '」を読み取っています。名簿にこの内容を追記し、出典として修了証を記録します。元の版は残し、新しい版として追加します。'
      } : { kind: 'instruction', title: '修了証の提出を依頼する', text: s.name + 'の研修の修了を確かめる書類がありません。修了証の写しの提出を依頼します。' };
      return finding(ds, R, t, '判定不能・要確認', 'noqual', s.name + 'の研修の修了を名簿で確かめられません', { locations: locs, missing: miss, calc: calc, proposal: proposal });
    }
    return finding(ds, R, t, '要改善', 'notfull', notFull.name + 'が常勤ではありません', { locations: locs, calc: calc,
      proposal: { kind: 'instruction', title: '配置の見直しを依頼する', text: SABIKAN + 'が常勤で置かれていません。勤務形態を見直す予定を報告してもらいます。' } });
  }

  var USER_RULES = { 'R-01': r01, 'R-02': r02, 'R-03': r03, 'R-04': r04, 'R-05': r05, 'R-06': r06 };
  var OFFICE_RULES = { 'R-07': r07, 'R-08': r08 };

  /* 監査を実行する。ruleSet はルールID → { rule, version, params } */
  function runAudit(data, officeId, overlays, ruleSet) {
    var ds = buildDataset(data, officeId, overlays);
    var results = [];
    Object.keys(USER_RULES).forEach(function (id) {
      if (!ruleSet[id]) return;
      ds.users.forEach(function (u) { results.push(USER_RULES[id](ds, u, ruleSet[id])); });
    });
    Object.keys(OFFICE_RULES).forEach(function (id) {
      if (!ruleSet[id]) return;
      results.push(OFFICE_RULES[id](ds, ruleSet[id]));
    });
    var counts = {}; LABELS.forEach(function (l) { counts[l] = 0; });
    results.forEach(function (r) { counts[r.label]++; });
    var used = {};
    Object.keys(ruleSet).forEach(function (id) { used[id] = { no: ruleSet[id].version.no, effectiveFrom: ruleSet[id].version.effectiveFrom }; });
    return { officeId: officeId, baseDate: ds.baseDate, month: ds.month, results: results, counts: counts, rulesUsed: used };
  }

  /* 2つの実行結果を比べる（同じ項目ごとに判定を並べる） */
  function compareRuns(a, b) {
    var map = {};
    b.results.forEach(function (r) { map[r.id] = r; });
    return a.results.map(function (r) {
      var o = map[r.id];
      return { id: r.id, ruleId: r.ruleId, item: r.item, target: r.target, before: r, after: o, changed: !o || o.label !== r.label };
    });
  }

  /* 承認された修正案から、記録の新しい版を作る（元の版は消さない） */
  function makeVersion(existing, proposal, meta) {
    existing = existing || [];
    return { no: existing.length + 2, patch: clone(proposal.patch), at: meta.at, by: meta.by, proposalKey: proposal.key, title: proposal.title };
  }

  return {
    LABELS: LABELS, SORT: SORT,
    addMonths: addMonths, daysBetween: daysBetween, slash: slash, display: display, fillText: fillText, getPath: getPath, setPath: setPath, clone: clone,
    mergeRules: mergeRules, versionAt: versionAt, latestVersion: latestVersion, rulesAt: rulesAt, rulesWith: rulesWith,
    buildDataset: buildDataset, runAudit: runAudit, compareRuns: compareRuns, makeVersion: makeVersion
  };
});
