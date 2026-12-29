import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderLock,
  FolderPlus,
  Grid2x2,
  Image as ImageIcon,
  List,
  Lock,
  MoreVertical,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import type {
  DecryptedVaultItem,
  MediaCategory,
  SortDirection,
  SortField,
  VaultFolder,
  ViewMode,
} from '../types/vault';
import {
  canMoveFolderTo,
  getDraggedFolderId,
  getDraggedItemIds,
  hasExternalFilesDrag,
  isInternalVaultDrag,
  setDraggedFolder,
  setDraggedItems,
} from '../utils/dnd';
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  maskFileName,
} from '../utils/format';
import { FolderLockGate, type FolderModalMode } from './FolderModal';

interface FileBrowserProps {
  onOpenViewer: (item: DecryptedVaultItem, visibleList: DecryptedVaultItem[]) => void;
  onOpenFolderModal: (mode: FolderModalMode) => void;
  uploadInputRef: React.RefObject<HTMLInputElement | null>;
}

/**
 * Miniatura criptografada com carregamento preguiçoso (IntersectionObserver).
 * Descriptografa apenas a miniatura (`thumb_<id>.mvt`) sem baixar o arquivo original.
 */
const LazyEncryptedThumbnail: React.FC<{
  item: DecryptedVaultItem;
  discreteMode: boolean;
}> = ({ item, discreteMode }) => {
  const { engine } = useVault();
  const containerRef = useRef<HTMLDivElement>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !item.thumbFileName) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [item.thumbFileName]);

  useEffect(() => {
    if (!inView || !item.thumbFileName) return;
    let active = true;
    engine
      .getDecryptedThumbnailUrl(item.id)
      .then((url) => {
        if (active) setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [engine, inView, item.id, item.thumbFileName]);

  const fallbackIcon = () => {
    const cls = 'w-8 h-8';
    switch (item.meta.category) {
      case 'image':
        return <ImageIcon className={cls} style={{ color: 'var(--accent)' }} />;
      case 'video':
        return <Film className={cls} style={{ color: 'var(--accent)' }} />;
      case 'audio':
        return <Music className={cls} style={{ color: 'var(--accent)' }} />;
      case 'document':
        return item.meta.mimeType === 'application/pdf' ? (
          <FileText className={cls} style={{ color: 'var(--warn)' }} />
        ) : (
          <FileCode2 className={cls} style={{ color: 'var(--safe)' }} />
        );
      default:
        return <File className={cls} style={{ color: 'var(--text-muted)' }} />;
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full aspect-[4/3] overflow-hidden flex items-center justify-center"
      style={{ backgroundColor: 'var(--bg-subtle)' }}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={discreteMode ? 'Conteúdo oculto' : item.meta.name}
          className={`w-full h-full object-cover ${discreteMode ? 'discrete-media' : ''}`}
          loading="lazy"
          draggable={false}
        />
      ) : (
        <div className={discreteMode ? 'discrete-media' : ''}>{fallbackIcon()}</div>
      )}

      {item.meta.category === 'video' && item.meta.duration && (
        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md text-[10px] font-mono-tech bg-black/75 text-white">
          {formatDuration(item.meta.duration)}
        </span>
      )}

      {item.isFromProtectedFolder && (
        <span
          className="absolute top-2 left-2 p-1 rounded-md bg-black/60 text-amber-400"
          title="Criptografado com chave isolada de pasta protegida"
        >
          <Lock className="w-3 h-3" />
        </span>
      )}
    </div>
  );
};

export const FileBrowser: React.FC<FileBrowserProps> = ({
  onOpenViewer,
  onOpenFolderModal,
  uploadInputRef,
}) => {
  const {
    engine,
    settings,
    updateSettings,
    isSyncing,
    syncVault,
    selectedFolderId,
    setSelectedFolderId,
    folders,
    items,
    unlockedFolderIds,
    lockFolder,
    lockVault,
    moveFolder,
    uploadFiles,
    renameItem,
    moveItems,
    deleteItems,
    downloadDecryptedItem,
    downloadDecryptedItems,
  } = useVault();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<MediaCategory | 'all'>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [dragActive, setDragActive] = useState(false);

  // Seleção múltipla de arquivos
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(() => new Set());
  const lastClickedItemIdRef = useRef<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  // Drag & Drop interno de pastas e itens
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | 'ROOT' | null>(null);
  const [dndToast, setDndToast] = useState<string | null>(null);

  const [actionSheetItem, setActionSheetItem] = useState<DecryptedVaultItem | null>(null);
  const [moveTargetItems, setMoveTargetItems] = useState<DecryptedVaultItem[]>([]);
  const [moveDestinationId, setMoveDestinationId] = useState<string>('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  const unlockedSet = useMemo(() => new Set(unlockedFolderIds), [unlockedFolderIds]);

  const flashDndToast = useCallback((msg: string) => {
    setDndToast(msg);
    window.setTimeout(() => setDndToast(null), 3200);
  }, []);

  const currentFolder = useMemo(
    () =>
      typeof selectedFolderId === 'string' && selectedFolderId !== 'ALL'
        ? folders.find((f) => f.id === selectedFolderId) ?? null
        : null,
    [folders, selectedFolderId]
  );

  // Caminho breadcrumb da pasta atual (também atua como drop target para subir pastas/arquivos)
  const breadcrumbs = useMemo(() => {
    const trail: VaultFolder[] = [];
    let cursor = currentFolder;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      trail.unshift(cursor);
      cursor = cursor.parentId ? folders.find((f) => f.id === cursor!.parentId) ?? null : null;
    }
    return trail;
  }, [currentFolder, folders]);

  const lockedGateFolder = useMemo(
    () => (currentFolder ? engine.findLockedFolderInChain(currentFolder.id) : null),
    [engine, currentFolder, unlockedFolderIds]
  );

  const isCurrentFolderLocked = lockedGateFolder !== null;
  const hasProtectedFolders = useMemo(() => folders.some((f) => f.isProtected), [folders]);

  const topLevelFolders = useMemo(
    () => folders.filter((f) => f.parentId === null).sort((a, b) => a.name.localeCompare(b.name)),
    [folders]
  );

  const childFolders = useMemo(() => {
    if (selectedFolderId === 'ALL') return [];
    return folders
      .filter((f) => f.parentId === selectedFolderId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, selectedFolderId]);

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items
      .filter((it) => {
        if (selectedFolderId === 'ALL' && it.isFromProtectedFolder) return false;
        if (selectedFolderId !== 'ALL' && it.folderId !== selectedFolderId) return false;
        if (categoryFilter !== 'all' && it.meta.category !== categoryFilter) return false;
        if (query && !it.meta.name.toLowerCase().includes(query)) return false;
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortField === 'name') cmp = a.meta.name.localeCompare(b.meta.name);
        else if (sortField === 'size') cmp = a.meta.size - b.meta.size;
        else cmp = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [items, selectedFolderId, categoryFilter, search, sortField, sortDir]);

  // Limpa seleção ao trocar de pasta
  useEffect(() => {
    setSelectedItemIds(new Set());
    setSelectionMode(false);
    lastClickedItemIdRef.current = null;
  }, [selectedFolderId]);

  // Remove IDs que deixaram de existir na visão atual
  const selectedItems = useMemo(
    () => visibleItems.filter((it) => selectedItemIds.has(it.id)),
    [visibleItems, selectedItemIds]
  );
  const selectedCount = selectedItems.length;
  const selectedTotalBytes = useMemo(
    () => selectedItems.reduce((sum, it) => sum + it.meta.size, 0),
    [selectedItems]
  );
  const allVisibleSelected =
    visibleItems.length > 0 && selectedCount === visibleItems.length;
  const isSelecting = selectionMode || selectedCount > 0;

  const clearSelection = useCallback(() => {
    setSelectedItemIds(new Set());
    setSelectionMode(false);
    lastClickedItemIdRef.current = null;
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allVisibleSelected) {
      setSelectedItemIds(new Set());
    } else {
      setSelectedItemIds(new Set(visibleItems.map((it) => it.id)));
      setSelectionMode(true);
    }
  }, [allVisibleSelected, visibleItems]);

  const toggleItemSelection = useCallback(
    (itemId: string, shiftKey = false) => {
      setSelectedItemIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastClickedItemIdRef.current) {
          const idxA = visibleItems.findIndex((it) => it.id === lastClickedItemIdRef.current);
          const idxB = visibleItems.findIndex((it) => it.id === itemId);
          if (idxA !== -1 && idxB !== -1) {
            const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
            for (let i = start; i <= end; i++) {
              next.add(visibleItems[i].id);
            }
            return next;
          }
        }
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
        return next;
      });
      lastClickedItemIdRef.current = itemId;
    },
    [visibleItems]
  );

  // Atalhos de teclado: Ctrl/Cmd+A (selecionar todos) e Esc (limpar seleção)
  useEffect(() => {
    if (isCurrentFolderLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && isSelecting) {
        e.preventDefault();
        clearSelection();
      } else if (
        !isInputFocused &&
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'a' &&
        visibleItems.length > 0
      ) {
        e.preventDefault();
        setSelectedItemIds(new Set(visibleItems.map((it) => it.id)));
        setSelectionMode(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCurrentFolderLocked, isSelecting, visibleItems, clearSelection]);

  const targetUploadFolderId = selectedFolderId === 'ALL' ? null : selectedFolderId;

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void uploadFiles(e.target.files, targetUploadFolderId);
      e.target.value = '';
    }
  };

  // Drag & Drop externo (upload de arquivos do computador) — ignora drag interno do cofre
  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (!hasExternalFilesDrag(e.dataTransfer)) return;
    e.preventDefault();
    if (!isCurrentFolderLocked) setDragActive(true);
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    if (!hasExternalFilesDrag(e.dataTransfer)) return;
    e.preventDefault();
    setDragActive(false);
    if (isCurrentFolderLocked) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void uploadFiles(e.dataTransfer.files, targetUploadFolderId);
    }
  };

  // Drag & Drop interno sobre cards de pasta ou breadcrumbs
  const handleInternalDropOnFolder = async (
    e: React.DragEvent,
    targetFolderId: string | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetFolderId(null);
    setDraggingFolderId(null);

    const draggedFolder = getDraggedFolderId(e.dataTransfer);
    if (draggedFolder) {
      if (!canMoveFolderTo(folders, draggedFolder, targetFolderId)) {
        flashDndToast('Movimentação inválida (mesma pasta ou subpasta própria).');
        return;
      }
      try {
        await moveFolder(draggedFolder, targetFolderId);
      } catch (err) {
        flashDndToast(err instanceof Error ? err.message : 'Erro ao mover pasta.');
      }
      return;
    }

    const draggedItems = getDraggedItemIds(e.dataTransfer);
    if (draggedItems.length > 0) {
      if (targetFolderId && engine.isFolderLocked(targetFolderId)) {
        const target = folders.find((f) => f.id === targetFolderId);
        flashDndToast(`Desbloqueie "${target?.name ?? 'a pasta'}" antes de mover arquivos para ela.`);
        return;
      }
      try {
        await moveItems(draggedItems, targetFolderId);
        clearSelection();
      } catch (err) {
        flashDndToast(err instanceof Error ? err.message : 'Erro ao mover arquivos.');
      }
    }
  };

  const handleItemDragStart = (e: React.DragEvent, item: DecryptedVaultItem) => {
    const idsToDrag =
      selectedItemIds.has(item.id) && selectedCount > 1
        ? selectedItems.map((it) => it.id)
        : [item.id];
    setDraggedItems(e.dataTransfer, idsToDrag);
  };

  const handleRenameItem = async (item: DecryptedVaultItem) => {
    setActionSheetItem(null);
    const next = window.prompt('Novo nome para o arquivo:', item.meta.name);
    if (!next || next.trim() === item.meta.name) return;
    await renameItem(item.id, next);
  };

  const handleDeleteItems = async (targets: DecryptedVaultItem[]) => {
    setActionSheetItem(null);
    if (targets.length === 0) return;
    const msg =
      targets.length === 1
        ? `Excluir permanentemente "${targets[0].meta.name}" do armazenamento criptografado?`
        : `Excluir permanentemente os ${targets.length} arquivos selecionados do armazenamento criptografado?`;
    const ok = window.confirm(msg);
    if (!ok) return;

    setBatchBusy(true);
    try {
      await deleteItems(targets.map((t) => t.id));
      clearSelection();
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchDownload = async () => {
    if (selectedItems.length === 0) return;
    setBatchBusy(true);
    try {
      await downloadDecryptedItems(selectedItems);
    } finally {
      setBatchBusy(false);
    }
  };

  const openMoveModal = (targets: DecryptedVaultItem[]) => {
    setActionSheetItem(null);
    if (targets.length === 0) return;
    setMoveTargetItems(targets);
    setMoveDestinationId(targets.length === 1 ? targets[0].folderId ?? '' : '');
    setMoveError(null);
  };

  const confirmMoveItems = async () => {
    if (moveTargetItems.length === 0) return;
    setMoveBusy(true);
    setMoveError(null);
    try {
      await moveItems(
        moveTargetItems.map((it) => it.id),
        moveDestinationId || null
      );
      setMoveTargetItems([]);
      clearSelection();
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Erro ao mover arquivo(s).');
    } finally {
      setMoveBusy(false);
    }
  };

  const filterButtons: Array<{ id: MediaCategory | 'all'; label: string }> = [
    { id: 'all', label: 'Todos' },
    { id: 'image', label: 'Fotos' },
    { id: 'video', label: 'Vídeos' },
    { id: 'document', label: 'Docs' },
    { id: 'audio', label: 'Áudio' },
    { id: 'other', label: 'Outros' },
  ];

  const headerTitle =
    selectedFolderId === 'ALL'
      ? 'Todos os arquivos'
      : selectedFolderId === null
        ? 'Raiz do cofre'
        : currentFolder?.name ?? 'Pasta';

  return (
    <div
      className="flex-1 flex flex-col min-w-0 h-full relative"
      onDragOver={handleCanvasDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleCanvasDrop}
    >
      {/* Hidden multi-file input */}
      <input
        ref={uploadInputRef}
        id="vault-file-upload-input"
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Drag & Drop Overlay (External OS files for upload) */}
      {dragActive && (
        <div
          className="absolute inset-3 z-30 rounded-2xl flex flex-col items-center justify-center pointer-events-none"
          style={{
            backgroundColor: 'var(--bg-glass-strong)',
            border: '2px dashed var(--accent)',
          }}
        >
          <Upload className="w-10 h-10 mb-2" style={{ color: 'var(--accent)' }} />
          <p className="text-sm font-semibold">Solte para criptografar e enviar ao cofre</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Cifragem AES-256-GCM local antes do upload para{' '}
            <strong>{currentFolder ? currentFolder.name : 'Raiz do cofre'}</strong>
          </p>
        </div>
      )}

      {/* Adaptive Top Bar (Desktop + Mobile safe-top) */}
      <header
        className="safe-top px-3.5 sm:px-6 py-3 vault-glass flex flex-col gap-2.5 shrink-0"
        style={{ borderTop: 'none', borderLeft: 'none', borderRight: 'none' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {currentFolder && (
              <button
                type="button"
                onClick={() => setSelectedFolderId(currentFolder.parentId ?? 'ALL')}
                className="p-2 -ml-1.5 rounded-xl cursor-pointer shrink-0 md:hidden"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Voltar para pasta anterior"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            <div className="min-w-0">
              {/* Desktop breadcrumb trail (also drop targets to move folders/files up!) */}
              {breadcrumbs.length > 0 && (
                <div
                  className="hidden md:flex items-center gap-1 text-[11px] mb-0.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(null)}
                    onDragOver={(e) => {
                      if (!isInternalVaultDrag(e.dataTransfer)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDropTargetFolderId('ROOT');
                    }}
                    onDragLeave={() => {
                      if (dropTargetFolderId === 'ROOT') setDropTargetFolderId(null);
                    }}
                    onDrop={(e) => void handleInternalDropOnFolder(e, null)}
                    className="px-1.5 py-0.5 -ml-1.5 rounded hover:underline cursor-pointer transition-colors"
                    style={{
                      backgroundColor:
                        dropTargetFolderId === 'ROOT' ? 'var(--accent-soft)' : 'transparent',
                      color: dropTargetFolderId === 'ROOT' ? 'var(--accent)' : undefined,
                    }}
                  >
                    Raiz
                  </button>
                  {breadcrumbs.slice(0, -1).map((crumb) => (
                    <React.Fragment key={crumb.id}>
                      <ChevronRight className="w-3 h-3 shrink-0" />
                      <button
                        type="button"
                        onClick={() => setSelectedFolderId(crumb.id)}
                        onDragOver={(e) => {
                          if (!isInternalVaultDrag(e.dataTransfer)) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setDropTargetFolderId(crumb.id);
                        }}
                        onDragLeave={() => {
                          if (dropTargetFolderId === crumb.id) setDropTargetFolderId(null);
                        }}
                        onDrop={(e) => void handleInternalDropOnFolder(e, crumb.id)}
                        className="px-1.5 py-0.5 rounded hover:underline cursor-pointer truncate max-w-[140px] transition-colors"
                        style={{
                          backgroundColor:
                            dropTargetFolderId === crumb.id ? 'var(--accent-soft)' : 'transparent',
                          color: dropTargetFolderId === crumb.id ? 'var(--accent)' : undefined,
                        }}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-base sm:text-lg font-semibold tracking-tight truncate">
                  {headerTitle}
                </h1>
                {selectedFolderId === 'ALL' && hasProtectedFolders && (
                  <span
                    className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                    title="Arquivos dentro de pastas com senha individual nunca são exibidos em Todos os arquivos"
                  >
                    <FolderLock className="w-3 h-3" />
                    Pastas com senha ocultas aqui
                  </span>
                )}
              </div>
            </div>

            {currentFolder?.isProtected && !isCurrentFolderLocked && (
              <button
                id="relock-current-folder-btn"
                type="button"
                onClick={() => lockFolder(currentFolder.id)}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--warn-soft)',
                  border: '1px solid var(--warn)',
                  color: 'var(--warn)',
                }}
                title="Rebloquear esta pasta e descartar sua chave da memória"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Rebloquear pasta</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Multi-select mode toggle */}
            {!isCurrentFolderLocked && visibleItems.length > 0 && (
              <button
                id="topbar-multiselect-btn"
                type="button"
                onClick={() => {
                  if (isSelecting) {
                    clearSelection();
                  } else {
                    setSelectionMode(true);
                  }
                }}
                className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                style={{
                  backgroundColor: isSelecting ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  border: isSelecting
                    ? '1px solid var(--accent)'
                    : '1px solid var(--border-subtle)',
                  color: isSelecting ? 'var(--accent)' : 'var(--text-secondary)',
                }}
                title={
                  isSelecting
                    ? 'Sair da seleção múltipla (Esc)'
                    : 'Selecionar vários arquivos (ou Ctrl+A)'
                }
                aria-label="Selecionar vários arquivos"
              >
                <CheckSquare className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden xl:inline">
                  {isSelecting ? 'Selecionando' : 'Selecionar'}
                </span>
              </button>
            )}

            {/* Sync now button */}
            <button
              id="topbar-sync-btn"
              type="button"
              disabled={isSyncing}
              onClick={() => void syncVault().catch(() => {})}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              title="Sincronizar agora com o armazenamento"
              aria-label="Sincronizar agora"
            >
              <RefreshCw
                className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span className="hidden lg:inline">
                {isSyncing ? 'Sincronizando...' : 'Sincronizar'}
              </span>
            </button>

            {/* Discrete Mode toggle */}
            <button
              id="toggle-discrete-mode-btn"
              type="button"
              onClick={() => updateSettings({ discreteMode: !settings.discreteMode })}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                backgroundColor: settings.discreteMode
                  ? 'var(--warn-soft)'
                  : 'var(--bg-surface)',
                border: settings.discreteMode
                  ? '1px solid var(--warn)'
                  : '1px solid var(--border-subtle)',
                color: settings.discreteMode ? 'var(--warn)' : 'var(--text-secondary)',
              }}
              title="Modo Discreto: oculta capas e nomes até passar o mouse (Ctrl+Shift+D)"
              aria-label="Alternar Modo Discreto"
            >
              {settings.discreteMode ? (
                <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              ) : (
                <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              )}
              <span className="hidden xl:inline">
                {settings.discreteMode ? 'Discreto ON' : 'Discreto'}
              </span>
            </button>

            {/* Quick Lock mobile button */}
            <button
              type="button"
              onClick={() => lockVault('bloqueio rápido')}
              className="md:hidden p-2 rounded-xl cursor-pointer"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
              title="Bloquear cofre agora"
              aria-label="Bloquear cofre agora"
            >
              <Lock className="w-4 h-4" />
            </button>

            {/* New Folder desktop button */}
            <button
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
              className="hidden sm:flex px-3 py-1.5 rounded-xl text-xs font-medium items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Nova pasta</span>
            </button>

            {/* Upload desktop button */}
            <button
              id="topbar-upload-btn"
              type="button"
              disabled={isCurrentFolderLocked}
              onClick={() => uploadInputRef.current?.click()}
              className="hidden md:flex px-3.5 py-1.5 rounded-xl text-xs font-semibold items-center gap-1.5 cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Enviar</span>
            </button>
          </div>
        </div>

        {/* Search + Filter pills + View/Sort controls */}
        {!isCurrentFolderLocked && (
          <div className="flex flex-col lg:flex-row lg:items-center gap-2">
            <div className="flex items-center gap-2 lg:flex-1 lg:max-w-sm">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 sm:w-3.5 sm:h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  id="vault-local-search-input"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar localmente..."
                  className="w-full rounded-xl pl-9 pr-3 py-2 sm:py-1.5 text-sm sm:text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                className="lg:hidden p-2 rounded-xl cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                aria-label="Alternar grade e lista"
              >
                {viewMode === 'grid' ? (
                  <List className="w-4 h-4" />
                ) : (
                  <Grid2x2 className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 lg:flex-1">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {filterButtons.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setCategoryFilter(btn.id)}
                    className="px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors"
                    style={{
                      backgroundColor:
                        categoryFilter === btn.id ? 'var(--accent-soft)' : 'transparent',
                      color:
                        categoryFilter === btn.id ? 'var(--accent)' : 'var(--text-secondary)',
                      border:
                        categoryFilter === btn.id
                          ? '1px solid var(--accent)'
                          : '1px solid var(--border-subtle)',
                    }}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              <div className="hidden lg:flex items-center gap-1.5 shrink-0">
                <select
                  aria-label="Ordenar por"
                  value={sortField}
                  onChange={(e) => setSortField(e.target.value as SortField)}
                  className="rounded-lg px-2 py-1 text-[11px] outline-none cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <option value="updatedAt">Recentes</option>
                  <option value="name">Nome</option>
                  <option value="size">Tamanho</option>
                </select>

                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                  title={sortDir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </button>

                <div
                  className="flex rounded-lg overflow-hidden"
                  style={{ border: '1px solid var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className="p-1.5 cursor-pointer"
                    style={{
                      backgroundColor:
                        viewMode === 'grid' ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: viewMode === 'grid' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                    title="Visualização em grade"
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className="p-1.5 cursor-pointer"
                    style={{
                      backgroundColor:
                        viewMode === 'list' ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: viewMode === 'list' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                    title="Visualização em lista"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Contextual Batch Action Bar (Multi-Select) */}
        {!isCurrentFolderLocked && isSelecting && (
          <div
            id="batch-selection-bar"
            className="rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs animate-fade-in-up"
            style={{
              backgroundColor: 'var(--accent-soft)',
              border: '1px solid var(--accent)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <button
                id="batch-select-all-btn"
                type="button"
                onClick={toggleSelectAll}
                className="flex items-center gap-1.5 font-semibold cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-4 h-4" />
                ) : (
                  <Square className="w-4 h-4" />
                )}
                <span>{allVisibleSelected ? 'Desmarcar todos' : 'Selecionar todos'}</span>
              </button>
              <span className="font-mono-tech text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {selectedCount} {selectedCount === 1 ? 'item' : 'itens'}
                {selectedCount > 0 ? ` (${formatBytes(selectedTotalBytes)})` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                id="batch-move-btn"
                type="button"
                disabled={selectedCount === 0 || batchBusy}
                onClick={() => openMoveModal(selectedItems)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span>Mover</span>
              </button>

              <button
                id="batch-download-btn"
                type="button"
                disabled={selectedCount === 0 || batchBusy}
                onClick={() => void handleBatchDownload()}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Baixar</span>
              </button>

              <button
                id="batch-delete-btn"
                type="button"
                disabled={selectedCount === 0 || batchBusy}
                onClick={() => void handleDeleteItems(selectedItems)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  border: '1px solid var(--danger)',
                  color: 'var(--danger)',
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>

              <button
                id="batch-cancel-btn"
                type="button"
                onClick={clearSelection}
                className="p-1.5 rounded-lg cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Sair da seleção múltipla"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content Area */}
      {isCurrentFolderLocked && lockedGateFolder ? (
        <FolderLockGate
          folder={lockedGateFolder}
          itemCount={engine.getFolderItemCount(lockedGateFolder.id)}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 py-4 sm:py-5 pb-28 md:pb-10 space-y-5">
          {dndToast && (
            <div
              role="status"
              className="rounded-xl px-3.5 py-2.5 text-xs animate-fade-in-up"
              style={{
                backgroundColor: 'var(--warn-soft)',
                border: '1px solid var(--warn)',
              }}
            >
              {dndToast}
            </div>
          )}

          {/* Mobile Quick Folder Strip when in "Todos os arquivos" */}
          {selectedFolderId === 'ALL' && topLevelFolders.length > 0 && (
            <section className="md:hidden">
              <div className="flex items-center justify-between mb-2">
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Pastas ({topLevelFolders.length})
                </span>
                <button
                  type="button"
                  onClick={() => onOpenFolderModal({ type: 'create', parentId: null })}
                  className="text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Nova
                </button>
              </div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {topLevelFolders.map((folder) => {
                  const isUnlocked = !folder.isProtected || unlockedSet.has(folder.id);
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setSelectedFolderId(folder.id)}
                      className="vault-card rounded-xl px-3 py-2 flex items-center gap-2 shrink-0 cursor-pointer"
                    >
                      {folder.isProtected ? (
                        isUnlocked ? (
                          <Unlock className="w-4 h-4 shrink-0" style={{ color: 'var(--safe)' }} />
                        ) : (
                          <FolderLock className="w-4 h-4 shrink-0" style={{ color: 'var(--warn)' }} />
                        )
                      ) : (
                        <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      )}
                      <span className="text-xs font-medium max-w-[130px] truncate">
                        {folder.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Subfolders row (draggable & drop targets!) */}
          {childFolders.length > 0 && (
            <section>
              <h2
                className="text-[11px] font-semibold uppercase tracking-wider mb-2.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Pastas
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-3">
                {childFolders.map((folder) => {
                  const isUnlocked = !folder.isProtected || unlockedSet.has(folder.id);
                  const count = engine.getFolderItemCount(folder.id);
                  const isDropOver = dropTargetFolderId === folder.id;
                  const isInvalidDrop =
                    draggingFolderId !== null &&
                    !canMoveFolderTo(folders, draggingFolderId, folder.id);

                  return (
                    <button
                      key={folder.id}
                      data-folder-card-id={folder.id}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        setDraggedFolder(e.dataTransfer, folder.id);
                        setDraggingFolderId(folder.id);
                      }}
                      onDragEnd={() => {
                        setDraggingFolderId(null);
                        setDropTargetFolderId(null);
                      }}
                      onDragOver={(e) => {
                        if (!isInternalVaultDrag(e.dataTransfer)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = isInvalidDrop ? 'none' : 'move';
                        if (dropTargetFolderId !== folder.id) setDropTargetFolderId(folder.id);
                      }}
                      onDragLeave={(e) => {
                        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                        if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
                      }}
                      onDrop={(e) => void handleInternalDropOnFolder(e, folder.id)}
                      onClick={() => setSelectedFolderId(folder.id)}
                      className={`vault-card rounded-xl p-3 text-left flex items-center gap-2.5 cursor-pointer transition-all ${
                        draggingFolderId === folder.id ? 'opacity-45' : ''
                      }`}
                      style={{
                        backgroundColor: isDropOver
                          ? isInvalidDrop || (!draggingFolderId && !isUnlocked)
                            ? 'var(--warn-soft)'
                            : 'var(--accent-soft)'
                          : undefined,
                        outline: isDropOver
                          ? `1.5px dashed ${
                              isInvalidDrop || (!draggingFolderId && !isUnlocked)
                                ? 'var(--warn)'
                                : 'var(--accent)'
                            }`
                          : 'none',
                      }}
                      title={`${folder.name} — arraste para mover ou solte itens aqui`}
                    >
                      <div
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: folder.isProtected
                            ? isUnlocked
                              ? 'var(--safe-soft)'
                              : 'var(--warn-soft)'
                            : 'var(--accent-soft)',
                        }}
                      >
                        {folder.isProtected ? (
                          isUnlocked ? (
                            <Unlock className="w-4 h-4" style={{ color: 'var(--safe)' }} />
                          ) : (
                            <FolderLock className="w-4 h-4" style={{ color: 'var(--warn)' }} />
                          )
                        ) : (
                          <Folder className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{folder.name}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {count} {count === 1 ? 'item' : 'itens'}
                          {folder.isProtected ? (isUnlocked ? ' • Aberta' : ' • Trancada') : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Empty state */}
          {visibleItems.length === 0 ? (
            <div className="py-14 sm:py-20 flex flex-col items-center justify-center text-center px-2">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <Upload className="w-7 h-7" style={{ color: 'var(--text-muted)' }} />
              </div>
              <h3 className="text-sm font-semibold">
                {search || categoryFilter !== 'all'
                  ? 'Nenhum arquivo corresponde aos filtros'
                  : 'Nenhum arquivo nesta pasta ainda'}
              </h3>
              <p
                className="text-xs mt-1.5 max-w-sm leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {search || categoryFilter !== 'all'
                  ? 'Tente limpar a busca ou selecionar outra categoria de mídia.'
                  : 'Envie fotos, vídeos, PDFs ou documentos. Tudo é criptografado no navegador com AES-256-GCM antes de subir para a nuvem.'}
              </p>
              {!search && categoryFilter === 'all' && (
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="mt-5 px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-contrast)',
                  }}
                >
                  <Upload className="w-4 h-4" />
                  Selecionar arquivos para criptografar
                </button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            /* Responsive Grid View (with Multi-Select checkboxes + Drag to Folders) */
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-3.5">
              {visibleItems.map((item) => {
                const isSelected = selectedItemIds.has(item.id);
                return (
                  <article
                    key={item.id}
                    draggable
                    onDragStart={(e) => handleItemDragStart(e, item)}
                    className="group vault-card relative rounded-2xl overflow-hidden flex flex-col"
                    style={{
                      borderColor: isSelected ? 'var(--accent)' : undefined,
                      boxShadow: isSelected ? '0 0 0 1px var(--accent)' : undefined,
                    }}
                  >
                    {/* Multi-select checkbox overlay */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleItemSelection(item.id, e.shiftKey);
                      }}
                      aria-label={
                        isSelected
                          ? `Desmarcar ${item.meta.name}`
                          : `Selecionar ${item.meta.name}`
                      }
                      aria-pressed={isSelected}
                      className={`absolute top-2 right-2 z-10 w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer transition-opacity ${
                        isSelected || isSelecting
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                      }`}
                      style={{
                        backgroundColor: isSelected
                          ? 'var(--accent)'
                          : 'rgba(10, 14, 22, 0.72)',
                        border: isSelected
                          ? '1px solid var(--accent)'
                          : '1px solid rgba(255,255,255,0.35)',
                        color: isSelected ? 'var(--accent-contrast)' : '#fff',
                      }}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        if (isSelecting || e.ctrlKey || e.metaKey || e.shiftKey) {
                          toggleItemSelection(item.id, e.shiftKey);
                        } else {
                          onOpenViewer(item, visibleItems);
                        }
                      }}
                      className="w-full text-left cursor-pointer focus:outline-none"
                    >
                      <LazyEncryptedThumbnail item={item} discreteMode={settings.discreteMode} />
                    </button>

                    <div className="p-2.5 sm:p-3 flex flex-col gap-1.5">
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            if (isSelecting || e.ctrlKey || e.metaKey || e.shiftKey) {
                              toggleItemSelection(item.id, e.shiftKey);
                            } else {
                              onOpenViewer(item, visibleItems);
                            }
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                          title={settings.discreteMode ? undefined : item.meta.name}
                        >
                          <div className="text-xs font-medium truncate">
                            <span className={settings.discreteMode ? 'group-hover:hidden' : ''}>
                              {settings.discreteMode
                                ? maskFileName(item.meta.name)
                                : item.meta.name}
                            </span>
                            {settings.discreteMode && (
                              <span className="hidden group-hover:inline">{item.meta.name}</span>
                            )}
                          </div>
                          <div
                            className="text-[10px] font-mono-tech mt-0.5 flex items-center gap-1.5"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <span>{formatBytes(item.meta.size)}</span>
                            <span className="hidden sm:inline">•</span>
                            <span className="hidden sm:inline truncate">
                              {formatDateTime(item.createdAt).split(',')[0]}
                            </span>
                          </div>
                        </button>

                        {!isSelecting && (
                          <button
                            type="button"
                            onClick={() => setActionSheetItem(item)}
                            className="p-1.5 -mr-1 rounded-lg cursor-pointer shrink-0 sm:hidden"
                            style={{ color: 'var(--text-muted)' }}
                            aria-label={`Opções de ${item.meta.name}`}
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Desktop inline action bar */}
                      <div
                        className="hidden sm:flex items-center justify-end gap-0.5 pt-1.5"
                        style={{ borderTop: '1px solid var(--border-subtle)' }}
                      >
                        <button
                          type="button"
                          onClick={() => void downloadDecryptedItem(item)}
                          className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
                          style={{ color: 'var(--text-muted)' }}
                          title="Baixar descriptografado"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openMoveModal([item])}
                          className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
                          style={{ color: 'var(--text-muted)' }}
                          title="Mover para outra pasta"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRenameItem(item)}
                          className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
                          style={{ color: 'var(--text-muted)' }}
                          title="Renomear"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteItems([item])}
                          className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
                          style={{ color: 'var(--danger)' }}
                          title="Excluir permanentemente"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            /* Responsive List View (with Multi-Select checkboxes + Drag to Folders) */
            <div className="vault-card rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <th className="py-2.5 pl-3.5 pr-1 w-9">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          aria-label="Selecionar todos os arquivos"
                          className="accent-sky-400 cursor-pointer"
                        />
                      </th>
                      <th className="py-2.5 px-2.5 sm:px-3 font-medium">Arquivo</th>
                      <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Tipo</th>
                      <th className="py-2.5 px-3 font-medium">Tamanho</th>
                      <th className="py-2.5 px-3 font-medium hidden md:table-cell">Adicionado</th>
                      <th className="py-2.5 px-3.5 sm:px-4 font-medium text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleItems.map((item) => {
                      const isSelected = selectedItemIds.has(item.id);
                      return (
                        <tr
                          key={item.id}
                          draggable
                          onDragStart={(e) => handleItemDragStart(e, item)}
                          className="group transition-colors"
                          style={{
                            borderBottom: '1px solid var(--border-subtle)',
                            backgroundColor: isSelected ? 'var(--accent-soft)' : undefined,
                          }}
                        >
                          <td className="py-3 sm:py-2.5 pl-3.5 pr-1">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleItemSelection(item.id)}
                              aria-label={`Selecionar ${item.meta.name}`}
                              className="accent-sky-400 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 sm:py-2.5 px-2.5 sm:px-3 max-w-[190px] sm:max-w-[280px]">
                            <button
                              type="button"
                              onClick={(e) => {
                                if (isSelecting || e.ctrlKey || e.metaKey || e.shiftKey) {
                                  toggleItemSelection(item.id, e.shiftKey);
                                } else {
                                  onOpenViewer(item, visibleItems);
                                }
                              }}
                              className="flex items-center gap-2.5 text-left w-full cursor-pointer min-w-0"
                            >
                              {item.isFromProtectedFolder ? (
                                <Lock
                                  className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0"
                                  style={{ color: 'var(--warn)' }}
                                />
                              ) : (
                                <FileText
                                  className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0"
                                  style={{ color: 'var(--accent)' }}
                                />
                              )}
                              <span className="truncate font-medium">
                                <span className={settings.discreteMode ? 'group-hover:hidden' : ''}>
                                  {settings.discreteMode
                                    ? maskFileName(item.meta.name)
                                    : item.meta.name}
                                </span>
                                {settings.discreteMode && (
                                  <span className="hidden group-hover:inline">{item.meta.name}</span>
                                )}
                              </span>
                            </button>
                          </td>
                          <td
                            className="py-2.5 px-3 font-mono-tech text-[11px] hidden sm:table-cell"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {item.meta.category}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tech text-[11px] whitespace-nowrap">
                            {formatBytes(item.meta.size)}
                          </td>
                          <td
                            className="py-2.5 px-3 text-[11px] hidden md:table-cell whitespace-nowrap"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {formatDateTime(item.createdAt)}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setActionSheetItem(item)}
                              className="sm:hidden p-2 rounded-lg cursor-pointer"
                              style={{ color: 'var(--text-muted)' }}
                              aria-label={`Opções de ${item.meta.name}`}
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            <div className="hidden sm:inline-flex items-center">
                              <button
                                type="button"
                                onClick={() => void downloadDecryptedItem(item)}
                                className="p-1.5 rounded-lg cursor-pointer"
                                style={{ color: 'var(--text-muted)' }}
                                title="Baixar"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openMoveModal([item])}
                                className="p-1.5 rounded-lg cursor-pointer"
                                style={{ color: 'var(--text-muted)' }}
                                title="Mover"
                              >
                                <FolderInput className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRenameItem(item)}
                                className="p-1.5 rounded-lg cursor-pointer"
                                style={{ color: 'var(--text-muted)' }}
                                title="Renomear"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteItems([item])}
                                className="p-1.5 rounded-lg cursor-pointer"
                                style={{ color: 'var(--danger)' }}
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mobile Action Bottom Sheet */}
      {actionSheetItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)' }}
          onClick={() => setActionSheetItem(null)}
        >
          <div
            className="vault-glass-strong w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl p-5 safe-bottom animate-fade-in-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="w-10 h-1 rounded-full mx-auto mb-4 sm:hidden"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{actionSheetItem.meta.name}</div>
                <div className="text-xs font-mono-tech mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {formatBytes(actionSheetItem.meta.size)} • {actionSheetItem.meta.category}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActionSheetItem(null)}
                className="p-1.5 rounded-lg cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Fechar opções"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 text-sm">
              <button
                type="button"
                onClick={() => {
                  const target = actionSheetItem;
                  setActionSheetItem(null);
                  onOpenViewer(target, visibleItems);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <ExternalLink className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                Abrir visualizador
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = actionSheetItem;
                  setActionSheetItem(null);
                  setSelectionMode(true);
                  toggleItemSelection(target.id);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <CheckSquare className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                Selecionar vários arquivos
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = actionSheetItem;
                  setActionSheetItem(null);
                  void downloadDecryptedItem(target);
                }}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <Download className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
                Baixar descriptografado
              </button>

              <button
                type="button"
                onClick={() => openMoveModal([actionSheetItem])}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <FolderInput className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
                Mover para outra pasta
              </button>

              <button
                type="button"
                onClick={() => void handleRenameItem(actionSheetItem)}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <Pencil className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
                Renomear arquivo
              </button>

              <button
                type="button"
                onClick={() => void handleDeleteItems([actionSheetItem])}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer text-left font-semibold"
                style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                <Trash2 className="w-4 h-4" />
                Excluir permanentemente
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Single or Multiple Items Modal */}
      {moveTargetItems.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.68)', backdropFilter: 'blur(6px)' }}
          role="dialog"
          aria-modal="true"
        >
          <div className="vault-glass-strong rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 safe-bottom animate-fade-in-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold">
                {moveTargetItems.length === 1
                  ? 'Mover arquivo'
                  : `Mover ${moveTargetItems.length} arquivos`}
              </h2>
              <button
                type="button"
                onClick={() => setMoveTargetItems([])}
                className="p-1.5 cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs mb-3 truncate" style={{ color: 'var(--text-secondary)' }}>
              {moveTargetItems.length === 1 ? (
                <>
                  Item: <strong>{moveTargetItems[0].meta.name}</strong>
                </>
              ) : (
                <>
                  Selecionados: <strong>{moveTargetItems.length} itens</strong>
                </>
              )}
            </p>
            <p
              className="text-[11px] mb-4 rounded-xl p-3 leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              Ao mover entre o cofre principal e uma pasta com senha individual (que deve estar
              desbloqueada), o MyVault re-criptografa os blobs e miniaturas com a chave isolada de
              destino automaticamente.
            </p>

            {moveError && (
              <div
                className="mb-3 rounded-xl px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
              >
                {moveError}
              </div>
            )}

            <select
              id="move-items-destination-select"
              value={moveDestinationId}
              onChange={(e) => setMoveDestinationId(e.target.value)}
              className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none mb-5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="">Raiz do cofre</option>
              {folders.map((f) => {
                const locked = f.isProtected && !unlockedSet.has(f.id);
                return (
                  <option key={f.id} value={f.id} disabled={locked}>
                    {f.isProtected ? (locked ? '🔒 [Trancada] ' : '🔓 ') : ''}
                    {f.name}
                  </option>
                );
              })}
            </select>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTargetItems([])}
                className="px-4 py-2.5 sm:py-2 rounded-xl text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                Cancelar
              </button>
              <button
                id="move-items-confirm-btn"
                type="button"
                disabled={moveBusy}
                onClick={() => void confirmMoveItems()}
                className="px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
              >
                {moveBusy
                  ? 'Re-criptografando...'
                  : moveTargetItems.length === 1
                    ? 'Mover arquivo'
                    : `Mover ${moveTargetItems.length} arquivos`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
