import sharp from 'sharp';
import { GoogleGenAI } from '@google/genai';
import { generateAvatar } from './gemini';

const asPng = (buffer: Buffer) =>
  `data:image/png;base64,${buffer.toString('base64')}`;

export async function teamMember(photo: string) {
  const image = await generateAvatar('photo2avatar', photo, true, {
    style: 'classic',
    expression: 'smile',
    framing: 'shoulders',
    note: 'A friendly studio teammate. Simple black ink, clean rounded strokes, white paper. Keep both shoulders and upper chest. A natural relaxed closed-mouth smile.',
  });
  return { image, fallback: false };
}

async function roster(images: Buffer[]) {
  const columns =
    images.length <= 5
      ? images.length
      : Math.ceil(images.length / Math.ceil(images.length / 5));
  const rows = Math.ceil(images.length / columns);
  const size = 384;
  const layers = await Promise.all(
    images.map(async (image, i) => {
      const row = Math.floor(i / columns);
      const length = Math.min(columns, images.length - row * columns);
      return {
        input: await sharp(image).resize(size, size).png().toBuffer(),
        left: ((i % columns) + (columns - length) / 2) * size,
        top: row * size,
      };
    }),
  );
  return sharp({
    create: {
      width: columns * size,
      height: rows * size,
      channels: 3,
      background: '#fff',
    },
  })
    .composite(layers)
    .png()
    .toBuffer();
}

// Only use the finished portraits belonging to this order as references.
export async function teamPortrait(avatars: string[]) {
  const n = avatars.length;
  const images = avatars.map((src) => Buffer.from(src.split(',')[1], 'base64'));
  const references = n > 5 ? [await roster(images)] : images;
  const arrangement =
    n > 5
      ? 'Follow the rows in the reference sheet, left to right, top to bottom. Stagger the rows so faces remain visible.'
      : 'Follow the references in order from left to right, standing shoulder to shoulder in one row.';
  const text = `Draw a single cohesive wide team portrait of exactly ${n} distinct people. ${arrangement} Show each person once. A warm candid studio group photo turned into a minimalist Notion-style black ink illustration. Everyone turns slightly inward with gentle natural closed smiles. Let adjacent shoulders overlap a little. Heads about the same size, a little white air above and beside them. Show each full head, hair or hood, neck and shoulders, torsos flowing to a shared mid-chest crop. Keep each face, hairstyle, accessories, headwear, glasses and facial hair true to the corresponding reference. No swapping traits. Confident slightly irregular rounded pen strokes, simple lively eyes and brows, small expressive mouths and large solid black shapes with fine white gaps. Pure white paper, pure black ink. No gray, text, props, scenery, frame, borders, boxes, circles, dividers, shading, gradients or watermark. One connected illustration, no separate panels.`;
  try {
    const client = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY!,
      httpOptions: { timeout: 45000 },
    });
    const out = await client.models.generateContent({
      model:
        process.env.AVATAR_LEGACY_ONLY === 'true'
          ? 'gemini-2.5-flash-image'
          : 'gemini-3.1-flash-image',
      contents: [
        {
          role: 'user',
          parts: [
            { text },
            ...references.map((b) => ({
              inlineData: { mimeType: 'image/png', data: b.toString('base64') },
            })),
          ],
        },
      ],
      config: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9' },
      },
    });
    const data = out.candidates?.[0]?.content?.parts?.find(
      (p) => !p.thought && p.inlineData?.mimeType?.startsWith('image/'),
    )?.inlineData?.data;
    if (!data) throw new Error('No group portrait');
    const png = await sharp(Buffer.from(data, 'base64'), {
      limitInputPixels: 4096 * 4096,
    })
      .flatten({ background: '#fff' })
      .resize(1600, 1200, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('b-w')
      .png()
      .toBuffer();
    return { image: asPng(png), fallback: false };
  } catch {
    // Even during a model outage, deliver every member together in a single PNG.
    return {
      image: asPng(n > 5 ? references[0] : await roster(images)),
      fallback: true,
    };
  }
}
