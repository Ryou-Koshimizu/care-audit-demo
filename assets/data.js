/*
 * デモ用の架空データ。
 * 事業所・利用者・職員・書類・数値はすべて架空です。実在の法令・通知の条文は使っていません。
 * ここにあるのは「取込時の原本（版1）」で、画面での承認・確認は app.js 側で別に記録し、原本は書き換えません。
 */
(function (root, factory) {
  var data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.DEMO_DATA = data;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* 西暦の日付を、書類に書かれている和暦の文字に直す（令和のみ） */
  function wareki(iso) {
    var p = iso.split('-').map(Number);
    return '令和' + (p[0] - 2018) + '年' + p[1] + '月' + p[2] + '日';
  }
  /* OCR で読み取った日付の項目 */
  function d(iso, c, loc, raw) {
    return { v: iso, c: c, loc: loc, raw: raw || (iso ? wareki(iso) : '（空欄）') };
  }
  /* OCR で読み取った文字の項目 */
  function s(v, c, loc, raw) {
    return { v: v, c: c, loc: loc, raw: raw || (v == null ? '（空欄）' : v) };
  }
  /* 表のデータ（Excel・CSV）から取った項目。OCR を通さないので信頼度は 1 */
  function t(v, loc) { return { v: v, c: 1, loc: loc, table: true }; }
  function days(from, to, except) {
    var out = [];
    for (var i = from; i <= to; i++) if (!except || except.indexOf(i) < 0) out.push(i);
    return out;
  }

  var MONTH = '2026-10';

  var data = {
    meta: {
      baseDate: '2026-11-01',          // 監査基準日
      targetMonth: MONTH,              // 対象月
      targetMonthLabel: '2026年10月',
      importedAt: '2026/11/01 09:10',  // 書類を取り込んだ日時（架空）
      ocrThreshold: 0.8,               // これより低い読み取りは人が確認するまで判定に使わない
      user: '監査担当（デモ）',
      minutesBefore: 150,              // ご依頼文の現状（1事業所あたり・移動を除く）
      minutesTarget: 15,               // ご依頼文の目標
      officesTotal: 500                // ご依頼文の事業所数
    },

    fieldLabels: {
      contract: '契約書', contractStart: '利用開始日（契約期間の始まり）', assessment: 'アセスメント記録', assessmentDate: 'アセスメント実施日',
      consentJ: '重要事項説明の同意日', signatureJ: '同意書の署名',
      created: '作成日', explained: '説明日', consent: '同意日', delivered: '交付日', receipt: '交付控えの受領印', start: '計画開始日', end: '計画終了日', signature: '利用者の署名',
      m1: 'モニタリング実施日（1）', m2: 'モニタリング実施日（2）',
      recordDays: 'サービス提供記録のある日', billedDays: '請求のある日',
      hours: '10月の勤務時間', workDays: '10月の勤務日数',
      role: '職種', employment: '勤務形態', qual: '研修・資格の記載',
      course: '研修名', year: '修了年度', certName: '氏名欄'
    },

    offices: [
      { id: 'A', name: 'デモ事業所A', type: 'shuro_b', typeName: '就労継続支援B型', capacity: 20 },
      { id: 'B', name: 'デモ事業所B', type: 'seikatsu', typeName: '生活介護', capacity: 20 },
      { id: 'C', name: 'デモ事業所C', type: 'gh', typeName: '共同生活援助（グループホーム）', capacity: 6 }
    ],

    users: [
      { id: 'A-01', office: 'A', name: '利用者A-01' },
      { id: 'A-02', office: 'A', name: '利用者A-02' },
      { id: 'A-03', office: 'A', name: '利用者A-03' },
      { id: 'B-01', office: 'B', name: '利用者B-01' },
      { id: 'B-02', office: 'B', name: '利用者B-02' },
      { id: 'B-03', office: 'B', name: '利用者B-03' },
      { id: 'C-01', office: 'C', name: '利用者C-01' },
      { id: 'C-02', office: 'C', name: '利用者C-02' },
      { id: 'C-03', office: 'C', name: '利用者C-03' }
    ],

    staff: [
      { id: 'A-s1', office: 'A', name: 'A職員1' }, { id: 'A-s2', office: 'A', name: 'A職員2' }, { id: 'A-s3', office: 'A', name: 'A職員3' },
      { id: 'A-s4', office: 'A', name: 'A職員4' }, { id: 'A-s5', office: 'A', name: 'A職員5' },
      { id: 'B-s1', office: 'B', name: 'B職員1' }, { id: 'B-s2', office: 'B', name: 'B職員2' }, { id: 'B-s3', office: 'B', name: 'B職員3' },
      { id: 'B-s4', office: 'B', name: 'B職員4' }, { id: 'B-s5', office: 'B', name: 'B職員5' },
      { id: 'C-s1', office: 'C', name: 'C職員1' }, { id: 'C-s2', office: 'C', name: 'C職員2' }, { id: 'C-s3', office: 'C', name: 'C職員3' },
      { id: 'C-s4', office: 'C', name: 'C職員4' }
    ],

    /*
     * 書類。kind で中身の種類を表す。
     * entries: 利用者（または職員）ごとの読み取り結果。recKey は「記録」の単位で、承認された修正は recKey ごとに新しい版として積む。
     */
    docs: [
      /* ---------- デモ事業所A（就労継続支援B型） ---------- */
      { id: 'A-contract', office: 'A', kind: 'contract', name: '契約書_アセスメント記録.pdf', fmt: 'PDF', size: '12ページ', method: 'ocr',
        entries: [
          { target: 'A-01', recKey: 'contract:A-01', fields: { contract: s('あり', 0.99, 'p.1'), contractStart: d('2024-04-01', 0.97, 'p.1 契約期間'), assessment: s('あり', 0.98, 'p.3'), assessmentDate: d('2026-06-10', 0.95, 'p.3 実施日') } },
          { target: 'A-02', recKey: 'contract:A-02', fields: { contract: s('あり', 0.99, 'p.5'), contractStart: d('2025-06-02', 0.96, 'p.5 契約期間'), assessment: s('あり', 0.98, 'p.7'), assessmentDate: d('2026-07-20', 0.94, 'p.7 実施日') } },
          { target: 'A-03', recKey: 'contract:A-03', fields: { contract: s('あり', 0.99, 'p.9'), contractStart: d('2026-10-01', 0.97, 'p.9 契約期間'), assessment: s('あり', 0.97, 'p.11'), assessmentDate: d('2026-09-15', 0.95, 'p.11 実施日') } }
        ] },
      { id: 'A-jyuyo', office: 'A', kind: 'jyuyo', name: '重要事項説明書_同意書.pdf', fmt: 'PDF', size: '6ページ', method: 'ocr',
        entries: [
          { target: 'A-01', recKey: 'jyuyo:A-01', fields: { consentJ: d('2024-03-28', 0.96, 'p.2 同意欄'), signatureJ: s('あり', 0.95, 'p.2 署名欄') } },
          { target: 'A-02', recKey: 'jyuyo:A-02', fields: { consentJ: d('2025-05-30', 0.95, 'p.4 同意欄'), signatureJ: s('あり', 0.96, 'p.4 署名欄') } },
          { target: 'A-03', recKey: 'jyuyo:A-03', fields: { consentJ: d('2026-09-25', 0.97, 'p.6 同意欄'), signatureJ: s('あり', 0.96, 'p.6 署名欄') } }
        ] },
      { id: 'A-plan', office: 'A', kind: 'plan', name: '個別支援計画書_2026年度.pdf', fmt: 'PDF', size: '9ページ', method: 'ocr',
        entries: [
          { target: 'A-01', recKey: 'plan:A-01', fields: {
            created: d('2026-06-20', 0.97, 'p.1 右上'), explained: d('2026-06-24', 0.95, 'p.3 説明欄'), consent: d('2026-06-24', 0.96, 'p.3 同意欄'),
            delivered: d('2026-06-26', 0.94, 'p.3 交付欄'), receipt: d('2026-06-26', 0.92, 'p.3 交付控えの受領印'),
            start: d('2026-07-01', 0.98, 'p.1 計画期間'), end: d('2026-12-31', 0.98, 'p.1 計画期間'), signature: s('あり', 0.95, 'p.3 署名欄') } },
          { target: 'A-02', recKey: 'plan:A-02', fields: {
            created: d('2026-07-25', 0.96, 'p.4 右上'), explained: d('2026-07-28', 0.94, 'p.6 説明欄'), consent: d('2026-08-05', 0.95, 'p.6 同意欄'),
            delivered: d('2026-08-05', 0.93, 'p.6 交付欄'), receipt: d('2026-08-05', 0.91, 'p.6 交付控えの受領印'),
            start: d('2026-08-01', 0.98, 'p.4 計画期間'), end: d('2027-01-31', 0.98, 'p.4 計画期間'), signature: s('あり', 0.96, 'p.6 署名欄') } },
          { target: 'A-03', recKey: 'plan:A-03', fields: {
            created: d('2026-09-20', 0.97, 'p.7 右上'), explained: d('2026-09-25', 0.95, 'p.9 説明欄'), consent: d('2026-09-25', 0.96, 'p.9 同意欄'),
            delivered: d(null, 0.99, 'p.9 交付欄'), receipt: d('2026-09-28', 0.91, 'p.9 交付控えの受領印'),
            start: d('2026-10-01', 0.98, 'p.7 計画期間'), end: d('2027-03-31', 0.98, 'p.7 計画期間'), signature: s('あり', 0.95, 'p.9 署名欄') } }
        ] },
      { id: 'A-mon', office: 'A', kind: 'monitoring', name: 'モニタリング記録_スキャン.jpg', fmt: '画像', size: '画像4枚', method: 'ocr',
        entries: [
          { target: 'A-01', recKey: 'mon:A-01', fields: { m1: d('2025-12-20', 0.93, '画像1 実施日欄'), m2: d('2026-06-15', 0.92, '画像2 実施日欄') } },
          { target: 'A-02', recKey: 'mon:A-02', fields: { m1: d('2025-11-25', 0.91, '画像3 実施日欄'), m2: d('2026-05-20', 0.93, '画像4 実施日欄') } },
          { target: 'A-03', recKey: 'mon:A-03', fields: {}, note: '利用開始から間もないため、モニタリング記録はまだありません' }
        ] },
      { id: 'A-rec', office: 'A', kind: 'records', name: 'サービス提供記録_2026-10.xlsx', fmt: 'Excel', size: '1シート・56行', method: 'table',
        entries: [
          { target: 'A-01', recKey: 'rec:A-01', fields: { recordDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30], 'シート「10月」A-01 の行') } },
          { target: 'A-02', recKey: 'rec:A-02', fields: { recordDays: t([1, 2, 5, 6, 7, 9, 13, 14, 15, 16, 19, 20, 21, 22, 26, 27, 28, 29, 30], 'シート「10月」A-02 の行') } },
          { target: 'A-03', recKey: 'rec:A-03', fields: { recordDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 19, 20, 21, 22], 'シート「10月」A-03 の行') } }
        ] },
      { id: 'A-bill', office: 'A', kind: 'billing', name: '利用実績_請求_2026-10.csv', fmt: 'CSV', size: '56行', method: 'table',
        entries: [
          { target: 'A-01', recKey: 'bill:A-01', fields: { billedDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30], 'A-01 の行') } },
          { target: 'A-02', recKey: 'bill:A-02', fields: { billedDays: t([1, 2, 5, 6, 7, 9, 13, 14, 15, 16, 19, 20, 21, 22, 26, 27, 28, 29, 30], 'A-02 の行') } },
          { target: 'A-03', recKey: 'bill:A-03', fields: { billedDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 23], 'A-03 の行') } }
        ] },
      { id: 'A-work', office: 'A', kind: 'work', name: '勤務実績表_2026-10.csv', fmt: 'CSV', size: '155行', method: 'table',
        entries: [
          { target: 'A-s1', recKey: 'work:A-s1', fields: { workDays: t(20, 'A職員1 の行'), hours: t(160, 'A職員1 の行（日ごとの合計）') } },
          { target: 'A-s2', recKey: 'work:A-s2', fields: { workDays: t(20, 'A職員2 の行'), hours: t(160, 'A職員2 の行（日ごとの合計）') } },
          { target: 'A-s3', recKey: 'work:A-s3', fields: { workDays: t(19, 'A職員3 の行'), hours: t(152, 'A職員3 の行（日ごとの合計）') } },
          { target: 'A-s4', recKey: 'work:A-s4', fields: { workDays: t(16, 'A職員4 の行'), hours: t(96, 'A職員4 の行（日ごとの合計）') } },
          { target: 'A-s5', recKey: 'work:A-s5', fields: { workDays: t(8, 'A職員5 の行'), hours: t(40, 'A職員5 の行（日ごとの合計）') } }
        ] },
      { id: 'A-roster', office: 'A', kind: 'roster', name: '職員名簿_資格.docx', fmt: 'Word', size: '2ページ', method: 'text',
        entries: [
          { target: 'A-s1', recKey: 'staff:A-s1', fields: { role: s('サービス管理責任者', 1, '表 1行目'), employment: s('常勤', 1, '表 1行目'), qual: s('サービス管理責任者研修 修了（2021年度）', 1, '表 1行目') } },
          { target: 'A-s2', recKey: 'staff:A-s2', fields: { role: s('職業指導員', 1, '表 2行目'), employment: s('常勤', 1, '表 2行目'), qual: s(null, 1, '表 2行目') } },
          { target: 'A-s3', recKey: 'staff:A-s3', fields: { role: s('生活支援員', 1, '表 3行目'), employment: s('常勤', 1, '表 3行目'), qual: s(null, 1, '表 3行目') } },
          { target: 'A-s4', recKey: 'staff:A-s4', fields: { role: s('生活支援員', 1, '表 4行目'), employment: s('非常勤', 1, '表 4行目'), qual: s(null, 1, '表 4行目') } },
          { target: 'A-s5', recKey: 'staff:A-s5', fields: { role: s('職業指導員', 1, '表 5行目'), employment: s('非常勤', 1, '表 5行目'), qual: s(null, 1, '表 5行目') } }
        ] },

      /* ---------- デモ事業所B（生活介護） ---------- */
      { id: 'B-contract', office: 'B', kind: 'contract', name: '契約書_アセスメント記録.pdf', fmt: 'PDF', size: '10ページ', method: 'ocr',
        entries: [
          { target: 'B-01', recKey: 'contract:B-01', fields: { contract: s('あり', 0.99, 'p.1'), contractStart: d('2023-04-01', 0.96, 'p.1 契約期間'), assessment: s('あり', 0.98, 'p.3'), assessmentDate: d('2026-03-12', 0.94, 'p.3 実施日') } },
          { target: 'B-02', recKey: 'contract:B-02', fields: { contract: s('あり', 0.99, 'p.5'), contractStart: d('2024-10-01', 0.97, 'p.5 契約期間'), assessment: s('あり', 0.97, 'p.7'), assessmentDate: d('2026-03-10', 0.95, 'p.7 実施日') } },
          { target: 'B-03', recKey: 'contract:B-03', fields: { contract: s('あり', 0.99, 'p.9'), contractStart: d('2026-07-01', 0.97, 'p.9 契約期間'), assessment: s('なし', 1, 'B-03 分の該当ページなし', '（該当ページなし）'), assessmentDate: d(null, 1, 'B-03 分の該当ページなし') } }
        ] },
      { id: 'B-jyuyo', office: 'B', kind: 'jyuyo', name: '重要事項説明書_同意書.pdf', fmt: 'PDF', size: '6ページ', method: 'ocr',
        entries: [
          { target: 'B-01', recKey: 'jyuyo:B-01', fields: { consentJ: d('2023-03-28', 0.95, 'p.2 同意欄'), signatureJ: s('あり', 0.96, 'p.2 署名欄') } },
          { target: 'B-02', recKey: 'jyuyo:B-02', fields: { consentJ: d('2024-09-27', 0.96, 'p.4 同意欄'), signatureJ: s('あり', 0.95, 'p.4 署名欄') } },
          { target: 'B-03', recKey: 'jyuyo:B-03', fields: { consentJ: d('2026-07-03', 0.95, 'p.6 同意欄'), signatureJ: s('あり', 0.96, 'p.6 署名欄') } }
        ] },
      { id: 'B-plan', office: 'B', kind: 'plan', name: '個別支援計画書_2026年度.pdf', fmt: 'PDF', size: '9ページ', method: 'ocr',
        entries: [
          { target: 'B-01', recKey: 'plan:B-01', fields: {
            created: d('2026-03-20', 0.96, 'p.1 右上'), explained: d('2026-03-26', 0.95, 'p.3 説明欄'), consent: d('2026-03-26', 0.95, 'p.3 同意欄'),
            delivered: d('2026-03-27', 0.94, 'p.3 交付欄'), receipt: d('2026-03-27', 0.92, 'p.3 交付控えの受領印'),
            start: d('2026-04-01', 0.98, 'p.1 計画期間'), end: d('2026-12-31', 0.98, 'p.1 計画期間'), signature: s('あり', 0.96, 'p.3 署名欄') } },
          { target: 'B-02', recKey: 'plan:B-02', fields: {
            created: d('2026-03-18', 0.96, 'p.4 右上'), explained: d('2026-03-23', 0.94, 'p.6 説明欄'), consent: d('2026-03-23', 0.95, 'p.6 同意欄'),
            delivered: d('2026-03-25', 0.95, 'p.6 交付欄'), receipt: d('2026-03-25', 0.93, 'p.6 交付控えの受領印'),
            start: d('2026-04-01', 0.98, 'p.4 計画期間'), end: d('2026-09-30', 0.98, 'p.4 計画期間'), signature: s('あり', 0.95, 'p.6 署名欄') } },
          { target: 'B-03', recKey: 'plan:B-03', fields: {
            created: d('2026-06-20', 0.97, 'p.7 右上'), explained: d('2026-06-26', 0.95, 'p.9 説明欄'), consent: d('2026-06-26', 0.96, 'p.9 同意欄'),
            delivered: d('2026-06-29', 0.94, 'p.9 交付欄'), receipt: d('2026-06-29', 0.92, 'p.9 交付控えの受領印'),
            start: d('2026-07-01', 0.98, 'p.7 計画期間'), end: d('2026-12-31', 0.98, 'p.7 計画期間'), signature: s('あり', 0.96, 'p.9 署名欄') } }
        ] },
      { id: 'B-mon', office: 'B', kind: 'monitoring', name: 'モニタリング記録_スキャン.jpg', fmt: '画像', size: '画像4枚', method: 'ocr',
        entries: [
          { target: 'B-01', recKey: 'mon:B-01', fields: { m1: d('2025-09-12', 0.92, '画像1 実施日欄'), m2: d('2026-03-10', 0.93, '画像2 実施日欄') } },
          { target: 'B-02', recKey: 'mon:B-02', fields: { m1: d('2026-03-20', 0.94, '画像3 実施日欄'), m2: d('2026-09-18', 0.92, '画像4 実施日欄') } },
          { target: 'B-03', recKey: 'mon:B-03', fields: {}, note: '利用開始から間もないため、モニタリング記録はまだありません' }
        ] },
      { id: 'B-rec', office: 'B', kind: 'records', name: 'サービス提供記録_2026-10.xlsx', fmt: 'Excel', size: '1シート・50行', method: 'table',
        entries: [
          { target: 'B-01', recKey: 'rec:B-01', fields: { recordDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 26, 27, 28, 29, 30], 'シート「10月」B-01 の行') } },
          { target: 'B-02', recKey: 'rec:B-02', fields: { recordDays: t([1, 2, 6, 8, 9, 13, 15, 16, 20, 22, 23, 27], 'シート「10月」B-02 の行') } },
          { target: 'B-03', recKey: 'rec:B-03', fields: { recordDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27], 'シート「10月」B-03 の行') } }
        ] },
      { id: 'B-bill', office: 'B', kind: 'billing', name: '利用実績_請求_2026-10.csv', fmt: 'CSV', size: '50行', method: 'table',
        entries: [
          { target: 'B-01', recKey: 'bill:B-01', fields: { billedDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 26, 27, 28, 29, 30], 'B-01 の行') } },
          { target: 'B-02', recKey: 'bill:B-02', fields: { billedDays: t([1, 2, 6, 8, 9, 13, 15, 16, 20, 22, 23, 27], 'B-02 の行') } },
          { target: 'B-03', recKey: 'bill:B-03', fields: { billedDays: t([1, 2, 5, 6, 7, 8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27], 'B-03 の行') } }
        ] },
      { id: 'B-work', office: 'B', kind: 'work', name: '勤務実績表_2026-10.csv', fmt: 'CSV', size: '155行', method: 'table',
        entries: [
          { target: 'B-s1', recKey: 'work:B-s1', fields: { workDays: t(20, 'B職員1 の行'), hours: t(160, 'B職員1 の行（日ごとの合計）') } },
          { target: 'B-s2', recKey: 'work:B-s2', fields: { workDays: t(20, 'B職員2 の行'), hours: t(160, 'B職員2 の行（日ごとの合計）') } },
          { target: 'B-s3', recKey: 'work:B-s3', fields: { workDays: t(20, 'B職員3 の行'), hours: t(160, 'B職員3 の行（日ごとの合計）') } },
          { target: 'B-s4', recKey: 'work:B-s4', fields: { workDays: t(20, 'B職員4 の行'), hours: t(120, 'B職員4 の行（日ごとの合計）') } },
          { target: 'B-s5', recKey: 'work:B-s5', fields: { workDays: t(12, 'B職員5 の行'), hours: t(60, 'B職員5 の行（日ごとの合計）') } }
        ] },
      { id: 'B-roster', office: 'B', kind: 'roster', name: '職員名簿_資格.docx', fmt: 'Word', size: '2ページ', method: 'text',
        entries: [
          { target: 'B-s1', recKey: 'staff:B-s1', fields: { role: s('サービス管理責任者', 1, '表 1行目'), employment: s('常勤', 1, '表 1行目'), qual: s('サービス管理責任者研修 修了（2019年度）', 1, '表 1行目') } },
          { target: 'B-s2', recKey: 'staff:B-s2', fields: { role: s('生活支援員', 1, '表 2行目'), employment: s('常勤', 1, '表 2行目'), qual: s(null, 1, '表 2行目') } },
          { target: 'B-s3', recKey: 'staff:B-s3', fields: { role: s('生活支援員', 1, '表 3行目'), employment: s('常勤', 1, '表 3行目'), qual: s(null, 1, '表 3行目') } },
          { target: 'B-s4', recKey: 'staff:B-s4', fields: { role: s('生活支援員', 1, '表 4行目'), employment: s('非常勤', 1, '表 4行目'), qual: s(null, 1, '表 4行目') } },
          { target: 'B-s5', recKey: 'staff:B-s5', fields: { role: s('看護職員', 1, '表 5行目'), employment: s('非常勤', 1, '表 5行目'), qual: s('看護師（免許の写しあり）', 1, '表 5行目') } }
        ] },

      /* ---------- デモ事業所C（共同生活援助） ---------- */
      { id: 'C-contract', office: 'C', kind: 'contract', name: '契約書_アセスメント記録.pdf', fmt: 'PDF', size: '12ページ', method: 'ocr',
        entries: [
          { target: 'C-01', recKey: 'contract:C-01', fields: { contract: s('あり', 0.99, 'p.1'), contractStart: d('2025-04-01', 0.97, 'p.1 契約期間'), assessment: s('あり', 0.98, 'p.3'), assessmentDate: d('2026-04-15', 0.95, 'p.3 実施日') } },
          { target: 'C-02', recKey: 'contract:C-02', fields: { contract: s('あり', 0.99, 'p.5'), contractStart: d('2026-08-15', 0.96, 'p.5 契約期間'), assessment: s('あり', 0.97, 'p.7'), assessmentDate: d('2026-08-03', 0.94, 'p.7 実施日') } },
          { target: 'C-03', recKey: 'contract:C-03', fields: { contract: s('あり', 0.99, 'p.9'), contractStart: d('2022-10-01', 0.97, 'p.9 契約期間'), assessment: s('あり', 0.98, 'p.11'), assessmentDate: d('2026-06-10', 0.95, 'p.11 実施日') } }
        ] },
      { id: 'C-jyuyo', office: 'C', kind: 'jyuyo', name: '重要事項説明書_同意書.pdf', fmt: 'PDF', size: '6ページ', method: 'ocr',
        entries: [
          { target: 'C-01', recKey: 'jyuyo:C-01', fields: { consentJ: d('2025-03-25', 0.96, 'p.2 同意欄'), signatureJ: s('あり', 0.95, 'p.2 署名欄') } },
          { target: 'C-02', recKey: 'jyuyo:C-02', fields: { consentJ: d('2026-08-10', 0.95, 'p.4 同意欄'), signatureJ: s('あり', 0.96, 'p.4 署名欄') } },
          { target: 'C-03', recKey: 'jyuyo:C-03', fields: { consentJ: d('2022-09-26', 0.94, 'p.6 同意欄'), signatureJ: s('あり', 0.95, 'p.6 署名欄') } }
        ] },
      { id: 'C-plan', office: 'C', kind: 'plan', name: '個別支援計画書_2026年度.pdf', fmt: 'PDF', size: '9ページ', method: 'ocr',
        entries: [
          { target: 'C-01', recKey: 'plan:C-01', fields: {
            created: d('2026-04-20', 0.96, 'p.1 右上'), explained: d('2026-04-24', 0.95, 'p.3 説明欄'), consent: d('2026-04-24', 0.94, 'p.3 同意欄'),
            delivered: d('2026-04-24', 0.94, 'p.3 交付欄'), receipt: d('2026-04-24', 0.92, 'p.3 交付控えの受領印'),
            start: d('2026-05-01', 0.98, 'p.1 計画期間'), end: d('2027-04-30', 0.98, 'p.1 計画期間'), signature: s('なし', 0.95, 'p.3 署名欄', '（空欄）') } },
          { target: 'C-02', recKey: 'plan:C-02', fields: {
            created: d('2026-08-05', 0.96, 'p.4 右上'), explained: d('2026-08-10', 0.94, 'p.6 説明欄'), consent: d('2026-08-12', 0.62, 'p.6 同意欄（手書き・1文字かすれ）', '令和8年8月1▢日'),
            delivered: d('2026-08-12', 0.97, 'p.6 交付欄'), receipt: d('2026-08-12', 0.93, 'p.6 交付控えの受領印'),
            start: d('2026-08-15', 0.98, 'p.4 計画期間'), end: d('2027-02-14', 0.98, 'p.4 計画期間'), signature: s('あり', 0.95, 'p.6 署名欄') } },
          { target: 'C-03', recKey: 'plan:C-03', fields: {
            created: d('2026-06-18', 0.97, 'p.7 右上'), explained: d('2026-06-22', 0.95, 'p.9 説明欄'), consent: d('2026-06-22', 0.96, 'p.9 同意欄'),
            delivered: d('2026-06-23', 0.95, 'p.9 交付欄'), receipt: d('2026-06-23', 0.92, 'p.9 交付控えの受領印'),
            start: d('2026-07-01', 0.98, 'p.7 計画期間'), end: d('2026-12-31', 0.98, 'p.7 計画期間'), signature: s('あり', 0.96, 'p.9 署名欄') } }
        ] },
      { id: 'C-mon', office: 'C', kind: 'monitoring', name: 'モニタリング記録_スキャン.jpg', fmt: '画像', size: '画像4枚', method: 'ocr',
        entries: [
          { target: 'C-01', recKey: 'mon:C-01', fields: { m1: d('2026-02-27', 0.92, '画像1 実施日欄'), m2: d('2026-08-25', 0.93, '画像2 実施日欄') } },
          { target: 'C-02', recKey: 'mon:C-02', fields: {}, note: '利用開始から間もないため、モニタリング記録はまだありません' },
          { target: 'C-03', recKey: 'mon:C-03', fields: { m1: d('2025-12-15', 0.92, '画像3 実施日欄'), m2: d('2026-06-12', 0.94, '画像4 実施日欄') } }
        ] },
      { id: 'C-rec', office: 'C', kind: 'records', name: 'サービス提供記録_2026-10.xlsx', fmt: 'Excel', size: '1シート・89行', method: 'table',
        entries: [
          { target: 'C-01', recKey: 'rec:C-01', fields: { recordDays: t(days(1, 31, [10, 11]), 'シート「10月」C-01 の行') } },
          { target: 'C-02', recKey: 'rec:C-02', fields: { recordDays: t(days(1, 31), 'シート「10月」C-02 の行') } },
          { target: 'C-03', recKey: 'rec:C-03', fields: { recordDays: t(days(1, 31, [24, 25]), 'シート「10月」C-03 の行') } }
        ] },
      { id: 'C-bill', office: 'C', kind: 'billing', name: '利用実績_請求_2026-10.csv', fmt: 'CSV', size: '89行', method: 'table',
        entries: [
          { target: 'C-01', recKey: 'bill:C-01', fields: { billedDays: t(days(1, 31, [10, 11]), 'C-01 の行') } },
          { target: 'C-02', recKey: 'bill:C-02', fields: { billedDays: t(days(1, 31), 'C-02 の行') } },
          { target: 'C-03', recKey: 'bill:C-03', fields: { billedDays: t(days(1, 31, [24, 25]), 'C-03 の行') } }
        ] },
      { id: 'C-work', office: 'C', kind: 'work', name: '勤務実績表_2026-10.csv', fmt: 'CSV', size: '124行', method: 'table',
        entries: [
          { target: 'C-s1', recKey: 'work:C-s1', fields: { workDays: t(20, 'C職員1 の行'), hours: t(160, 'C職員1 の行（日ごとの合計）') } },
          { target: 'C-s2', recKey: 'work:C-s2', fields: { workDays: t(20, 'C職員2 の行'), hours: t(160, 'C職員2 の行（日ごとの合計）') } },
          { target: 'C-s3', recKey: 'work:C-s3', fields: { workDays: t(14, 'C職員3 の行'), hours: t(100, 'C職員3 の行（日ごとの合計）') } },
          { target: 'C-s4', recKey: 'work:C-s4', fields: { workDays: t(8, 'C職員4 の行'), hours: t(64, 'C職員4 の行（日ごとの合計）') } }
        ] },
      { id: 'C-roster', office: 'C', kind: 'roster', name: '職員名簿_資格.docx', fmt: 'Word', size: '2ページ', method: 'text',
        entries: [
          { target: 'C-s1', recKey: 'staff:C-s1', fields: { role: s('サービス管理責任者', 1, '表 1行目'), employment: s('常勤', 1, '表 1行目'), qual: s(null, 1, '表 1行目（研修・資格の欄が空欄）') } },
          { target: 'C-s2', recKey: 'staff:C-s2', fields: { role: s('世話人', 1, '表 2行目'), employment: s('常勤', 1, '表 2行目'), qual: s(null, 1, '表 2行目') } },
          { target: 'C-s3', recKey: 'staff:C-s3', fields: { role: s('世話人', 1, '表 3行目'), employment: s('非常勤', 1, '表 3行目'), qual: s(null, 1, '表 3行目') } },
          { target: 'C-s4', recKey: 'staff:C-s4', fields: { role: s('世話人', 1, '表 4行目'), employment: s('非常勤', 1, '表 4行目'), qual: s(null, 1, '表 4行目') } }
        ] },
      { id: 'C-cert', office: 'C', kind: 'cert', name: '研修修了証_C職員1.jpg', fmt: '画像', size: '画像1枚', method: 'ocr',
        entries: [
          { target: 'C-s1', recKey: 'cert:C-s1', fields: { certName: s('C職員1', 0.93, '氏名欄'), course: s('サービス管理責任者研修', 0.9, '研修名の欄'), year: s('2020年度', 0.88, '修了年月日の欄', '令和2年度') } }
        ] }
    ],

    /*
     * ルール表（デモ用のサンプル基準）。実在の法令の条文ではありません。
     * versions: 改定履歴。判定は「監査基準日に有効な版（適用開始日が基準日以前で最も新しい版）」で行う。
     */
    rules: [
      { id: 'R-01', item: '書類の有無', scope: 'user',
        cond: '利用者ごとに、契約書・アセスメント記録・個別支援計画書がそろっている',
        judge: 'そろっている → 適合／欠けている → 不適合',
        ref: 'REF-01 の1（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-02', item: '個別支援計画：説明・同意・交付の順序と署名', scope: 'user',
        cond: '作成日 ≤ 説明日 ≤ 同意日 ≤ 交付日 ≤ 計画開始日。利用者の署名がある',
        judge: '満たす → 適合／順序が逆・署名なし → 不適合／日付が空欄・読み取りが未確認 → 判定不能・要確認',
        ref: 'REF-01 の2（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-03', item: 'モニタリングの間隔', scope: 'user',
        cond: '前回のモニタリング（まだなければ計画開始日）から {months}か月以内に次を実施する',
        judge: '期限内 → 適合／期限まで{adviceDays}日以内 → 助言／{months}か月を超えた → 要改善',
        ref: 'REF-01 の3（デモ用の要約サンプル）',
        editable: [ { key: 'months', label: '間隔（か月）', min: 1, max: 12, step: 1 }, { key: 'adviceDays', label: '助言を出す日数（期限の何日前から）', min: 0, max: 90, step: 1 } ],
        versions: [
          { no: 1, effectiveFrom: '2025-04-01', params: { months: 6, adviceDays: 14 }, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2025/03/24' },
          { no: 2, effectiveFrom: '2026-04-01', params: { months: 6, adviceDays: 30 }, note: '期限前の助言を14日前から30日前に変更（デモ）', by: '監査担当（デモ）', at: '2026/03/25' }
        ] },
      { id: 'R-04', item: '記録の整合：提供記録と請求', scope: 'user',
        cond: '請求のある日すべてに、サービス提供記録がある',
        judge: 'すべてある → 適合／記録のない日がある → 不適合',
        ref: 'REF-03 の1（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-05', item: '記録の整合：計画期間外の提供', scope: 'user',
        cond: '請求のある日が、すべて個別支援計画の期間内にある',
        judge: '期間内 → 適合／計画が切れたまま提供を続けている → 要改善',
        ref: 'REF-01 の2（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-06', item: '重要事項の説明と同意', scope: 'user',
        cond: '重要事項説明書の同意書があり、同意日が利用開始日以前',
        judge: '満たす → 適合／同意日が利用開始より後 → 要改善／同意書がない → 不適合／日付が空欄 → 判定不能・要確認',
        ref: 'REF-01 の4（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-07', item: '人員配置（常勤換算）', scope: 'office',
        cond: '常勤換算 ＝ 対象職種の勤務時間の合計 ÷ 常勤の所定時間（月{fullTimeHours}時間）。必要数以上であること',
        judge: '必要数以上 → 適合／余裕が{margin}未満 → 助言／必要数未満 → 不適合／勤務時間・職種が不明 → 判定不能・要確認',
        ref: 'REF-02 の1（デモ用の要約サンプル）',
        editable: [
          { key: 'required.shuro_b', label: '必要数：就労継続支援B型（職業指導員＋生活支援員）', min: 0, max: 20, step: 0.1 },
          { key: 'required.seikatsu', label: '必要数：生活介護（生活支援員＋看護職員）', min: 0, max: 20, step: 0.1 },
          { key: 'required.gh', label: '必要数：共同生活援助（世話人）', min: 0, max: 20, step: 0.1 },
          { key: 'fullTimeHours', label: '常勤の所定時間（月・時間）', min: 1, max: 200, step: 1 },
          { key: 'margin', label: '助言を出す余裕（常勤換算）', min: 0, max: 2, step: 0.05 }
        ],
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {
          fullTimeHours: 160, margin: 0.2,
          required: { shuro_b: 2.5, seikatsu: 3.0, gh: 1.8 },
          roles: { shuro_b: ['職業指導員', '生活支援員'], seikatsu: ['生活支援員', '看護職員'], gh: ['世話人'] }
        }, note: '初版（デモ用のサンプル値）', by: '監査担当（デモ）', at: '2026/03/25' } ] },
      { id: 'R-08', item: 'サービス管理責任者の配置', scope: 'office',
        cond: '常勤のサービス管理責任者がいて、研修の修了が職員名簿で確認できる',
        judge: '確認できる → 適合／常勤でない → 要改善／いない → 不適合／修了の記載がない → 判定不能・要確認',
        ref: 'REF-02 の2（デモ用の要約サンプル）',
        versions: [ { no: 1, effectiveFrom: '2026-04-01', params: {}, note: '初版（デモ用のサンプル基準）', by: '監査担当（デモ）', at: '2026/03/25' } ] }
    ],

    /* 参照資料（デモ用の要約サンプル）。実在の法令・通知の文面ではありません。 */
    refs: [
      { id: 'REF-01', title: '運営の手続きの要約（デモ用サンプル）',
        versions: [
          { no: 1, effectiveFrom: '2025-04-01', note: '初版', by: '監査担当（デモ）', at: '2025/03/24',
            body: [
              '1. 利用者ごとに、契約書・アセスメントの記録・個別支援計画書をそろえて保管する。',
              '2. 個別支援計画は、作成 → 利用者への説明 → 同意（署名）→ 交付 の順に進め、計画の開始日より前に終える。計画の期間が切れる前に作り直す。',
              '3. 計画の実施状況の確認（モニタリング）は、決めた間隔で行い、記録する。',
              '4. 利用の開始より前に、重要事項を説明し、同意を得る。'
            ] },
          { no: 2, effectiveFrom: '2026-04-01', note: '3. に「期限の前に予定を立てる」を追記（デモ）', by: '監査担当（デモ）', at: '2026/03/25',
            body: [
              '1. 利用者ごとに、契約書・アセスメントの記録・個別支援計画書をそろえて保管する。',
              '2. 個別支援計画は、作成 → 利用者への説明 → 同意（署名）→ 交付 の順に進め、計画の開始日より前に終える。計画の期間が切れる前に作り直す。',
              '3. 計画の実施状況の確認（モニタリング）は、決めた間隔で行い、記録する。期限の前に実施の予定を立てる。',
              '4. 利用の開始より前に、重要事項を説明し、同意を得る。'
            ] }
        ] },
      { id: 'REF-02', title: '人員配置の確かめ方の要約（デモ用サンプル）',
        versions: [
          { no: 1, effectiveFrom: '2026-04-01', note: '初版', by: '監査担当（デモ）', at: '2026/03/25',
            body: [
              '1. 常勤換算は、対象職種の職員の勤務時間の合計を、常勤の所定の勤務時間で割って求める（このデモでは小数第3位以下を切り捨て）。',
              '2. サービス管理責任者は常勤で置き、研修の修了を書類で確かめる。'
            ] }
        ] },
      { id: 'REF-03', title: '記録の扱いの要約（デモ用サンプル）',
        versions: [
          { no: 1, effectiveFrom: '2026-04-01', note: '初版', by: '監査担当（デモ）', at: '2026/03/25',
            body: [
              '1. サービスを提供した日ごとに記録を作り、請求の内容と合っていることを確かめる。',
              '2. 記録の日付はさかのぼって書き換えない。誤りは、直した日と直した人が分かる形で追記する。'
            ] }
        ] }
    ]
  };

  data.util = { wareki: wareki };
  return data;
});
