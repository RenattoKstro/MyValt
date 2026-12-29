import React from 'react';
import {
  Archive,
  Folder,
  FolderInput,
  FolderLock,
  FolderPlus,
  HardDrive,
  Home,
  LayoutGrid,
  Lock,
  Pencil,
  Settings,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import type { VaultFolder } from '../types/vault';
import { formatBytes } from '../utils/format';
import type { FolderModalMode } from './FolderModal';

interface MobileNavProps {
  onTriggerUpload: () => void;
  onOpenFoldersSheet: () => void;
  foldersSheetOpen: boolean;
  onCloseFoldersSheet: () => void;
  onOpenFolderModal: (mode: FolderModalMode) => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({
  onTriggerUpload,
  onOpenFoldersSheet,
  foldersSheetOpen,
  onCloseFoldersSheet,
  onOpenFolderModal,
}) => {
  const {
    engine,
    section,
    setSection,
    selectedFolderId,
    setSelectedFolderId,
    folders,
    unlockedFolderIds,
    lockFolder,
    deleteFolder,
    lockVault,
    quota,
    vaultHeader,
    storageLabel,
  } = useVault();

  const unlockedSet = new Set(unlockedFolderIds);

  const handleDeleteFolder = async (folder: VaultFolder) => {
    const count = engine.getFolderItemCount(folder.id);
    const ok = window.confirm(
      `Excluir permanentemente a pasta "${folder.name}"${
        count > 0 ? ` e seus ${count} arquivo(s) criptografado(s)` : ''
      }?`
    );
    if (!ok) return;
    await deleteFolder(folder.id);
  };

  return (
    <>
      {/* Mobile Bottom Navigation with iOS/Android safe-area */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 vault-glass-strong safe-bottom px-2 pt-1.5 pb-1.5 flex items-center justify-around"
        style={{ borderBottom: 'none', borderLeft: 'none', borderRight: 'none' }}
        aria-label="Navegação móvel"
      >
        <button
          type="button"
          onClick={() => {
            setSection('vault');
            setSelectedFolderId('ALL');
          }}
          className="flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'vault' && !foldersSheetOpen ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <LayoutGrid className="w-5 h-5" />
          <span>Cofre</span>
        </button>

        <button
          type="button"
          onClick={onOpenFoldersSheet}
          className="flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: foldersSheetOpen ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Folder className="w-5 h-5" />
          <span>Pastas</span>
        </button>

        <button
          type="button"
          onClick={onTriggerUpload}
          className="flex items-center justify-center w-12 h-12 -mt-5 rounded-2xl shadow-lg cursor-pointer active:scale-95 transition-transform"
          style={{
            backgroundColor: 'var(--accent)',
            color: 'var(--accent-contrast)',
          }}
          aria-label="Enviar arquivos"
        >
          <Upload className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setSection('backup')}
          className="flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'backup' ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Archive className="w-5 h-5" />
          <span>Backup</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('settings')}
          className="flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'settings' ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Settings className="w-5 h-5" />
          <span>Ajustes</span>
        </button>
      </nav>

      {/* Mobile Folders Full-Control Bottom Sheet */}
      {foldersSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 flex items-end"
          style={{ backgroundColor: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)' }}
          onClick={onCloseFoldersSheet}
        >
          <div
            className="vault-glass-strong w-full max-h-[82dvh] rounded-t-3xl p-5 safe-bottom flex flex-col animate-fade-in-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="w-10 h-1 rounded-full mx-auto mb-3.5"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />

            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-semibold leading-tight">Pastas do Cofre</h2>
                <div
                  className="text-[11px] font-mono-tech mt-0.5 flex items-center gap-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <HardDrive className="w-3 h-3" />
                  <span>{formatBytes(quota?.vaultUsedBytes ?? 0)}</span>
                  {vaultHeader && (
                    <>
                      <span>•</span>
                      <span>
                        #{vaultHeader.vaultId.slice(0, 6)} v{vaultHeader.manifestVersion}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onCloseFoldersSheet();
                    onOpenFolderModal({ type: 'create', parentId: null });
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Nova
                </button>
                <button
                  type="button"
                  onClick={onCloseFoldersSheet}
                  className="p-2 rounded-xl cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Fechar pastas"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto space-y-2 pb-3 flex-1">
              {/* Root folder */}
              <button
                type="button"
                onClick={() => {
                  setSection('vault');
                  setSelectedFolderId(null);
                  onCloseFoldersSheet();
                }}
                className="w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-sm cursor-pointer"
                style={{
                  backgroundColor:
                    selectedFolderId === null ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <span className="flex items-center gap-2.5 font-medium">
                  <Home className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                  Raiz do cofre
                </span>
                <span className="font-mono-tech text-xs" style={{ color: 'var(--text-muted)' }}>
                  {engine.getFolderItemCount(null)}
                </span>
              </button>

              {folders
                .filter((folder) => !engine.findLockedFolderInChain(folder.parentId))
                .map((folder) => {
                  const isUnlocked = !folder.isProtected || unlockedSet.has(folder.id);
                  const count = engine.getFolderItemCount(folder.id);
                  return (
                    <div
                      key={folder.id}
                      className="rounded-xl p-2.5 space-y-2"
                      style={{
                        backgroundColor:
                          selectedFolderId === folder.id
                            ? 'var(--accent-soft)'
                            : 'var(--bg-subtle)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSection('vault');
                            setSelectedFolderId(folder.id);
                            onCloseFoldersSheet();
                          }}
                          className="flex-1 flex items-center gap-2.5 text-left text-sm font-medium px-1 py-1 cursor-pointer min-w-0"
                        >
                          {folder.isProtected ? (
                            isUnlocked ? (
                              <Unlock className="w-4 h-4 shrink-0" style={{ color: 'var(--safe)' }} />
                            ) : (
                              <FolderLock className="w-4 h-4 shrink-0" style={{ color: 'var(--warn)' }} />
                            )
                          ) : (
                            <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                          )}
                          <span className="truncate">{folder.name}</span>
                          <span
                            className="ml-auto font-mono-tech text-xs shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {count}
                          </span>
                        </button>
                      </div>

                      {/* Folder management actions on mobile */}
                      <div
                        className="flex items-center justify-end gap-1 pt-1.5"
                        style={{ borderTop: '1px solid var(--border-subtle)' }}
                      >
                        {folder.isProtected && isUnlocked && (
                          <button
                            type="button"
                            onClick={() => lockFolder(folder.id)}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer mr-auto"
                            style={{ backgroundColor: 'var(--warn-soft)', color: 'var(--warn)' }}
                          >
                            <Lock className="w-3 h-3" />
                            Trancar
                          </button>
                        )}
                        {!folder.isProtected && (
                          <button
                            type="button"
                            onClick={() => {
                              onCloseFoldersSheet();
                              onOpenFolderModal({ type: 'protect', folder });
                            }}
                            className="p-2 rounded-lg cursor-pointer"
                            style={{ color: 'var(--text-muted)' }}
                            title="Adicionar senha"
                            aria-label={`Adicionar senha em ${folder.name}`}
                          >
                            <FolderLock className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onCloseFoldersSheet();
                            onOpenFolderModal({ type: 'rename', folder });
                          }}
                          className="p-2 rounded-lg cursor-pointer"
                          style={{ color: 'var(--text-muted)' }}
                          title="Renomear"
                          aria-label={`Renomear ${folder.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseFoldersSheet();
                            onOpenFolderModal({ type: 'move', folder });
                          }}
                          className="p-2 rounded-lg cursor-pointer"
                          style={{ color: 'var(--text-muted)' }}
                          title="Mover"
                          aria-label={`Mover ${folder.name}`}
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteFolder(folder)}
                          className="p-2 rounded-lg cursor-pointer"
                          style={{ color: 'var(--danger)' }}
                          title="Excluir"
                          aria-label={`Excluir ${folder.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>

            {/* Footer lock & storage label */}
            <div
              className="pt-3 flex items-center justify-between gap-3"
              style={{ borderTop: '1px solid var(--border-subtle)' }}
            >
              <span className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {storageLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  onCloseFoldersSheet();
                  lockVault('bloqueio manual');
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                <Lock className="w-3.5 h-3.5" />
                Bloquear cofre
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
