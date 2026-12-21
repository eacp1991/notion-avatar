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
    assert.ok(translations.pay.includes('{{price}}'));
    assert.deepEqual(Object.keys(translations), keys);
    assert.ok(translations.progress.includes('{{total}}'));
    const prefix = lang === 'en' ? '' : '/' + lang;
    assert.ok(
      sitemap.includes(
        '<loc>https://notion-avatar.app' + prefix + '/team</loc>',
      ),
    );
  }
});

const { PGlite } = require('@electric-sql/pglite');
const { teamPrice, load } = require('./team-helper.cjs');

test('tiers use actual people and there is no registration list', () => {
  assert.deepEqual(
    [1, 2, 5, 6, 15, 16, 2.1, '2'].map((n) => teamPrice(n)?.price),
    [undefined, 9.99, 9.99, 19.99, 19.99, undefined, undefined, undefined],
  );
  const page = fs.readFileSync('src/components/TeamStudio.tsx', 'utf8');
  assert.doesNotMatch(page, /type="email"|waitlist/);
  assert.equal(fs.existsSync('src/pages/api/team-waitlist.ts'), false);
});

test('team database checks access, payment, expiry, slot limits, recovery and concurrency', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth; create table auth.users(id uuid primary key);create role anon;create role authenticated;create role service_role bypassrls;
 create schema cron;create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;`);
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261221160000_team_orders.sql',
        'utf8',
      ),
    );
    const owner = crypto.randomUUID(),
      other = crypto.randomUUID(),
      id = crypto.randomUUID();
    const scalar = async (sql) =>
      Object.values((await db.query(sql)).rows[0])[0];
    const claim = (slot, user = owner) =>
      scalar(
        `select claim_team_image('${id}','${user}',${slot},gen_random_uuid())`,
      );
    await db.exec(
      `insert into auth.users values ('${owner}');insert into team_orders(id,user_id,members,amount,session_id) values('${id}','${owner}',2,999,'cs');`,
    );
    assert.equal(
      await scalar(
        "select has_table_privilege('authenticated','team_images','SELECT')",
      ),
      false,
    );
    assert.equal(
      await scalar(
        "select has_function_privilege('anon','claim_team_image(uuid,uuid,int,uuid)','EXECUTE')",
      ),
      false,
    );
    await db.exec('set role service_role;');
    assert.equal(await claim(0), 'invalid');
    await db.exec("update team_orders set payment_intent='pi';");
    const paid = await scalar('select paid_at from team_orders');
    await db.exec("update team_orders set paid_at=now()+interval '1 day';");
    assert.deepEqual(await scalar('select paid_at from team_orders'), paid);
    assert.equal(await claim(0, other), 'invalid');
    assert.equal(await claim(2), 'incomplete');
    assert.equal(await claim(3), 'invalid');
    assert.equal(await claim(0), 'claimed');
    assert.equal(await claim(0), 'busy');
    await db.exec(
      "update team_images set started_at=now()-interval '4 minutes';",
    );
    assert.equal(await claim(0), 'claimed');
    assert.equal(await claim(1), 'claimed');
    await db.exec(
      "update team_images set image='data:image/png;base64,aGVsbG8h',lease=null;",
    );
    assert.equal(await claim(0), 'ready');
    assert.equal(await claim(2), 'claimed');
    await db.exec('update team_images set attempts=5,lease=null where slot=2;');
    assert.equal(await claim(2), 'limit');
    await db.exec(
      `reset role; alter table team_orders disable trigger team_payment; update team_orders set paid_at=now()-interval '31 days';`,
    );
    assert.equal(await claim(0), 'invalid');
  } finally {
    await db.close();
  }
});

test('group generation uses a mocked model request with ordered generated references, or returns a fallback grid', async () => {
  const sharp = require('sharp');
  const png = await sharp({
    create: { width: 40, height: 40, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const src = 'data:image/png;base64,' + png.toString('base64');
  let args,
    fail = false;
  class GoogleGenAI {
    models = {
      generateContent: async (input) => {
        args = input;
        if (fail) throw Error('offline');
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: png.toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        };
      },
    };
  }
  const { teamPortrait } = load('lib/team-portrait', {
    './gemini': {},
    sharp: { default: sharp },
    '@google/genai': { GoogleGenAI },
  });
  assert.equal((await teamPortrait([src, src, src])).fallback, false);
  assert.equal(args.contents[0].parts.length, 4);
  fail = true;
  const grid = await teamPortrait(Array(15).fill(src));
  assert.equal(grid.fallback, true);
  assert.equal(args.contents[0].parts.length, 2);
  const meta = await sharp(
    Buffer.from(grid.image.split(',')[1], 'base64'),
  ).metadata();
  assert.equal(meta.width, 1920);
  assert.equal(meta.height, 1152);
});

test('checkout and paid generation are owner-only, resumable and idempotent', async () => {
  const sharp = require('sharp');
  const team = require('./team-helper.cjs');
  const id = crypto.randomUUID(),
    owner = crypto.randomUUID();
  let user = { id: owner },
    calls = 0,
    session,
    generated = 0;
  const records = { team_orders: [], team_images: [] };
  const db = {
    from(table) {
      const rows = records[table],
        filters = [];
      let patch;
      function matches() {
        return rows.filter((r) => filters.every((fn) => fn(r)));
      }
      function data() {
        const result = matches();
        if (patch) result.forEach((row) => Object.assign(row, patch));
        return result;
      }
      return {
        select() {
          return this;
        },
        eq(k, v) {
          filters.push((row) => row[k] === v);
          return this;
        },
        gt(k, v) {
          filters.push((row) => row[k] > v);
          return this;
        },
        lt(k, v) {
          filters.push((row) => row[k] < v);
          return this;
        },
        is(k, v) {
          filters.push((row) => row[k] === v);
          return this;
        },
        not(k, op, v) {
          filters.push((row) => row[k] !== v);
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        maybeSingle() {
          return { data: data()[0] };
        },
        single() {
          return { data: data()[0] };
        },
        upsert(row) {
          rows.push({ ...row, created_at: new Date().toISOString() });
          return {};
        },
        update(row) {
          patch = row;
          return this;
        },
        then(resolve) {
          const items = data();
          resolve({ data: items, count: items.length });
        },
      };
    },
    rpc(name, p) {
      assert.equal(name, 'claim_team_image');
      records.team_images.push({
        order_id: p.p_order,
        slot: p.p_slot,
        lease: p.p_lease,
      });
      return { data: 'claimed' };
    },
  };
  const sessions = {
    create(opts) {
      calls++;
      session = {
        ...opts,
        id: 'cs',
        payment_status: 'unpaid',
        status: 'open',
        url: 'https://checkout.stripe.com/fixture',
      };
      return session;
    },
    retrieve() {
      return session;
    },
  };
  const imports = {
    stripe: {
      default: class {
        checkout = { sessions };
      },
    },
    sharp: { default: sharp },
    '@/lib/team': team,
    '@/lib/team-payment': team,
    '@/lib/team-portrait': {
      teamMember(photo) {
        assert.match(photo, /^data:image\/jpeg;base64,/);
        return { image: 'avatar' + ++generated, fallback: false };
      },
      teamPortrait(images) {
        assert.deepEqual(images, ['avatar1', 'avatar2']);
        return { image: 'group', fallback: false };
      },
    },
    '@/lib/supabase/server': {
      createClient: () => ({ auth: { getUser: () => ({ data: { user } }) } }),
      createServiceClient: () => db,
    },
  };
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
  process.env.GEMINI_API_KEY = 'fixture';
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  const api = (name) => {
    const handler = load('pages/api/' + name + '/team', imports).default;
    return (body) =>
      handler(
        {
          body,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        },
        {
          setHeader() {},
          status(n) {
            return { end: () => n };
          },
          json: (v) => v,
        },
      );
  };
  const pay = api('stripe'),
    ai = api('ai');
  const buy = { action: 'checkout', id, locale: 'zh', members: 2, amount: 1 };
  const res = await pay(buy);
  assert.equal(res.url, session.url);
  assert.equal(session.line_items[0].price_data.unit_amount, 999);
  assert.match(session.success_url, new RegExp('/zh/team[?]order=' + id + '$'));
  assert.equal((await pay(buy)).url, res.url);
  assert.equal(calls, 1);
  assert.equal(await ai({ id, slot: 0 }), 403);
  Object.assign(session, {
    payment_status: 'paid',
    payment_intent: 'pi',
    currency: 'usd',
    amount_total: 999,
  });
  assert.equal((await pay({ id, action: 'status' })).order.members, 2);
  assert.equal(await ai({ id, slot: 0, photo: 'bad' }), 400);
  const jpg = await sharp({
    create: { width: 100, height: 100, channels: 3, background: 'white' },
  })
    .jpeg()
    .toBuffer();
  const photo = 'data:image/jpeg;base64,' + jpg.toString('base64');
  assert.equal((await ai({ id, slot: 0, photo })).image, 'avatar1');
  assert.equal((await ai({ id, slot: 0 })).image, 'avatar1');
  assert.equal((await ai({ id, slot: 1, photo })).image, 'avatar2');
  assert.equal((await ai({ id, slot: 2 })).image, 'group');
  assert.equal(generated, 2);
  assert.equal(JSON.stringify(records).includes('image/jpeg'), false);
  assert.deepEqual((await pay({ id, action: 'status' })).ready, [0, 1, 2]);
  user = { id: crypto.randomUUID() };
  assert.equal(await ai({ id, slot: 0 }), 403);
  assert.equal(await pay({ id, action: 'status' }), 404);
  user = null;
  assert.equal(await ai({ id, slot: 1 }), 401);
  assert.equal(await pay(buy), 401);
});
