const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');

function load(file, imports = {}, env = {}) {
  const module = { exports: {} };
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    process: {
      env: {
        SUPABASE_SERVICE_ROLE_KEY: 'test-only',
        TEAM_WAITLIST_ENABLED: 'true',
        ...env,
      },
    },
    require(name) {
      return imports[name];
    },
  });
  return module.exports;
}

test('waitlist saves only validated, normalized interest, without emailing or charging', async () => {
  const calls = [];
  let result = { data: true };
  const handler = load('src/pages/api/team-waitlist.ts', {
    crypto: require('node:crypto'),
    '@/lib/team': load('src/lib/team.ts'),
    '@/lib/supabase/server': {
      createServiceClient: () => ({
        rpc(name, args) {
          calls.push([name, args]);
          return result;
        },
      }),
    },
  }).default;
  const payload = {
    email: ' Alex@EXAMPLE.ORG ',
    seats: 5,
    locale: 'zh-TW',
    source: 'result',
  };
  async function post(body, extra = {}) {
    const response = {
      setHeader() {},
      status(n) {
        this.code = n;
        return this;
      },
      end() {},
    };
    await handler(
      {
        method: 'POST',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'content-type': 'application/json' },
        body: { ...payload, ...body },
        ...extra,
      },
      response,
    );
    return response.code;
  }
  assert.equal(await post({}, { method: 'GET' }), 405);
  for (const bad of [
    { email: 'invalid' },
    { seats: 6 },
    { seats: '5' },
    { source: 'fake' },
    { website: 'spam' },
    { locale: 'xx' },
  ])
    assert.equal(await post(bad), 400);
  assert.equal(
    await post(
      {},
      {
        headers: {
          'content-type': 'application/json',
          'sec-fetch-site': 'cross-site',
        },
      },
    ),
    400,
  );
  assert.equal(calls.length, 0);
  assert.equal(await post({}), 204);
  const [name, args] = calls[0];
  assert.equal(name, 'join_team_waitlist');
  assert.match(args.p_bucket, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    { ...args },
    {
      p_email: 'alex@example.org',
      p_seats: 5,
      p_locale: 'zh-TW',
      p_source: 'result',
      p_bucket: args.p_bucket,
    },
  );
  result = { data: false };
  assert.equal(await post({ seats: 15 }), 429);
  result = { error: { message: 'DB unavailable' } };
  assert.equal(await post({}), 503);
});

test('database limits attempts, keeps first attribution and denies direct access', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema cron;create table cron.jobs(cmd text);
      create function cron.schedule(text,text,text) returns void language sql as 'insert into cron.jobs values ($3)';`);
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261221090000_team_waitlist.sql',
        'utf8',
      ),
    );
    const join = (seats) =>
      db.query(
        "select join_team_waitlist('demo@example.org',$1::smallint,'en','pricing','test') as ok",
        [seats],
      );
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(join(5), /permission denied/);
      await assert.rejects(
        db.query('select * from team_waitlist'),
        /permission denied/,
      );
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    for (let i = 0; i < 13; i++)
      assert.equal((await join(i === 0 ? 5 : 15)).rows[0].ok, i < 12);
    assert.deepEqual((await db.query('select seats from team_waitlist')).rows, [
      { seats: 5 },
    ]);
    await db.exec(
      "reset role;update team_waitlist set created_at=now()-interval '91 days';update team_waitlist_limits set created_at=now()-interval '2 hours'",
    );
    await db.exec((await db.query('select cmd from cron.jobs')).rows[0].cmd);
    for (const table of ['team_waitlist', 'team_waitlist_limits'])
      assert.equal((await db.query('select * from ' + table)).rows.length, 0);
  } finally {
    await db.close();
  }
});
test('each site language has both the entry and complete team copy and is discoverable', () => {
  const { i18n } = require('../next-i18next.config.js');
  const sitemap = fs.readFileSync('public/sitemap.xml', 'utf8');
  const keys = Object.keys(require('../public/locales/en/team.json'));
  for (const lang of i18n.locales) {
    const base = '../public/locales/' + lang;
    assert.ok(require(base + '/common.json').teamEarlyAccess);
    const translations = require(base + '/team.json');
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

test('preview and disabled waitlist return before reading a submission', async () => {
  for (const env of [
    { VERCEL_ENV: 'preview' },
    { TEAM_WAITLIST_ENABLED: undefined },
  ]) {
    const handler = load('src/pages/api/team-waitlist.ts', {}, env).default;
    const res = {
      setHeader() {},
      status(code) {
        this.code = code;
        return this;
      },
      end() {},
    };
    await handler(
      {
        method: 'POST',
        get body() {
          throw Error('should not read');
        },
      },
      res,
    );
    assert.equal(res.code, 404);
  }
});
