/*
 * ルールエンジンの試験。実行: node tests/engine.test.js
 * 架空データに対して、各ルールが決まった判定を出すか・常勤換算の計算・版の扱いを確かめる。
 */
'use strict';
var assert = require('assert');
var path = require('path');
var data = require(path.join(__dirname, '..', 'assets', 'data.js'));
var E = require(path.join(__dirname, '..', 'assets', 'engine.js'));

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

var BASE = data.meta.baseDate;
function rules(extra) { return E.mergeRules(data.rules, extra); }
function run(office, overlays, extra) { return E.runAudit(data, office, overlays || {}, E.rulesAt(rules(extra), BASE)); }
function label(res, ruleId, targetId) {
  var r = res.results.filter(function (x) { return x.ruleId === ruleId && x.target.id === targetId; })[0];
  assert.ok(r, 'no result for ' + ruleId + ' ' + targetId);
  return r;
}

/* ---- 期待する判定（シードデータ） ---- */
var EXPECT = {
  A: { 'R-01|A-01': '適合', 'R-01|A-02': '適合', 'R-01|A-03': '適合',
       'R-02|A-01': '適合', 'R-02|A-02': '不適合', 'R-02|A-03': '判定不能・要確認',
       'R-03|A-01': '適合', 'R-03|A-02': '助言', 'R-03|A-03': '適合',
       'R-04|A-01': '適合', 'R-04|A-02': '適合', 'R-04|A-03': '不適合',
       'R-05|A-01': '適合', 'R-05|A-02': '適合', 'R-05|A-03': '適合',
       'R-06|A-01': '適合', 'R-06|A-02': '適合', 'R-06|A-03': '適合',
       'R-07|A': '適合', 'R-08|A': '適合' },
  B: { 'R-01|B-03': '不適合', 'R-01|B-01': '適合',
       'R-02|B-01': '適合', 'R-02|B-02': '適合', 'R-02|B-03': '適合',
       'R-03|B-01': '要改善', 'R-03|B-02': '適合', 'R-03|B-03': '適合',
       'R-04|B-01': '適合', 'R-04|B-02': '適合', 'R-04|B-03': '適合',
       'R-05|B-02': '要改善', 'R-05|B-01': '適合',
       'R-06|B-03': '要改善', 'R-06|B-01': '適合',
       'R-07|B': '助言', 'R-08|B': '適合' },
  C: { 'R-02|C-01': '不適合', 'R-02|C-02': '判定不能・要確認', 'R-02|C-03': '適合',
       'R-03|C-01': '適合', 'R-03|C-02': '適合', 'R-03|C-03': '適合',
       'R-04|C-01': '適合', 'R-05|C-01': '適合', 'R-06|C-02': '適合',
       'R-07|C': '適合', 'R-08|C': '判定不能・要確認' }
};

Object.keys(EXPECT).forEach(function (office) {
  test('事業所' + office + '：シードデータの判定が期待どおり', function () {
    var res = run(office);
    Object.keys(EXPECT[office]).forEach(function (k) {
      var p = k.split('|');
      var got = label(res, p[0], p[1]).label;
      assert.strictEqual(got, EXPECT[office][k], k + ' expected ' + EXPECT[office][k] + ' got ' + got);
    });
    assert.strictEqual(res.results.length, 20, '1事業所あたり20項目');
  });
});

test('5種類の判定がすべて、3事業所のどこかに出る', function () {
  var seen = {};
  ['A', 'B', 'C'].forEach(function (o) { run(o).results.forEach(function (r) { seen[r.label] = true; }); });
  E.LABELS.forEach(function (l) { assert.ok(seen[l], l + ' が出ていない'); });
});

test('R-02：順序違反は、どの日付がどの日付より後かを返す', function () {
  var r = label(run('A'), 'R-02', 'A-02');
  assert.strictEqual(r.code, 'order');
  var texts = r.calc.violations.map(function (v) { return v.text; });
  assert.ok(texts.some(function (t) { return t.indexOf('同意日（2026/08/05）が計画開始日（2026/08/01）より後') === 0; }), texts.join(' / '));
  assert.ok(texts.some(function (t) { return t.indexOf('交付日（2026/08/05）が計画開始日（2026/08/01）より後') === 0; }), texts.join(' / '));
});

test('R-02：署名なしは不適合（C-01）', function () {
  var r = label(run('C'), 'R-02', 'C-01');
  assert.strictEqual(r.code, 'signature');
});

test('R-02：空欄の交付日は判定不能で、不足の一覧に出る（A-03）', function () {
  var r = label(run('A'), 'R-02', 'A-03');
  assert.ok(r.missing.some(function (m) { return m.indexOf('交付日（空欄') === 0; }), r.missing.join(' / '));
  assert.strictEqual(r.proposal.kind, 'append');
  assert.strictEqual(r.proposal.patch.delivered.v, '2026-09-28');
});

test('R-02：信頼度の低い読み取りは、人が確認するまで判定に使わない（C-02）', function () {
  var r = label(run('C'), 'R-02', 'C-02');
  assert.strictEqual(r.code, 'unconfirmed');
  assert.ok(r.missing[0].indexOf('同意日（読み取りの信頼度 62%') === 0, r.missing[0]);
  var ok = run('C', { ocrChecks: { 'C-plan|C-02|consent': { value: '2026-08-12', at: 'x', by: 'y' } } });
  assert.strictEqual(label(ok, 'R-02', 'C-02').label, '適合');
  var bad = run('C', { ocrChecks: { 'C-plan|C-02|consent': { value: '2026-08-17', at: 'x', by: 'y' } } });
  assert.strictEqual(label(bad, 'R-02', 'C-02').label, '不適合', '確認した値が開始日より後なら不適合');
});

test('R-03：期限・残り日数の計算（A-02 は 2026/05/20 + 6か月 = 2026/11/20、残り19日）', function () {
  var r = label(run('A'), 'R-03', 'A-02');
  assert.strictEqual(r.calc.due, '2026-11-20');
  assert.strictEqual(r.calc.remain, 19);
  var b = label(run('B'), 'R-03', 'B-01');
  assert.strictEqual(b.calc.due, '2026-09-10');
  assert.strictEqual(b.calc.remain, -52);
});

test('addMonths：月末をそろえる', function () {
  assert.strictEqual(E.addMonths('2026-08-31', 1), '2026-09-30');
  assert.strictEqual(E.addMonths('2025-12-20', 6), '2026-06-20');
  assert.strictEqual(E.addMonths('2026-11-30', 3), '2027-02-28');
});

test('R-04：記録のない請求日を数える（A-03 は 10/16・10/23）', function () {
  var r = label(run('A'), 'R-04', 'A-03');
  assert.deepStrictEqual(r.calc.lacking, [16, 23]);
});

test('R-05：計画が切れたあとの提供（B-02 は10月の12日すべて）', function () {
  var r = label(run('B'), 'R-05', 'B-02');
  assert.strictEqual(r.calc.outside.length, 12);
});

test('R-07：常勤換算の計算（A=448h/160=2.80、B=500h/160=3.12、C=324h/160=2.02）', function () {
  var a = label(run('A'), 'R-07', 'A').calc;
  assert.strictEqual(a.sumHours, 448); assert.strictEqual(a.fte, '2.80'); assert.strictEqual(a.diff, '0.30');
  var per = a.rows.filter(function (r) { return r.counted; }).map(function (r) { return r.fte; });
  assert.deepStrictEqual(per, ['1.000', '0.950', '0.600', '0.250']);
  assert.ok(!a.rows[0].counted, 'サービス管理責任者は直接支援の数に入れない');
  var b = label(run('B'), 'R-07', 'B').calc;
  assert.strictEqual(b.sumHours, 500); assert.strictEqual(b.fte, '3.12'); assert.strictEqual(b.diff, '0.12');
  var c = label(run('C'), 'R-07', 'C').calc;
  assert.strictEqual(c.sumHours, 324); assert.strictEqual(c.fte, '2.02'); assert.strictEqual(c.diff, '0.22');
});

test('R-08：資格の記載がないと判定不能で、不足の一覧と修了証からの追記案が出る（C）', function () {
  var r = label(run('C'), 'R-08', 'C');
  assert.ok(r.missing[0].indexOf('C職員1：サービス管理責任者研修の修了の記載') === 0, r.missing[0]);
  assert.strictEqual(r.proposal.kind, 'append');
  assert.strictEqual(r.proposal.recKey, 'staff:C-s1');
});

test('承認：新しい版を作り、元の版は残る。再実行で新しい版を使う（A-03 の交付日）', function () {
  var before = run('A');
  var p = label(before, 'R-02', 'A-03').proposal;
  var versions = {};
  var v = E.makeVersion(versions[p.recKey], p, { at: '2026/11/27 10:00', by: '監査担当（デモ）' });
  assert.strictEqual(v.no, 2);
  versions[p.recKey] = [v];
  var after = run('A', { versions: versions });
  assert.strictEqual(label(after, 'R-02', 'A-03').label, '適合');
  // 元のデータ（版1）は変わっていない
  var orig = data.docs.filter(function (d) { return d.id === 'A-plan'; })[0].entries.filter(function (e) { return e.target === 'A-03'; })[0];
  assert.strictEqual(orig.fields.delivered.v, null);
  var ds = E.buildDataset(data, 'A', { versions: versions });
  var f = ds.users.filter(function (u) { return u.id === 'A-03'; })[0].plan.fields.delivered;
  assert.strictEqual(f.status, 'appended'); assert.strictEqual(f.version, 2); assert.strictEqual(f.orig.v, null); assert.strictEqual(f.v, '2026-09-28');
});

test('承認：名簿への追記で R-08 が適合になる（C）', function () {
  var p = label(run('C'), 'R-08', 'C').proposal;
  var versions = {}; versions[p.recKey] = [E.makeVersion([], p, { at: 'x', by: 'y' })];
  assert.strictEqual(label(run('C', { versions: versions }), 'R-08', 'C').label, '適合');
});

test('ルールの改定：適用開始日が監査基準日より後なら、通常の監査は変わらない', function () {
  var extra = { 'R-03': [{ no: 3, effectiveFrom: '2027-01-01', params: { months: 3, adviceDays: 30 }, note: 't', by: 'y', at: 'x' }],
                'R-07': [{ no: 2, effectiveFrom: '2027-01-01', params: { fullTimeHours: 160, margin: 0.2, required: { shuro_b: 3.0, seikatsu: 3.0, gh: 1.8 }, roles: data.rules[6].versions[0].params.roles }, note: 't', by: 'y', at: 'x' }] };
  var normal = run('A', {}, extra);
  assert.strictEqual(label(normal, 'R-03', 'A-01').label, '適合');
  assert.strictEqual(label(normal, 'R-07', 'A').label, '適合');
  assert.strictEqual(normal.rulesUsed['R-03'].no, 2);
  // 改定の前後を比べる
  var rs = rules(extra);
  var b3 = E.runAudit(data, 'A', {}, E.rulesWith(rs, BASE, 'R-03', 2));
  var a3 = E.runAudit(data, 'A', {}, E.rulesWith(rs, BASE, 'R-03', 3));
  var cmp = E.compareRuns(b3, a3).filter(function (r) { return r.changed; });
  assert.deepStrictEqual(cmp.map(function (r) { return r.ruleId + '|' + r.target.id + '|' + r.before.label + '→' + r.after.label; }).sort(),
    ['R-03|A-01|適合→要改善', 'R-03|A-02|助言→要改善']);
  var a7 = E.runAudit(data, 'A', {}, E.rulesWith(rs, BASE, 'R-07', 2));
  assert.strictEqual(label(a7, 'R-07', 'A').label, '不適合');
  // 元のルール表は書き換えていない
  assert.strictEqual(data.rules[2].versions.length, 2);
});

test('ルールの改定：適用開始日が監査基準日以前なら、通常の監査もその版を使う', function () {
  var extra = { 'R-03': [{ no: 3, effectiveFrom: '2026-10-01', params: { months: 3, adviceDays: 30 }, note: 't', by: 'y', at: 'x' }] };
  var res = run('A', {}, extra);
  assert.strictEqual(res.rulesUsed['R-03'].no, 3);
  assert.strictEqual(label(res, 'R-03', 'A-01').label, '要改善');
});

test('R-03 の版1（助言は14日前から）でも判定できる', function () {
  var res = E.runAudit(data, 'A', {}, E.rulesWith(rules(), BASE, 'R-03', 1));
  assert.strictEqual(label(res, 'R-03', 'A-02').label, '適合', '残り19日は14日より多いので助言にならない');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
