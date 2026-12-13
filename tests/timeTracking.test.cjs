const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../app/lib/timeTracking.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const context = { exports: {}, Intl, Date };
vm.runInNewContext(compiled, context);
const { amsterdamDate, periodRange, shiftPeriod, durationText } = context.exports;

test('week starts on Monday, including Sunday and weeks crossing a year', () => {
  assert.equal(periodRange('2027-01-03', 'week').from, '2026-12-28');
  assert.equal(periodRange('2027-01-03', 'week').to, '2027-01-04');
  assert.equal(periodRange('2026-12-14', 'week').from, '2026-12-14');
});

test('month, quarter, leap year and year boundaries', () => {
  assert.equal(periodRange('2028-02-29', 'month').to, '2028-03-01');
  assert.equal(periodRange('2026-12-13', 'quarter').from, '2026-10-01');
  assert.equal(periodRange('2026-12-13', 'quarter').to, '2027-01-01');
  assert.equal(periodRange('2028-06-01', 'year').last, '2028-12-31');
  assert.equal(periodRange('2026-12-31', 'day').to, '2027-01-01');
});

test('navigation handles months of different length and quarters across years', () => {
  assert.equal(shiftPeriod('2026-03-31', 'month', -1), '2026-02-01');
  assert.equal(shiftPeriod('2026-12-13', 'quarter', 1), '2027-01-01');
  assert.equal(shiftPeriod('2026-01-01', 'year', -1), '2025-01-01');
});

test('today is an Amsterdam date independently of device timezone and DST', () => {
  assert.equal(amsterdamDate(new Date('2026-12-12T23:30:00Z')), '2026-12-13');
  assert.equal(amsterdamDate(new Date('2026-07-12T22:30:00Z')), '2026-07-13');
});

test('duration retains seconds and does not wrap at 24 hours', () => {
  assert.equal(durationText(90061.9), '25:01:01');
  assert.equal(durationText(1), '00:00:01');
  assert.equal(durationText(-5), '00:00:00');
});
