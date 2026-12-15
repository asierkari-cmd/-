import { LIMITS } from '../types';

export interface CompressedImageResult {
  dataUrl: string;
  sizeKB: number;
}

const VALID_THUMB_REGEX = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;

export function isValidThumbnailDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  return value.length <= LIMITS.THUMBNAIL_MAX && VALID_THUMB_REGEX.test(value);
}

export function isValidLogoDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  return value.length <= LIMITS.LOGO_MAX && VALID_THUMB_REGEX.test(value);
}

export function estimateDataUrlKB(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64Length = dataUrl.length - commaIdx - 1;
  const bytes = Math.round((base64Length * 3) / 4);
  return Math.max(1, Math.round(bytes / 1024));
}

export async function compressWorkOrderImage(file: File): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة الأصلي كبير جداً (الحد الأقصى 15 ميجابايت).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة المختارة.'));
      el.src = objectUrl;
    });

    const attempts: { maxDim: number; quality: number }[] = [
      { maxDim: 480, quality: 0.74 },
      { maxDim: 400, quality: 0.65 },
      { maxDim: 320, quality: 0.55 },
      { maxDim: 240, quality: 0.48 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('المتصفح لا يدعم معالجة الصور.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      if (dataUrl.length <= LIMITS.THUMBNAIL_MAX && VALID_THUMB_REGEX.test(dataUrl)) {
        return {
          dataUrl,
          sizeKB: estimateDataUrlKB(dataUrl),
        };
      }
    }

    throw new Error('تعذر ضغط الصورة إلى حجم مناسب، يرجى اختيار صورة أخرى.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressLogoImage(file: File): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح للشعار.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('حجم ملف الشعار كبير جداً (الحد الأقصى 10 ميجابايت).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة صورة الشعار المختارة.'));
      el.src = objectUrl;
    });

    const attempts: { maxDim: number; mime: 'image/png' | 'image/webp' | 'image/jpeg'; quality?: number }[] = [
      { maxDim: 240, mime: 'image/png' },
      { maxDim: 240, mime: 'image/webp', quality: 0.85 },
      { maxDim: 180, mime: 'image/png' },
      { maxDim: 180, mime: 'image/webp', quality: 0.72 },
      { maxDim: 200, mime: 'image/jpeg', quality: 0.78 },
      { maxDim: 144, mime: 'image/jpeg', quality: 0.65 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('المتصفح لا يدعم معالجة الصور.');
      }

      if (attempt.mime === 'image/jpeg') {
        ctx.fillStyle = '#1C1C1F';
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl =
        attempt.mime === 'image/png'
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL(attempt.mime, attempt.quality);

      if (dataUrl.length <= LIMITS.LOGO_MAX && VALID_THUMB_REGEX.test(dataUrl)) {
        return {
          dataUrl,
          sizeKB: estimateDataUrlKB(dataUrl),
        };
      }
    }

    throw new Error('تعذر ضغط صورة الشعار إلى حجم مناسب، يرجى اختيار صورة أصغر.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
