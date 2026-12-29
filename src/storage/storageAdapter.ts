/**
 * Contrato de armazenamento abstrato do MyVault.
 *
 * Toda comunicação com a camada de persistência envia/recebe EXCLUSIVAMENTE
 * bytes opacos (cabeçalho público ou ciphertexts AES-256-GCM).
 */

import type {
  GoogleAccountInfo,
  RemoteBlobEntry,
  StorageBackendType,
  StorageQuota,
} from '../types/vault';

export interface TransferOptions {
  mimeType?: string;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
  /** Quando true, ignora caches locais de fileId/HTTP para ler sempre a versão mais recente do servidor. */
  bypassCache?: boolean;
}

export interface VaultStorageAdapter {
  readonly backendType: StorageBackendType;
  readonly isConnected: boolean;
  readonly storageLabel: string;

  getAccountInfo(): GoogleAccountInfo | null;
  ensureReady(): Promise<void>;
  fileExists(name: string, options?: { bypassCache?: boolean }): Promise<boolean>;
  readFile(name: string, options?: TransferOptions): Promise<Uint8Array | null>;
  writeFile(name: string, data: Uint8Array, options?: TransferOptions): Promise<string>;
  deleteFile(name: string): Promise<void>;
  listFiles(): Promise<RemoteBlobEntry[]>;
  getQuota(): Promise<StorageQuota>;
  disconnect(): Promise<void>;
  clearCache?(): void;
}

/**
 * Adaptador em memória usado principalmente pela suíte de testes automatizados.
 */
export class InMemoryStorageAdapter implements VaultStorageAdapter {
  public readonly backendType: StorageBackendType = 'local';
  public readonly storageLabel = 'Memória (Testes)';
  public isConnected = true;

  private readonly files = new Map<string, { data: Uint8Array; modifiedTime: string }>();
  public failNextWritePattern: RegExp | null = null;

  public getAccountInfo(): GoogleAccountInfo | null {
    return { email: 'test@local.myvault', name: 'Test Vault' };
  }

  public async ensureReady(): Promise<void> {
    this.isConnected = true;
  }

  public async fileExists(name: string): Promise<boolean> {
    return this.files.has(name);
  }

  public async readFile(name: string, options?: TransferOptions): Promise<Uint8Array | null> {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada.', 'AbortError');
    }
    const entry = this.files.get(name);
    if (!entry) return null;
    options?.onProgress?.(entry.data.byteLength, entry.data.byteLength);
    return new Uint8Array(entry.data);
  }

  public async writeFile(
    name: string,
    data: Uint8Array,
    options?: TransferOptions
  ): Promise<string> {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada.', 'AbortError');
    }
    if (this.failNextWritePattern && this.failNextWritePattern.test(name)) {
      this.failNextWritePattern = null;
      throw new Error(`Falha simulada ao gravar arquivo ${name}`);
    }
    const copy = new Uint8Array(data);
    this.files.set(name, { data: copy, modifiedTime: new Date().toISOString() });
    options?.onProgress?.(copy.byteLength, copy.byteLength);
    return `mem_${name}`;
  }

  public async deleteFile(name: string): Promise<void> {
    this.files.delete(name);
  }

  public async listFiles(): Promise<RemoteBlobEntry[]> {
    return Array.from(this.files.entries()).map(([name, entry]) => ({
      remoteId: `mem_${name}`,
      name,
      size: entry.data.byteLength,
      modifiedTime: entry.modifiedTime,
    }));
  }

  public async getQuota(): Promise<StorageQuota> {
    let vaultUsedBytes = 0;
    for (const entry of this.files.values()) {
      vaultUsedBytes += entry.data.byteLength;
    }
    return {
      usedBytes: vaultUsedBytes,
      totalBytes: 1024 * 1024 * 1024,
      vaultUsedBytes,
    };
  }

  public async disconnect(): Promise<void> {
    this.isConnected = false;
  }
}
