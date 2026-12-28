import React from 'react';
import {
  Archive,
  Folder,
  FolderLock,
  FolderPlus,
  LayoutGrid,
  Lock,
  Settings,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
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
  } = useVault();

  const unlockedSet = new Set(unlockedFolderIds);

  return (
    <>
      {/* Mobile Bottom Navigation */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 vault-glass-strong px-2 py-1.5 flex items-center justify-around"
        style={{ borderBottom: 'none', borderLeft: 'none', borderRight: 'none' }}
      >
        <button
          type="button"
          onClick={() => {
            setSection('vault');
            setSelectedFolderId('ALL');
          }}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'vault' ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <LayoutGrid className="w-5 h-5" />
          <span>Cofre</span>
        </button>

        <button
          type="button"
          onClick={onOpenFoldersSheet}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: foldersSheetOpen ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Folder className="w-5 h-5" />
          <span>Pastas</span>
        </button>

        <button
          type="button"
          onClick={onTriggerUpload}
          className="flex items-center justify-center w-11 h-11 -mt-4 rounded-2xl shadow-lg cursor-pointer"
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
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'backup' ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Archive className="w-5 h-5" />
          <span>Backup</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('settings')}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-medium cursor-pointer"
          style={{ color: section === 'settings' ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <Settings className="w-5 h-5" />
          <span>Ajustes</span>
        </button>
      </nav>

      {/* Mobile Folders Slide-Over Sheet */}
      {foldersSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 flex items-end"
          style={{ backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
          onClick={onCloseFoldersSheet}
        >
          <div
            className="vault-glass-strong w-full max-h-[75vh] rounded-t-3xl p-5 flex flex-col animate-fade-in-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold">Pastas do Cofre</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onCloseFoldersSheet();
                    onOpenFolderModal({ type: 'create', parentId: null });
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Nova
                </button>
                <button
                  type="button"
                  onClick={onCloseFoldersSheet}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto space-y-1.5 pb-4">
              <button
                type="button"
                onClick={() => {
                  setSection('vault');
                  setSelectedFolderId(null);
                  onCloseFoldersSheet();
                }}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm cursor-pointer"
                style={{
                  backgroundColor:
                    selectedFolderId === null ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                }}
              >
                <span>Raiz do cofre</span>
                <span className="font-mono-tech text-xs" style={{ color: 'var(--text-muted)' }}>
                  {engine.getFolderItemCount(null)}
                </span>
              </button>

              {folders
                .filter((folder) => !engine.findLockedFolderInChain(folder.parentId))
                .map((folder) => {
                  const isUnlocked = !folder.isProtected || unlockedSet.has(folder.id);
                return (
                  <div
                    key={folder.id}
                    className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl"
                    style={{
                      backgroundColor:
                        selectedFolderId === folder.id ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSection('vault');
                        setSelectedFolderId(folder.id);
                        onCloseFoldersSheet();
                      }}
                      className="flex-1 flex items-center gap-2.5 text-left text-sm cursor-pointer"
                    >
                      {folder.isProtected ? (
                        isUnlocked ? (
                          <Unlock className="w-4 h-4" style={{ color: 'var(--safe)' }} />
                        ) : (
                          <FolderLock className="w-4 h-4" style={{ color: 'var(--warn)' }} />
                        )
                      ) : (
                        <Folder className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
                      )}
                      <span className="truncate">{folder.name}</span>
                    </button>

                    {folder.isProtected && isUnlocked && (
                      <button
                        type="button"
                        onClick={() => lockFolder(folder.id)}
                        className="p-1.5 rounded-lg cursor-pointer"
                        style={{ color: 'var(--warn)' }}
                        title="Rebloquear pasta"
                      >
                        <Lock className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
