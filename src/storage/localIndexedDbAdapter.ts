/**
 * Adaptador de Armazenamento Local (IndexedDB) para modo offline/self-hosted.
 *
 * Permite experimentar e utilizar o MyVault imediatamente no navegador com a mesma
 * criptografia AES-256-GCM zero-knowledge, sem depender de configuração prévia do Google Cloud.
 * Apenas blobs criptografados e o cabeçalho público são persistidos.
 */

import type {
  GoogleAccountInfo,
  RemoteBlobEntry,
  StorageBackendType,
  StorageQuota,
} from '../types/vault';
import type { TransferOptions, VaultStorageAdapter } from './storageAdapter';

const DB_NAME = 'myvault_local_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'encrypted_files';

interface StoredRecord {
  name: string;
  data: ArrayBuffer;
  size: number;
  modifiedTime: string;
}

export class LocalIndexedDbAdapter implements VaultStorageAdapter {
  public readonly backendType: StorageBackendType = 'local';
  public readonly storageLabel = 'Cofre Local (IndexedDB)';
  public isConnected = false;

  private dbPromise: Promise<IDBDatabase> | null = null;

  public getAccountInfo(): GoogleAccountInfo | null {
    if (!this.isConnected) return null;
    return {
      email: 'offline@dispositivo.local',
      name: 'Cofre Local do Navegador',
    };
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'name' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Falha ao abrir IndexedDB.'));
    });
    return this.dbPromise;
  }

  public async ensureReady(): Promise<void> {
    await this.openDb();
    this.isConnected = true;
  }

  public async fileExists(name: string): Promise<boolean> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getKey(name);
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => reject(req.error);
    });
  }

  public async readFile(name: string, options?: TransferOptions): Promise<Uint8Array | null> {
    if (options?.signal?.aborted) {
      throw new DOMException('Leitura cancelada.', 'AbortError');
    }
    const db = await this.openDb();
    const record = await new Promise<StoredRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(name);
      req.onsuccess = () => resolve(req.result as StoredRecord | undefined);
      req.onerror = () => reject(req.error);
    });

    if (!record) return null;
    const bytes = new Uint8Array(record.data);
    options?.onProgress?.(bytes.byteLength, bytes.byteLength);
    return bytes;
  }

  public async writeFile(
    name: string,
    data: Uint8Array,
    options?: TransferOptions
  ): Promise<string> {
    if (options?.signal?.aborted) {
      throw new DOMException('Gravação cancelada.', 'AbortError');
    }
    const db = await this.openDb();
    const buffer = new Uint8Array(data.byteLength);
    buffer.set(data);

    const record: StoredRecord = {
      name,
      data: buffer.buffer,
      size: buffer.byteLength,
      modifiedTime: new Date().toISOString(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Erro ao gravar no IndexedDB.'));
    });

    options?.onProgress?.(buffer.byteLength, buffer.byteLength);
    return `idb_${name}`;
  }

  public async deleteFile(name: string): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async listFiles(): Promise<RemoteBlobEntry[]> {
    const db = await this.openDb();
    const records = await new Promise<StoredRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });

    return records.map((rec) => ({
      remoteId: `idb_${rec.name}`,
      name: rec.name,
      size: rec.size,
      modifiedTime: rec.modifiedTime,
    }));
  }

  public async getQuota(): Promise<StorageQuota> {
    const files = await this.listFiles();
    const vaultUsedBytes = files.reduce((acc, f) => acc + f.size, 0);

    let usedBytes = vaultUsedBytes;
    let totalBytes: number | null = null;
    if (navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') usedBytes = est.usage;
        if (typeof est.quota === 'number') totalBytes = est.quota;
      } catch {
        // Ignora caso o navegador restrinja storage.estimate
      }
    }

    return { usedBytes, totalBytes, vaultUsedBytes };
  }

  public async clearAll(): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async disconnect(): Promise<void> {
    this.isConnected = false;
  }
}
