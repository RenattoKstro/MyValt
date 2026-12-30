/**
 * Tipos de domínio do MyVault — Cofre Zero-Knowledge.
 *
 * IMPORTANTE: Nenhum tipo aqui armazena senhas em plaintext.
 * Chaves criptográficas (`CryptoKey`) existem apenas em memória no `KeyManager`.
 */

export type StorageBackendType = 'google-drive' | 'local';
export type DriveStorageMode = 'appdata' | 'folder';

export type MediaCategory = 'image' | 'video' | 'document' | 'audio' | 'other';
export type ThemeMode = 'light' | 'dark' | 'oled';
export type AutoLockMinutes = 1 | 5 | 15 | 0; // 0 = apenas ao trocar de aba / manual
export type ThumbnailQuality = 'low' | 'medium' | 'high';
export type ViewMode = 'grid' | 'list';
export type SortField = 'updatedAt' | 'name' | 'size';
export type SortDirection = 'asc' | 'desc';

export interface KdfParams {
  algorithm: 'PBKDF2-SHA256';
  iterations: number;
}

export type DecoyNoteTag = 'Pessoal' | 'Trabalho' | 'Listas' | 'Ideias';

export interface DecoyNote {
  id: string;
  title: string;
  content: string;
  tag: DecoyNoteTag;
  pinned: boolean;
  updatedAt: string;
}

export interface DecoyNotesPayload {
  version: 1;
  notes: DecoyNote[];
}

export interface DecoyConfig {
  salt: string; // Base64 (16 bytes)
  iterations: number;
  encryptedPayload: string; // Base64 (envelope MVEC cifrado com chave derivada do PIN falso)
}

/**
 * Cabeçalho público (não-sensível) armazenado no Google Drive / IndexedDB.
 * Contém apenas salts aleatórios, parâmetros KDF e a Master Vault Key (MVK)
 * encapsulada (wrapped) por AES-256-GCM. Nunca contém nomes de arquivos ou senhas.
 */
export interface VaultHeader {
  magic: 'MYVAULT_HEADER';
  version: 1;
  vaultId: string;
  createdAt: string;
  updatedAt: string;
  kdf: KdfParams;
  masterSalt: string; // Base64 (16 bytes)
  wrappedMvkByPassword: string; // Base64 (envelope MVEC)
  recoverySalt: string; // Base64 (16 bytes)
  wrappedMvkByRecovery: string; // Base64 (envelope MVEC)
  manifestVersion: number;
  manifestChecksum: string; // SHA-256 hex do manifesto criptografado
  /** Configuração criptografada opcional do PIN Falso (abre app de Notas chamariz) */
  decoy?: DecoyConfig;
}

export interface FolderProtection {
  salt: string; // Base64 (16 bytes)
  iterations: number;
  wrappedFolderKey: string; // Base64 (envelope MVEC da chave de 256-bit isolada da pasta)
}

export interface VaultFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  isProtected: boolean;
  protection?: FolderProtection;
}

/**
 * Metadados sensíveis de um arquivo armazenado no cofre.
 */
export interface VaultItemMetadata {
  name: string;
  mimeType: string;
  size: number;
  category: MediaCategory;
  width?: number;
  height?: number;
  duration?: number;
  notes?: string;
}

/**
 * Entrada de item persistida no manifesto criptografado.
 * Para itens dentro de pastas com senha, `encryptedMeta` protege até mesmo
 * nome/MIME/tamanho com a chave isolada daquela pasta (`FolderKey`),
 * enquanto `meta` fica omitido até a pasta ser desbloqueada.
 */
export interface VaultItemRecord {
  id: string;
  folderId: string | null;
  blobFileName: string; // Nome opaco no storage: blob_<id>.mvb
  thumbFileName?: string; // Nome opaco no storage: thumb_<id>.mvt
  encryptedSize: number; // Tamanho do ciphertext no storage
  encryptedThumbSize?: number;
  sha256Ciphertext: string; // Checksum SHA-256 do blob criptografado para integridade
  createdAt: string;
  updatedAt: string;
  /** Presente para itens no cofre raiz ou pastas sem senha */
  meta?: VaultItemMetadata;
  /** Presente para itens em pastas protegidas por senha (criptografado com FolderKey) */
  encryptedMeta?: string;
}

/**
 * Manifesto interno do cofre — sempre persistido 100% criptografado com MVK.
 */
export interface VaultManifest {
  version: 1;
  vaultId: string;
  updatedAt: string;
  lastBackupAt?: string;
  folders: VaultFolder[];
  items: VaultItemRecord[];
  /** Configurações de segurança sincronizadas (não-secretas) */
  sharingDisabled: boolean; // Compartilhamento externo desativado por padrão
}

/**
 * Visão de item pronta para a UI (após descriptografia de metadados quando aplicável).
 */
export interface DecryptedVaultItem {
  id: string;
  folderId: string | null;
  blobFileName: string;
  thumbFileName?: string;
  encryptedSize: number;
  encryptedThumbSize?: number;
  sha256Ciphertext: string;
  createdAt: string;
  updatedAt: string;
  meta: VaultItemMetadata;
  isFromProtectedFolder: boolean;
}

export interface VaultSettings {
  theme: ThemeMode;
  discreteMode: boolean;
  autoLockMinutes: AutoLockMinutes;
  lockOnTabHide: boolean;
  enableThumbnails: boolean;
  thumbnailQuality: ThumbnailQuality;
  thumbnailMaxDimension: 320 | 480;
  memoryCacheLimitMB: 32 | 64 | 128 | 256;
  googleClientId: string;
  driveStorageMode: DriveStorageMode;
  preferredBackend: StorageBackendType;
  rememberConnection: boolean;
  hasConnectedBefore: boolean;
  lastGoogleEmail: string;
}

export const DEFAULT_SETTINGS: VaultSettings = {
  theme: 'dark',
  discreteMode: false,
  autoLockMinutes: 5,
  lockOnTabHide: false,
  enableThumbnails: true,
  thumbnailQuality: 'medium',
  thumbnailMaxDimension: 320,
  memoryCacheLimitMB: 64,
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '',
  driveStorageMode: 'appdata',
  preferredBackend: 'google-drive',
  rememberConnection: true,
  hasConnectedBefore: false,
  lastGoogleEmail: '',
};

export interface GoogleAccountInfo {
  email: string;
  name: string;
  picture?: string;
}

export interface StorageQuota {
  usedBytes: number;
  totalBytes: number | null; // null = ilimitado / indisponível
  vaultUsedBytes: number;
}

export interface RemoteBlobEntry {
  remoteId: string;
  name: string;
  size: number;
  modifiedTime?: string;
}

export interface IntegrityReport {
  checkedAt: string;
  totalManifestItems: number;
  totalRemoteBlobs: number;
  missingBlobs: Array<{ itemId: string; fileName: string; nameHint: string }>;
  orphanBlobs: RemoteBlobEntry[];
  healthy: boolean;
}

export type OperationKind = 'upload' | 'download' | 'rekey' | 'backup' | 'move';
export type OperationStatus = 'queued' | 'processing' | 'done' | 'error' | 'cancelled';

export interface QueueOperation {
  id: string;
  kind: OperationKind;
  label: string;
  stage: string;
  progress: number; // 0..100
  status: OperationStatus;
  error?: string;
  bytesTotal?: number;
  startedAt: number;
  cancellable?: boolean;
}

export interface OperationLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  detail?: string;
}

export interface PasswordRotationProgress {
  phase: 'preparing' | 'reencrypting' | 'committing' | 'cleanup' | 'rolling-back' | 'done';
  current: number;
  total: number;
  currentLabel: string;
}
