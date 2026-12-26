// Tests for site/js2/betanyc-count.js, BetaNYC's shared GoatCounter counter. Copied from the canonical
// tests in BetaNYC/betanyc-ai-workspace (team/engineering/goatcounter/betanyc-count.test.js),
// with only this header and the require path changed. Run: node --test v2/tests-js/
const test = require('node:test');
const assert = require('node:assert');
const c = require(require('node:path').join(__dirname, '..', 'site', 'js2', 'betanyc-count.js'));

test('path drops the query and the hash', () => {
  assert.equal(c.cleanPath('https://www.beta.nyc/boardstat/address.html?address=123+Main+St&geo=cd#x'), 'www.beta.nyc/boardstat/address.html');
  assert.equal(c.cleanPath('https://betanyc.github.io/bikestat/#/?y=2025&zoom=13'), 'betanyc.github.io/bikestat/');
  assert.equal(c.cleanPath('not a url'), '');
});

test('referrer: other sites keep only their origin', () => {
  assert.equal(c.cleanReferrer('https://www.google.com/search?q=123+Main+St', 'slam.beta.nyc'), 'https://www.google.com/');
});

test('referrer: same site keeps host + path, no query', () => {
  assert.equal(c.cleanReferrer('https://slam.beta.nyc/map?addr=1+Centre+St', 'slam.beta.nyc'), 'slam.beta.nyc/map');
});

test('referrer: empty or odd schemes send nothing', () => {
  assert.equal(c.cleanReferrer('', 'x'), '');
  assert.equal(c.cleanReferrer('android-app://com.google.android.gm/', 'x'), '');
});

test('count URL encodes values and skips empty ones', () => {
  const u = c.countUrl({ p: 'law.beta.nyc/charter/§ 259', t: 'A & B', r: '', s: 390, b: 0, rnd: 'abcde' });
  assert.equal(u, 'https://betanyc.goatcounter.com/count?p=law.beta.nyc%2Fcharter%2F%C2%A7%20259&t=A%20%26%20B&s=390&b=0&rnd=abcde');
});

test('live hosts only', () => {
  for (const h of ['www.beta.nyc', 'beta.nyc', 'slam.beta.nyc', 'law.beta.nyc', 'boardstat.beta.nyc', 'betanyc.github.io']) assert.ok(c.LIVE.test(h), h);
  for (const h of ['localhost', '127.0.0.1', 'notbeta.nyc', 'beta.nyc.evil.com', 'someone.github.io']) assert.ok(!c.LIVE.test(h), h);
});
