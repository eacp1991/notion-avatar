import { createHmac } from 'crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { createServiceClient } from '@/lib/supabase/server';
import { teamPlans, teamSource } from '@/lib/team';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'no-store');
  if (
    process.env.VERCEL_ENV === 'preview' ||
    process.env.TEAM_WAITLIST_ENABLED !== 'true'
  ) {
    return res.status(404).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  if (
    req.headers['content-type']?.split(';')[0] !== 'application/json' ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    return res.status(400).end();
  }
  const { email, seats, locale, source, website } = req.body || {};
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (
    website ||
    address.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ||
    !teamPlans.some((p) => p.seats === seats) ||
    !['en', 'zh', 'zh-TW', 'ko', 'ja', 'es', 'fr', 'de', 'ru', 'pt'].includes(
      locale,
    ) ||
    source !== teamSource(source)
  ) {
    return res.status(400).end();
  }
  try {
    // Use the platform's trusted address, never persist a raw IP.
    const ip =
      req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress;
    const bucket = createHmac(
      'sha256',
      process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    )
      .update(`team-waitlist/${Math.floor(Date.now() / 600000)}/${ip}`)
      .digest('hex');
    const { data, error } = await createServiceClient().rpc(
      'join_team_waitlist',
      {
        p_email: address,
        p_seats: seats,
        p_locale: locale,
        p_source: source,
        p_bucket: bucket,
      },
    );
    if (error || typeof data !== 'boolean') return res.status(503).end();
    return res.status(data ? 204 : 429).end();
  } catch {
    return res.status(503).end();
  }
}
