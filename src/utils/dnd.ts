import type { VaultFolder } from '../types/vault';

export const DND_FOLDER_MIME = 'application/x-myvault-folder';
export const DND_ITEMS_MIME = 'application/x-myvault-items';

/**
 * Identifica se um evento de Drag & Drop é interno (movimentação de pastas ou itens do cofre)
 * para não acionar o overlay de upload de arquivos externos do sistema operacional.
 */
export function isInternalVaultDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  return types.includes(DND_FOLDER_MIME) || types.includes(DND_ITEMS_MIME);
}

export function hasExternalFilesDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  if (isInternalVaultDrag(dt)) return false;
  return Array.from(dt.types ?? []).includes('Files');
}

export function setDraggedFolder(dt: DataTransfer, folderId: string): void {
  dt.setData(DND_FOLDER_MIME, folderId);
  dt.setData('text/plain', `myvault-folder:${folderId}`);
  dt.effectAllowed = 'move';
}

export function getDraggedFolderId(dt: DataTransfer | null): string | null {
  if (!dt) return null;
  const direct = dt.getData(DND_FOLDER_MIME);
  if (direct) return direct;
  const fallback = dt.getData('text/plain');
  if (fallback.startsWith('myvault-folder:')) {
    return fallback.slice('myvault-folder:'.length);
  }
  return null;
}

export function setDraggedItems(dt: DataTransfer, itemIds: string[]): void {
  const unique = Array.from(new Set(itemIds));
  const serialized = JSON.stringify(unique);
  dt.setData(DND_ITEMS_MIME, serialized);
  dt.setData('text/plain', `myvault-items:${serialized}`);
  dt.effectAllowed = 'move';
}

export function getDraggedItemIds(dt: DataTransfer | null): string[] {
  if (!dt) return [];
  const raw = dt.getData(DND_ITEMS_MIME);
  const text = raw || (dt.getData('text/plain').startsWith('myvault-items:')
    ? dt.getData('text/plain').slice('myvault-items:'.length)
    : '');
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Valida se uma pasta pode ser movida para `targetParentId` (impede auto-aninhamento e ciclos).
 */
export function canMoveFolderTo(
  folders: VaultFolder[],
  folderId: string,
  targetParentId: string | null
): boolean {
  if (folderId === targetParentId) return false;
  const source = folders.find((f) => f.id === folderId);
  if (!source) return false;
  if (source.parentId === targetParentId) return false;

  let cursor = targetParentId;
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    if (cursor === folderId) return false;
    const parent = folders.find((f) => f.id === cursor);
    cursor = parent?.parentId ?? null;
  }
  return true;
}
