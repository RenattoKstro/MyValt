import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Lock,
  Moon,
  Pin,
  PinOff,
  Plus,
  Search,
  StickyNote,
  Sun,
  Trash2,
} from 'lucide-react';
import { generateId } from '../crypto/cryptoService';
import { useVault } from '../store/VaultContext';
import type { DecoyNote, DecoyNoteTag, ThemeMode } from '../types/vault';
import { formatDateTime } from '../utils/format';

const TAGS: DecoyNoteTag[] = ['Pessoal', 'Trabalho', 'Listas', 'Ideias'];

/**
 * Aplicativo de Notas independente exibido quando o PIN Falso é digitado.
 *
 * Totalmente funcional (criar, editar, fixar, filtrar, buscar e excluir notas),
 * persistindo alterações apenas no payload criptografado do modo chamariz,
 * sem exibir nenhum rastro ou vínculo visual com o cofre real.
 */
export const DecoyNotesApp: React.FC = () => {
  const { decoyNotes, saveDecoyNotes, lockVault, settings, updateSettings } = useVault();

  const [notes, setNotes] = useState<DecoyNote[]>(decoyNotes);
  const [selectedId, setSelectedId] = useState<string | null>(() => decoyNotes[0]?.id ?? null);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<DecoyNoteTag | 'ALL'>('ALL');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const persistDebounced = (nextNotes: DecoyNote[], immediate = false) => {
    setNotes(nextNotes);
    setSaveState('saving');

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    const commit = () => {
      void saveDecoyNotes(nextNotes)
        .then(() => {
          setSaveState('saved');
          window.setTimeout(() => setSaveState('idle'), 1800);
        })
        .catch(() => {
          setSaveState('idle');
        });
    };

    if (immediate) {
      commit();
    } else {
      saveTimerRef.current = window.setTimeout(commit, 450);
    }
  };

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes
      .filter((n) => {
        if (tagFilter !== 'ALL' && n.tag !== tagFilter) return false;
        if (
          q &&
          !n.title.toLowerCase().includes(q) &&
          !n.content.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
  }, [notes, search, tagFilter]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === selectedId) ?? null,
    [notes, selectedId]
  );

  const handleCreateNote = () => {
    const fresh: DecoyNote = {
      id: generateId(),
      title: '',
      content: '',
      tag: tagFilter === 'ALL' ? 'Pessoal' : tagFilter,
      pinned: false,
      updatedAt: new Date().toISOString(),
    };
    const next = [fresh, ...notes];
    setSelectedId(fresh.id);
    setMobileEditorOpen(true);
    persistDebounced(next, true);
  };

  const handleUpdateActive = (patch: Partial<Pick<DecoyNote, 'title' | 'content' | 'tag' | 'pinned'>>) => {
    if (!activeNote) return;
    const now = new Date().toISOString();
    const next = notes.map((n) =>
      n.id === activeNote.id ? { ...n, ...patch, updatedAt: now } : n
    );
    const immediate = 'pinned' in patch || 'tag' in patch;
    persistDebounced(next, immediate);
  };

  const handleDeleteNote = (noteId: string) => {
    const next = notes.filter((n) => n.id !== noteId);
    if (selectedId === noteId) {
      setSelectedId(next[0]?.id ?? null);
      setMobileEditorOpen(false);
    }
    persistDebounced(next, true);
  };

  const toggleTheme = () => {
    const nextTheme: ThemeMode = settings.theme === 'light' ? 'dark' : 'light';
    updateSettings({ theme: nextTheme });
  };

  const wordCount = activeNote
    ? activeNote.content.trim().split(/\s+/).filter(Boolean).length
    : 0;

  return (
    <div
      id="decoy-notes-app"
      className="h-[100dvh] w-full flex overflow-hidden safe-top safe-bottom"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Left Sidebar / Mobile Notes List */}
      <aside
        className={`${
          mobileEditorOpen ? 'hidden md:flex' : 'flex'
        } w-full md:w-[330px] lg:w-[360px] shrink-0 flex-col h-full`}
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderRight: '1px solid var(--border-subtle)',
        }}
      >
        {/* Notes Header */}
        <header
          className="px-4 py-3.5 flex items-center justify-between gap-2 shrink-0"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                color: '#f59e0b',
              }}
            >
              <StickyNote className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight leading-tight">Notas</h1>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {notes.length} {notes.length === 1 ? 'anotação' : 'anotações'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-xl cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Alternar tema"
              title="Alternar tema"
            >
              {settings.theme === 'light' ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
            <button
              id="decoy-new-note-btn"
              type="button"
              onClick={handleCreateNote}
              className="p-2 rounded-xl cursor-pointer"
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.16)',
                color: '#f59e0b',
              }}
              aria-label="Nova nota"
              title="Nova nota"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              id="decoy-lock-btn"
              type="button"
              onClick={() => lockVault()}
              className="p-2 rounded-xl cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Bloquear notas"
              title="Bloquear (Ctrl+Shift+L)"
            >
              <Lock className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Search & Tag Filters */}
        <div className="p-3 space-y-2.5 shrink-0">
          <div className="relative">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              id="decoy-search-input"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar notas..."
              className="w-full rounded-xl pl-9 pr-3 py-2 text-sm sm:text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setTagFilter('ALL')}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor:
                  tagFilter === 'ALL' ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                color: tagFilter === 'ALL' ? '#f59e0b' : 'var(--text-secondary)',
                border:
                  tagFilter === 'ALL'
                    ? '1px solid rgba(245, 158, 11, 0.45)'
                    : '1px solid var(--border-subtle)',
              }}
            >
              Todas
            </button>
            {TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(tag)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer"
                style={{
                  backgroundColor:
                    tagFilter === tag ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                  color: tagFilter === tag ? '#f59e0b' : 'var(--text-secondary)',
                  border:
                    tagFilter === tag
                      ? '1px solid rgba(245, 158, 11, 0.45)'
                      : '1px solid var(--border-subtle)',
                }}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        {/* Notes List */}
        <div className="flex-1 overflow-y-auto px-3 pb-20 md:pb-4 space-y-2">
          {filteredNotes.length === 0 ? (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              Nenhuma nota encontrada.
            </div>
          ) : (
            filteredNotes.map((note) => {
              const isSelected = note.id === selectedId;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(note.id);
                    setMobileEditorOpen(true);
                  }}
                  className="w-full text-left rounded-xl p-3.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: isSelected ? 'var(--bg-surface)' : 'transparent',
                    border: isSelected
                      ? '1px solid rgba(245, 158, 11, 0.45)'
                      : '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-semibold truncate">
                      {note.title.trim() || 'Nota sem título'}
                    </span>
                    {note.pinned && <Pin className="w-3.5 h-3.5 shrink-0 text-amber-500" />}
                  </div>
                  <p
                    className="text-xs line-clamp-2 leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {note.content.trim() || 'Sem conteúdo adicional'}
                  </p>
                  <div
                    className="mt-2 flex items-center justify-between text-[10px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span
                      className="px-1.5 py-0.5 rounded"
                      style={{ backgroundColor: 'var(--bg-canvas)' }}
                    >
                      {note.tag}
                    </span>
                    <span>{formatDateTime(note.updatedAt).split(',')[0]}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Mobile Floating New Note FAB */}
        <button
          type="button"
          onClick={handleCreateNote}
          className="md:hidden fixed bottom-6 right-5 w-14 h-14 rounded-2xl shadow-xl flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
          style={{ backgroundColor: '#f59e0b', color: '#111827' }}
          aria-label="Criar nova nota"
        >
          <Plus className="w-6 h-6" />
        </button>
      </aside>

      {/* Right Editor Pane (Full-screen on Mobile when a note is opened) */}
      <main
        className={`${
          mobileEditorOpen ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col h-full min-w-0`}
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        {activeNote ? (
          <>
            {/* Editor Toolbar */}
            <div
              className="px-4 sm:px-6 py-3 flex items-center justify-between gap-2 shrink-0"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileEditorOpen(false)}
                  className="md:hidden p-2 -ml-2 rounded-xl flex items-center gap-1 text-xs font-medium cursor-pointer"
                  style={{ color: '#f59e0b' }}
                >
                  <ArrowLeft className="w-4 h-4" />
                  Notas
                </button>

                <select
                  aria-label="Categoria da nota"
                  value={activeNote.tag}
                  onChange={(e) => handleUpdateActive({ tag: e.target.value as DecoyNoteTag })}
                  className="rounded-lg px-2.5 py-1 text-xs outline-none cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>

                <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                  {saveState === 'saving' ? (
                    'Salvando...'
                  ) : saveState === 'saved' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      Salvo
                    </>
                  ) : (
                    <span className="hidden sm:inline">
                      Editado em {formatDateTime(activeNote.updatedAt)}
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleUpdateActive({ pinned: !activeNote.pinned })}
                  className="p-2 rounded-xl cursor-pointer"
                  style={{
                    color: activeNote.pinned ? '#f59e0b' : 'var(--text-muted)',
                    backgroundColor: activeNote.pinned ? 'rgba(245, 158, 11, 0.14)' : 'transparent',
                  }}
                  title={activeNote.pinned ? 'Desafixar nota' : 'Fixar no topo'}
                  aria-label={activeNote.pinned ? 'Desafixar nota' : 'Fixar no topo'}
                >
                  {activeNote.pinned ? (
                    <PinOff className="w-4 h-4" />
                  ) : (
                    <Pin className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteNote(activeNote.id)}
                  className="p-2 rounded-xl cursor-pointer"
                  style={{ color: 'var(--danger)' }}
                  title="Excluir nota"
                  aria-label="Excluir nota"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Editor Surface */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-10 py-6 max-w-3xl w-full mx-auto flex flex-col">
              <input
                id="decoy-note-title-input"
                type="text"
                value={activeNote.title}
                onChange={(e) => handleUpdateActive({ title: e.target.value })}
                placeholder="Título da nota"
                className="w-full bg-transparent text-xl sm:text-2xl font-semibold tracking-tight outline-none mb-4"
                style={{ color: 'var(--text-primary)' }}
              />
              <textarea
                id="decoy-note-content-input"
                value={activeNote.content}
                onChange={(e) => handleUpdateActive({ content: e.target.value })}
                placeholder="Comece a escrever suas anotações..."
                className="flex-1 w-full bg-transparent text-sm sm:text-[15px] leading-relaxed outline-none resize-none min-h-[280px]"
                style={{ color: 'var(--text-secondary)' }}
              />
            </div>

            {/* Subtle Footer Counter */}
            <footer
              className="px-5 sm:px-10 py-2.5 text-[11px] flex items-center justify-between shrink-0"
              style={{
                borderTop: '1px solid var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              <span>
                {wordCount} {wordCount === 1 ? 'palavra' : 'palavras'} • {activeNote.content.length}{' '}
                caracteres
              </span>
              <span>Notas locais sincronizadas</span>
            </footer>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <StickyNote className="w-12 h-12 mb-3 opacity-30" />
            <p className="text-sm font-medium">Selecione uma nota ou crie uma nova</p>
            <button
              type="button"
              onClick={handleCreateNote}
              className="mt-4 px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: '#f59e0b', color: '#111827' }}
            >
              <Plus className="w-4 h-4" />
              Criar nota
            </button>
          </div>
        )}
      </main>
    </div>
  );
};
