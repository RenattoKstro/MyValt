import React, { useState } from 'react';
import {
  Cloud,
  Cpu,
  EyeOff,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  StickyNote,
  Sun,
  Timer,
  Trash2,
} from 'lucide-react';
import { evaluateSecretStrength } from '../crypto/cryptoService';
import { useVault } from '../store/VaultContext';
import type {
  AutoLockMinutes,
  PasswordRotationProgress,
  ThemeMode,
  ThumbnailQuality,
} from '../types/vault';
import { formatBytes } from '../utils/format';

export const SettingsView: React.FC = () => {
  const {
    settings,
    updateSettings,
    backendType,
    storageLabel,
    account,
    quota,
    cacheUsedBytes,
    hasDecoyPin,
    clearMemoryCache,
    changeMasterPassword,
    configureDecoyPin,
    disableDecoyPin,
    connectGoogleDrive,
    connectLocalVault,
    disconnectStorage,
    switchDriveMode,
    lockVault,
  } = useVault();

  // Estado de alteração da Master Password
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [rotating, setRotating] = useState(false);
  const [rotationProgress, setRotationProgress] = useState<PasswordRotationProgress | null>(null);
  const [pwFeedback, setPwFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Estado do PIN Falso (Chamariz -> App de Notas)
  const [decoyPinInput, setDecoyPinInput] = useState('');
  const [decoyPinConfirm, setDecoyPinConfirm] = useState('');
  const [decoyBusy, setDecoyBusy] = useState(false);
  const [decoyFeedback, setDecoyFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Client ID edit
  const [clientIdDraft, setClientIdDraft] = useState(settings.googleClientId);
  const [driveFeedback, setDriveFeedback] = useState<string | null>(null);

  const newStrength = evaluateSecretStrength(newPw);

  const handleSaveDecoyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setDecoyFeedback(null);

    if (decoyPinInput.trim().length < 4) {
      setDecoyFeedback({
        kind: 'err',
        text: 'Informe um PIN ou senha falsa de pelo menos 4 caracteres/dígitos.',
      });
      return;
    }
    if (decoyPinInput !== decoyPinConfirm) {
      setDecoyFeedback({ kind: 'err', text: 'A confirmação do PIN Falso não coincide.' });
      return;
    }

    setDecoyBusy(true);
    try {
      await configureDecoyPin(decoyPinInput);
      setDecoyPinInput('');
      setDecoyPinConfirm('');
      setDecoyFeedback({
        kind: 'ok',
        text: 'PIN Falso ativado! Ao digitá-lo na tela de desbloqueio, o app abrirá o modo Notas sem expor nenhum arquivo real.',
      });
    } catch (err) {
      setDecoyFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao configurar PIN Falso.',
      });
    } finally {
      setDecoyBusy(false);
    }
  };

  const handleDisableDecoyPin = async () => {
    const ok = window.confirm(
      'Desativar o PIN Falso e remover as notas do modo chamariz? Seu cofre real não será afetado.'
    );
    if (!ok) return;
    setDecoyFeedback(null);
    setDecoyBusy(true);
    try {
      await disableDecoyPin();
      setDecoyFeedback({ kind: 'ok', text: 'PIN Falso desativado.' });
    } catch (err) {
      setDecoyFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao desativar PIN Falso.',
      });
    } finally {
      setDecoyBusy(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);

    if (!currentPw) {
      setPwFeedback({ kind: 'err', text: 'Informe sua Master Password atual.' });
      return;
    }
    if (newPw.trim().length < 6) {
      setPwFeedback({ kind: 'err', text: 'A nova Master Password deve ter pelo menos 6 caracteres.' });
      return;
    }
    if (newPw !== confirmPw) {
      setPwFeedback({ kind: 'err', text: 'A confirmação da nova Master Password não coincide.' });
      return;
    }

    setRotating(true);
    try {
      await changeMasterPassword(currentPw, newPw, (p) => setRotationProgress(p));
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setPwFeedback({
        kind: 'ok',
        text: 'Master Password alterada com sucesso! Todos os blobs foram re-criptografados com nova MVK e um novo Recovery Kit foi gerado.',
      });
    } catch (err) {
      setPwFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao alterar Master Password.',
      });
    } finally {
      setRotating(false);
    }
  };

  const handleSwitchAccount = async () => {
    setDriveFeedback(null);
    updateSettings({ googleClientId: clientIdDraft.trim() });
    try {
      await connectGoogleDrive('select_account');
    } catch (err) {
      setDriveFeedback(err instanceof Error ? err.message : 'Erro ao trocar conta Google.');
    }
  };

  const cacheLimitBytes = settings.memoryCacheLimitMB * 1024 * 1024;
  const cachePct = Math.min(100, Math.round((cacheUsedBytes / Math.max(1, cacheLimitBytes)) * 100));

  return (
    <div className="flex-1 overflow-y-auto safe-top px-4 sm:px-8 py-5 sm:py-6 pb-32 md:pb-12">
      <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight">Configurações</h1>
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              Criptografia, auto-bloqueio, cache em memória, aparência e conexão com o Google Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={() => lockVault('bloqueio rápido')}
            className="md:hidden p-2.5 rounded-xl cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            aria-label="Bloquear cofre agora"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Alterar Master Password (Rotação com Rollback Seguro) */}
        <section className="vault-card rounded-2xl p-5 sm:p-6">
          <div className="flex items-center gap-3 mb-4">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)' }}
            >
              <KeyRound className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">Alterar Master Password</h2>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Re-criptografia em lote com nova chave MVK, novos IVs e rollback automático em caso
                de falha.
              </p>
            </div>
          </div>

          {pwFeedback && (
            <div
              className="mb-4 rounded-xl px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor: pwFeedback.kind === 'ok' ? 'var(--safe-soft)' : 'var(--danger-soft)',
                border: `1px solid ${pwFeedback.kind === 'ok' ? 'var(--safe)' : 'var(--danger)'}`,
              }}
            >
              {pwFeedback.text}
            </div>
          )}

          <form onSubmit={handlePasswordChange} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Master Password atual
                </label>
                <input
                  id="settings-current-pw"
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Nova Master Password
                </label>
                <input
                  id="settings-new-pw"
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                {newPw.length > 0 && (
                  <div className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    Força: <strong>{newStrength.label}</strong>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Confirmar nova senha
                </label>
                <input
                  id="settings-confirm-pw"
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>

            {rotationProgress && (
              <div
                className="rounded-xl p-3 text-xs"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="flex justify-between mb-1.5">
                  <span className="truncate">{rotationProgress.currentLabel}</span>
                  <span className="font-mono-tech">
                    {rotationProgress.current}/{rotationProgress.total}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--border-subtle)' }}
                >
                  <div
                    className="h-full transition-all duration-200"
                    style={{
                      width: `${Math.round(
                        (rotationProgress.current / Math.max(1, rotationProgress.total)) * 100
                      )}%`,
                      backgroundColor:
                        rotationProgress.phase === 'rolling-back'
                          ? 'var(--danger)'
                          : 'var(--accent)',
                    }}
                  />
                </div>
              </div>
            )}

            <button
              id="settings-rotate-password-btn"
              type="submit"
              disabled={rotating}
              className="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              {rotating
                ? 'Re-criptografando cofre com segurança...'
                : 'Alterar Master Password e Re-criptografar'}
            </button>
          </form>
        </section>

        {/* 1.5. PIN Falso (Cofre Chamariz -> App de Notas) */}
        <section className="vault-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--warn-soft)' }}
              >
                <StickyNote className="w-4 h-4" style={{ color: 'var(--warn)' }} />
              </div>
              <div>
                <h2 className="text-sm font-semibold">PIN Falso (App de Notas Chamariz)</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Ao digitar este PIN na tela de desbloqueio, abre um app de Notas funcional sem
                  carregar nenhuma chave ou arquivo do cofre real.
                </p>
              </div>
            </div>
            <span
              className="text-[11px] font-medium px-2.5 py-1 rounded-lg shrink-0"
              style={{
                backgroundColor: hasDecoyPin ? 'var(--safe-soft)' : 'var(--bg-subtle)',
                color: hasDecoyPin ? 'var(--safe)' : 'var(--text-muted)',
              }}
            >
              {hasDecoyPin ? 'Ativado' : 'Desativado'}
            </span>
          </div>

          {decoyFeedback && (
            <div
              className="mb-4 rounded-xl px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor:
                  decoyFeedback.kind === 'ok' ? 'var(--safe-soft)' : 'var(--danger-soft)',
                border: `1px solid ${
                  decoyFeedback.kind === 'ok' ? 'var(--safe)' : 'var(--danger)'
                }`,
              }}
            >
              {decoyFeedback.text}
            </div>
          )}

          <form onSubmit={handleSaveDecoyPin} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="settings-decoy-pin"
                  className="block text-[11px] font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {hasDecoyPin ? 'Novo PIN Falso' : 'Definir PIN ou Senha Falsa'}
                </label>
                <input
                  id="settings-decoy-pin"
                  type="password"
                  value={decoyPinInput}
                  onChange={(e) => setDecoyPinInput(e.target.value)}
                  placeholder="Ex.: 0000 ou senha alternativa (4+ caracteres)"
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="settings-decoy-pin-confirm"
                  className="block text-[11px] font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Confirmar PIN Falso
                </label>
                <input
                  id="settings-decoy-pin-confirm"
                  type="password"
                  value={decoyPinConfirm}
                  onChange={(e) => setDecoyPinConfirm(e.target.value)}
                  placeholder="Repita o PIN Falso"
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="settings-save-decoy-pin-btn"
                type="submit"
                disabled={decoyBusy}
                className="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                {decoyBusy
                  ? 'Salvando...'
                  : hasDecoyPin
                    ? 'Atualizar PIN Falso'
                    : 'Ativar PIN Falso'}
              </button>

              {hasDecoyPin && (
                <button
                  id="settings-disable-decoy-pin-btn"
                  type="button"
                  disabled={decoyBusy}
                  onClick={() => void handleDisableDecoyPin()}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  Desativar PIN Falso
                </button>
              )}
            </div>
          </form>
        </section>

        {/* 2. Auto-Lock & Privacidade + Aparência */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Auto-Lock */}
          <div className="vault-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Timer className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <h2 className="text-sm font-semibold">Auto-Lock por Inatividade</h2>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { val: 1, label: '1 minuto' },
                  { val: 5, label: '5 minutos' },
                  { val: 15, label: '15 minutos' },
                  { val: 0, label: 'Ao trocar de aba' },
                ] as Array<{ val: AutoLockMinutes; label: string }>
              ).map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => updateSettings({ autoLockMinutes: opt.val })}
                  className="py-2 px-3 rounded-xl text-xs font-medium cursor-pointer transition-colors"
                  style={{
                    backgroundColor:
                      settings.autoLockMinutes === opt.val
                        ? 'var(--accent-soft)'
                        : 'var(--bg-subtle)',
                    border:
                      settings.autoLockMinutes === opt.val
                        ? '1px solid var(--accent)'
                        : '1px solid var(--border-subtle)',
                    color:
                      settings.autoLockMinutes === opt.val
                        ? 'var(--accent)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>
                Bloquear imediatamente ao trocar de aba
              </span>
              <input
                type="checkbox"
                checked={settings.lockOnTabHide || settings.autoLockMinutes === 0}
                onChange={(e) => updateSettings({ lockOnTabHide: e.target.checked })}
                className="accent-sky-400"
              />
            </label>

            <div
              className="rounded-xl p-3 text-[11px] flex items-start gap-2"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              <ShieldOff className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Compartilhamento externo permanece <strong>desativado por padrão</strong>. Atalho
                rápido de bloqueio: <code className="font-mono-tech">Ctrl+Shift+L</code>.
              </span>
            </div>
          </div>

          {/* Aparência e Modo Discreto */}
          <div className="vault-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Moon className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <h2 className="text-sm font-semibold">Tema & Modo Discreto</h2>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'light', label: 'Claro', icon: Sun },
                  { id: 'dark', label: 'Escuro', icon: Moon },
                  { id: 'oled', label: 'OLED', icon: Sparkles },
                ] as Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  id={`theme-btn-${id}`}
                  type="button"
                  onClick={() => updateSettings({ theme: id })}
                  className="py-2.5 px-3 rounded-xl text-xs font-medium flex flex-col items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor:
                      settings.theme === id ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    border:
                      settings.theme === id
                        ? '1px solid var(--accent)'
                        : '1px solid var(--border-subtle)',
                    color: settings.theme === id ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <label
              className="flex items-start justify-between gap-3 p-3.5 rounded-xl cursor-pointer"
              style={{
                backgroundColor: settings.discreteMode ? 'var(--warn-soft)' : 'var(--bg-subtle)',
                border: settings.discreteMode
                  ? '1px solid var(--warn)'
                  : '1px solid var(--border-subtle)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <EyeOff
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: settings.discreteMode ? 'var(--warn)' : 'var(--text-muted)' }}
                />
                <div>
                  <div className="text-xs font-semibold">Modo Discreto (Privacy Blur)</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Oculta capas e nomes de arquivos até passar o mouse (
                    <code className="font-mono-tech">Ctrl+Shift+D</code>).
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.discreteMode}
                onChange={(e) => updateSettings({ discreteMode: e.target.checked })}
                className="mt-1 accent-amber-500"
              />
            </label>
          </div>
        </section>

        {/* 3. Thumbnails Criptografados & Cache em Memória */}
        <section className="vault-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Cpu className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <div>
                <h2 className="text-sm font-semibold">Thumbnails Criptografados & Cache em RAM</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Miniaturas são geradas localmente e cifradas antes do upload; o cache nunca toca o
                  disco.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enableThumbnails}
                onChange={(e) => updateSettings({ enableThumbnails: e.target.checked })}
                className="accent-sky-400"
              />
              <span>Ativar miniaturas</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Qualidade das miniaturas
              </label>
              <select
                value={settings.thumbnailQuality}
                disabled={!settings.enableThumbnails}
                onChange={(e) =>
                  updateSettings({ thumbnailQuality: e.target.value as ThumbnailQuality })
                }
                className="w-full rounded-xl px-3 py-2 outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="low">Econômica (52% WebP)</option>
                <option value="medium">Balanceada (72% WebP)</option>
                <option value="high">Alta definição (88% WebP)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Resolução máxima da miniatura
              </label>
              <select
                value={settings.thumbnailMaxDimension}
                disabled={!settings.enableThumbnails}
                onChange={(e) =>
                  updateSettings({ thumbnailMaxDimension: Number(e.target.value) as 320 | 480 })
                }
                className="w-full rounded-xl px-3 py-2 outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value={320}>320 px (rápido)</option>
                <option value={480}>480 px (mais nítido)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Limite de cache em memória RAM
              </label>
              <select
                value={settings.memoryCacheLimitMB}
                onChange={(e) =>
                  updateSettings({
                    memoryCacheLimitMB: Number(e.target.value) as 32 | 64 | 128 | 256,
                  })
                }
                className="w-full rounded-xl px-3 py-2 outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value={32}>32 MB</option>
                <option value={64}>64 MB (padrão)</option>
                <option value={128}>128 MB</option>
                <option value={256}>256 MB</option>
              </select>
            </div>
          </div>

          <div
            className="rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex-1">
              <div className="flex justify-between mb-1">
                <span style={{ color: 'var(--text-secondary)' }}>Uso atual do cache em RAM</span>
                <span className="font-mono-tech">
                  {formatBytes(cacheUsedBytes)} / {settings.memoryCacheLimitMB} MB
                </span>
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              >
                <div
                  className="h-full transition-all"
                  style={{ width: `${cachePct}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={clearMemoryCache}
              className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpar cache agora
            </button>
          </div>
        </section>

        {/* 4. Gerenciamento da Conexão Google Drive / Armazenamento */}
        <section className="vault-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {backendType === 'google-drive' ? (
                <Cloud className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              ) : (
                <HardDrive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              )}
              <div>
                <h2 className="text-sm font-semibold">Conexão Google Drive & Armazenamento</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Conectado em: <strong>{storageLabel}</strong> ({account?.email ?? 'Local'})
                </p>
              </div>
            </div>
            <span
              className="text-[11px] font-medium px-2.5 py-1 rounded-lg flex items-center gap-1"
              style={{ backgroundColor: 'var(--safe-soft)', color: 'var(--safe)' }}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Ativo
            </span>
          </div>

          {driveFeedback && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs"
              style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
            >
              {driveFeedback}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>Espaço do MyVault</div>
              <div className="font-semibold font-mono-tech text-sm mt-1">
                {formatBytes(quota?.vaultUsedBytes ?? 0)}
              </div>
            </div>
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>Cota total do backend</div>
              <div className="font-semibold font-mono-tech text-sm mt-1">
                {quota?.totalBytes
                  ? `${formatBytes(quota.usedBytes)} / ${formatBytes(quota.totalBytes)}`
                  : 'Disponível conforme cota da conta'}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <label className="block text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Google Cloud OAuth Client ID
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={clientIdDraft}
                onChange={(e) => setClientIdDraft(e.target.value)}
                placeholder="xxxxxxxxxxxx.apps.googleusercontent.com"
                className="flex-1 rounded-xl px-3 py-2 text-xs font-mono-tech outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => updateSettings({ googleClientId: clientIdDraft.trim() })}
                className="px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                Salvar Client ID
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer text-xs">
            <span style={{ color: 'var(--text-secondary)' }}>
              Reconectar automaticamente ao armazenamento ao abrir o app (pula tela inicial direto
              para a Master Password)
            </span>
            <input
              type="checkbox"
              checked={settings.rememberConnection}
              onChange={(e) => updateSettings({ rememberConnection: e.target.checked })}
              className="accent-sky-400"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleSwitchAccount()}
              className="px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {backendType === 'google-drive' ? 'Trocar conta Google' : 'Conectar Google Drive'}
            </button>

            {backendType === 'google-drive' ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void switchDriveMode(
                      settings.driveStorageMode === 'appdata' ? 'folder' : 'appdata'
                    )
                  }
                  className="px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  Alternar para{' '}
                  {settings.driveStorageMode === 'appdata' ? 'Pasta MyVault_Vault' : 'appDataFolder'}
                </button>
                <button
                  type="button"
                  onClick={() => void connectLocalVault()}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  Usar Cofre Local
                </button>
              </>
            ) : null}

            <button
              id="settings-revoke-session-btn"
              type="button"
              onClick={() => void disconnectStorage()}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ml-auto"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <LogOut className="w-3.5 h-3.5" />
              Revogar sessão e sair
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
