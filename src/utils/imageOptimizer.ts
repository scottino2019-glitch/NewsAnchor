export async function optimizeUploadedImage(
  file: File,
  maxWidth: number,
  maxHeight: number,
  quality = 0.88
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode uploaded image'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('Empty image dimensions');
    }

    const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D context unavailable');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, dstW, dstH);

    // Preserve transparency for PNG/WebP if reasonable size, otherwise encode compact JPEG
    const isPngOrWebp = file.type === 'image/png' || file.type === 'image/webp';
    const outType = isPngOrWebp ? 'image/webp' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(outType, quality);
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      return dataUrl;
    }
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve((event.target?.result as string) || '');
      reader.onerror = () => reject(new Error('File read failed'));
      reader.readAsDataURL(file);
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
