import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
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
    uploadFiles,
    renameItem,
    moveItem,
    deleteItem,
    downloadDecryptedItem,
  } = useVault();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<MediaCategory | 'all'>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [dragActive, setDragActive] = useState(false);

  const [actionSheetItem, setActionSheetItem] = useState<DecryptedVaultItem | null>(null);
  const [moveTargetItem, setMoveTargetItem] = useState<DecryptedVaultItem | null>(null);
  const [moveDestinationId, setMoveDestinationId] = useState<string>('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  const unlockedSet = useMemo(() => new Set(unlockedFolderIds), [unlockedFolderIds]);

  const currentFolder = useMemo(
    () =>
      typeof selectedFolderId === 'string' && selectedFolderId !== 'ALL'
        ? folders.find((f) => f.id === selectedFolderId) ?? null
        : null,
    [folders, selectedFolderId]
  );

  // Caminho breadcrumb da pasta atual (para navegação rápida em desktop e mobile)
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

  const targetUploadFolderId = selectedFolderId === 'ALL' ? null : selectedFolderId;

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void uploadFiles(e.target.files, targetUploadFolderId);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (isCurrentFolderLocked) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void uploadFiles(e.dataTransfer.files, targetUploadFolderId);
    }
  };

  const handleRenameItem = async (item: DecryptedVaultItem) => {
    setActionSheetItem(null);
    const next = window.prompt('Novo nome para o arquivo:', item.meta.name);
    if (!next || next.trim() === item.meta.name) return;
    await renameItem(item.id, next);
  };

  const handleDeleteItem = async (item: DecryptedVaultItem) => {
    setActionSheetItem(null);
    const ok = window.confirm(
      `Excluir permanentemente "${item.meta.name}" do armazenamento criptografado?`
    );
    if (!ok) return;
    await deleteItem(item.id);
  };

  const openMoveModal = (item: DecryptedVaultItem) => {
    setActionSheetItem(null);
    setMoveTargetItem(item);
    setMoveDestinationId(item.folderId ?? '');
    setMoveError(null);
  };

  const confirmMoveItem = async () => {
    if (!moveTargetItem) return;
    setMoveBusy(true);
    setMoveError(null);
    try {
      await moveItem(moveTargetItem.id, moveDestinationId || null);
      setMoveTargetItem(null);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Erro ao mover item.');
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
      onDragOver={(e) => {
        e.preventDefault();
        if (!isCurrentFolderLocked) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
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

      {/* Drag & Drop Overlay (Desktop) */}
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
              {/* Desktop breadcrumb trail for nested folders */}
              {breadcrumbs.length > 1 && (
                <div
                  className="hidden md:flex items-center gap-1 text-[11px] mb-0.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(null)}
                    className="hover:underline cursor-pointer"
                  >
                    Raiz
                  </button>
                  {breadcrumbs.slice(0, -1).map((crumb) => (
                    <React.Fragment key={crumb.id}>
                      <ChevronRight className="w-3 h-3 shrink-0" />
                      <button
                        type="button"
                        onClick={() => setSelectedFolderId(crumb.id)}
                        className="hover:underline cursor-pointer truncate max-w-[140px]"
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
              <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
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
              <span className="hidden lg:inline">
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

            {/* Upload desktop button (no mobile existe o botão central na barra inferior) */}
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
            {/* Search + compact mobile sort/view */}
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

              {/* Mobile view mode quick toggle */}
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

            {/* Category pills + desktop sort/view */}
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
      </header>

      {/* Main Content Area */}
      {isCurrentFolderLocked && lockedGateFolder ? (
        <FolderLockGate
          folder={lockedGateFolder}
          itemCount={engine.getFolderItemCount(lockedGateFolder.id)}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 py-4 sm:py-5 pb-28 md:pb-10 space-y-5">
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

          {/* Subfolders row */}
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
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setSelectedFolderId(folder.id)}
                      className="vault-card rounded-xl p-3 text-left flex items-center gap-2.5 cursor-pointer"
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
            /* Responsive Grid View (2 cols mobile -> 6 cols ultrawide desktop) */
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-3.5">
              {visibleItems.map((item) => (
                <article
                  key={item.id}
                  className="group vault-card rounded-2xl overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => onOpenViewer(item, visibleItems)}
                    className="w-full text-left cursor-pointer focus:outline-none"
                  >
                    <LazyEncryptedThumbnail item={item} discreteMode={settings.discreteMode} />
                  </button>

                  <div className="p-2.5 sm:p-3 flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => onOpenViewer(item, visibleItems)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                        title={settings.discreteMode ? undefined : item.meta.name}
                      >
                        <div className="text-xs font-medium truncate">
                          <span className={settings.discreteMode ? 'group-hover:hidden' : ''}>
                            {settings.discreteMode ? maskFileName(item.meta.name) : item.meta.name}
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

                      {/* Touch-friendly menu button for mobile & quick access */}
                      <button
                        type="button"
                        onClick={() => setActionSheetItem(item)}
                        className="p-1.5 -mr-1 rounded-lg cursor-pointer shrink-0 sm:hidden"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label={`Opções de ${item.meta.name}`}
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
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
                        onClick={() => openMoveModal(item)}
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
                        onClick={() => void handleDeleteItem(item)}
                        className="p-1.5 rounded-lg cursor-pointer hover:opacity-80"
                        style={{ color: 'var(--danger)' }}
                        title="Excluir permanentemente"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            /* Responsive List View */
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
                      <th className="py-2.5 px-3.5 sm:px-4 font-medium">Arquivo</th>
                      <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Tipo</th>
                      <th className="py-2.5 px-3 font-medium">Tamanho</th>
                      <th className="py-2.5 px-3 font-medium hidden md:table-cell">Adicionado</th>
                      <th className="py-2.5 px-3.5 sm:px-4 font-medium text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleItems.map((item) => (
                      <tr
                        key={item.id}
                        className="group transition-colors"
                        style={{ borderBottom: '1px solid var(--border-subtle)' }}
                      >
                        <td className="py-3 sm:py-2.5 px-3.5 sm:px-4 max-w-[200px] sm:max-w-[280px]">
                          <button
                            type="button"
                            onClick={() => onOpenViewer(item, visibleItems)}
                            className="flex items-center gap-2.5 text-left w-full cursor-pointer min-w-0"
                          >
                            {item.isFromProtectedFolder ? (
                              <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" style={{ color: 'var(--warn)' }} />
                            ) : (
                              <FileText className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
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
                              onClick={() => openMoveModal(item)}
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
                              onClick={() => void handleDeleteItem(item)}
                              className="p-1.5 rounded-lg cursor-pointer"
                              style={{ color: 'var(--danger)' }}
                              title="Excluir"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mobile Action Bottom Sheet (ergonômico para toque, sem cliques acidentais) */}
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
            <div className="w-10 h-1 rounded-full mx-auto mb-4 sm:hidden" style={{ backgroundColor: 'var(--border-strong)' }} />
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
                onClick={() => openMoveModal(actionSheetItem)}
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
                onClick={() => void handleDeleteItem(actionSheetItem)}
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

      {/* Move Item Modal */}
      {moveTargetItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.68)', backdropFilter: 'blur(6px)' }}
          role="dialog"
          aria-modal="true"
        >
          <div className="vault-glass-strong rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 safe-bottom animate-fade-in-up">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold">Mover arquivo</h2>
              <button
                type="button"
                onClick={() => setMoveTargetItem(null)}
                className="p-1.5 cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs mb-3 truncate" style={{ color: 'var(--text-secondary)' }}>
              Item: <strong>{moveTargetItem.meta.name}</strong>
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
              desbloqueada), o MyVault re-criptografa o blob e a miniatura com a chave isolada de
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
                onClick={() => setMoveTargetItem(null)}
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
                type="button"
                disabled={moveBusy}
                onClick={() => void confirmMoveItem()}
                className="px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
              >
                {moveBusy ? 'Re-criptografando...' : 'Mover arquivo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
