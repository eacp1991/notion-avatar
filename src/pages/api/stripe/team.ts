import type { NextApiRequest, NextApiResponse } from 'next';
import Stripe from 'stripe';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { teamPrice } from '@/lib/team';
import { settleTeam } from '@/lib/team-payment';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-05-28.basil' as Stripe.LatestApiVersion,
});
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const config = { api: { bodyParser: { sizeLimit: '4kb' } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (
    !req.headers['content-type']?.startsWith('application/json') ||
    req.headers['sec-fetch-site'] === 'cross-site'
  )
    return res.status(415).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const db = createServiceClient();
    const { action, id, members, locale } = req.body || {};
    const fields = 'id,members,paid_at,created_at';
    if (action === 'list') {
      const { data, error } = await db
        .from('team_orders')
        .select(fields)
        .eq('user_id', user.id)
        .gt('paid_at', new Date(Date.now() - 30 * 86400000).toISOString())
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return res.json({ orders: data });
    }
    if (
      !['checkout', 'status'].includes(action) ||
      typeof id !== 'string' ||
      !uuid.test(id)
    )
      return res.status(400).end();
    const { data: order, error } = await db
      .from('team_orders')
      .select(`${fields},session_id`)
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (order) {
      if (action === 'checkout' && order.members !== members)
        return res.status(409).end();
      let paid = order.paid_at;
      if (!paid) {
        const session = await stripe.checkout.sessions.retrieve(
          order.session_id,
        );
        if (
          session.metadata?.user_id !== user.id ||
          session.metadata?.team_id !== id
        )
          throw new Error('Invalid order');
        if (session.payment_status === 'paid')
          paid = await settleTeam(db, session);
        else
          return res.json({
            pending: true,
            url: session.status === 'open' ? session.url : null,
          });
      }
      if (Date.parse(paid) < Date.now() - 30 * 86400000)
        return res.status(410).end();
      const images = await db
        .from('team_images')
        .select('slot')
        .eq('order_id', id)
        .not('image', 'is', null);
      if (images.error) throw images.error;
      return res.json({
        order: {
          id,
          members: order.members,
          paid_at: paid,
          created_at: order.created_at,
        },
        ready: images.data.map((i) => i.slot),
      });
    }
    if (action !== 'checkout') return res.status(404).end();
    const plan = teamPrice(members);
    if (
      !plan ||
      typeof locale !== 'string' ||
      !['en', 'zh', 'zh-TW', 'ko', 'ja', 'es', 'fr', 'de', 'ru', 'pt'].includes(
        locale,
      )
    )
      return res.status(400).end();
    if (
      !process.env.GEMINI_API_KEY ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.TEAM_CHECKOUT_DISABLED === 'true'
    )
      return res.status(503).end();
    if (
      process.env.VERCEL_ENV === 'preview' &&
      !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')
    )
      return res.status(403).end();
    const recent = await db
      .from('team_orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('paid_at', null)
      .gt('created_at', new Date(Date.now() - 3600000).toISOString());
    if (recent.error) throw recent.error;
    if ((recent.count || 0) >= 20) return res.status(429).end();
    const page = new URL(
      `${locale === 'en' ? '' : `/${locale}`}/team`,
      process.env.NEXT_PUBLIC_URL || 'https://notion-avatar.app',
    ).href;
    const amount = Math.round(plan.price * 100);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: amount,
              product_data: {
                name: `Notion Avatar · ${members} team portraits + group image`,
                description:
                  'One batch, one image per person. Download within 30 days.',
              },
            },
          },
        ],
        metadata: {
          user_id: user.id,
          team_id: id,
          price_type: 'team',
          members: String(members),
        },
        success_url: `${page}?order=${id}`,
        cancel_url: `${page}?cancel=${id}`,
      },
      { idempotencyKey: `team-${user.id}-${id}` },
    );
    if (!session.url) throw new Error('No checkout URL');
    const saved = await db
      .from('team_orders')
      .upsert(
        { id, user_id: user.id, members, amount, session_id: session.id },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    if (saved.error) throw saved.error;
    const verified = await db
      .from('team_orders')
      .select('id')
      .eq('user_id', user.id)
      .eq('session_id', session.id)
      .eq('id', id)
      .single();
    if (!verified.data || verified.error) throw new Error('Order unavailable');
    return res.json({ url: session.url });
  } catch {
    return res.status(503).end();
  }
}
