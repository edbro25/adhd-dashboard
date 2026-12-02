import { isValidImageDataUrl } from "@shared/persona";

/**
 * Center-crops an image file to a square and shrinks it to `size`, returning a small data URL the server accepts.
 * `opaque` paints a background first (home screen icons can't have see-through corners: iPhone fills them black).
 */
export async function squareImage(file: File, { size, max, opaque = false }: { size: number; max: number; opaque?: boolean }): Promise<string> {
  if (file.size > 25 * 1024 * 1024) throw new Error("That image is too large. Pick one under 25 MB.");
  let img: ImageBitmap | HTMLImageElement;
  try {
    img = await createImageBitmap(file);
  } catch {
    const src = URL.createObjectURL(file);
    try {
      img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Couldn't read that image. Try a PNG or JPEG."));
        el.src = src;
      });
    } finally {
      setTimeout(() => URL.revokeObjectURL(src), 0);
    }
  }
  const side = Math.min(img.width, img.height);
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  if (opaque) {
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, 0, size, size);
  }
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  // Icons: JPEG (opaque, universally supported for home screen icons). Avatars: WebP is smallest; browsers that can't
  // encode it hand back PNG, so fall back to JPEG if that's too big.
  const tries = opaque
    ? ([["image/jpeg", 0.9], ["image/jpeg", 0.8], ["image/jpeg", 0.7]] as const)
    : ([["image/webp", 0.86], ["image/png", undefined], ["image/jpeg", 0.86], ["image/jpeg", 0.7]] as const);
  for (const [type, q] of tries) {
    const url = canvas.toDataURL(type, q);
    if (url.startsWith(`data:${type}`) && isValidImageDataUrl(url, max)) return url;
  }
  throw new Error("Couldn't make that image small enough. Try a different one.");
}
