import React, { useState } from 'react';
import { Eye, EyeOff, FolderLock, FolderPlus, KeyRound, Lock, Shield, X } from 'lucide-react';
import { evaluateSecretStrength } from '../crypto/cryptoService';
import { useVault } from '../store/VaultContext';
import type { VaultFolder } from '../types/vault';

export type FolderModalMode =
  | { type: 'create'; parentId: string | null }
  | { type: 'rename'; folder: VaultFolder }
  | { type: 'move'; folder: VaultFolder }
  | { type: 'protect'; folder: VaultFolder };

interface FolderModalProps {
  mode: FolderModalMode | null;
  onClose: () => void;
}

export const FolderModal: React.FC<FolderModalProps> = ({ mode, onClose }) => {
  const { folders, createFolder, renameFolder, moveFolder, protectExistingFolder } = useVault();

  const [name, setName] = useState(
    mode?.type === 'rename' ? mode.folder.name : ''
  );
  const [parentId, setParentId] = useState<string | null>(
    mode?.type === 'create'
      ? mode.parentId
      : mode?.type === 'move'
        ? mode.folder.parentId
        : null
  );
  const [enablePassword, setEnablePassword] = useState(mode?.type === 'protect');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!mode) return null;

  const strength = evaluateSecretStrength(password);

  // Evita selecionar a própria pasta ou seus descendentes ao mover
  const getDescendantIds = (rootId: string): Set<string> => {
    const set = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of folders) {
        if (f.parentId && set.has(f.parentId) && !set.has(f.id)) {
          set.add(f.id);
          added = true;
        }
      }
    }
    return set;
  };

  const invalidParents = mode.type === 'move' ? getDescendantIds(mode.folder.id) : new Set<string>();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode.type === 'create') {
        if (!name.trim()) throw new Error('Informe o nome da pasta.');
        if (enablePassword) {
          if (password.trim().length < 4) {
            throw new Error('A senha individual da pasta precisa ter pelo menos 4 caracteres.');
          }
          if (password !== confirmPassword) {
            throw new Error('A confirmação da senha da pasta não coincide.');
          }
        }
        await createFolder(name, parentId, enablePassword ? password : undefined);
      } else if (mode.type === 'rename') {
        if (!name.trim()) throw new Error('Informe um novo nome válido.');
        await renameFolder(mode.folder.id, name);
      } else if (mode.type === 'move') {
        await moveFolder(mode.folder.id, parentId);
      } else if (mode.type === 'protect') {
        if (password.trim().length < 4) {
          throw new Error('Defina uma senha individual de pelo menos 4 caracteres.');
        }
        if (password !== confirmPassword) {
          throw new Error('A confirmação da senha não coincide.');
        }
        await protectExistingFolder(mode.folder.id, password);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar pasta.');
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<FolderModalMode['type'], string> = {
    create: 'Nova Pasta',
    rename: 'Renomear Pasta',
    move: 'Mover Pasta',
    protect: 'Adicionar Senha Individual à Pasta',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.68)', backdropFilter: 'blur(6px)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="vault-glass-strong rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 safe-bottom max-h-[90dvh] overflow-y-auto animate-fade-in-up">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)' }}
            >
              {mode.type === 'protect' ? (
                <FolderLock className="w-4 h-4" style={{ color: 'var(--warn)' }} />
              ) : (
                <FolderPlus className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              )}
            </div>
            <h2 className="text-base font-semibold">{titles[mode.type]}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div
            className="mb-4 rounded-xl px-3.5 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {(mode.type === 'create' || mode.type === 'rename') && (
            <div>
              <label
                htmlFor="folder-name-input"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                Nome da pasta
              </label>
              <input
                id="folder-name-input"
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Documentos Pessoais, Fotos Privadas..."
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          )}

          {(mode.type === 'create' || mode.type === 'move') && (
            <div>
              <label
                htmlFor="folder-parent-select"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                Pasta pai
              </label>
              <select
                id="folder-parent-select"
                value={parentId ?? ''}
                onChange={(e) => setParentId(e.target.value || null)}
                className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="">Raiz do cofre</option>
                {folders
                  .filter((f) => !invalidParents.has(f.id))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.isProtected ? '🔒 ' : ''}
                      {f.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {mode.type === 'create' && (
            <label
              className="flex items-start gap-3 p-3.5 rounded-xl cursor-pointer select-none"
              style={{
                backgroundColor: enablePassword ? 'var(--warn-soft)' : 'var(--bg-subtle)',
                border: enablePassword
                  ? '1px solid var(--warn)'
                  : '1px solid var(--border-subtle)',
              }}
            >
              <input
                id="folder-enable-password-checkbox"
                type="checkbox"
                checked={enablePassword}
                onChange={(e) => setEnablePassword(e.target.checked)}
                className="mt-0.5 accent-amber-500"
              />
              <div>
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" style={{ color: 'var(--warn)' }} />
                  Cofre aninhado (senha individual para esta pasta)
                </div>
                <p className="text-[11px] mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Deriva uma chave AES-256-GCM exclusiva para os arquivos e metadados desta pasta.
                  Mesmo com o cofre aberto, ela permanece trancada até digitar sua senha própria.
                </p>
              </div>
            </label>
          )}

          {mode.type === 'protect' && (
            <div
              className="rounded-xl p-3.5 text-xs leading-relaxed"
              style={{ backgroundColor: 'var(--warn-soft)', border: '1px solid var(--warn)' }}
            >
              Todos os arquivos e miniaturas atuais de <strong>{mode.folder.name}</strong> serão
              re-criptografados com uma nova chave isolada derivada desta senha individual.
            </div>
          )}

          {(enablePassword || mode.type === 'protect') && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="folder-password-input"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Senha individual da pasta
                </label>
                <div className="relative">
                  <input
                    id="folder-password-input"
                    type={showPw ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Senha ou PIN exclusivo desta pasta"
                    className="w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Mostrar ou ocultar senha"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {password.length > 0 && (
                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-muted)' }}>{strength.hint}</span>
                    <span className="font-medium">{strength.label}</span>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="folder-password-confirm-input"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Confirmar senha da pasta
                </label>
                <input
                  id="folder-password-confirm-input"
                  type={showPw ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a senha individual"
                  className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              Cancelar
            </button>
            <button
              id="folder-modal-submit-btn"
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              {busy ? 'Processando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/**
 * Tela de bloqueio exibida dentro da área principal ao selecionar uma pasta com senha trancada.
 */
export const FolderLockGate: React.FC<{ folder: VaultFolder; itemCount: number }> = ({
  folder,
  itemCount,
}) => {
  const { unlockFolder } = useVault();
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password) {
      setError('Digite a senha individual desta pasta.');
      return;
    }
    setBusy(true);
    try {
      await unlockFolder(folder.id, password);
      setPassword('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Senha incorreta para esta pasta protegida.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="vault-glass-strong rounded-2xl max-w-sm w-full p-6 text-center animate-fade-in-up">
        <div
          className="w-14 h-14 rounded-2xl mx-auto mb-4 flex items-center justify-center"
          style={{ backgroundColor: 'var(--warn-soft)', border: '1px solid var(--warn)' }}
        >
          <FolderLock className="w-7 h-7" style={{ color: 'var(--warn)' }} />
        </div>
        <h2 className="text-base font-semibold">{folder.name}</h2>
        <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Cofre aninhado com chave isolada ({itemCount}{' '}
          {itemCount === 1 ? 'item cifrado' : 'itens cifrados'}). Metadados e miniaturas permanecem
          ocultos até o desbloqueio.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl px-3 py-2 text-xs text-left"
            style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleUnlock} className="mt-5 space-y-3 text-left">
          <div className="relative">
            <input
              id="nested-folder-unlock-input"
              type={showPw ? 'text' : 'password'}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Senha individual da pasta..."
              className="w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Mostrar ou ocultar senha"
            >
              {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <button
            id="nested-folder-unlock-btn"
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-contrast)',
            }}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {busy ? 'Derivando chave da pasta...' : 'Desbloquear Pasta'}
          </button>
        </form>

        <div
          className="mt-4 pt-3 text-[11px] flex items-center justify-center gap-1.5"
          style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <Shield className="w-3 h-3" />
          Chave independente da Master Password
        </div>
      </div>
    </div>
  );
};
