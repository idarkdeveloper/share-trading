// A Node preload (node -r): today is 3 March 2031 and the clock runs on from there. The harnesses of the new laptop dashboard must pass with it,
// because every time a page shows is made from the clock the page is given, never the real date (a label that read the real clock broke CI once).
const RealDate = Date, start = RealDate.now(), base = RealDate.UTC(2031, 2, 3, 5, 0, 30);
const now = () => base + (RealDate.now() - start);
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(now()); else super(...a); }
  static now() { return now(); }
}
global.Date = FakeDate;
