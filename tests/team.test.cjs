const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('each site language has both the entry and complete team copy and is discoverable', () => {
  const { i18n } = require('../next-i18next.config.js');
  const sitemap = fs.readFileSync('public/sitemap.xml', 'utf8');
  const keys = Object.keys(require('../public/locales/en/team.json'));
  for (const lang of i18n.locales) {
    const base = '../public/locales/' + lang;
    const translations = require(base + '/team.json');
    assert.ok(translations.entry);
    assert.ok(translations.perPerson.includes('{{price}}'));
    assert.deepEqual(Object.keys(translations), keys);
    assert.ok(translations.people.includes('{{size}}'));
    const prefix = lang === 'en' ? '' : '/' + lang;
    assert.ok(
      sitemap.includes(
        '<loc>https://notion-avatar.app' + prefix + '/team</loc>',
      ),
    );
  }
});

test('team pricing stays informational without signup or checkout', () => {
  const page = fs.readFileSync('src/pages/team.tsx', 'utf8');
  assert.doesNotMatch(page, /<form|type="email"|waitlist|stripe|fetch\(/i);
  assert.match(page, /team_plan_select/);
  assert.equal(fs.existsSync('src/pages/api/team-waitlist.ts'), false);
});
