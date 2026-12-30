/**
 * Gerenciador de Chaves em Memória (KeyManager) do MyVault.
 *
 * Responsabilidades:
 * - Manter a Master Vault Key (MVK) exclusivamente em memória RAM enquanto o cofre está aberto.
 * - Manter chaves isoladas por pasta protegida (`FolderKey`) em um `Map<folderId, CryptoKey>`.
 * - Nunca gravar chaves ou senhas em localStorage, sessionStorage, cookies ou IndexedDB.
 * - Permitir rebloqueio individual de pastas ou bloqueio imediato total do cofre.
 */

import type { FolderProtection, VaultHeader } from '../types/vault';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  SALT_BYTE_LENGTH,
  base64ToBytes,
  bytesToBase64,
  deriveKeyFromSecret,
  generateAesKey,
  generateId,
  generateRecoveryKey,
  normalizeRecoveryKey,
  randomBytes,
  unwrapSymmetricKey,
  wrapSymmetricKey,
} from './cryptoService';

export const AAD = {
  mvkPassword: (vaultId: string) => `myvault:v1:mvk:password:${vaultId}`,
  mvkRecovery: (vaultId: string) => `myvault:v1:mvk:recovery:${vaultId}`,
  manifest: (vaultId: string) => `myvault:v1:manifest:${vaultId}`,
  folderKey: (folderId: string) => `myvault:v1:folder-key:${folderId}`,
  folderItemMeta: (folderId: string, itemId: string) => `myvault:v1:folder-meta:${folderId}:${itemId}`,
  itemBlob: (itemId: string) => `myvault:v1:blob:${itemId}`,
  itemThumb: (itemId: string) => `myvault:v1:thumb:${itemId}`,
  decoyPayload: (vaultId: string) => `myvault:v1:decoy:${vaultId}`,
} as const;

export interface CreatedVaultCryptoBundle {
  header: VaultHeader;
  recoveryKey: string;
}

export class KeyManager {
  private masterKey: CryptoKey | null = null;
  private vaultId: string | null = null;
  private readonly folderKeys = new Map<string, CryptoKey>();

  public get isUnlocked(): boolean {
    return this.masterKey !== null;
  }

  public get currentVaultId(): string | null {
    return this.vaultId;
  }

  public getMasterKey(): CryptoKey {
    if (!this.masterKey) {
      throw new Error('Cofre bloqueado: Master Vault Key indisponível em memória.');
    }
    return this.masterKey;
  }

  public isFolderUnlocked(folderId: string): boolean {
    return this.folderKeys.has(folderId);
  }

  public getUnlockedFolderIds(): string[] {
    return Array.from(this.folderKeys.keys());
  }

  public getFolderKey(folderId: string): CryptoKey | null {
    return this.folderKeys.get(folderId) ?? null;
  }

  /**
   * Resolve a chave efetiva para criptografar/descriptografar itens de uma pasta:
   * - Se a pasta for protegida por senha individual, exige a `FolderKey` isolada em memória.
   * - Caso contrário, usa a `Master Vault Key` (MVK).
   */
  public resolveKeyForFolder(folderId: string | null, isProtected: boolean): CryptoKey {
    if (folderId && isProtected) {
      const fk = this.folderKeys.get(folderId);
      if (!fk) {
        throw new Error('Esta pasta está trancada. Desbloqueie-a com a senha individual primeiro.');
      }
      return fk;
    }
    return this.getMasterKey();
  }

  /**
   * Inicializa um novo cofre gerando MVK aleatória (256-bit), Recovery Key e cabeçalho público.
   * A MVK fica imediatamente carregada em memória (não-extractable após o wrapping).
   */
  public async initializeNewVault(
    masterPassword: string,
    iterations: number = DEFAULT_PBKDF2_ITERATIONS
  ): Promise<CreatedVaultCryptoBundle> {
    const vaultId = generateId();
    const masterSalt = randomBytes(SALT_BYTE_LENGTH);
    const recoverySalt = randomBytes(SALT_BYTE_LENGTH);
    const recoveryKey = generateRecoveryKey();

    // MVK gerada como extractable apenas durante o setup para wrapping duplo (Senha + Recovery)
    const extractableMvk = await generateAesKey(true);
    const masterKek = await deriveKeyFromSecret(masterPassword, masterSalt, iterations);
    const recoveryKek = await deriveKeyFromSecret(
      normalizeRecoveryKey(recoveryKey),
      recoverySalt,
      iterations
    );

    const wrappedMvkByPassword = await wrapSymmetricKey(
      extractableMvk,
      masterKek,
      AAD.mvkPassword(vaultId)
    );
    const wrappedMvkByRecovery = await wrapSymmetricKey(
      extractableMvk,
      recoveryKek,
      AAD.mvkRecovery(vaultId)
    );

    // Recarrega a MVK como não-extractable em memória
    const nonExtractableMvk = await unwrapSymmetricKey(
      wrappedMvkByPassword,
      masterKek,
      AAD.mvkPassword(vaultId),
      false
    );

    const now = new Date().toISOString();
    const header: VaultHeader = {
      magic: 'MYVAULT_HEADER',
      version: 1,
      vaultId,
      createdAt: now,
      updatedAt: now,
      kdf: {
        algorithm: 'PBKDF2-SHA256',
        iterations,
      },
      masterSalt: bytesToBase64(masterSalt),
      wrappedMvkByPassword,
      recoverySalt: bytesToBase64(recoverySalt),
      wrappedMvkByRecovery,
      manifestVersion: 1,
      manifestChecksum: '',
    };

    this.masterKey = nonExtractableMvk;
    this.vaultId = vaultId;
    this.folderKeys.clear();

    return { header, recoveryKey };
  }

  /**
   * Desbloqueia o cofre usando a Master Password / PIN.
   */
  public async unlockWithPassword(header: VaultHeader, masterPassword: string): Promise<void> {
    const salt = base64ToBytes(header.masterSalt);
    const kek = await deriveKeyFromSecret(masterPassword, salt, header.kdf.iterations);
    const mvk = await unwrapSymmetricKey(
      header.wrappedMvkByPassword,
      kek,
      AAD.mvkPassword(header.vaultId),
      false
    );
    this.masterKey = mvk;
    this.vaultId = header.vaultId;
    this.folderKeys.clear();
  }

  /**
   * Verifica se a Master Password informada corresponde ao cabeçalho atual sem alterar o estado.
   */
  public async verifyMasterPassword(header: VaultHeader, masterPassword: string): Promise<boolean> {
    try {
      const salt = base64ToBytes(header.masterSalt);
      const kek = await deriveKeyFromSecret(masterPassword, salt, header.kdf.iterations);
      await unwrapSymmetricKey(
        header.wrappedMvkByPassword,
        kek,
        AAD.mvkPassword(header.vaultId),
        false
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Desbloqueia o cofre usando a Recovery Key e gera um novo cabeçalho protegido
   * com a nova Master Password (sem perder o acesso aos arquivos já criptografados).
   */
  public async recoverWithRecoveryKey(
    header: VaultHeader,
    recoveryKeyInput: string,
    newMasterPassword: string
  ): Promise<VaultHeader> {
    const recoverySalt = base64ToBytes(header.recoverySalt);
    const recoveryKek = await deriveKeyFromSecret(
      normalizeRecoveryKey(recoveryKeyInput),
      recoverySalt,
      header.kdf.iterations
    );

    // Desencapsula a MVK como extractable apenas para re-encapsulá-la na nova senha
    const extractableMvk = await unwrapSymmetricKey(
      header.wrappedMvkByRecovery,
      recoveryKek,
      AAD.mvkRecovery(header.vaultId),
      true
    );

    const newMasterSalt = randomBytes(SALT_BYTE_LENGTH);
    const newMasterKek = await deriveKeyFromSecret(
      newMasterPassword,
      newMasterSalt,
      header.kdf.iterations
    );

    const newWrappedMvkByPassword = await wrapSymmetricKey(
      extractableMvk,
      newMasterKek,
      AAD.mvkPassword(header.vaultId)
    );

    const runtimeMvk = await unwrapSymmetricKey(
      newWrappedMvkByPassword,
      newMasterKek,
      AAD.mvkPassword(header.vaultId),
      false
    );

    this.masterKey = runtimeMvk;
    this.vaultId = header.vaultId;
    this.folderKeys.clear();

    return {
      ...header,
      updatedAt: new Date().toISOString(),
      masterSalt: bytesToBase64(newMasterSalt),
      wrappedMvkByPassword: newWrappedMvkByPassword,
    };
  }

  /**
   * Cria material criptográfico para rotação completa de Master Key (nova MVK + novo salt + nova Recovery Key).
   * Retorna a nova `CryptoKey` e o novo `VaultHeader` candidato antes do commit final.
   */
  public async prepareKeyRotation(
    currentHeader: VaultHeader,
    newMasterPassword: string
  ): Promise<{
    nextMasterKey: CryptoKey;
    nextHeader: VaultHeader;
    nextRecoveryKey: string;
  }> {
    const iterations = currentHeader.kdf.iterations;
    const newMasterSalt = randomBytes(SALT_BYTE_LENGTH);
    const newRecoverySalt = randomBytes(SALT_BYTE_LENGTH);
    const nextRecoveryKey = generateRecoveryKey();

    const extractableNewMvk = await generateAesKey(true);
    const newMasterKek = await deriveKeyFromSecret(newMasterPassword, newMasterSalt, iterations);
    const newRecoveryKek = await deriveKeyFromSecret(
      normalizeRecoveryKey(nextRecoveryKey),
      newRecoverySalt,
      iterations
    );

    const wrappedMvkByPassword = await wrapSymmetricKey(
      extractableNewMvk,
      newMasterKek,
      AAD.mvkPassword(currentHeader.vaultId)
    );
    const wrappedMvkByRecovery = await wrapSymmetricKey(
      extractableNewMvk,
      newRecoveryKek,
      AAD.mvkRecovery(currentHeader.vaultId)
    );

    const nextMasterKey = await unwrapSymmetricKey(
      wrappedMvkByPassword,
      newMasterKek,
      AAD.mvkPassword(currentHeader.vaultId),
      false
    );

    const nextHeader: VaultHeader = {
      ...currentHeader,
      updatedAt: new Date().toISOString(),
      masterSalt: bytesToBase64(newMasterSalt),
      wrappedMvkByPassword,
      recoverySalt: bytesToBase64(newRecoverySalt),
      wrappedMvkByRecovery,
      manifestVersion: currentHeader.manifestVersion + 1,
    };

    return { nextMasterKey, nextHeader, nextRecoveryKey };
  }

  /**
   * Efetiva a nova Master Key em memória após o commit seguro da rotação.
   */
  public commitRotatedMasterKey(nextMasterKey: CryptoKey): void {
    this.masterKey = nextMasterKey;
  }

  /**
   * Cria proteção isolada para uma pasta (nova FolderKey 256-bit independente da MVK).
   * A pasta já inicia desbloqueada na sessão atual.
   */
  public async createFolderProtection(
    folderId: string,
    folderPassword: string,
    iterations: number = DEFAULT_PBKDF2_ITERATIONS
  ): Promise<{ protection: FolderProtection; folderKey: CryptoKey }> {
    const salt = randomBytes(SALT_BYTE_LENGTH);
    const extractableFk = await generateAesKey(true);
    const folderKek = await deriveKeyFromSecret(folderPassword, salt, iterations);

    const wrappedFolderKey = await wrapSymmetricKey(
      extractableFk,
      folderKek,
      AAD.folderKey(folderId)
    );

    const runtimeFk = await unwrapSymmetricKey(
      wrappedFolderKey,
      folderKek,
      AAD.folderKey(folderId),
      false
    );

    this.folderKeys.set(folderId, runtimeFk);

    return {
      protection: {
        salt: bytesToBase64(salt),
        iterations,
        wrappedFolderKey,
      },
      folderKey: runtimeFk,
    };
  }

  /**
   * Desbloqueia uma pasta protegida usando sua senha individual.
   */
  public async unlockFolder(
    folderId: string,
    protection: FolderProtection,
    folderPassword: string
  ): Promise<CryptoKey> {
    const salt = base64ToBytes(protection.salt);
    const folderKek = await deriveKeyFromSecret(folderPassword, salt, protection.iterations);
    const fk = await unwrapSymmetricKey(
      protection.wrappedFolderKey,
      folderKek,
      AAD.folderKey(folderId),
      false
    );
    this.folderKeys.set(folderId, fk);
    return fk;
  }

  /**
   * Rebloqueia uma pasta individual removendo sua chave da memória.
   */
  public lockFolder(folderId: string): void {
    this.folderKeys.delete(folderId);
  }

  /**
   * Bloqueia imediatamente o cofre inteiro, descartando MVK e todas as FolderKeys da memória.
   */
  public lockAll(): void {
    this.masterKey = null;
    this.vaultId = null;
    this.folderKeys.clear();
  }
}
