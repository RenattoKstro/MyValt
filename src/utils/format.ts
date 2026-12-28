import type { MediaCategory } from '../types/vault';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function classifyMimeType(mimeType: string, fileName: string): MediaCategory {
  const mime = mimeType.toLowerCase();
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';

  if (
    mime.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg', 'bmp'].includes(ext)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('video/') ||
    ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'].includes(ext)
  ) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext)) {
    return 'audio';
  }
  if (
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    [
      'pdf',
      'txt',
      'md',
      'markdown',
      'json',
      'csv',
      'xml',
      'yaml',
      'yml',
      'log',
      'ts',
      'tsx',
      'js',
      'jsx',
      'py',
      'html',
      'css',
      'sql',
      'env',
      'doc',
      'docx',
      'xls',
      'xlsx',
    ].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function isTextPreviewable(mimeType: string, fileName: string): boolean {
  const mime = mimeType.toLowerCase();
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  ) {
    return true;
  }
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return [
    'txt',
    'md',
    'markdown',
    'json',
    'csv',
    'xml',
    'yaml',
    'yml',
    'log',
    'ts',
    'tsx',
    'js',
    'jsx',
    'py',
    'html',
    'css',
    'sql',
    'sh',
    'ini',
    'toml',
  ].includes(ext);
}

export function maskFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot > 0 && dot < name.length - 1) {
    return `••••••••${name.slice(dot)}`;
  }
  return '••••••••••';
}
