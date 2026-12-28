/**
 * Gerador local de miniaturas (thumbnails) em memória antes da criptografia.
 *
 * - Imagens: redimensionadas em `<canvas>` mantendo proporção.
 * - Vídeos: extração de frame inicial em `<video>` + `<canvas>`, revogando a URL
 *   temporária imediatamente após a captura para não deixar resíduos em memória.
 */

import type { ThumbnailQuality } from '../types/vault';

export interface GeneratedThumbnailResult {
  thumbBytes?: Uint8Array;
  width?: number;
  height?: number;
  duration?: number;
}

const QUALITY_MAP: Record<ThumbnailQuality, number> = {
  low: 0.52,
  medium: 0.72,
  high: 0.88,
};

function canvasToBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array | undefined> {
  return new Promise((resolve) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          resolve(undefined);
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/webp',
      quality
    );
  });
}

function fitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxDimension, height: maxDimension };
  }
  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export async function generateThumbnailForFile(
  file: File,
  options: {
    enabled: boolean;
    quality: ThumbnailQuality;
    maxDimension: number;
  }
): Promise<GeneratedThumbnailResult> {
  if (!options.enabled || typeof document === 'undefined') {
    return {};
  }

  const mime = file.type.toLowerCase();
  const qualityNum = QUALITY_MAP[options.quality] ?? 0.72;

  if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
    return generateImageThumbnail(file, options.maxDimension, qualityNum);
  }

  if (mime.startsWith('video/')) {
    return generateVideoThumbnail(file, options.maxDimension, qualityNum);
  }

  return {};
}

async function generateImageThumbnail(
  file: File,
  maxDimension: number,
  quality: number
): Promise<GeneratedThumbnailResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem para thumbnail.'));
      el.src = objectUrl;
    });

    const { width, height } = fitDimensions(img.naturalWidth, img.naturalHeight, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { width: img.naturalWidth, height: img.naturalHeight };

    ctx.drawImage(img, 0, 0, width, height);
    const thumbBytes = await canvasToBytes(canvas, quality);

    return {
      thumbBytes,
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
  } catch {
    return {};
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function generateVideoThumbnail(
  file: File,
  maxDimension: number,
  quality: number
): Promise<GeneratedThumbnailResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timeout ao ler metadados do vídeo.')), 8000);
      video.onloadeddata = () => {
        clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Falha ao decodificar vídeo para thumbnail.'));
      };
    });

    const duration = Number.isFinite(video.duration) ? video.duration : undefined;
    const targetTime = duration ? Math.min(1.0, Math.max(0.1, duration * 0.15)) : 0;

    if (targetTime > 0 && video.readyState >= 2) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 2500);
        video.onseeked = () => {
          clearTimeout(timeout);
          resolve();
        };
        try {
          video.currentTime = targetTime;
        } catch {
          clearTimeout(timeout);
          resolve();
        }
      });
    }

    const { width, height } = fitDimensions(video.videoWidth, video.videoHeight, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { width: video.videoWidth, height: video.videoHeight, duration };
    }

    ctx.drawImage(video, 0, 0, width, height);
    const thumbBytes = await canvasToBytes(canvas, quality);
    return {
      thumbBytes,
      width: video.videoWidth,
      height: video.videoHeight,
      duration,
    };
  } catch {
    return {};
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
