import type { NextApiRequest, NextApiResponse } from 'next';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { teamMember, teamPortrait } from '@/lib/team-portrait';

export const config = {
  api: { bodyParser: { sizeLimit: '1mb' } },
  maxDuration: 60,
};

async function normalize(input: unknown) {
  if (typeof input !== 'string' || !input.startsWith('data:image/jpeg;base64,'))
    return null;
  try {
    const photo = sharp(Buffer.from(input.slice(23), 'base64'), {
      limitInputPixels: 2048 * 2048,
    });
    if ((await photo.metadata()).format !== 'jpeg') return null;
    const buf = await photo
      .rotate()
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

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
  const { id, slot, photo } = req.body || {};
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(id) ||
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 15
  )
    return res.status(400).end();
  try {
    const {
      data: { user },
    } = await createClient(req, res).auth.getUser();
    if (!user) return res.status(401).end();
    const db = createServiceClient();
    const { data: order, error } = await db
      .from('team_orders')
      .select('members')
      .eq('id', id)
      .eq('user_id', user.id)
      .gt('paid_at', new Date(Date.now() - 30 * 86400000).toISOString())
      .maybeSingle();
    if (error) throw error;
    if (!order || slot > order.members) return res.status(403).end();
    const fetchSaved = async () => {
      const result = await db
        .from('team_images')
        .select('image,fallback')
        .eq('order_id', id)
        .eq('slot', slot)
        .maybeSingle();
      if (result.error) throw result.error;
      return result.data;
    };
    const saved = await fetchSaved();
    if (saved?.image) return res.json(saved);
    const group = slot === order.members;
    const input = group ? null : await normalize(photo);
    if (!group && !input) return res.status(400).end();
    const lease = randomUUID();
    const claim = await db.rpc('claim_team_image', {
      p_order: id,
      p_owner: user.id,
      p_slot: slot,
      p_lease: lease,
    });
    if (claim.error) throw claim.error;
    if (claim.data === 'ready') return res.json(await fetchSaved());
    if (claim.data === 'limit') return res.status(429).end();
    if (claim.data !== 'claimed') return res.status(409).end();
    const update = (result?: { image: string; fallback: boolean }) =>
      db
        .from('team_images')
        .update({ lease: null, ...result })
        .eq('order_id', id)
        .eq('slot', slot)
        .eq('lease', lease);
    try {
      let result;
      if (input) result = await teamMember(input);
      else {
        const refs = await db
          .from('team_images')
          .select('slot,image')
          .eq('order_id', id)
          .lt('slot', slot)
          .order('slot');
        if (refs.error || refs.data.length !== slot)
          throw new Error('Missing portraits');
        result = await teamPortrait(refs.data.map((row) => row.image));
      }
      const write = await update(result).select('slot').single();
      if (write.error || !write.data) throw new Error('Unable to save');
      return res.json(result);
    } catch (e) {
      await update();
      throw e;
    }
  } catch {
    return res.status(503).end();
  }
}
