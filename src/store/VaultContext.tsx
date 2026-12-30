import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { generateId } from '../crypto/cryptoService';
import { HEADER_FILE_NAME, VaultEngine } from '../services/vaultEngine';
import { GoogleDriveAdapter } from '../storage/googleDriveAdapter';
import { LocalIndexedDbAdapter } from '../storage/localIndexedDbAdapter';
import type { VaultStorageAdapter } from '../storage/storageAdapter';
import {
  DEFAULT_SETTINGS,
  type DecoyNote,
  type DecryptedVaultItem,
  type DriveStorageMode,
  type GoogleAccountInfo,
  type IntegrityReport,
  type OperationLogEntry,
  type PasswordRotationProgress,
  type QueueOperation,
  type StorageBackendType,
  type StorageQuota,
  type VaultFolder,
  type VaultHeader,
  type VaultSettings,
} from '../types/vault';

const SETTINGS_STORAGE_KEY = 'myvault_ui_settings_v1';
const LEGACY_SETTINGS_STORAGE_KEY = 'myvalt_ui_settings_v1';

export type AppSection = 'vault' | 'backup' | 'settings';
export type ConnectionStage = 'disconnected' | 'connected-locked' | 'unlocked' | 'decoy';

function loadSavedSettings(): VaultSettings {
  try {
    const raw =
      localStorage.getItem(SETTINGS_STORAGE_KEY) ??
      localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VaultSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      googleClientId: parsed.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function persistSettings(settings: VaultSettings): void {
  try {
    // Apenas preferências não-sensíveis de UI são salvas em localStorage.
    // Nenhuma senha, token OAuth ou chave criptográfica jamais é gravada aqui.
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignora caso storage esteja restrito
  }
}

interface VaultContextValue {
  engine: VaultEngine;
  stage: ConnectionStage;
  isRestoringSession: boolean;
  isSyncing: boolean;
  backendType: StorageBackendType;
  storageLabel: string;
  account: GoogleAccountInfo | null;
  hasExistingVault: boolean;
  hasDecoyPin: boolean;
  decoyNotes: DecoyNote[];
  vaultHeader: VaultHeader | null;
  lastSyncedAt: string | null;
  lastBackupAt: string | null;
  quota: StorageQuota | null;
  integrityReport: IntegrityReport | null;

  settings: VaultSettings;
  updateSettings: (patch: Partial<VaultSettings>) => void;

  // Navegação e estado do cofre aberto
  section: AppSection;
  setSection: (s: AppSection) => void;
  selectedFolderId: string | null | 'ALL';
  setSelectedFolderId: (id: string | null | 'ALL') => void;
  folders: VaultFolder[];
  items: DecryptedVaultItem[];
  unlockedFolderIds: string[];
  revision: number;
  cacheUsedBytes: number;

  // Recovery Kit pendente de confirmação após criação/rotação
  pendingRecoveryKey: string | null;
  clearPendingRecoveryKey: () => void;

  // Conexão e autenticação
  connectLocalVault: () => Promise<void>;
  connectGoogleDrive: (
    prompt?: '' | 'consent' | 'select_account',
    overrideClientId?: string
  ) => Promise<void>;
  disconnectStorage: () => Promise<void>;
  refreshVaultPresence: () => Promise<void>;
  syncVault: (options?: { silent?: boolean }) => Promise<{ updated: boolean; addedItems: number }>;

  // Cofre (criar / desbloquear / recuperar / bloquear / PIN falso)
  createVault: (masterPassword: string) => Promise<string>;
  unlockVault: (masterPassword: string) => Promise<void>;
  recoverVault: (recoveryKey: string, newMasterPassword: string) => Promise<void>;
  lockVault: (reason?: string) => void;
  configureDecoyPin: (decoyPin: string) => Promise<void>;
  disableDecoyPin: () => Promise<void>;
  saveDecoyNotes: (notes: DecoyNote[]) => Promise<void>;

  // Pastas
  createFolder: (name: string, parentId: string | null, password?: string) => Promise<VaultFolder>;
  renameFolder: (folderId: string, newName: string) => Promise<void>;
  moveFolder: (folderId: string, targetParentId: string | null) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  unlockFolder: (folderId: string, password: string) => Promise<void>;
  lockFolder: (folderId: string) => void;
  protectExistingFolder: (folderId: string, password: string) => Promise<void>;

  // Arquivos / Fila de operações
  uploadFiles: (files: FileList | File[], folderId: string | null) => Promise<void>;
  renameItem: (itemId: string, newName: string) => Promise<void>;
  moveItem: (itemId: string, targetFolderId: string | null) => Promise<void>;
  moveItems: (itemIds: string[], targetFolderId: string | null) => Promise<number>;
  deleteItem: (itemId: string) => Promise<void>;
  deleteItems: (itemIds: string[]) => Promise<number>;
  downloadDecryptedItem: (item: DecryptedVaultItem) => Promise<void>;
  downloadDecryptedItems: (items: DecryptedVaultItem[]) => Promise<void>;

  // Backup, Integridade, Cache e Master Password
  refreshQuota: () => Promise<void>;
  runIntegrityCheck: () => Promise<IntegrityReport>;
  cleanupOrphans: (names: string[]) => Promise<number>;
  exportLocalBackup: () => Promise<{ fileName: string; payloadSha256: string; blobCount: number }>;
  importLocalBackup: (file: File) => Promise<{ restoredBlobs: number; exportedAt: string }>;
  changeMasterPassword: (
    currentPassword: string,
    newPassword: string,
    onProgress?: (p: PasswordRotationProgress) => void
  ) => Promise<string>;
  clearMemoryCache: () => void;
  switchDriveMode: (mode: DriveStorageMode) => Promise<void>;

  // Fila de operações e logs legíveis
  operations: QueueOperation[];
  logs: OperationLogEntry[];
  cancelOperation: (opId: string) => void;
  clearFinishedOperations: () => void;
  clearLogs: () => void;
  addLog: (level: OperationLogEntry['level'], message: string, detail?: string) => void;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export const VaultProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<VaultSettings>(() => loadSavedSettings());

  const [localAdapter] = useState(() => new LocalIndexedDbAdapter());
  const [driveAdapter] = useState(
    () => new GoogleDriveAdapter(settings.googleClientId, settings.driveStorageMode)
  );
  const [engine] = useState(() => new VaultEngine(localAdapter, settings.memoryCacheLimitMB));

  const [stage, setStage] = useState<ConnectionStage>('disconnected');
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(
    () => settings.rememberConnection && settings.hasConnectedBefore
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [backendType, setBackendType] = useState<StorageBackendType>('local');
  const [storageLabel, setStorageLabel] = useState<string>(localAdapter.storageLabel);
  const [account, setAccount] = useState<GoogleAccountInfo | null>(null);
  const [hasExistingVault, setHasExistingVault] = useState(false);
  const [vaultHeader, setVaultHeader] = useState<VaultHeader | null>(null);
  const [quota, setQuota] = useState<StorageQuota | null>(null);
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  const [section, setSection] = useState<AppSection>('vault');
  const [selectedFolderId, setSelectedFolderIdState] = useState<string | null | 'ALL'>('ALL');
  const selectedFolderIdRef = useRef<string | null | 'ALL'>('ALL');
  const [revision, setRevision] = useState(0);
  const [pendingRecoveryKey, setPendingRecoveryKey] = useState<string | null>(null);

  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [items, setItems] = useState<DecryptedVaultItem[]>([]);
  const [unlockedFolderIds, setUnlockedFolderIds] = useState<string[]>([]);
  const [decoyNotes, setDecoyNotes] = useState<DecoyNote[]>([]);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cacheUsedBytes, setCacheUsedBytes] = useState<number>(0);

  const [operations, setOperations] = useState<QueueOperation[]>([]);
  const [logs, setLogs] = useState<OperationLogEntry[]>([]);
  const abortControllersRef = useRef(new Map<string, AbortController>());
  const lastRemoteSyncAttemptRef = useRef<number>(0);

  // Disfarça o título da aba do navegador quando o PIN Falso (App de Notas) está ativo
  useEffect(() => {
    document.title =
      stage === 'decoy' ? 'Notas' : 'MyVault — Cofre Pessoal Zero-Knowledge';
  }, [stage]);

  const bump = useCallback(
    (folderOverride?: string | null | 'ALL') => {
      const activeFolder =
        folderOverride !== undefined ? folderOverride : selectedFolderIdRef.current;
      setFolders(engine.getFolders());
      // Respeita o isolamento: em 'ALL', itens de pastas protegidas NUNCA entram na lista!
      setItems(engine.getAccessibleItems(activeFolder));
      setUnlockedFolderIds(engine.keyManager.getUnlockedFolderIds());
      setLastBackupAt(engine.getManifest()?.lastBackupAt ?? null);
      setLastSyncedAt(engine.getLastSyncedAt());
      setCacheUsedBytes(engine.cache.usedBytes);
      setRevision((r) => r + 1);
    },
    [engine]
  );

  const setSelectedFolderId = useCallback(
    (nextId: string | null | 'ALL') => {
      selectedFolderIdRef.current = nextId;
      setSelectedFolderIdState(nextId);
      setItems(engine.getAccessibleItems(nextId));
    },
    [engine]
  );

  const addLog = useCallback(
    (level: OperationLogEntry['level'], message: string, detail?: string) => {
      setLogs((prev) => [
        {
          id: generateId(),
          timestamp: new Date().toISOString(),
          level,
          message,
          detail,
        },
        ...prev.slice(0, 79),
      ]);
    },
    []
  );

  // Aplica tema (light / dark / oled) no atributo data-theme do documento
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  // Atualiza limite do cache em RAM e configuração do GoogleDriveAdapter
  useEffect(() => {
    engine.cache.setLimitMB(settings.memoryCacheLimitMB);
    driveAdapter.configure(settings.googleClientId, settings.driveStorageMode);
  }, [engine, driveAdapter, settings.memoryCacheLimitMB, settings.googleClientId, settings.driveStorageMode]);

  const updateSettings = useCallback((patch: Partial<VaultSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      persistSettings(next);
      return next;
    });
  }, []);

  const refreshQuota = useCallback(async () => {
    try {
      const q = await engine.getAdapter().getQuota();
      setQuota(q);
    } catch {
      // Ignora erro temporário de cota
    }
  }, [engine]);

  const refreshVaultPresence = useCallback(async () => {
    const exists = await engine.hasExistingVault();
    setHasExistingVault(exists);
    if (exists) {
      const hdr = await engine.fetchHeader();
      setVaultHeader(hdr);
    } else {
      setVaultHeader(null);
    }
  }, [engine]);

  const attachAdapter = useCallback(
    async (adapter: VaultStorageAdapter) => {
      engine.setAdapter(adapter);
      setBackendType(adapter.backendType);
      setStorageLabel(adapter.storageLabel);
      setAccount(adapter.getAccountInfo());
      setIntegrityReport(null);
      selectedFolderIdRef.current = 'ALL';
      setSelectedFolderIdState('ALL');
      setSection('vault');
      await refreshVaultPresence();
      await refreshQuota();
      setStage('connected-locked');
      bump('ALL');
    },
    [engine, refreshVaultPresence, refreshQuota, bump]
  );

  const syncVault = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!engine.isUnlocked) return { updated: false, addedItems: 0 };
      setIsSyncing(true);
      lastRemoteSyncAttemptRef.current = Date.now();
      try {
        const res = await engine.syncFromRemote();
        setVaultHeader(engine.getHeader());
        bump();
        if (res.updated) {
          await refreshQuota();
          addLog(
            'success',
            res.addedItems > 0
              ? `Cofre sincronizado: ${res.addedItems} novo(s) arquivo(s) recebido(s) do armazenamento.`
              : 'Cofre sincronizado com a versão mais recente do armazenamento.'
          );
        } else if (!options?.silent) {
          addLog('info', 'Cofre já está sincronizado com a versão mais recente.');
        }
        return { updated: res.updated, addedItems: res.addedItems };
      } catch (err) {
        if (!options?.silent) {
          const msg = err instanceof Error ? err.message : String(err);
          addLog('error', 'Falha ao sincronizar com o armazenamento', msg);
        }
        throw err;
      } finally {
        setIsSyncing(false);
      }
    },
    [engine, bump, refreshQuota, addLog]
  );

  // Auto-reconexão na inicialização (evita pedir conexão do Drive/Local toda vez)
  const autoConnectRanRef = useRef(false);
  useEffect(() => {
    if (autoConnectRanRef.current) return;
    autoConnectRanRef.current = true;

    if (!settings.rememberConnection || !settings.hasConnectedBefore) {
      setIsRestoringSession(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        if (settings.preferredBackend === 'local') {
          await localAdapter.ensureReady();
          if (!cancelled) {
            await attachAdapter(localAdapter);
          }
        } else if (settings.preferredBackend === 'google-drive' && settings.googleClientId) {
          driveAdapter.configure(settings.googleClientId, settings.driveStorageMode);
          // 1. Restaura sessão válida em sessionStorage (instantâneo após F5)
          let user = await driveAdapter.tryRestoreSession();
          // 2. Se aba foi reaberta ou token expirou, tenta renovação silenciosa sem popup
          if (!user && settings.lastGoogleEmail) {
            user = await driveAdapter.trySilentSignIn(settings.lastGoogleEmail);
          }
          if (user && !cancelled) {
            const detected = await driveAdapter.detectAndSwitchToExistingVault(HEADER_FILE_NAME);
            if (detected.switched) {
              updateSettings({ driveStorageMode: detected.mode });
              addLog(
                'info',
                `Cofre existente detectado automaticamente em ${driveAdapter.storageLabel}.`
              );
            }
            await attachAdapter(driveAdapter);
            updateSettings({ lastGoogleEmail: user.email });
            addLog('info', `Sessão Google Drive restaurada automaticamente (${user.email}).`);
          }
        }
      } catch {
        // Mantém na AuthScreen com botão rápido de 1 clique
      } finally {
        if (!cancelled) setIsRestoringSession(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    settings.rememberConnection,
    settings.hasConnectedBefore,
    settings.preferredBackend,
    settings.googleClientId,
    settings.driveStorageMode,
    settings.lastGoogleEmail,
    localAdapter,
    driveAdapter,
    attachAdapter,
    updateSettings,
    addLog,
  ]);

  const connectLocalVault = useCallback(async () => {
    await localAdapter.ensureReady();
    await attachAdapter(localAdapter);
    updateSettings({ preferredBackend: 'local', hasConnectedBefore: true });
    addLog('info', 'Conectado ao Cofre Local (IndexedDB) com criptografia AES-256-GCM.');
  }, [localAdapter, attachAdapter, updateSettings, addLog]);

  const connectGoogleDrive = useCallback(
    async (
      prompt: '' | 'consent' | 'select_account' = '',
      overrideClientId?: string
    ) => {
      const effectiveClientId = (overrideClientId ?? settings.googleClientId).trim();
      driveAdapter.configure(effectiveClientId, settings.driveStorageMode);
      const loginHint = prompt === '' ? settings.lastGoogleEmail || undefined : undefined;
      const user = await driveAdapter.signIn(prompt, loginHint);

      // Auto-detecção entre PC e celular: se não houver cofre no modo atual,
      // verifica automaticamente o outro espaço (appDataFolder <-> MyVault_Vault)
      const detected = await driveAdapter.detectAndSwitchToExistingVault(HEADER_FILE_NAME);
      const effectiveMode = detected.mode;

      await attachAdapter(driveAdapter);
      updateSettings({
        googleClientId: effectiveClientId,
        preferredBackend: 'google-drive',
        driveStorageMode: effectiveMode,
        hasConnectedBefore: true,
        lastGoogleEmail: user.email,
      });

      if (detected.switched) {
        addLog(
          'info',
          `Cofre existente localizado automaticamente em ${driveAdapter.storageLabel}.`
        );
      }
      addLog('success', `Google Drive conectado como ${user.email} (${driveAdapter.storageLabel}).`);
    },
    [
      driveAdapter,
      settings.googleClientId,
      settings.driveStorageMode,
      settings.lastGoogleEmail,
      attachAdapter,
      updateSettings,
      addLog,
    ]
  );

  const lockVault = useCallback(
    (reason?: string) => {
      if (!engine.isUnlocked && !engine.isDecoyActive && stage !== 'unlocked' && stage !== 'decoy') {
        return;
      }
      const wasDecoy = stage === 'decoy' || engine.isDecoyActive;
      engine.lock();
      setDecoyNotes([]);
      setStage((prev) => (prev === 'disconnected' ? 'disconnected' : 'connected-locked'));
      selectedFolderIdRef.current = 'ALL';
      setSelectedFolderIdState('ALL');
      setSection('vault');
      bump('ALL');
      if (!wasDecoy) {
        addLog('info', reason ? `Cofre bloqueado: ${reason}` : 'Cofre bloqueado com segurança.');
      }
    },
    [engine, stage, bump, addLog]
  );

  const disconnectStorage = useCallback(async () => {
    engine.lock();
    setDecoyNotes([]);
    await engine.getAdapter().disconnect();
    setAccount(null);
    setQuota(null);
    setVaultHeader(null);
    setHasExistingVault(false);
    setIntegrityReport(null);
    setStage('disconnected');
    updateSettings({ hasConnectedBefore: false });
    bump('ALL');
    addLog('info', 'Sessão de armazenamento desconectada e chaves descartadas da memória.');
  }, [engine, updateSettings, bump, addLog]);

  // ---------------------------------------------------------------------------
  // Auto-Lock por inatividade, auto-sync ao voltar para a aba e atalhos globais
  // ---------------------------------------------------------------------------
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    if (stage !== 'unlocked' && stage !== 'decoy') return;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    for (const ev of events) {
      window.addEventListener(ev, markActive, { passive: true });
    }

    const interval = window.setInterval(() => {
      if (settings.autoLockMinutes > 0) {
        const idleMs = Date.now() - lastActivityRef.current;
        if (idleMs >= settings.autoLockMinutes * 60_000) {
          lockVault(`inatividade (${settings.autoLockMinutes} min)`);
        }
      }
    }, 5000);

    const triggerBackgroundSync = () => {
      if (stage !== 'unlocked' || backendType !== 'google-drive') return;
      if (Date.now() - lastRemoteSyncAttemptRef.current < 10_000) return;
      void syncVault({ silent: true }).catch(() => {});
    };

    const onVisibility = () => {
      if (document.hidden && (settings.lockOnTabHide || settings.autoLockMinutes === 0)) {
        lockVault('aba ocultada / troca de janela');
      } else if (!document.hidden) {
        triggerBackgroundSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', triggerBackgroundSync);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        lockVault('atalho rápido Ctrl+Shift+L');
      } else if (
        stage === 'unlocked' &&
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'd'
      ) {
        e.preventDefault();
        updateSettings({ discreteMode: !settings.discreteMode });
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      for (const ev of events) window.removeEventListener(ev, markActive);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', triggerBackgroundSync);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    stage,
    backendType,
    settings.autoLockMinutes,
    settings.lockOnTabHide,
    settings.discreteMode,
    lockVault,
    syncVault,
    updateSettings,
  ]);

  // ---------------------------------------------------------------------------
  // Ações de Cofre & PIN Falso (Chamariz)
  // ---------------------------------------------------------------------------
  const createVault = useCallback(
    async (masterPassword: string) => {
      const { header, recoveryKey } = await engine.createVault(masterPassword);
      setVaultHeader(header);
      setHasExistingVault(true);
      setPendingRecoveryKey(recoveryKey);
      setStage('unlocked');
      lastActivityRef.current = Date.now();
      bump();
      await refreshQuota();
      addLog('success', 'Novo cofre zero-knowledge criado com AES-256-GCM + PBKDF2.');
      return recoveryKey;
    },
    [engine, bump, refreshQuota, addLog]
  );

  const unlockVault = useCallback(
    async (masterPassword: string) => {
      const mode = await engine.unlockOrEnterDecoy(masterPassword);
      setVaultHeader(engine.getHeader());
      lastActivityRef.current = Date.now();

      if (mode === 'decoy') {
        // Modo chamariz: não expõe nenhum dado do cofre real e abre o App de Notas
        setDecoyNotes(engine.getDecoyNotes());
        setStage('decoy');
        return;
      }

      setDecoyNotes([]);
      setStage('unlocked');
      bump();
      await refreshQuota();
      addLog('success', 'Cofre desbloqueado em memória.');
    },
    [engine, bump, refreshQuota, addLog]
  );

  const configureDecoyPin = useCallback(
    async (decoyPin: string) => {
      await engine.configureDecoyPin(decoyPin);
      setVaultHeader(engine.getHeader());
      bump();
      addLog('success', 'PIN Falso (App de Notas chamariz) configurado com criptografia AES-256-GCM.');
    },
    [engine, bump, addLog]
  );

  const disableDecoyPin = useCallback(async () => {
    await engine.disableDecoyPin();
    setVaultHeader(engine.getHeader());
    bump();
    addLog('info', 'PIN Falso desativado.');
  }, [engine, bump, addLog]);

  const saveDecoyNotes = useCallback(
    async (notes: DecoyNote[]) => {
      setDecoyNotes(notes);
      await engine.saveDecoyNotes(notes);
      setVaultHeader(engine.getHeader());
    },
    [engine]
  );

  const recoverVault = useCallback(
    async (recoveryKey: string, newMasterPassword: string) => {
      await engine.recoverWithKey(recoveryKey, newMasterPassword);
      setVaultHeader(engine.getHeader());
      setStage('unlocked');
      lastActivityRef.current = Date.now();
      bump();
      addLog('success', 'Cofre recuperado via Recovery Kit e nova Master Password definida.');
    },
    [engine, bump, addLog]
  );

  // ---------------------------------------------------------------------------
  // Pastas
  // ---------------------------------------------------------------------------
  const createFolder = useCallback(
    async (name: string, parentId: string | null, password?: string) => {
      const folder = await engine.createFolder({ name, parentId, password });
      bump();
      addLog(
        'success',
        password
          ? `Pasta protegida "${folder.name}" criada com derivação de chave isolada.`
          : `Pasta "${folder.name}" criada.`
      );
      return folder;
    },
    [engine, bump, addLog]
  );

  const renameFolder = useCallback(
    async (folderId: string, newName: string) => {
      await engine.renameFolder(folderId, newName);
      bump();
      addLog('info', `Pasta renomeada para "${newName}".`);
    },
    [engine, bump, addLog]
  );

  const moveFolder = useCallback(
    async (folderId: string, targetParentId: string | null) => {
      await engine.moveFolder(folderId, targetParentId);
      bump();
      addLog('info', 'Hierarquia de pastas atualizada.');
    },
    [engine, bump, addLog]
  );

  const deleteFolder = useCallback(
    async (folderId: string) => {
      const folder = engine.getFolderById(folderId);
      await engine.deleteFolder(folderId);
      if (selectedFolderId === folderId) setSelectedFolderId('ALL');
      bump();
      await refreshQuota();
      addLog('warn', `Pasta "${folder?.name ?? folderId}" e seus itens removidos permanentemente.`);
    },
    [engine, selectedFolderId, bump, refreshQuota, addLog]
  );

  const unlockFolder = useCallback(
    async (folderId: string, password: string) => {
      await engine.unlockFolder(folderId, password);
      bump();
      const folder = engine.getFolderById(folderId);
      addLog('success', `Pasta protegida "${folder?.name ?? ''}" desbloqueada.`);
    },
    [engine, bump, addLog]
  );

  const lockFolder = useCallback(
    (folderId: string) => {
      const folder = engine.getFolderById(folderId);
      engine.lockFolder(folderId);
      bump();
      addLog('info', `Pasta "${folder?.name ?? ''}" rebloqueada (chave descartada da memória).`);
    },
    [engine, bump, addLog]
  );

  const protectExistingFolder = useCallback(
    async (folderId: string, password: string) => {
      const folder = engine.getFolderById(folderId);
      await engine.protectExistingFolder(folderId, password);
      bump();
      addLog(
        'success',
        `Senha individual ativada em "${folder?.name ?? ''}" e itens re-criptografados com chave isolada.`
      );
    },
    [engine, bump, addLog]
  );

  // ---------------------------------------------------------------------------
  // Fila de Operações (Upload, Download, Backup) com cancelamento e logs
  // ---------------------------------------------------------------------------
  const upsertOperation = useCallback((op: QueueOperation) => {
    setOperations((prev) => {
      const idx = prev.findIndex((o) => o.id === op.id);
      if (idx === -1) return [op, ...prev.slice(0, 29)];
      const copy = [...prev];
      copy[idx] = op;
      return copy;
    });
  }, []);

  const patchOperation = useCallback((id: string, patch: Partial<QueueOperation>) => {
    setOperations((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }, []);

  const cancelOperation = useCallback(
    (opId: string) => {
      const ctrl = abortControllersRef.current.get(opId);
      if (ctrl) {
        ctrl.abort();
        abortControllersRef.current.delete(opId);
        patchOperation(opId, { status: 'cancelled', stage: 'Cancelado pelo usuário' });
        addLog('warn', 'Operação cancelada pelo usuário.');
      }
    },
    [patchOperation, addLog]
  );

  const clearFinishedOperations = useCallback(() => {
    setOperations((prev) => prev.filter((o) => o.status === 'queued' || o.status === 'processing'));
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  const uploadFiles = useCallback(
    async (fileList: FileList | File[], folderId: string | null) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const queuedEntries = files.map((file) => {
        const id = generateId();
        const controller = new AbortController();
        abortControllersRef.current.set(id, controller);
        upsertOperation({
          id,
          kind: 'upload',
          label: file.name,
          stage: 'Na fila de criptografia',
          progress: 0,
          status: 'queued',
          bytesTotal: file.size,
          startedAt: Date.now(),
          cancellable: true,
        });
        return { id, file, controller };
      });

      for (const entry of queuedEntries) {
        if (entry.controller.signal.aborted) {
          patchOperation(entry.id, { status: 'cancelled', stage: 'Cancelado' });
          continue;
        }
        patchOperation(entry.id, { status: 'processing', stage: 'Preparando arquivo', progress: 4 });
        try {
          await engine.uploadFile(
            entry.file,
            folderId,
            {
              enableThumbnails: settings.enableThumbnails,
              thumbnailQuality: settings.thumbnailQuality,
              thumbnailMaxDimension: settings.thumbnailMaxDimension,
            },
            {
              signal: entry.controller.signal,
              onStage: (stageLabel, progress) => {
                patchOperation(entry.id, { stage: stageLabel, progress });
              },
            }
          );
          patchOperation(entry.id, { status: 'done', stage: 'Criptografado e salvo', progress: 100 });
          addLog('success', `Arquivo "${entry.file.name}" criptografado e enviado com sucesso.`);
          bump();
        } catch (err) {
          const isAbort = err instanceof DOMException && err.name === 'AbortError';
          if (isAbort) {
            patchOperation(entry.id, { status: 'cancelled', stage: 'Cancelado' });
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            patchOperation(entry.id, { status: 'error', stage: 'Falha no envio', error: msg });
            addLog('error', `Erro ao enviar "${entry.file.name}"`, msg);
          }
        } finally {
          abortControllersRef.current.delete(entry.id);
        }
      }

      await refreshQuota();
    },
    [
      engine,
      settings.enableThumbnails,
      settings.thumbnailQuality,
      settings.thumbnailMaxDimension,
      upsertOperation,
      patchOperation,
      bump,
      refreshQuota,
      addLog,
    ]
  );

  const renameItem = useCallback(
    async (itemId: string, newName: string) => {
      await engine.renameItem(itemId, newName);
      bump();
      addLog('info', `Arquivo renomeado para "${newName}".`);
    },
    [engine, bump, addLog]
  );

  const moveItems = useCallback(
    async (itemIds: string[], targetFolderId: string | null) => {
      const uniqueIds = Array.from(new Set(itemIds));
      if (uniqueIds.length === 0) return 0;

      const opId = generateId();
      const targetName =
        targetFolderId === null
          ? 'Raiz do cofre'
          : engine.getFolderById(targetFolderId)?.name ?? 'pasta';

      upsertOperation({
        id: opId,
        kind: 'move',
        label:
          uniqueIds.length === 1
            ? `Movendo arquivo para ${targetName}`
            : `Movendo ${uniqueIds.length} arquivos para ${targetName}`,
        stage: 'Verificando chaves e re-criptografando se necessário',
        progress: 12,
        status: 'processing',
        startedAt: Date.now(),
      });
      try {
        const moved = await engine.moveItems(uniqueIds, targetFolderId, (cur, total, name) => {
          const pct = Math.min(94, Math.round((cur / Math.max(1, total)) * 90));
          patchOperation(opId, {
            stage: `Processando ${cur}/${total}: ${name}`,
            progress: Math.max(15, pct),
          });
        });
        patchOperation(opId, {
          status: 'done',
          stage: moved > 0 ? `${moved} arquivo(s) movido(s)` : 'Arquivos já estavam no destino',
          progress: 100,
        });
        bump();
        if (moved > 0) {
          addLog('success', `${moved} arquivo(s) movido(s) para "${targetName}".`);
        }
        return moved;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        patchOperation(opId, { status: 'error', stage: 'Falha ao mover', error: msg });
        addLog('error', 'Erro ao mover arquivo(s)', msg);
        throw err;
      }
    },
    [engine, upsertOperation, patchOperation, bump, addLog]
  );

  const moveItem = useCallback(
    async (itemId: string, targetFolderId: string | null) => {
      await moveItems([itemId], targetFolderId);
    },
    [moveItems]
  );

  const deleteItems = useCallback(
    async (itemIds: string[]) => {
      const uniqueIds = Array.from(new Set(itemIds));
      if (uniqueIds.length === 0) return 0;

      const opId = generateId();
      upsertOperation({
        id: opId,
        kind: 'move',
        label:
          uniqueIds.length === 1
            ? 'Excluindo arquivo'
            : `Excluindo ${uniqueIds.length} arquivos`,
        stage: 'Removendo blobs criptografados...',
        progress: 15,
        status: 'processing',
        startedAt: Date.now(),
      });

      try {
        const count = await engine.deleteItems(uniqueIds, (cur, total, name) => {
          const pct = Math.min(94, Math.round((cur / Math.max(1, total)) * 90));
          patchOperation(opId, {
            stage: `Removendo ${cur}/${total}: ${name}`,
            progress: Math.max(18, pct),
          });
        });
        patchOperation(opId, {
          status: 'done',
          stage: `${count} arquivo(s) excluído(s)`,
          progress: 100,
        });
        bump();
        await refreshQuota();
        addLog('warn', `${count} arquivo(s) criptografado(s) removido(s) permanentemente.`);
        return count;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        patchOperation(opId, { status: 'error', stage: 'Falha ao excluir', error: msg });
        addLog('error', 'Erro ao excluir arquivo(s)', msg);
        throw err;
      }
    },
    [engine, upsertOperation, patchOperation, bump, refreshQuota, addLog]
  );

  const deleteItem = useCallback(
    async (itemId: string) => {
      await deleteItems([itemId]);
    },
    [deleteItems]
  );

  const downloadDecryptedItem = useCallback(
    async (item: DecryptedVaultItem) => {
      const opId = generateId();
      const controller = new AbortController();
      abortControllersRef.current.set(opId, controller);
      upsertOperation({
        id: opId,
        kind: 'download',
        label: item.meta.name,
        stage: 'Baixando e descriptografando sob demanda',
        progress: 15,
        status: 'processing',
        startedAt: Date.now(),
        cancellable: true,
      });

      try {
        const decrypted = await engine.decryptItemContent(item.id, {
          signal: controller.signal,
          onProgress: (loaded, total) => {
            const pct = total > 0 ? Math.min(92, Math.round((loaded / total) * 90)) : 50;
            patchOperation(opId, { progress: pct });
          },
        });
        const a = document.createElement('a');
        a.href = decrypted.objectUrl;
        a.download = decrypted.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        patchOperation(opId, { status: 'done', stage: 'Download iniciado', progress: 100 });
        addLog('info', `Download descriptografado explícito de "${item.meta.name}".`);
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        if (isAbort) {
          patchOperation(opId, { status: 'cancelled', stage: 'Cancelado' });
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          patchOperation(opId, { status: 'error', stage: 'Erro no download', error: msg });
          addLog('error', `Falha no download de "${item.meta.name}"`, msg);
          throw err;
        }
      } finally {
        abortControllersRef.current.delete(opId);
      }
    },
    [engine, upsertOperation, patchOperation, addLog]
  );

  // ---------------------------------------------------------------------------
  // Integridade, Backup `.myvault` e Alteração de Master Password
  // ---------------------------------------------------------------------------
  const runIntegrityCheck = useCallback(async () => {
    const report = await engine.checkIntegrity();
    setIntegrityReport(report);
    bump();
    addLog(
      report.healthy ? 'success' : 'warn',
      report.healthy
        ? `Integridade verificada: ${report.totalManifestItems} itens saudáveis, 0 órfãos.`
        : `Verificação encontrou ${report.missingBlobs.length} ausente(s) e ${report.orphanBlobs.length} órfão(s).`
    );
    return report;
  }, [engine, bump, addLog]);

  const cleanupOrphans = useCallback(
    async (names: string[]) => {
      const count = await engine.deleteOrphanFiles(names);
      await runIntegrityCheck();
      await refreshQuota();
      addLog('success', `${count} arquivo(s) órfão(s) removido(s) do armazenamento.`);
      return count;
    },
    [engine, runIntegrityCheck, refreshQuota, addLog]
  );

  const exportLocalBackup = useCallback(async () => {
    const opId = generateId();
    upsertOperation({
      id: opId,
      kind: 'backup',
      label: 'Exportação Backup .myvault',
      stage: 'Coletando blobs criptografados',
      progress: 10,
      status: 'processing',
      startedAt: Date.now(),
    });

    try {
      const result = await engine.exportBackup((cur, total, label) => {
        patchOperation(opId, {
          stage: label,
          progress: Math.min(98, Math.round((cur / Math.max(1, total)) * 96)),
        });
      });

      const blob = new Blob([result.bytes.buffer as ArrayBuffer], {
        type: 'application/octet-stream',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);

      patchOperation(opId, { status: 'done', stage: 'Pacote .myvault exportado', progress: 100 });
      bump();
      addLog(
        'success',
        `Backup local criptografado exportado (${result.fileName}).`,
        `SHA-256: ${result.payloadSha256}`
      );
      return {
        fileName: result.fileName,
        payloadSha256: result.payloadSha256,
        blobCount: result.blobCount,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      patchOperation(opId, { status: 'error', stage: 'Erro ao exportar backup', error: msg });
      addLog('error', 'Falha ao exportar backup .myvault', msg);
      throw err;
    }
  }, [engine, upsertOperation, patchOperation, bump, addLog]);

  const importLocalBackup = useCallback(
    async (file: File) => {
      const opId = generateId();
      upsertOperation({
        id: opId,
        kind: 'backup',
        label: `Importando ${file.name}`,
        stage: 'Verificando assinatura e SHA-256',
        progress: 10,
        status: 'processing',
        startedAt: Date.now(),
      });

      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await engine.importBackup(bytes, (cur, total, label) => {
          patchOperation(opId, {
            stage: label,
            progress: Math.min(98, Math.round((cur / Math.max(1, total)) * 96)),
          });
        });

        await refreshVaultPresence();
        await refreshQuota();
        setStage('connected-locked');
        patchOperation(opId, { status: 'done', stage: 'Backup restaurado e verificado', progress: 100 });
        bump();
        addLog(
          'success',
          `Backup .myvault verificado e restaurado (${res.restoredBlobs} blobs). Desbloqueie com a senha mestre do backup.`
        );
        return { restoredBlobs: res.restoredBlobs, exportedAt: res.exportedAt };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        patchOperation(opId, { status: 'error', stage: 'Backup rejeitado', error: msg });
        addLog('error', 'Falha na restauração do backup .myvault', msg);
        throw err;
      }
    },
    [engine, upsertOperation, patchOperation, refreshVaultPresence, refreshQuota, bump, addLog]
  );

  const changeMasterPassword = useCallback(
    async (
      currentPassword: string,
      newPassword: string,
      onProgress?: (p: PasswordRotationProgress) => void
    ) => {
      const opId = generateId();
      upsertOperation({
        id: opId,
        kind: 'rekey',
        label: 'Rotação de Master Password',
        stage: 'Validando senha atual',
        progress: 5,
        status: 'processing',
        startedAt: Date.now(),
      });

      try {
        const res = await engine.changeMasterPassword(currentPassword, newPassword, (p) => {
          onProgress?.(p);
          const pct = Math.min(99, Math.round((p.current / Math.max(1, p.total)) * 95));
          patchOperation(opId, { stage: p.currentLabel, progress: Math.max(8, pct) });
        });
        setVaultHeader(engine.getHeader());
        setPendingRecoveryKey(res.nextRecoveryKey);
        patchOperation(opId, { status: 'done', stage: 'Master Password atualizada', progress: 100 });
        bump();
        addLog(
          'success',
          `Master Password alterada e ${res.reencryptedItemsCount} item(ns) re-criptografados com nova MVK.`
        );
        return res.nextRecoveryKey;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        patchOperation(opId, { status: 'error', stage: 'Rollback executado', error: msg });
        addLog('error', 'Rotação de Master Password falhou (rollback aplicado)', msg);
        throw err;
      }
    },
    [engine, upsertOperation, patchOperation, bump, addLog]
  );

  const clearMemoryCache = useCallback(() => {
    engine.cache.clear();
    bump();
    addLog('info', 'Cache descriptografado em memória limpo e Blob URLs revogadas.');
  }, [engine, bump, addLog]);

  const switchDriveMode = useCallback(
    async (mode: DriveStorageMode) => {
      updateSettings({ driveStorageMode: mode });
      if (backendType === 'google-drive') {
        driveAdapter.configure(settings.googleClientId, mode);
        try {
          await driveAdapter.ensureReady();
          await attachAdapter(driveAdapter);
        } catch {
          await driveAdapter.signIn('consent', settings.lastGoogleEmail || undefined);
          await attachAdapter(driveAdapter);
        }
        addLog('info', `Modo de armazenamento Google Drive alterado para: ${driveAdapter.storageLabel}.`);
      }
    },
    [
      backendType,
      driveAdapter,
      settings.googleClientId,
      settings.lastGoogleEmail,
      updateSettings,
      attachAdapter,
      addLog,
    ]
  );

  const value: VaultContextValue = {
    engine,
    stage,
    isRestoringSession,
    isSyncing,
    backendType,
    storageLabel,
    account,
    hasExistingVault,
    hasDecoyPin: Boolean(vaultHeader?.decoy),
    decoyNotes,
    vaultHeader,
    lastSyncedAt,
    lastBackupAt,
    quota,
    integrityReport,
    settings,
    updateSettings,
    section,
    setSection,
    selectedFolderId,
    setSelectedFolderId,
    folders,
    items,
    unlockedFolderIds,
    revision,
    cacheUsedBytes,
    pendingRecoveryKey,
    clearPendingRecoveryKey: () => setPendingRecoveryKey(null),
    connectLocalVault,
    connectGoogleDrive,
    disconnectStorage,
    refreshVaultPresence,
    syncVault,
    createVault,
    unlockVault,
    recoverVault,
    lockVault,
    configureDecoyPin,
    disableDecoyPin,
    saveDecoyNotes,
    createFolder,
    renameFolder,
    moveFolder,
    deleteFolder,
    unlockFolder,
    lockFolder,
    protectExistingFolder,
    uploadFiles,
    renameItem,
    moveItem,
    moveItems,
    deleteItem,
    deleteItems,
    downloadDecryptedItem,
    downloadDecryptedItems: async (batch: DecryptedVaultItem[]) => {
      for (const it of batch) {
        await downloadDecryptedItem(it);
      }
    },
    refreshQuota,
    runIntegrityCheck,
    cleanupOrphans,
    exportLocalBackup,
    importLocalBackup,
    changeMasterPassword,
    clearMemoryCache,
    switchDriveMode,
    operations,
    logs,
    cancelOperation,
    clearFinishedOperations,
    clearLogs,
    addLog,
  };

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
};

export function useVault(): VaultContextValue {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault deve ser usado dentro de VaultProvider.');
  return ctx;
}
