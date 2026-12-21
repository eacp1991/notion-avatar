// Prepare small, metadata-free photos in this tab before leaving for Checkout.
export async function preparePhoto(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 15 * 1024 * 1024
  )
    throw new Error('Invalid file');
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    const sizes = [1024, 800, 640, 512, 384];
    for (let i = 0; i < sizes.length; i += 1) {
      const edge = sizes[i];
      const scale = Math.min(1, edge / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL('image/jpeg', 0.84);
      if (photo.length <= 150000) return photo;
    }
    throw new Error('Image too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function pngName(index: number, total: number) {
  return index === total - 1
    ? 'team.png'
    : `avatar-${String(index + 1).padStart(2, '0')}.png`;
}
export async function downloadTeam(images: string[]) {
  const { zipSync } = await import('fflate');
  const files: Record<string, Uint8Array> = {};
  images.forEach((image, i) => {
    files[pngName(i, images.length)] = Uint8Array.from(
      atob(image.split(',')[1]),
      (s) => s.charCodeAt(0),
    );
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }),
  );
  a.download = 'notion-team.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
