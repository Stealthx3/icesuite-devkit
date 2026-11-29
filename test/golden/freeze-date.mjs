// Preload (node --import) that freezes the clock, so generated pages carry the same "Updated" stamp.
const T = Date.parse(process.env.FREEZE_DATE || '2026-12-01T17:30:00Z');
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [T])); }
  static now() { return T; }
};
