/**
 * Cache LRU estritamente em memória RAM para previews e thumbnails descriptografados.
 *
 * Garantias de segurança:
 * - Nenhum dado descriptografado é gravado em disco/CacheStorage/IndexedDB.
 * - Todas as `blob:` URLs criadas são revogadas (`URL.revokeObjectURL`) na evicção,
 *   ao rebloquear uma pasta protegida ou ao bloquear o cofre inteiro.
 */

export interface CachedMediaEntry {
  cacheKey: string;
  itemId: string;
  folderId: string | null;
  kind: 'thumb' | 'blob';
  objectUrl: string;
  mimeType: string;
  sizeBytes: number;
  bytes?: Uint8Array;
}

export class DecryptedMemoryCache {
  private readonly entries = new Map<string, CachedMediaEntry>();
  private limitBytes: number;
  private currentBytes = 0;

  constructor(limitMB = 64) {
    this.limitBytes = limitMB * 1024 * 1024;
  }

  public get usedBytes(): number {
    return this.currentBytes;
  }

  public get maxBytes(): number {
    return this.limitBytes;
  }

  public get count(): number {
    return this.entries.size;
  }

  public setLimitMB(limitMB: number): void {
    this.limitBytes = Math.max(8, limitMB) * 1024 * 1024;
    this.evictOverflow();
  }

  public get(cacheKey: string): CachedMediaEntry | undefined {
    const entry = this.entries.get(cacheKey);
    if (!entry) return undefined;
    // Atualiza ordem LRU (move para o final do Map)
    this.entries.delete(cacheKey);
    this.entries.set(cacheKey, entry);
    return entry;
  }

  public set(entry: CachedMediaEntry): void {
    const existing = this.entries.get(entry.cacheKey);
    if (existing) {
      this.revokeEntry(existing);
      this.currentBytes -= existing.sizeBytes;
      this.entries.delete(entry.cacheKey);
    }

    // Se o item individual exceder o limite inteiro de cache, ainda o guardamos temporariamente
    // liberando o restante para não quebrar a visualização de vídeos grandes.
    this.entries.set(entry.cacheKey, entry);
    this.currentBytes += entry.sizeBytes;
    this.evictOverflow(entry.cacheKey);
  }

  public evictItem(itemId: string): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.itemId === itemId) {
        this.revokeEntry(entry);
        this.currentBytes -= entry.sizeBytes;
        this.entries.delete(key);
      }
    }
  }

  /**
   * Revoga imediatamente todas as URLs e buffers de uma pasta protegida recém-bloqueada.
   */
  public evictByFolder(folderId: string): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.folderId === folderId) {
        this.revokeEntry(entry);
        this.currentBytes -= entry.sizeBytes;
        this.entries.delete(key);
      }
    }
  }

  /**
   * Limpeza completa ao bloquear o cofre ou a pedido do usuário.
   */
  public clear(): void {
    for (const entry of this.entries.values()) {
      this.revokeEntry(entry);
    }
    this.entries.clear();
    this.currentBytes = 0;
  }

  private evictOverflow(protectedKey?: string): void {
    if (this.currentBytes <= this.limitBytes) return;
    for (const [key, entry] of this.entries.entries()) {
      if (this.currentBytes <= this.limitBytes) break;
      if (key === protectedKey) continue;
      this.revokeEntry(entry);
      this.currentBytes -= entry.sizeBytes;
      this.entries.delete(key);
    }
  }

  private revokeEntry(entry: CachedMediaEntry): void {
    if (typeof URL !== 'undefined' && entry.objectUrl) {
      try {
        URL.revokeObjectURL(entry.objectUrl);
      } catch {
        // Ignora erro caso a URL já tenha sido revogada
      }
    }
    if (entry.bytes) {
      entry.bytes.fill(0);
    }
  }
}
