import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { evaluateSecretStrength } from '../crypto/cryptoService';
import { useVault } from '../store/VaultContext';

type UnlockTab = 'password' | 'recovery';

export const UnlockScreen: React.FC = () => {
  const {
    account,
    backendType,
    storageLabel,
    settings,
    hasExistingVault,
    vaultHeader,
    createVault,
    unlockVault,
    recoverVault,
    importLocalBackup,
    disconnectStorage,
    switchDriveMode,
  } = useVault();

  const [tab, setTab] = useState<UnlockTab>('password');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const strength = evaluateSecretStrength(password);

  const handleCreateOrUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (!password.trim()) {
      setError('Informe sua Master Password ou PIN.');
      return;
    }

    if (!hasExistingVault) {
      if (password.trim().length < 6) {
        setError('Use uma senha de pelo menos 6 caracteres (ou PIN de 6+ dígitos).');
        return;
      }
      if (password !== confirmPassword) {
        setError('A confirmação da Master Password não coincide.');
        return;
      }
    }

    setBusy(true);
    try {
      if (hasExistingVault) {
        await unlockVault(password);
      } else {
        await createVault(password);
      }
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível abrir o cofre. Verifique a senha informada.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (!recoveryKey.trim()) {
      setError('Informe a Chave de Recuperação (Recovery Kit).');
      return;
    }
    if (password.trim().length < 6) {
      setError('Defina uma nova Master Password de pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('A confirmação da nova Master Password não coincide.');
      return;
    }

    setBusy(true);
    try {
      await recoverVault(recoveryKey, password);
      setRecoveryKey('');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Chave de recuperação inválida ou cofre corrompido.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBackupImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await importLocalBackup(file);
      setInfo(
        `Backup restaurado com integridade SHA-256 verificada (${res.restoredBlobs} blobs). Digite a Master Password do backup para desbloquear.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar backup .myvault.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const strengthBarColor =
    strength.score <= 1
      ? 'var(--danger)'
      : strength.score === 2
        ? 'var(--warn)'
        : 'var(--safe)';

  return (
    <div className="min-h-[100dvh] w-full vault-ambient safe-top safe-bottom flex flex-col items-center justify-center px-4 py-8 sm:py-10">
      <div className="w-full max-w-md animate-fade-in-up">
        <button
          type="button"
          onClick={() => void disconnectStorage()}
          className="mb-4 text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Trocar conta ou armazenamento
        </button>

        <div className="vault-glass-strong rounded-2xl p-6 sm:p-7">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 mb-6">
            <div className="flex items-center gap-3">
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <Lock className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-tight">
                  {hasExistingVault ? 'Desbloquear MyVault' : 'Criar Cofre Zero-Knowledge'}
                </h1>
                <p className="text-xs mt-0.5 truncate max-w-[230px]" style={{ color: 'var(--text-muted)' }}>
                  {account?.email ?? storageLabel}
                </p>
              </div>
            </div>
            <span
              className="text-[10px] font-mono-tech px-2 py-1 rounded-md shrink-0"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              AES-256
            </span>
          </div>

          {/* Storage context */}
          <div
            className="mb-5 rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="truncate">{storageLabel}</span>
            {vaultHeader && (
              <span
                className="font-mono-tech text-[11px] shrink-0"
                style={{ color: 'var(--text-muted)' }}
                title={`Vault ID: ${vaultHeader.vaultId}`}
              >
                #{vaultHeader.vaultId.slice(0, 8)} • v{vaultHeader.manifestVersion}
              </span>
            )}
          </div>

          {!hasExistingVault && backendType === 'google-drive' && (
            <div
              className="mb-5 rounded-xl p-3.5 text-xs space-y-2"
              style={{
                backgroundColor: 'var(--warn-soft)',
                border: '1px solid var(--warn)',
              }}
            >
              <p className="leading-relaxed">
                Nenhum cofre encontrado em <strong>{storageLabel}</strong>. Se você já criou seu
                cofre em outro dispositivo usando{' '}
                <strong>
                  {settings.driveStorageMode === 'appdata' ? 'Pasta MyVault_Vault' : 'appDataFolder'}
                </strong>
                , verifique o outro espaço antes de criar um cofre novo:
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setBusy(true);
                  const nextMode = settings.driveStorageMode === 'appdata' ? 'folder' : 'appdata';
                  void switchDriveMode(nextMode)
                    .catch((err) =>
                      setError(err instanceof Error ? err.message : 'Erro ao trocar espaço do Drive.')
                    )
                    .finally(() => setBusy(false));
                }}
                className="px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <RefreshCw className="w-3 h-3" />
                Verificar em{' '}
                {settings.driveStorageMode === 'appdata' ? 'MyVault_Vault' : 'appDataFolder'}
              </button>
            </div>
          )}

          {/* Tabs when vault exists */}
          {hasExistingVault && (
            <div
              className="grid grid-cols-2 p-1 rounded-xl mb-5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setTab('password');
                  setError(null);
                }}
                className="py-1.5 rounded-lg cursor-pointer transition-colors"
                style={{
                  backgroundColor: tab === 'password' ? 'var(--bg-surface)' : 'transparent',
                  color: tab === 'password' ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                Master Password / PIN
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('recovery');
                  setError(null);
                }}
                className="py-1.5 rounded-lg cursor-pointer transition-colors"
                style={{
                  backgroundColor: tab === 'recovery' ? 'var(--bg-surface)' : 'transparent',
                  color: tab === 'recovery' ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                Usar Recovery Kit
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--danger-soft)',
                border: '1px solid var(--danger)',
              }}
            >
              {error}
            </div>
          )}

          {info && (
            <div
              className="mb-4 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--safe-soft)',
                border: '1px solid var(--safe)',
              }}
            >
              {info}
            </div>
          )}

          {tab === 'password' || !hasExistingVault ? (
            <form onSubmit={handleCreateOrUnlock} className="space-y-4">
              <div>
                <label
                  htmlFor="master-password-input"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {hasExistingVault ? 'Master Password ou PIN' : 'Defina sua Master Password ou PIN'}
                </label>
                <div className="relative">
                  <input
                    id="master-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoFocus
                    autoComplete={hasExistingVault ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      hasExistingVault
                        ? 'Digite sua senha mestre...'
                        : 'Frase-senha forte ou PIN (6+ dígitos)'
                    }
                    className="w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Mostrar ou ocultar senha"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {!hasExistingVault && password.length > 0 && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span style={{ color: 'var(--text-muted)' }}>{strength.hint}</span>
                      <span className="font-medium" style={{ color: strengthBarColor }}>
                        {strength.label}
                      </span>
                    </div>
                    <div
                      className="h-1.5 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${(strength.score / 4) * 100}%`,
                          backgroundColor: strengthBarColor,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {!hasExistingVault && (
                <div>
                  <label
                    htmlFor="confirm-master-password-input"
                    className="block text-xs font-medium mb-1.5"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Confirme sua Master Password
                  </label>
                  <input
                    id="confirm-master-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repita exatamente a senha mestre"
                    className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              )}

              <button
                id="vault-unlock-submit-btn"
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                <ShieldCheck className="w-4 h-4" />
                {busy
                  ? 'Derivando chave PBKDF2...'
                  : hasExistingVault
                    ? 'Desbloquear Cofre'
                    : 'Criar Cofre e Gerar Recovery Kit'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRecoverySubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="recovery-key-input"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Chave de Recuperação (Recovery Kit)
                </label>
                <textarea
                  id="recovery-key-input"
                  rows={2}
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
                  className="w-full rounded-xl px-3.5 py-2.5 text-xs font-mono-tech uppercase outline-none resize-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="recovery-new-password"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Nova Master Password
                </label>
                <input
                  id="recovery-new-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nova senha mestre (6+ caracteres)"
                  className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="recovery-confirm-password"
                  className="block text-xs font-medium mb-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Confirmar nova Master Password
                </label>
                <input
                  id="recovery-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha mestre"
                  className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                <RotateCcw className="w-4 h-4" />
                {busy ? 'Validando Recovery Key...' : 'Recuperar Cofre e Redefinir Senha'}
              </button>
            </form>
          )}

          {/* Restore .myvault backup option */}
          <div
            className="mt-6 pt-5 flex items-center justify-between gap-3"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Possui um backup <span className="font-mono-tech">.myvault</span>?
            </div>
            <input
              ref={backupInputRef}
              type="file"
              accept=".myvault,application/octet-stream"
              onChange={handleBackupImport}
              className="hidden"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => backupInputRef.current?.click()}
              className="text-xs font-medium px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Upload className="w-3.5 h-3.5" />
              Importar .myvault
            </button>
          </div>
        </div>

        <p
          className="mt-4 text-center text-[11px] flex items-center justify-center gap-1.5"
          style={{ color: 'var(--text-muted)' }}
        >
          <KeyRound className="w-3.5 h-3.5" />
          Sua senha nunca é enviada nem armazenada em disco ou na nuvem.
        </p>
      </div>
    </div>
  );
};
