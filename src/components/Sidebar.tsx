import React, { useState } from 'react';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderInput,
  FolderLock,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Home,
  LayoutGrid,
  Lock,
  Pencil,
  Settings,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import type { VaultFolder } from '../types/vault';
import {
  canMoveFolderTo,
  getDraggedFolderId,
  getDraggedItemIds,
  isInternalVaultDrag,
  setDraggedFolder,
} from '../utils/dnd';
import { formatBytes } from '../utils/format';
import type { FolderModalMode } from './FolderModal';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenFolderModal: (mode: FolderModalMode) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggleCollapse,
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
    moveFolder,
    moveItems,
    deleteFolder,
    lockVault,
    quota,
    storageLabel,
    account,
    addLog,
  } = useVault();

  const [hoveredFolderId, setHoveredFolderId] = useState<string | null>(null);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | 'ROOT' | null>(null);
  const [dropNotice, setDropNotice] = useState<string | null>(null);

  const unlockedSet = new Set(unlockedFolderIds);

  const flashNotice = (msg: string) => {
    setDropNotice(msg);
    window.setTimeout(() => setDropNotice(null), 3200);
  };

  const handleDeleteFolder = async (folder: VaultFolder) => {
    const count = engine.getFolderItemCount(folder.id);
    const ok = window.confirm(
      `Excluir permanentemente a pasta "${folder.name}"${
        count > 0 ? ` e seus ${count} arquivo(s) criptografado(s)` : ''
      }? Esta ação não pode ser desfeita.`
    );
    if (!ok) return;
    await deleteFolder(folder.id);
  };

  const handleDropOnTarget = async (
    e: React.DragEvent,
    targetFolderId: string | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetId(null);
    setDraggingFolderId(null);

    const draggedFolder = getDraggedFolderId(e.dataTransfer);
    if (draggedFolder) {
      if (!canMoveFolderTo(folders, draggedFolder, targetFolderId)) {
        flashNotice('Movimentação inválida (mesma pasta ou ciclo).');
        return;
      }
      try {
        await moveFolder(draggedFolder, targetFolderId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao mover pasta.';
        flashNotice(msg);
        addLog('error', 'Erro ao mover pasta via arrastar e soltar', msg);
      }
      return;
    }

    const draggedItems = getDraggedItemIds(e.dataTransfer);
    if (draggedItems.length > 0) {
      if (targetFolderId && engine.isFolderLocked(targetFolderId)) {
        const target = folders.find((f) => f.id === targetFolderId);
        flashNotice(`Desbloqueie "${target?.name ?? 'a pasta'}" antes de soltar arquivos nela.`);
        return;
      }
      try {
        await moveItems(draggedItems, targetFolderId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao mover arquivos.';
        flashNotice(msg);
      }
    }
  };

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const children = folders
      .filter((f) => f.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));

    return children.map((folder) => {
      const isSelected = section === 'vault' && selectedFolderId === folder.id;
      const isProtected = folder.isProtected;
      const isUnlocked = !isProtected || unlockedSet.has(folder.id);
      const count = engine.getFolderItemCount(folder.id);
      const showActions = hoveredFolderId === folder.id && !collapsed && !draggingFolderId;
      const isDropOver = dropTargetId === folder.id;
      const isInvalidFolderDrop =
        draggingFolderId !== null && !canMoveFolderTo(folders, draggingFolderId, folder.id);

      return (
        <div key={folder.id}>
          <div
            data-folder-id={folder.id}
            draggable
            onDragStart={(e) => {
              setDraggedFolder(e.dataTransfer, folder.id);
              setDraggingFolderId(folder.id);
            }}
            onDragEnd={() => {
              setDraggingFolderId(null);
              setDropTargetId(null);
            }}
            onDragOver={(e) => {
              if (!isInternalVaultDrag(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = isInvalidFolderDrop ? 'none' : 'move';
              if (dropTargetId !== folder.id) setDropTargetId(folder.id);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              if (dropTargetId === folder.id) setDropTargetId(null);
            }}
            onDrop={(e) => void handleDropOnTarget(e, folder.id)}
            onMouseEnter={() => setHoveredFolderId(folder.id)}
            onMouseLeave={() => setHoveredFolderId(null)}
            className={`group relative flex items-center rounded-xl transition-all ${
              draggingFolderId === folder.id ? 'opacity-45' : ''
            }`}
            style={{
              paddingLeft: collapsed ? 0 : `${10 + depth * 14}px`,
              backgroundColor: isDropOver
                ? isInvalidFolderDrop || (!draggingFolderId && !isUnlocked)
                  ? 'var(--warn-soft)'
                  : 'var(--accent-soft)'
                : isSelected
                  ? 'var(--accent-soft)'
                  : 'transparent',
              outline: isDropOver
                ? `1.5px dashed ${
                    isInvalidFolderDrop || (!draggingFolderId && !isUnlocked)
                      ? 'var(--warn)'
                      : 'var(--accent)'
                  }`
                : 'none',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setSection('vault');
                setSelectedFolderId(folder.id);
              }}
              title={
                folder.name +
                (isProtected ? (isUnlocked ? ' (Desbloqueada)' : ' (Trancada)') : '') +
                ' — arraste para mover'
              }
              className={`flex-1 flex items-center gap-2.5 py-2 pr-2 text-left cursor-grab active:cursor-grabbing min-w-0 ${
                collapsed ? 'justify-center px-2' : ''
              }`}
              style={{
                color: isSelected ? 'var(--accent)' : 'var(--text-primary)',
              }}
            >
              {isProtected ? (
                isUnlocked ? (
                  <Unlock className="w-4 h-4 shrink-0" style={{ color: 'var(--safe)' }} />
                ) : (
                  <FolderLock className="w-4 h-4 shrink-0" style={{ color: 'var(--warn)' }} />
                )
              ) : isSelected ? (
                <FolderOpen className="w-4 h-4 shrink-0" />
              ) : (
                <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
              )}

              {!collapsed && (
                <>
                  <span className="text-xs font-medium truncate flex-1">{folder.name}</span>
                  {!showActions && (
                    <span
                      className="text-[10px] font-mono-tech px-1.5 py-0.5 rounded"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {count}
                    </span>
                  )}
                </>
              )}
            </button>

            {showActions && (
              <div className="flex items-center gap-0.5 pr-1.5">
                {isProtected && isUnlocked && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      lockFolder(folder.id);
                    }}
                    title="Rebloquear pasta"
                    className="p-1 rounded-md cursor-pointer"
                    style={{ color: 'var(--warn)' }}
                  >
                    <Lock className="w-3.5 h-3.5" />
                  </button>
                )}
                {!isProtected && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenFolderModal({ type: 'protect', folder });
                    }}
                    title="Adicionar senha individual"
                    className="p-1 rounded-md cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <FolderLock className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFolderModal({ type: 'rename', folder });
                  }}
                  title="Renomear pasta"
                  className="p-1 rounded-md cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFolderModal({ type: 'move', folder });
                  }}
                  title="Mover pasta"
                  className="p-1 rounded-md cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <FolderInput className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteFolder(folder);
                  }}
                  title="Excluir pasta"
                  className="p-1 rounded-md cursor-pointer"
                  style={{ color: 'var(--danger)' }}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {!collapsed && isUnlocked && renderFolderTree(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const quotaPct =
    quota && quota.totalBytes && quota.totalBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.totalBytes) * 100))
      : null;

  return (
    <aside
      className={`hidden md:flex flex-col shrink-0 vault-glass transition-all duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[272px]'
      }`}
      style={{
        borderTop: 'none',
        borderBottom: 'none',
        borderLeft: 'none',
      }}
    >
      {/* Brand header */}
      <div
        className={`h-16 px-4 flex items-center ${
          collapsed ? 'justify-center' : 'justify-between'
        }`}
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)' }}
          >
            <ShieldCheck className="w-5 h-5" style={{ color: 'var(--accent)' }} />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-semibold text-sm tracking-tight leading-tight">MyVault</div>
              <div
                className="text-[10px] truncate font-mono-tech"
                style={{ color: 'var(--safe)' }}
              >
                AES-256-GCM ATIVO
              </div>
            </div>
          )}
        </div>

        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            title="Recolher barra lateral"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            title="Expandir barra lateral"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary navigation */}
      <nav className="p-3 space-y-1">
        <button
          id="nav-all-files"
          type="button"
          onClick={() => {
            setSection('vault');
            setSelectedFolderId('ALL');
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
            collapsed ? 'justify-center px-0' : ''
          }`}
          style={{
            backgroundColor:
              section === 'vault' && selectedFolderId === 'ALL'
                ? 'var(--accent-soft)'
                : 'transparent',
            color:
              section === 'vault' && selectedFolderId === 'ALL'
                ? 'var(--accent)'
                : 'var(--text-primary)',
          }}
          title="Todos os arquivos acessíveis"
        >
          <LayoutGrid className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Todos os arquivos</span>}
        </button>

        {/* Root folder is also a Drag & Drop target for moving folders/files back to root */}
        <button
          id="nav-root-folder"
          type="button"
          onClick={() => {
            setSection('vault');
            setSelectedFolderId(null);
          }}
          onDragOver={(e) => {
            if (!isInternalVaultDrag(e.dataTransfer)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetId !== 'ROOT') setDropTargetId('ROOT');
          }}
          onDragLeave={() => {
            if (dropTargetId === 'ROOT') setDropTargetId(null);
          }}
          onDrop={(e) => void handleDropOnTarget(e, null)}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-all ${
            collapsed ? 'justify-center px-0' : ''
          }`}
          style={{
            backgroundColor:
              dropTargetId === 'ROOT'
                ? 'var(--accent-soft)'
                : section === 'vault' && selectedFolderId === null
                  ? 'var(--accent-soft)'
                  : 'transparent',
            color:
              section === 'vault' && selectedFolderId === null
                ? 'var(--accent)'
                : 'var(--text-primary)',
            outline: dropTargetId === 'ROOT' ? '1.5px dashed var(--accent)' : 'none',
          }}
          title="Raiz do cofre (solte pastas ou arquivos aqui para mover para a raiz)"
        >
          <Home className="w-4 h-4 shrink-0" />
          {!collapsed && (
            <span className="flex-1 text-left flex items-center justify-between">
              <span>Raiz do cofre</span>
              <span className="font-mono-tech text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {engine.getFolderItemCount(null)}
              </span>
            </span>
          )}
        </button>

        <button
          id="nav-backup"
          type="button"
          onClick={() => setSection('backup')}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
            collapsed ? 'justify-center px-0' : ''
          }`}
          style={{
            backgroundColor: section === 'backup' ? 'var(--accent-soft)' : 'transparent',
            color: section === 'backup' ? 'var(--accent)' : 'var(--text-primary)',
          }}
          title="Backups e Integridade"
        >
          <Archive className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Backups & Integridade</span>}
        </button>

        <button
          id="nav-settings"
          type="button"
          onClick={() => setSection('settings')}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
            collapsed ? 'justify-center px-0' : ''
          }`}
          style={{
            backgroundColor: section === 'settings' ? 'var(--accent-soft)' : 'transparent',
            color: section === 'settings' ? 'var(--accent)' : 'var(--text-primary)',
          }}
          title="Configurações"
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Configurações</span>}
        </button>
      </nav>

      {/* Folders tree */}
      <div
        className="flex-1 overflow-y-auto px-3 py-2"
        style={{ borderTop: '1px solid var(--border-subtle)' }}
      >
        <div
          className={`flex items-center mb-2 ${
            collapsed ? 'justify-center' : 'justify-between px-1.5'
          }`}
        >
          {!collapsed && (
            <span
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Pastas ({folders.length})
            </span>
          )}
          <button
            id="sidebar-new-folder-btn"
            type="button"
            onClick={() =>
              onOpenFolderModal({
                type: 'create',
                parentId:
                  typeof selectedFolderId === 'string' && selectedFolderId !== 'ALL'
                    ? selectedFolderId
                    : null,
              })
            }
            className="p-1 rounded-lg cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            title="Nova pasta (com ou sem senha individual)"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
        </div>

        {dropNotice && !collapsed && (
          <div
            className="mb-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug"
            style={{
              backgroundColor: 'var(--warn-soft)',
              border: '1px solid var(--warn)',
              color: 'var(--text-primary)',
            }}
          >
            {dropNotice}
          </div>
        )}

        {folders.length === 0 && !collapsed ? (
          <p className="text-[11px] px-1.5 py-2 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            Crie pastas para organizar arquivos ou criar cofres aninhados com senha própria.
          </p>
        ) : (
          <>
            <div className="space-y-0.5">{renderFolderTree(null, 0)}</div>
            {!collapsed && folders.length > 1 && (
              <p
                className="mt-2.5 px-1.5 text-[10px] leading-relaxed"
                style={{ color: 'var(--text-muted)' }}
              >
                Dica: arraste pastas ou arquivos sobre outra pasta (ou sobre Raiz) para mover.
              </p>
            )}
          </>
        )}
      </div>

      {/* Bottom storage info + Quick Lock */}
      <div className="p-3 space-y-2.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        {!collapsed && (
          <div
            className="rounded-xl p-3 text-xs"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="flex items-center gap-1.5 font-medium truncate">
                <HardDrive className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate">{account?.name ?? storageLabel}</span>
              </span>
            </div>
            <div
              className="flex items-center justify-between text-[11px] font-mono-tech"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>Cofre: {formatBytes(quota?.vaultUsedBytes ?? 0)}</span>
              {engine.getHeader() ? (
                <span title={`Vault ID: ${engine.getHeader()!.vaultId}`}>
                  #{engine.getHeader()!.vaultId.slice(0, 6)} v{engine.getHeader()!.manifestVersion}
                </span>
              ) : (
                quotaPct !== null && <span>{quotaPct}%</span>
              )}
            </div>
            {quotaPct !== null && (
              <div
                className="h-1 rounded-full overflow-hidden mt-1.5"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${quotaPct}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
            )}
          </div>
        )}

        <button
          id="sidebar-lock-now-btn"
          type="button"
          onClick={() => lockVault('bloqueio manual')}
          className="w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          style={{
            backgroundColor: 'var(--danger-soft)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--danger)',
          }}
          title="Bloquear cofre agora (Ctrl+Shift+L)"
        >
          <Lock className="w-3.5 h-3.5 shrink-0" />
          {!collapsed && <span>Bloquear agora</span>}
        </button>
      </div>
    </aside>
  );
};
