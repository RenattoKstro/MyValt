/**
 * Motor Principal do Cofre MyVault (`VaultEngine`).
 *
 * Coordena criptografia (`KeyManager` + `cryptoService`), armazenamento opaco
 * (`VaultStorageAdapter`), cache LRU em RAM (`DecryptedMemoryCache`), miniaturas
 * criptografadas e rotação segura de Master Password com rollback.
 */

import {
  DEFAULT_PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
  base64ToBytes,
  bytesToBase64,
  decryptBytes,
  decryptJson,
  deriveKeyFromSecret,
  encryptBytes,
  encryptJson,
  generateId,
  randomBytes,
  sha256Hex,
  toArrayBuffer,
} from '../crypto/cryptoService';
import { AAD, KeyManager } from '../crypto/keyManager';
import type { VaultStorageAdapter } from '../storage/storageAdapter';
import type {
  DecoyNote,
  DecoyNotesPayload,
  DecryptedVaultItem,
  IntegrityReport,
  PasswordRotationProgress,
  VaultFolder,
  VaultHeader,
  VaultItemMetadata,
  VaultItemRecord,
  VaultManifest,
  VaultSettings,
} from '../types/vault';
import { classifyMimeType } from '../utils/format';
import {
  createEncryptedBackupPackage,
  parseAndVerifyBackupPackage,
} from './backupService';
import { DecryptedMemoryCache } from './memoryCache';
import { generateThumbnailForFile } from './thumbnailService';

export const HEADER_FILE_NAME = 'myvault.header.json';
export const MANIFEST_FILE_NAME = 'myvault.manifest.enc';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function createDefaultDecoyNotes(): DecoyNote[] {
  const now = Date.now();
  return [
    {
      id: generateId(),
      title: 'Lista de compras',
      content:
        '- Café em grãos\n- Leite integral\n- Pão integral e queijo minas\n- Frutas (banana, maçã, abacate)\n- Azeite extra virgem\n- Detergente e esponja',
      tag: 'Listas',
      pinned: true,
      updatedAt: new Date(now - 1000 * 60 * 45).toISOString(),
    },
    {
      id: generateId(),
      title: 'Lembretes da semana',
      content:
        '• Agendar revisão do carro até sexta-feira\n• Renovar assinatura da academia\n• Confirmar almoço de domingo com a família\n• Pagar boleto do condomínio dia 10',
      tag: 'Pessoal',
      pinned: false,
      updatedAt: new Date(now - 1000 * 60 * 60 * 18).toISOString(),
    },
    {
      id: generateId(),
      title: 'Filmes e séries para ver',
      content:
        '1. Duna: Parte Dois\n2. Severance (2ª temporada)\n3. O Problema dos 3 Corpos\n4. Oppenheimer (rever)',
      tag: 'Ideias',
      pinned: false,
      updatedAt: new Date(now - 1000 * 60 * 60 * 72).toISOString(),
    },
    {
      id: generateId(),
      title: 'Pauta rápida de trabalho',
      content:
        '- Revisar cronograma do próximo trimestre\n- Enviar relatório mensal na quinta\n- Organizar pasta de apresentações',
      tag: 'Trabalho',
      pinned: false,
      updatedAt: new Date(now - 1000 * 60 * 60 * 120).toISOString(),
    },
  ];
}

export interface UploadProgressCallbacks {
  onStage?: (stage: string, progress: number) => void;
  signal?: AbortSignal;
}

export class VaultEngine {
  public readonly keyManager = new KeyManager();
  public readonly cache: DecryptedMemoryCache;

  private adapter: VaultStorageAdapter;
  private header: VaultHeader | null = null;
  private manifest: VaultManifest | null = null;
  private lastSyncedAt: string | null = null;

  /** Estado do modo chamariz (PIN Falso -> App de Notas), totalmente isolado do cofre real */
  private decoyKey: CryptoKey | null = null;
  private decoyNotes: DecoyNote[] = [];

  /**
   * Metadados descriptografados sob demanda para itens que pertencem a pastas protegidas
   * atualmente abertas na sessão. Limpo imediatamente ao rebloquear a pasta ou o cofre.
   */
  private readonly unlockedFolderItemMeta = new Map<string, VaultItemMetadata>();

  constructor(adapter: VaultStorageAdapter, memoryCacheLimitMB = 64) {
    this.adapter = adapter;
    this.cache = new DecryptedMemoryCache(memoryCacheLimitMB);
  }

  public getAdapter(): VaultStorageAdapter {
    return this.adapter;
  }

  public setAdapter(adapter: VaultStorageAdapter): void {
    this.lock();
    this.adapter = adapter;
  }

  public get isUnlocked(): boolean {
    return this.keyManager.isUnlocked && this.manifest !== null && this.header !== null;
  }

  public get isDecoyActive(): boolean {
    return this.decoyKey !== null && !this.keyManager.isUnlocked;
  }

  public hasDecoyPin(): boolean {
    return Boolean(this.header?.decoy);
  }

  public getHeader(): VaultHeader | null {
    return this.header;
  }

  public getManifest(): VaultManifest | null {
    return this.manifest;
  }

  public getLastSyncedAt(): string | null {
    return this.lastSyncedAt;
  }

  public async hasExistingVault(): Promise<boolean> {
    await this.adapter.ensureReady();
    return this.adapter.fileExists(HEADER_FILE_NAME, { bypassCache: true });
  }

  public async fetchHeader(): Promise<VaultHeader | null> {
    await this.adapter.ensureReady();
    const raw = await this.adapter.readFile(HEADER_FILE_NAME, { bypassCache: true });
    if (!raw) return null;
    const parsed = JSON.parse(textDecoder.decode(raw)) as VaultHeader;
    if (parsed.magic !== 'MYVAULT_HEADER') {
      throw new Error('Arquivo de cabeçalho do cofre corrompido ou incompatível.');
    }
    this.header = parsed;
    return parsed;
  }

  /**
   * Cria um cofre zero-knowledge novo, persiste o manifesto criptografado inicial e
   * retorna a Chave de Recuperação (Recovery Kit) que deve ser guardada pelo usuário.
   */
  public async createVault(
    masterPassword: string,
    iterations: number = DEFAULT_PBKDF2_ITERATIONS
  ): Promise<{ header: VaultHeader; recoveryKey: string }> {
    await this.adapter.ensureReady();
    const { header, recoveryKey } = await this.keyManager.initializeNewVault(
      masterPassword,
      iterations
    );

    const initialManifest: VaultManifest = {
      version: 1,
      vaultId: header.vaultId,
      updatedAt: header.createdAt,
      folders: [],
      items: [],
      sharingDisabled: true,
    };

    this.header = header;
    this.manifest = initialManifest;
    this.unlockedFolderItemMeta.clear();

    await this.persistManifestAndHeader({ skipRemoteMerge: true });
    this.lastSyncedAt = new Date().toISOString();

    return { header: this.header, recoveryKey };
  }

  /**
   * Desbloqueia um cofre existente usando a Master Password / PIN.
   */
  public async unlock(masterPassword: string): Promise<void> {
    this.adapter.clearCache?.();
    const header = await this.fetchHeader();
    if (!header) {
      throw new Error('Nenhum cofre encontrado neste armazenamento.');
    }

    await this.keyManager.unlockWithPassword(header, masterPassword);
    await this.loadAndDecryptManifest(header);
    this.decoyKey = null;
    this.decoyNotes = [];
    this.lastSyncedAt = new Date().toISOString();
  }

  /**
   * Tenta abrir o cofre real com a senha/PIN informada. Se não corresponder à Master Password,
   * verifica se corresponde ao PIN Falso (chamariz): nesse caso, NÃO carrega nenhuma chave real
   * e abre o App de Notas falso com as notas criptografadas do modo chamariz.
   */
  public async unlockOrEnterDecoy(secret: string): Promise<'vault' | 'decoy'> {
    this.adapter.clearCache?.();
    const header = await this.fetchHeader();
    if (!header) {
      throw new Error('Nenhum cofre encontrado neste armazenamento.');
    }

    try {
      await this.keyManager.unlockWithPassword(header, secret);
      await this.loadAndDecryptManifest(header);
      this.decoyKey = null;
      this.decoyNotes = [];
      this.lastSyncedAt = new Date().toISOString();
      return 'vault';
    } catch (realErr) {
      if (!header.decoy) {
        throw realErr;
      }

      // Garante que nenhuma chave do cofre real fique em memória
      this.keyManager.lockAll();
      this.cache.clear();
      this.unlockedFolderItemMeta.clear();
      this.manifest = null;

      try {
        const salt = base64ToBytes(header.decoy.salt);
        const derivedDecoyKey = await deriveKeyFromSecret(secret, salt, header.decoy.iterations);
        const payload = await decryptJson<DecoyNotesPayload>(
          base64ToBytes(header.decoy.encryptedPayload),
          derivedDecoyKey,
          AAD.decoyPayload(header.vaultId)
        );
        this.header = header;
        this.decoyKey = derivedDecoyKey;
        this.decoyNotes = Array.isArray(payload.notes) ? payload.notes : createDefaultDecoyNotes();
        return 'decoy';
      } catch {
        this.decoyKey = null;
        this.decoyNotes = [];
        throw new Error('Master Password ou PIN incorreto.');
      }
    }
  }

  /**
   * Ativa ou altera o PIN Falso (chamariz). O PIN nunca é salvo em texto puro — apenas o
   * salt e o pacote de notas cifrado com AES-256-GCM ficam no cabeçalho sincronizado.
   */
  public async configureDecoyPin(decoyPin: string): Promise<void> {
    if (!this.isUnlocked || !this.header) {
      throw new Error('Desbloqueie o cofre real para configurar o PIN Falso.');
    }
    const trimmed = decoyPin.trim();
    if (trimmed.length < 4) {
      throw new Error('O PIN Falso deve ter pelo menos 4 caracteres ou dígitos.');
    }

    const matchesMaster = await this.keyManager.verifyMasterPassword(this.header, decoyPin);
    if (matchesMaster) {
      throw new Error('O PIN Falso não pode ser igual à sua Master Password real.');
    }

    const salt = randomBytes(SALT_BYTE_LENGTH);
    const iterations = this.header.kdf.iterations;
    const derivedKey = await deriveKeyFromSecret(decoyPin, salt, iterations);

    const payload: DecoyNotesPayload = {
      version: 1,
      notes: createDefaultDecoyNotes(),
    };
    const encrypted = await encryptJson(payload, derivedKey, AAD.decoyPayload(this.header.vaultId));

    const nextHeader: VaultHeader = {
      ...this.header,
      updatedAt: new Date().toISOString(),
      decoy: {
        salt: bytesToBase64(salt),
        iterations,
        encryptedPayload: bytesToBase64(encrypted),
      },
    };

    await this.writeHeader(nextHeader);
    this.header = nextHeader;
  }

  /**
   * Desativa o PIN Falso e remove o payload chamariz do cabeçalho.
   */
  public async disableDecoyPin(): Promise<void> {
    if (!this.isUnlocked || !this.header) {
      throw new Error('Cofre bloqueado.');
    }
    const nextHeader: VaultHeader = {
      ...this.header,
      updatedAt: new Date().toISOString(),
    };
    delete nextHeader.decoy;
    await this.writeHeader(nextHeader);
    this.header = nextHeader;
  }

  public getDecoyNotes(): DecoyNote[] {
    return [...this.decoyNotes];
  }

  /**
   * Salva alterações nas notas do modo chamariz (cifradas com a chave do PIN Falso),
   * sem jamais acessar ou modificar o manifesto do cofre real.
   */
  public async saveDecoyNotes(notes: DecoyNote[]): Promise<void> {
    if (!this.decoyKey || !this.header?.decoy) {
      throw new Error('Sessão de notas não autenticada.');
    }
    const payload: DecoyNotesPayload = {
      version: 1,
      notes,
    };
    const encrypted = await encryptJson(
      payload,
      this.decoyKey,
      AAD.decoyPayload(this.header.vaultId)
    );

    const nextHeader: VaultHeader = {
      ...this.header,
      updatedAt: new Date().toISOString(),
      decoy: {
        ...this.header.decoy,
        encryptedPayload: bytesToBase64(encrypted),
      },
    };
    await this.writeHeader(nextHeader);
    this.header = nextHeader;
    this.decoyNotes = [...notes];
  }

  /**
   * Sincroniza o estado em memória com a versão mais recente gravada no Google Drive / storage.
   * Mantém abertas as pastas protegidas já destravadas nesta sessão e re-descriptografa
   * eventuais itens novos adicionados por outro dispositivo.
   */
  public async syncFromRemote(): Promise<{
    updated: boolean;
    addedItems: number;
    totalItems: number;
  }> {
    if (!this.isUnlocked || !this.header || !this.manifest) {
      throw new Error('Cofre bloqueado.');
    }

    const previousItemIds = new Set(this.manifest.items.map((it) => it.id));
    const remoteRaw = await this.adapter.readFile(HEADER_FILE_NAME, { bypassCache: true });
    if (!remoteRaw) {
      return { updated: false, addedItems: 0, totalItems: this.manifest.items.length };
    }

    const remoteHeader = JSON.parse(textDecoder.decode(remoteRaw)) as VaultHeader;
    if (remoteHeader.magic !== 'MYVAULT_HEADER') {
      throw new Error('Cabeçalho remoto corrompido.');
    }
    if (remoteHeader.vaultId !== this.header.vaultId) {
      throw new Error('O cofre no armazenamento remoto foi substituído por outro Vault ID.');
    }

    const unchanged =
      remoteHeader.manifestVersion === this.header.manifestVersion &&
      remoteHeader.manifestChecksum === this.header.manifestChecksum;

    if (unchanged) {
      this.lastSyncedAt = new Date().toISOString();
      return { updated: false, addedItems: 0, totalItems: this.manifest.items.length };
    }

    await this.loadAndDecryptManifest(remoteHeader);
    await this.rehydrateUnlockedProtectedFolders();
    this.lastSyncedAt = new Date().toISOString();

    const addedItems = this.manifest.items.filter((it) => !previousItemIds.has(it.id)).length;
    return { updated: true, addedItems, totalItems: this.manifest.items.length };
  }

  /**
   * Re-descriptografa os metadados dos itens das pastas protegidas atualmente abertas
   * após recarregar o manifesto remoto.
   */
  private async rehydrateUnlockedProtectedFolders(): Promise<void> {
    if (!this.manifest) return;
    for (const folderId of this.keyManager.getUnlockedFolderIds()) {
      const folderKey = this.keyManager.getFolderKey(folderId);
      if (!folderKey) continue;
      const folderItems = this.manifest.items.filter((it) => it.folderId === folderId);
      for (const item of folderItems) {
        if (item.encryptedMeta) {
          try {
            const meta = await decryptJson<VaultItemMetadata>(
              base64ToBytes(item.encryptedMeta),
              folderKey,
              AAD.folderItemMeta(folderId, item.id)
            );
            this.unlockedFolderItemMeta.set(item.id, meta);
          } catch {
            // Ignora se a chave da pasta mudou em outro dispositivo
          }
        } else if (item.meta) {
          this.unlockedFolderItemMeta.set(item.id, item.meta);
        }
      }
    }
  }

  /**
   * Recupera acesso ao cofre usando a Chave de Recuperação (Recovery Kit) e define uma nova senha mestre.
   */
  public async recoverWithKey(recoveryKey: string, newMasterPassword: string): Promise<void> {
    const header = await this.fetchHeader();
    if (!header) {
      throw new Error('Nenhum cofre encontrado para recuperação.');
    }

    const updatedHeader = await this.keyManager.recoverWithRecoveryKey(
      header,
      recoveryKey,
      newMasterPassword
    );
    await this.loadAndDecryptManifest(updatedHeader);
    this.header = updatedHeader;
    await this.writeHeader(updatedHeader);
    this.lastSyncedAt = new Date().toISOString();
  }

  /**
   * Bloqueia imediatamente o cofre: descarta MVK, FolderKeys, chave chamariz, manifesto e revoga todas as Blob URLs.
   */
  public lock(): void {
    this.keyManager.lockAll();
    this.cache.clear();
    this.unlockedFolderItemMeta.clear();
    this.manifest = null;
    this.decoyKey = null;
    this.decoyNotes = [];
  }

  private async readAndDecryptManifestWithHeader(header: VaultHeader): Promise<VaultManifest> {
    const encryptedManifest = await this.adapter.readFile(MANIFEST_FILE_NAME, {
      bypassCache: true,
    });
    if (!encryptedManifest) {
      throw new Error('Manifesto criptografado do cofre não encontrado no armazenamento.');
    }

    if (header.manifestChecksum) {
      const actualSha = await sha256Hex(encryptedManifest);
      if (actualSha !== header.manifestChecksum) {
        throw new Error(
          'Alerta de integridade: o checksum SHA-256 do manifesto diverge do cabeçalho.'
        );
      }
    }

    return decryptJson<VaultManifest>(
      encryptedManifest,
      this.keyManager.getMasterKey(),
      AAD.manifest(header.vaultId)
    );
  }

  private async loadAndDecryptManifest(header: VaultHeader): Promise<void> {
    const manifest = await this.readAndDecryptManifestWithHeader(header);
    this.header = header;
    this.manifest = manifest;
    this.unlockedFolderItemMeta.clear();
  }

  private async writeHeader(header: VaultHeader): Promise<void> {
    const bytes = textEncoder.encode(JSON.stringify(header, null, 2));
    await this.adapter.writeFile(HEADER_FILE_NAME, bytes, {
      mimeType: 'application/json',
      bypassCache: true,
    });
  }

  private async persistManifestAndHeader(options?: {
    deletedItemIds?: Set<string>;
    deletedFolderIds?: Set<string>;
    skipRemoteMerge?: boolean;
  }): Promise<void> {
    if (!this.header || !this.manifest) {
      throw new Error('Cofre não inicializado.');
    }

    let baseVersion = this.header.manifestVersion;

    // Merge seguro anti-sobrescrita: se outro dispositivo (ex.: PC/celular) atualizou
    // o manifesto enquanto esta sessão estava aberta, incorpora os itens/pastas novos antes de salvar.
    if (!options?.skipRemoteMerge) {
      try {
        const remoteRaw = await this.adapter.readFile(HEADER_FILE_NAME, { bypassCache: true });
        if (remoteRaw) {
          const remoteHeader = JSON.parse(textDecoder.decode(remoteRaw)) as VaultHeader;
          if (
            remoteHeader.magic === 'MYVAULT_HEADER' &&
            remoteHeader.vaultId === this.header.vaultId &&
            remoteHeader.manifestVersion > this.header.manifestVersion
          ) {
            const remoteManifest = await this.readAndDecryptManifestWithHeader(remoteHeader);
            baseVersion = Math.max(baseVersion, remoteHeader.manifestVersion);

            const deletedFolders = options?.deletedFolderIds ?? new Set<string>();
            const deletedItems = options?.deletedItemIds ?? new Set<string>();

            const localFolderIds = new Set(this.manifest.folders.map((f) => f.id));
            for (const rf of remoteManifest.folders) {
              if (!localFolderIds.has(rf.id) && !deletedFolders.has(rf.id)) {
                this.manifest.folders.push(rf);
              }
            }

            const localItemIds = new Set(this.manifest.items.map((it) => it.id));
            for (const ri of remoteManifest.items) {
              if (!localItemIds.has(ri.id) && !deletedItems.has(ri.id)) {
                this.manifest.items.push(ri);
              }
            }
            await this.rehydrateUnlockedProtectedFolders();
          }
        }
      } catch {
        // Se a leitura prévia falhar por oscilação temporária, prossegue com a versão local
      }
    }

    this.manifest.updatedAt = new Date().toISOString();
    const encryptedManifest = await encryptJson(
      this.manifest,
      this.keyManager.getMasterKey(),
      AAD.manifest(this.header.vaultId)
    );
    const manifestChecksum = await sha256Hex(encryptedManifest);

    const nextHeader: VaultHeader = {
      ...this.header,
      updatedAt: this.manifest.updatedAt,
      manifestVersion: baseVersion + 1,
      manifestChecksum,
    };

    await this.adapter.writeFile(MANIFEST_FILE_NAME, encryptedManifest, {
      mimeType: 'application/octet-stream',
      bypassCache: true,
    });
    await this.writeHeader(nextHeader);

    this.header = nextHeader;
    this.lastSyncedAt = nextHeader.updatedAt;
  }

  // ---------------------------------------------------------------------------
  // Pastas & Cofre Aninhado (Pastas com Senha Individual)
  // ---------------------------------------------------------------------------

  public getFolders(): VaultFolder[] {
    return this.manifest ? [...this.manifest.folders] : [];
  }

  public getFolderById(folderId: string | null): VaultFolder | null {
    if (!folderId || !this.manifest) return null;
    return this.manifest.folders.find((f) => f.id === folderId) ?? null;
  }

  /**
   * Verifica se a pasta ou qualquer pasta ancestral na árvore possui senha individual.
   */
  public hasProtectedFolderInChain(folderId: string | null): boolean {
    let cursor = folderId;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const folder = this.getFolderById(cursor);
      if (!folder) break;
      if (folder.isProtected) return true;
      cursor = folder.parentId;
    }
    return false;
  }

  /**
   * Retorna a primeira pasta protegida e atualmente TRANCADA na cadeia (a própria pasta
   * ou um ancestral). Retorna `null` se o caminho inteiro estiver acessível.
   */
  public findLockedFolderInChain(folderId: string | null): VaultFolder | null {
    let cursor = folderId;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const folder = this.getFolderById(cursor);
      if (!folder) break;
      if (folder.isProtected && !this.keyManager.isFolderUnlocked(folder.id)) {
        return folder;
      }
      cursor = folder.parentId;
    }
    return null;
  }

  public isFolderLocked(folderId: string | null): boolean {
    return this.findLockedFolderInChain(folderId) !== null;
  }

  public getFolderItemCount(folderId: string | null): number {
    if (!this.manifest) return 0;
    return this.manifest.items.filter((it) => it.folderId === folderId).length;
  }

  public async createFolder(params: {
    name: string;
    parentId?: string | null;
    password?: string;
  }): Promise<VaultFolder> {
    if (!this.manifest || !this.header) throw new Error('Cofre bloqueado.');
    const trimmed = params.name.trim();
    if (!trimmed) throw new Error('Informe um nome válido para a pasta.');

    const folderId = generateId();
    const now = new Date().toISOString();
    let isProtected = false;
    let protection;

    if (params.password && params.password.trim().length > 0) {
      const created = await this.keyManager.createFolderProtection(
        folderId,
        params.password,
        this.header.kdf.iterations
      );
      isProtected = true;
      protection = created.protection;
    }

    const folder: VaultFolder = {
      id: folderId,
      name: trimmed,
      parentId: params.parentId ?? null,
      createdAt: now,
      updatedAt: now,
      isProtected,
      protection,
    };

    this.manifest.folders.push(folder);
    await this.persistManifestAndHeader();
    return folder;
  }

  public async renameFolder(folderId: string, newName: string): Promise<void> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const folder = this.manifest.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error('Pasta não encontrada.');
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('Nome da pasta não pode ficar vazio.');

    folder.name = trimmed;
    folder.updatedAt = new Date().toISOString();
    await this.persistManifestAndHeader();
  }

  public async moveFolder(folderId: string, targetParentId: string | null): Promise<void> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    if (folderId === targetParentId) {
      throw new Error('Uma pasta não pode ser movida para dentro de si mesma.');
    }
    const folder = this.manifest.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error('Pasta não encontrada.');

    // Verifica ciclo na hierarquia de pastas
    let cursor = targetParentId;
    while (cursor) {
      if (cursor === folderId) {
        throw new Error('Movimentação inválida: não é permitido mover uma pasta para dentro de sua própria subpasta.');
      }
      const parent = this.manifest.folders.find((f) => f.id === cursor);
      cursor = parent?.parentId ?? null;
    }

    folder.parentId = targetParentId;
    folder.updatedAt = new Date().toISOString();
    await this.persistManifestAndHeader();
  }

  /**
   * Desbloqueia uma pasta protegida por senha individual e descriptografa os metadados
   * dos itens nela contidos exclusivamente em memória.
   */
  public async unlockFolder(folderId: string, password: string): Promise<void> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const folder = this.manifest.folders.find((f) => f.id === folderId);
    if (!folder || !folder.isProtected || !folder.protection) {
      throw new Error('Pasta não possui senha individual configurada.');
    }

    const folderKey = await this.keyManager.unlockFolder(folderId, folder.protection, password);

    const folderItems = this.manifest.items.filter((it) => it.folderId === folderId);
    for (const item of folderItems) {
      if (item.encryptedMeta) {
        const meta = await decryptJson<VaultItemMetadata>(
          base64ToBytes(item.encryptedMeta),
          folderKey,
          AAD.folderItemMeta(folderId, item.id)
        );
        this.unlockedFolderItemMeta.set(item.id, meta);
      } else if (item.meta) {
        this.unlockedFolderItemMeta.set(item.id, item.meta);
      }
    }
  }

  /**
   * Rebloqueia uma pasta individual, removendo a chave isolada e os previews/metadados da RAM.
   */
  public lockFolder(folderId: string): void {
    this.keyManager.lockFolder(folderId);
    this.cache.evictByFolder(folderId);
    if (this.manifest) {
      for (const item of this.manifest.items) {
        if (item.folderId === folderId) {
          this.unlockedFolderItemMeta.delete(item.id);
        }
      }
    }
  }

  /**
   * Adiciona senha individual a uma pasta que antes usava a chave mestre,
   * re-criptografando todos os itens dela com uma nova chave isolada (FolderKey).
   */
  public async protectExistingFolder(folderId: string, folderPassword: string): Promise<void> {
    if (!this.manifest || !this.header) throw new Error('Cofre bloqueado.');
    const folder = this.manifest.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error('Pasta não encontrada.');
    if (folder.isProtected) throw new Error('Esta pasta já possui senha individual.');

    const oldKey = this.keyManager.getMasterKey();
    const { protection, folderKey } = await this.keyManager.createFolderProtection(
      folderId,
      folderPassword,
      this.header.kdf.iterations
    );

    const items = this.manifest.items.filter((it) => it.folderId === folderId);
    for (const item of items) {
      await this.reencryptSingleItem(item, oldKey, folderKey, true, folderId);
    }

    folder.isProtected = true;
    folder.protection = protection;
    folder.updatedAt = new Date().toISOString();
    await this.persistManifestAndHeader();
  }

  public async deleteFolder(folderId: string): Promise<void> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');

    // Coleta a pasta e todas as subpastas recursivamente
    const idsToDelete = new Set<string>([folderId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of this.manifest.folders) {
        if (f.parentId && idsToDelete.has(f.parentId) && !idsToDelete.has(f.id)) {
          idsToDelete.add(f.id);
          added = true;
        }
      }
    }

    const itemsToRemove = this.manifest.items.filter(
      (it) => it.folderId !== null && idsToDelete.has(it.folderId)
    );

    for (const item of itemsToRemove) {
      await this.adapter.deleteFile(item.blobFileName);
      if (item.thumbFileName) {
        await this.adapter.deleteFile(item.thumbFileName);
      }
      this.cache.evictItem(item.id);
      this.unlockedFolderItemMeta.delete(item.id);
    }

    for (const id of idsToDelete) {
      this.keyManager.lockFolder(id);
    }

    this.manifest.items = this.manifest.items.filter(
      (it) => !(it.folderId !== null && idsToDelete.has(it.folderId))
    );
    this.manifest.folders = this.manifest.folders.filter((f) => !idsToDelete.has(f.id));
    await this.persistManifestAndHeader({
      deletedFolderIds: idsToDelete,
      deletedItemIds: new Set(itemsToRemove.map((it) => it.id)),
    });
  }

  // ---------------------------------------------------------------------------
  // Itens: Listagem, Upload Criptografado, Decriptação Sob Demanda e Movimentação
  // ---------------------------------------------------------------------------

  /**
   * Retorna os itens acessíveis para a visão solicitada.
   *
   * REGRA DE PRIVACIDADE ESTRITA:
   * - Na visão global (`'ALL'` / "Todos os arquivos"), NENHUM item pertencente a uma pasta
   *   com senha individual (ou subpasta dentro dela) é exibido — esteja ela trancada ou
   *   momentaneamente destravada na sessão.
   * - Ao abrir explicitamente uma pasta específica, seus itens só são retornados se a pasta
   *   e todos os seus ancestrais estiverem desbloqueados.
   */
  public getAccessibleItems(folderIdFilter: string | null | 'ALL' = 'ALL'): DecryptedVaultItem[] {
    if (!this.manifest) return [];

    // Se a pasta solicitada ou algum ancestral estiver trancado, não expõe nenhum item
    if (folderIdFilter !== 'ALL' && folderIdFilter !== null) {
      if (this.findLockedFolderInChain(folderIdFilter) !== null) {
        return [];
      }
    }

    const results: DecryptedVaultItem[] = [];

    for (const rec of this.manifest.items) {
      if (folderIdFilter === 'ALL') {
        // Isolamento absoluto: itens de pastas com senha NUNCA vazam para "Todos os arquivos"
        if (this.hasProtectedFolderInChain(rec.folderId)) {
          continue;
        }
      } else if (rec.folderId !== folderIdFilter) {
        continue;
      }

      if (this.findLockedFolderInChain(rec.folderId) !== null) {
        continue;
      }

      const folder = this.getFolderById(rec.folderId);
      const isProtected = Boolean(folder?.isProtected);

      if (isProtected) {
        if (!rec.folderId || !this.keyManager.isFolderUnlocked(rec.folderId)) {
          continue;
        }
        const meta = this.unlockedFolderItemMeta.get(rec.id) ?? rec.meta;
        if (!meta) continue;
        results.push({
          id: rec.id,
          folderId: rec.folderId,
          blobFileName: rec.blobFileName,
          thumbFileName: rec.thumbFileName,
          encryptedSize: rec.encryptedSize,
          encryptedThumbSize: rec.encryptedThumbSize,
          sha256Ciphertext: rec.sha256Ciphertext,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          meta,
          isFromProtectedFolder: true,
        });
      } else if (rec.meta) {
        results.push({
          id: rec.id,
          folderId: rec.folderId,
          blobFileName: rec.blobFileName,
          thumbFileName: rec.thumbFileName,
          encryptedSize: rec.encryptedSize,
          encryptedThumbSize: rec.encryptedThumbSize,
          sha256Ciphertext: rec.sha256Ciphertext,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          meta: rec.meta,
          isFromProtectedFolder: false,
        });
      }
    }

    return results;
  }

  private resolveItemKey(rec: VaultItemRecord): { key: CryptoKey; isProtected: boolean } {
    if (this.findLockedFolderInChain(rec.folderId) !== null) {
      throw new Error('Este arquivo está dentro de uma pasta trancada. Desbloqueie-a primeiro.');
    }
    const folder = this.getFolderById(rec.folderId);
    const isProtected = Boolean(folder?.isProtected);
    const key = this.keyManager.resolveKeyForFolder(rec.folderId, isProtected);
    return { key, isProtected };
  }

  /**
   * Criptografa um arquivo e sua miniatura localmente no navegador (AES-256-GCM)
   * antes de enviar os blobs opacos ao Google Drive / IndexedDB.
   */
  public async uploadFile(
    file: File,
    folderId: string | null,
    settings: Pick<VaultSettings, 'enableThumbnails' | 'thumbnailQuality' | 'thumbnailMaxDimension'>,
    callbacks?: UploadProgressCallbacks
  ): Promise<DecryptedVaultItem> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const folder = this.getFolderById(folderId);
    const isProtected = Boolean(folder?.isProtected);
    const encryptionKey = this.keyManager.resolveKeyForFolder(folderId, isProtected);

    const itemId = generateId();
    const blobFileName = `blob_${itemId}.mvb`;
    let thumbFileName: string | undefined;
    let encryptedThumbSize: number | undefined;
    let uploadedBlob = false;
    let uploadedThumb = false;

    try {
      callbacks?.onStage?.('Gerando miniatura local', 10);
      const thumbResult = await generateThumbnailForFile(file, {
        enabled: settings.enableThumbnails,
        quality: settings.thumbnailQuality,
        maxDimension: settings.thumbnailMaxDimension,
      });

      if (callbacks?.signal?.aborted) {
        throw new DOMException('Upload cancelado.', 'AbortError');
      }

      if (thumbResult.thumbBytes && thumbResult.thumbBytes.byteLength > 0) {
        callbacks?.onStage?.('Criptografando miniatura (AES-256-GCM)', 22);
        const encryptedThumb = await encryptBytes(
          thumbResult.thumbBytes,
          encryptionKey,
          AAD.itemThumb(itemId)
        );
        thumbFileName = `thumb_${itemId}.mvt`;
        encryptedThumbSize = encryptedThumb.byteLength;
        await this.adapter.writeFile(thumbFileName, encryptedThumb, {
          signal: callbacks?.signal,
        });
        uploadedThumb = true;
      }

      callbacks?.onStage?.('Criptografando arquivo (AES-256-GCM)', 35);
      const plainBytes = new Uint8Array(await file.arrayBuffer());
      const encryptedBlob = await encryptBytes(plainBytes, encryptionKey, AAD.itemBlob(itemId));
      plainBytes.fill(0); // Zera buffer plaintext da RAM após cifragem
      const sha256Ciphertext = await sha256Hex(encryptedBlob);

      if (callbacks?.signal?.aborted) {
        throw new DOMException('Upload cancelado.', 'AbortError');
      }

      callbacks?.onStage?.('Enviando blob criptografado', 45);
      await this.adapter.writeFile(blobFileName, encryptedBlob, {
        signal: callbacks?.signal,
        onProgress: (loaded, total) => {
          const pct = total > 0 ? 45 + Math.round((loaded / total) * 48) : 70;
          callbacks?.onStage?.('Enviando blob criptografado', Math.min(93, pct));
        },
      });
      uploadedBlob = true;

      const mimeType = file.type || 'application/octet-stream';
      const meta: VaultItemMetadata = {
        name: file.name,
        mimeType,
        size: file.size,
        category: classifyMimeType(mimeType, file.name),
        width: thumbResult.width,
        height: thumbResult.height,
        duration: thumbResult.duration,
      };

      const now = new Date().toISOString();
      const record: VaultItemRecord = {
        id: itemId,
        folderId,
        blobFileName,
        thumbFileName,
        encryptedSize: encryptedBlob.byteLength,
        encryptedThumbSize,
        sha256Ciphertext,
        createdAt: now,
        updatedAt: now,
      };

      if (isProtected && folderId) {
        // Isolamento total: metadados sensíveis cifrados com a chave da pasta
        const encMeta = await encryptJson(meta, encryptionKey, AAD.folderItemMeta(folderId, itemId));
        record.encryptedMeta = bytesToBase64(encMeta);
        this.unlockedFolderItemMeta.set(itemId, meta);
      } else {
        record.meta = meta;
      }

      callbacks?.onStage?.('Atualizando manifesto criptografado', 96);
      this.manifest.items.push(record);
      await this.persistManifestAndHeader();
      callbacks?.onStage?.('Concluído', 100);

      return {
        id: record.id,
        folderId: record.folderId,
        blobFileName: record.blobFileName,
        thumbFileName: record.thumbFileName,
        encryptedSize: record.encryptedSize,
        encryptedThumbSize: record.encryptedThumbSize,
        sha256Ciphertext: record.sha256Ciphertext,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        meta,
        isFromProtectedFolder: isProtected,
      };
    } catch (err) {
      // Limpeza de blobs parciais caso o usuário cancele ou ocorra erro de rede
      if (uploadedBlob) {
        await this.adapter.deleteFile(blobFileName).catch(() => {});
      }
      if (uploadedThumb && thumbFileName) {
        await this.adapter.deleteFile(thumbFileName).catch(() => {});
      }
      throw err;
    }
  }

  /**
   * Descriptografa a miniatura de um item sob demanda (sem baixar o arquivo original).
   */
  public async getDecryptedThumbnailUrl(itemId: string): Promise<string | null> {
    if (!this.manifest) return null;
    const cacheKey = `thumb:${itemId}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached.objectUrl;

    const rec = this.manifest.items.find((it) => it.id === itemId);
    if (!rec || !rec.thumbFileName) return null;

    const { key } = this.resolveItemKey(rec);
    const encThumb = await this.adapter.readFile(rec.thumbFileName);
    if (!encThumb) return null;

    const plainThumb = await decryptBytes(encThumb, key, AAD.itemThumb(itemId));
    const blob = new Blob([toArrayBuffer(plainThumb)], { type: 'image/webp' });
    const objectUrl = URL.createObjectURL(blob);

    this.cache.set({
      cacheKey,
      itemId,
      folderId: rec.folderId,
      kind: 'thumb',
      objectUrl,
      mimeType: 'image/webp',
      sizeBytes: plainThumb.byteLength,
    });

    return objectUrl;
  }

  /**
   * Baixa e descriptografa sob demanda o arquivo completo em memória RAM.
   */
  public async decryptItemContent(
    itemId: string,
    options?: {
      signal?: AbortSignal;
      onProgress?: (loaded: number, total: number) => void;
    }
  ): Promise<{ objectUrl: string; bytes: Uint8Array; mimeType: string; fileName: string }> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const rec = this.manifest.items.find((it) => it.id === itemId);
    if (!rec) throw new Error('Item não encontrado no cofre.');

    const meta = this.unlockedFolderItemMeta.get(rec.id) ?? rec.meta;
    if (!meta) {
      throw new Error('Item pertence a uma pasta bloqueada.');
    }

    const cacheKey = `blob:${itemId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.bytes) {
      return {
        objectUrl: cached.objectUrl,
        bytes: cached.bytes,
        mimeType: meta.mimeType,
        fileName: meta.name,
      };
    }

    const { key } = this.resolveItemKey(rec);
    const encryptedBytes = await this.adapter.readFile(rec.blobFileName, options);
    if (!encryptedBytes) {
      throw new Error(`Blob criptografado (${rec.blobFileName}) ausente no armazenamento.`);
    }

    // Verificação SHA-256 antes mesmo da descriptografia AES-GCM
    const actualSha = await sha256Hex(encryptedBytes);
    if (rec.sha256Ciphertext && actualSha !== rec.sha256Ciphertext) {
      throw new Error('Falha de integridade SHA-256: o blob criptografado foi modificado ou corrompido.');
    }

    const plainBytes = await decryptBytes(encryptedBytes, key, AAD.itemBlob(itemId));
    const blob = new Blob([toArrayBuffer(plainBytes)], { type: meta.mimeType });
    const objectUrl = URL.createObjectURL(blob);

    this.cache.set({
      cacheKey,
      itemId,
      folderId: rec.folderId,
      kind: 'blob',
      objectUrl,
      mimeType: meta.mimeType,
      sizeBytes: plainBytes.byteLength,
      bytes: plainBytes,
    });

    return {
      objectUrl,
      bytes: plainBytes,
      mimeType: meta.mimeType,
      fileName: meta.name,
    };
  }

  public async renameItem(itemId: string, newName: string): Promise<void> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const rec = this.manifest.items.find((it) => it.id === itemId);
    if (!rec) throw new Error('Arquivo não encontrado.');
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('Nome do arquivo inválido.');

    const folder = this.getFolderById(rec.folderId);
    const isProtected = Boolean(folder?.isProtected);

    if (isProtected && rec.folderId) {
      const fk = this.keyManager.resolveKeyForFolder(rec.folderId, true);
      const currentMeta = this.unlockedFolderItemMeta.get(rec.id);
      if (!currentMeta) throw new Error('Desbloqueie a pasta para renomear este arquivo.');
      const nextMeta: VaultItemMetadata = {
        ...currentMeta,
        name: trimmed,
        category: classifyMimeType(currentMeta.mimeType, trimmed),
      };
      const encMeta = await encryptJson(nextMeta, fk, AAD.folderItemMeta(rec.folderId, rec.id));
      rec.encryptedMeta = bytesToBase64(encMeta);
      this.unlockedFolderItemMeta.set(rec.id, nextMeta);
    } else if (rec.meta) {
      rec.meta = {
        ...rec.meta,
        name: trimmed,
        category: classifyMimeType(rec.meta.mimeType, trimmed),
      };
    }

    rec.updatedAt = new Date().toISOString();
    await this.persistManifestAndHeader();
  }

  /**
   * Move um item para outra pasta. Se a chave de criptografia de origem e destino
   * forem diferentes (ex.: Raiz <-> Pasta Protegida ou Pasta Protegida A -> B),
   * re-criptografa o blob, a miniatura e os metadados automaticamente com a nova chave!
   */
  public async moveItem(itemId: string, targetFolderId: string | null): Promise<void> {
    await this.moveItems([itemId], targetFolderId);
  }

  /**
   * Move vários arquivos em lote para uma pasta de destino, persistindo o manifesto
   * criptografado uma única vez ao final da operação para máxima performance no Google Drive.
   */
  public async moveItems(
    itemIds: string[],
    targetFolderId: string | null,
    onProgress?: (current: number, total: number, label: string) => void
  ): Promise<number> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const uniqueIds = Array.from(new Set(itemIds));
    if (uniqueIds.length === 0) return 0;

    const targetFolder = this.getFolderById(targetFolderId);
    const targetProtected = Boolean(targetFolder?.isProtected);
    if (this.findLockedFolderInChain(targetFolderId) !== null) {
      throw new Error('A pasta de destino está trancada. Desbloqueie-a antes de mover arquivos para ela.');
    }
    const targetKey = this.keyManager.resolveKeyForFolder(targetFolderId, targetProtected);

    let movedCount = 0;
    for (let i = 0; i < uniqueIds.length; i++) {
      const itemId = uniqueIds[i];
      const rec = this.manifest.items.find((it) => it.id === itemId);
      if (!rec || rec.folderId === targetFolderId) continue;

      const label = this.unlockedFolderItemMeta.get(rec.id)?.name ?? rec.meta?.name ?? rec.blobFileName;
      onProgress?.(i + 1, uniqueIds.length, label);

      const sourceFolder = this.getFolderById(rec.folderId);
      const sourceProtected = Boolean(sourceFolder?.isProtected);
      const sourceKey = this.keyManager.resolveKeyForFolder(rec.folderId, sourceProtected);

      const needsRekey = sourceProtected || targetProtected;
      if (needsRekey && sourceKey !== targetKey) {
        await this.reencryptSingleItem(rec, sourceKey, targetKey, targetProtected, targetFolderId);
      }

      rec.folderId = targetFolderId;
      rec.updatedAt = new Date().toISOString();
      this.cache.evictItem(rec.id);
      movedCount++;
    }

    if (movedCount > 0) {
      await this.persistManifestAndHeader();
    }
    return movedCount;
  }

  private async reencryptSingleItem(
    rec: VaultItemRecord,
    oldKey: CryptoKey,
    newKey: CryptoKey,
    targetIsProtected: boolean,
    targetFolderId: string | null
  ): Promise<void> {
    const encBlob = await this.adapter.readFile(rec.blobFileName);
    if (!encBlob) throw new Error(`Blob ausente para re-criptografia: ${rec.blobFileName}`);

    const plainBlob = await decryptBytes(encBlob, oldKey, AAD.itemBlob(rec.id));
    const nextEncBlob = await encryptBytes(plainBlob, newKey, AAD.itemBlob(rec.id));
    plainBlob.fill(0);

    await this.adapter.writeFile(rec.blobFileName, nextEncBlob);
    rec.encryptedSize = nextEncBlob.byteLength;
    rec.sha256Ciphertext = await sha256Hex(nextEncBlob);

    if (rec.thumbFileName) {
      const encThumb = await this.adapter.readFile(rec.thumbFileName);
      if (encThumb) {
        const plainThumb = await decryptBytes(encThumb, oldKey, AAD.itemThumb(rec.id));
        const nextEncThumb = await encryptBytes(plainThumb, newKey, AAD.itemThumb(rec.id));
        plainThumb.fill(0);
        await this.adapter.writeFile(rec.thumbFileName, nextEncThumb);
        rec.encryptedThumbSize = nextEncThumb.byteLength;
      }
    }

    const currentMeta = this.unlockedFolderItemMeta.get(rec.id) ?? rec.meta;
    if (currentMeta) {
      if (targetIsProtected && targetFolderId) {
        const encMeta = await encryptJson(
          currentMeta,
          newKey,
          AAD.folderItemMeta(targetFolderId, rec.id)
        );
        rec.encryptedMeta = bytesToBase64(encMeta);
        delete rec.meta;
        this.unlockedFolderItemMeta.set(rec.id, currentMeta);
      } else {
        rec.meta = currentMeta;
        delete rec.encryptedMeta;
        this.unlockedFolderItemMeta.delete(rec.id);
      }
    }
  }

  public async deleteItem(itemId: string): Promise<void> {
    await this.deleteItems([itemId]);
  }

  /**
   * Exclui vários arquivos em lote, removendo seus blobs/miniaturas e salvando o manifesto
   * uma única vez ao final.
   */
  public async deleteItems(
    itemIds: string[],
    onProgress?: (current: number, total: number, label: string) => void
  ): Promise<number> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const targetSet = new Set(itemIds);
    const toRemove = this.manifest.items.filter((it) => targetSet.has(it.id));
    if (toRemove.length === 0) return 0;

    const deletedIds = new Set<string>();
    for (let i = 0; i < toRemove.length; i++) {
      const rec = toRemove[i];
      const label = this.unlockedFolderItemMeta.get(rec.id)?.name ?? rec.meta?.name ?? rec.blobFileName;
      onProgress?.(i + 1, toRemove.length, label);

      await this.adapter.deleteFile(rec.blobFileName);
      if (rec.thumbFileName) {
        await this.adapter.deleteFile(rec.thumbFileName);
      }
      this.cache.evictItem(rec.id);
      this.unlockedFolderItemMeta.delete(rec.id);
      deletedIds.add(rec.id);
    }

    this.manifest.items = this.manifest.items.filter((it) => !deletedIds.has(it.id));
    await this.persistManifestAndHeader({ deletedItemIds: deletedIds });
    return deletedIds.size;
  }

  // ---------------------------------------------------------------------------
  // Alterar Master Password (Re-criptografia em Lote + Rollback Seguro)
  // ---------------------------------------------------------------------------

  /**
   * Altera a Master Password executando rotação completa de chave (nova MVK + novos IVs):
   * 1. Valida a senha atual.
   * 2. Re-criptografa em lote todos os blobs/miniaturas controlados pela MVK em arquivos
   *    versionados (`_r<versão>`) sem sobrescrever os blobs antigos.
   * 3. Salva o novo manifesto e faz o commit do novo cabeçalho.
   * 4. Em caso de QUALQUER erro antes do commit final, executa ROLLBACK automático:
   *    restaura o manifesto anterior (se alterado) e remove todos os blobs staged,
   *    preservando integralmente o acesso com a senha antiga.
   */
  public async changeMasterPassword(
    currentPassword: string,
    newPassword: string,
    onProgress?: (progress: PasswordRotationProgress) => void
  ): Promise<{ nextRecoveryKey: string; reencryptedItemsCount: number }> {
    if (!this.header || !this.manifest) {
      throw new Error('Cofre bloqueado.');
    }

    onProgress?.({
      phase: 'preparing',
      current: 0,
      total: 1,
      currentLabel: 'Validando Master Password atual...',
    });

    const isCurrentValid = await this.keyManager.verifyMasterPassword(this.header, currentPassword);
    if (!isCurrentValid) {
      throw new Error('Master Password atual incorreta.');
    }

    const oldHeader = structuredClone(this.header);
    const oldManifest = structuredClone(this.manifest);
    const oldMasterKey = this.keyManager.getMasterKey();
    const oldEncryptedManifest = await this.adapter.readFile(MANIFEST_FILE_NAME);

    const { nextMasterKey, nextHeader, nextRecoveryKey } =
      await this.keyManager.prepareKeyRotation(oldHeader, newPassword);
    const rev = nextHeader.manifestVersion;

    // Apenas itens que usam MVK precisam de re-criptografia (pastas com senha usam FolderKey isolada)
    const protectedFolderIds = new Set(
      this.manifest.folders.filter((f) => f.isProtected).map((f) => f.id)
    );
    const candidateManifest = structuredClone(this.manifest);
    const mvkItems = candidateManifest.items.filter(
      (it) => !(it.folderId && protectedFolderIds.has(it.folderId))
    );

    const stagedFilesCreated: string[] = [];
    const oldFilesToDeleteAfterCommit: string[] = [];
    let manifestOverwritten = false;

    try {
      const total = Math.max(1, mvkItems.length);
      for (let i = 0; i < mvkItems.length; i++) {
        const item = mvkItems[i];
        onProgress?.({
          phase: 'reencrypting',
          current: i + 1,
          total,
          currentLabel: item.meta?.name ?? item.blobFileName,
        });

        // Re-criptografa blob principal para um novo arquivo versionado (staging seguro)
        const oldBlobBytes = await this.adapter.readFile(item.blobFileName);
        if (!oldBlobBytes) {
          throw new Error(`Blob original ausente durante rotação: ${item.blobFileName}`);
        }
        const plainBlob = await decryptBytes(oldBlobBytes, oldMasterKey, AAD.itemBlob(item.id));
        const newBlobBytes = await encryptBytes(plainBlob, nextMasterKey, AAD.itemBlob(item.id));
        plainBlob.fill(0);

        const stagedBlobName = `blob_${item.id}_r${rev}.mvb`;
        await this.adapter.writeFile(stagedBlobName, newBlobBytes);
        stagedFilesCreated.push(stagedBlobName);
        oldFilesToDeleteAfterCommit.push(item.blobFileName);

        item.blobFileName = stagedBlobName;
        item.encryptedSize = newBlobBytes.byteLength;
        item.sha256Ciphertext = await sha256Hex(newBlobBytes);

        // Re-criptografa miniatura, se existir
        if (item.thumbFileName) {
          const oldThumbBytes = await this.adapter.readFile(item.thumbFileName);
          if (oldThumbBytes) {
            const plainThumb = await decryptBytes(
              oldThumbBytes,
              oldMasterKey,
              AAD.itemThumb(item.id)
            );
            const newThumbBytes = await encryptBytes(
              plainThumb,
              nextMasterKey,
              AAD.itemThumb(item.id)
            );
            plainThumb.fill(0);

            const stagedThumbName = `thumb_${item.id}_r${rev}.mvt`;
            await this.adapter.writeFile(stagedThumbName, newThumbBytes);
            stagedFilesCreated.push(stagedThumbName);
            oldFilesToDeleteAfterCommit.push(item.thumbFileName);

            item.thumbFileName = stagedThumbName;
            item.encryptedThumbSize = newThumbBytes.byteLength;
          }
        }
      }

      onProgress?.({
        phase: 'committing',
        current: total,
        total,
        currentLabel: 'Gravando novo manifesto e cabeçalho criptográfico...',
      });

      candidateManifest.updatedAt = new Date().toISOString();
      const nextEncryptedManifest = await encryptJson(
        candidateManifest,
        nextMasterKey,
        AAD.manifest(nextHeader.vaultId)
      );
      nextHeader.manifestChecksum = await sha256Hex(nextEncryptedManifest);
      nextHeader.updatedAt = candidateManifest.updatedAt;

      await this.adapter.writeFile(MANIFEST_FILE_NAME, nextEncryptedManifest);
      manifestOverwritten = true;
      await this.writeHeader(nextHeader);

      // Commit bem-sucedido! Atualiza estado em memória e limpa blobs obsoletos.
      this.keyManager.commitRotatedMasterKey(nextMasterKey);
      this.header = nextHeader;
      this.manifest = candidateManifest;
      this.lastSyncedAt = nextHeader.updatedAt;

      onProgress?.({
        phase: 'cleanup',
        current: total,
        total,
        currentLabel: 'Removendo versões antigas dos blobs...',
      });

      for (const oldFile of oldFilesToDeleteAfterCommit) {
        await this.adapter.deleteFile(oldFile).catch(() => {});
      }

      onProgress?.({
        phase: 'done',
        current: total,
        total,
        currentLabel: 'Master Password atualizada com sucesso!',
      });

      return { nextRecoveryKey, reencryptedItemsCount: mvkItems.length };
    } catch (error) {
      // ROLLBACK SEGURO: restaura manifesto antigo e remove todos os blobs staged
      onProgress?.({
        phase: 'rolling-back',
        current: 0,
        total: Math.max(1, stagedFilesCreated.length),
        currentLabel: 'Erro detectado — executando rollback seguro...',
      });

      if (manifestOverwritten && oldEncryptedManifest) {
        await this.adapter.writeFile(MANIFEST_FILE_NAME, oldEncryptedManifest).catch(() => {});
      }
      await this.writeHeader(oldHeader).catch(() => {});

      for (let i = 0; i < stagedFilesCreated.length; i++) {
        await this.adapter.deleteFile(stagedFilesCreated[i]).catch(() => {});
      }

      this.header = oldHeader;
      this.manifest = oldManifest;

      throw new Error(
        `Falha ao alterar Master Password (rollback concluído com segurança, cofre preservado): ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Integridade, Arquivos Órfãos e Backup Local `.myvault`
  // ---------------------------------------------------------------------------

  public async checkIntegrity(): Promise<IntegrityReport> {
    if (!this.manifest) throw new Error('Cofre bloqueado.');
    const remoteFiles = await this.adapter.listFiles();
    const remoteByName = new Map(remoteFiles.map((f) => [f.name, f]));

    const expectedNames = new Set<string>([HEADER_FILE_NAME, MANIFEST_FILE_NAME]);
    const missingBlobs: IntegrityReport['missingBlobs'] = [];

    for (const item of this.manifest.items) {
      expectedNames.add(item.blobFileName);
      if (!remoteByName.has(item.blobFileName)) {
        missingBlobs.push({
          itemId: item.id,
          fileName: item.blobFileName,
          nameHint:
            this.unlockedFolderItemMeta.get(item.id)?.name ??
            item.meta?.name ??
            'Item em pasta trancada',
        });
      }
      if (item.thumbFileName) {
        expectedNames.add(item.thumbFileName);
        if (!remoteByName.has(item.thumbFileName)) {
          missingBlobs.push({
            itemId: item.id,
            fileName: item.thumbFileName,
            nameHint: `Miniatura de ${item.meta?.name ?? item.id.slice(0, 8)}`,
          });
        }
      }
    }

    const orphanBlobs = remoteFiles.filter((f) => !expectedNames.has(f.name));
    const checkedAt = new Date().toISOString();
    this.lastSyncedAt = checkedAt;

    return {
      checkedAt,
      totalManifestItems: this.manifest.items.length,
      totalRemoteBlobs: remoteFiles.filter(
        (f) => f.name !== HEADER_FILE_NAME && f.name !== MANIFEST_FILE_NAME
      ).length,
      missingBlobs,
      orphanBlobs,
      healthy: missingBlobs.length === 0 && orphanBlobs.length === 0,
    };
  }

  public async deleteOrphanFiles(fileNames: string[]): Promise<number> {
    let removed = 0;
    for (const name of fileNames) {
      if (name === HEADER_FILE_NAME || name === MANIFEST_FILE_NAME) continue;
      await this.adapter.deleteFile(name);
      removed++;
    }
    return removed;
  }

  /**
   * Exporta um Backup Local Criptografado (`.myvault`) contendo o cabeçalho, manifesto
   * criptografado e todos os blobs/miniaturas criptografados com verificação SHA-256.
   */
  public async exportBackup(
    onProgress?: (current: number, total: number, label: string) => void
  ): Promise<{ bytes: Uint8Array; fileName: string; payloadSha256: string; blobCount: number }> {
    if (!this.header || !this.manifest) {
      throw new Error('Desbloqueie o cofre para gerar um backup.');
    }

    // Atualiza data do último backup no manifesto antes de exportar
    this.manifest.lastBackupAt = new Date().toISOString();
    await this.persistManifestAndHeader();

    const manifestBytes = await this.adapter.readFile(MANIFEST_FILE_NAME);
    if (!manifestBytes) {
      throw new Error('Manifesto criptografado indisponível para exportação.');
    }

    const blobNames: string[] = [];
    for (const item of this.manifest.items) {
      blobNames.push(item.blobFileName);
      if (item.thumbFileName) blobNames.push(item.thumbFileName);
    }

    const blobs: Array<{ name: string; data: Uint8Array }> = [];
    for (let i = 0; i < blobNames.length; i++) {
      const name = blobNames[i];
      onProgress?.(i + 1, blobNames.length + 1, `Coletando blob cifrado (${i + 1}/${blobNames.length})`);
      const data = await this.adapter.readFile(name);
      if (data) {
        blobs.push({ name, data });
      }
    }

    const pkg = await createEncryptedBackupPackage({
      header: this.header,
      manifestBytes,
      blobs,
      onProgress,
    });

    const stamp = new Date().toISOString().slice(0, 10);
    return {
      ...pkg,
      fileName: `myvault-backup-${stamp}.myvault`,
    };
  }

  /**
   * Importa um arquivo `.myvault`, validando integralmente o SHA-256 de todos os blobs
   * antes de restaurá-los no armazenamento atual.
   */
  public async importBackup(
    packageBytes: Uint8Array,
    onProgress?: (current: number, total: number, label: string) => void
  ): Promise<{ vaultId: string; restoredBlobs: number; exportedAt: string }> {
    await this.adapter.ensureReady();
    const parsed = await parseAndVerifyBackupPackage(packageBytes, onProgress);

    for (let i = 0; i < parsed.blobs.length; i++) {
      const blob = parsed.blobs[i];
      onProgress?.(
        i + 1,
        parsed.blobs.length + 2,
        `Restaurando blob criptografado (${i + 1}/${parsed.blobs.length})`
      );
      await this.adapter.writeFile(blob.name, blob.data);
    }

    onProgress?.(parsed.blobs.length + 1, parsed.blobs.length + 2, 'Restaurando manifesto cifrado');
    await this.adapter.writeFile(MANIFEST_FILE_NAME, parsed.manifestBytes);

    onProgress?.(parsed.blobs.length + 2, parsed.blobs.length + 2, 'Restaurando cabeçalho');
    await this.writeHeader(parsed.metadata.header);

    // Bloqueia o cofre para que o usuário desbloqueie com a Master Password do backup restaurado
    this.lock();
    this.header = parsed.metadata.header;

    return {
      vaultId: parsed.metadata.vaultId,
      restoredBlobs: parsed.blobs.length,
      exportedAt: parsed.metadata.exportedAt,
    };
  }
}
