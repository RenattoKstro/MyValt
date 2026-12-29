import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Pencil,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import type { DriveStorageMode, ThemeMode } from '../types/vault';

export const AuthScreen: React.FC = () => {
  const { settings, updateSettings, isRestoringSession, connectGoogleDrive, connectLocalVault } =
    useVault();
  const hasSavedClientId = Boolean(settings.googleClientId.trim());
  const [clientIdInput, setClientIdInput] = useState(settings.googleClientId);
  const [editingClientId, setEditingClientId] = useState(!hasSavedClientId);
  const [showGuide, setShowGuide] = useState(false);
  const [busyMode, setBusyMode] = useState<'drive' | 'local' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDriveConnect = async (forceAccountPicker = false) => {
    setError(null);
    const trimmed = clientIdInput.trim();
    if (!trimmed) {
      setError('Informe o seu Google OAuth Client ID antes de conectar ao Google Drive.');
      setEditingClientId(true);
      setShowGuide(true);
      return;
    }
    updateSettings({ googleClientId: trimmed });
    setEditingClientId(false);
    setBusyMode('drive');
    try {
      // Se já conectou antes e não pediu para trocar conta, reutiliza a sessão com login_hint
      const prompt = forceAccountPicker || !settings.lastGoogleEmail ? 'select_account' : '';
      await connectGoogleDrive(prompt, trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação Google.');
    } finally {
      setBusyMode(null);
    }
  };

  const handleLocalConnect = async () => {
    setError(null);
    setBusyMode('local');
    try {
      await connectLocalVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao abrir cofre local.');
    } finally {
      setBusyMode(null);
    }
  };

  const cycleTheme = () => {
    const order: ThemeMode[] = ['dark', 'oled', 'light'];
    const next = order[(order.indexOf(settings.theme) + 1) % order.length];
    updateSettings({ theme: next });
  };

  const setDriveMode = (mode: DriveStorageMode) => {
    updateSettings({ driveStorageMode: mode });
  };

  if (isRestoringSession) {
    return (
      <div className="min-h-full w-full vault-ambient flex items-center justify-center p-6">
        <div className="vault-glass-strong rounded-2xl px-7 py-6 flex flex-col items-center gap-3 text-center max-w-xs w-full">
          <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--accent)' }} />
          <div className="text-sm font-semibold">Reconectando ao MyVault...</div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Restaurando sua sessão de armazenamento com segurança.
          </p>
        </div>
      </div>
    );
  }

  const maskedClientId =
    clientIdInput.trim().length > 18
      ? `${clientIdInput.trim().slice(0, 12)}•••${clientIdInput.trim().slice(-14)}`
      : clientIdInput.trim();

  return (
    <div className="min-h-[100dvh] w-full vault-ambient safe-top safe-bottom flex flex-col justify-between px-4 py-6 sm:py-8 sm:px-6">
      {/* Top minimal bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center"
            style={{
              backgroundColor: 'var(--accent-soft)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <ShieldCheck className="w-5 h-5" style={{ color: 'var(--accent)' }} />
          </div>
          <div>
            <span className="font-semibold tracking-tight text-base block leading-tight">
              MyVault
            </span>
            <span
              className="text-[11px] font-mono-tech uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Zero-Knowledge Vault
            </span>
          </div>
        </div>

        <button
          id="auth-theme-toggle"
          type="button"
          onClick={cycleTheme}
          className="px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          title="Alternar tema (Escuro / OLED / Claro)"
        >
          {settings.theme === 'light' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : settings.theme === 'oled' ? (
            <Sparkles className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
          <span className="capitalize">{settings.theme}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="max-w-3xl w-full mx-auto my-10 animate-fade-in-up">
        <div className="text-center mb-8">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3">
            Seu cofre pessoal criptografado
          </h1>
          <p
            className="text-sm sm:text-base max-w-xl mx-auto leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            Todos os arquivos, miniaturas e metadados são cifrados no seu navegador com{' '}
            <span
              className="font-mono-tech text-xs px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              AES-256-GCM
            </span>{' '}
            e{' '}
            <span
              className="font-mono-tech text-xs px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              PBKDF2-SHA256
            </span>{' '}
            antes de tocar o armazenamento.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl px-4 py-3 text-sm"
            style={{
              backgroundColor: 'var(--danger-soft)',
              border: '1px solid var(--danger)',
              color: 'var(--text-primary)',
            }}
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          {/* Google Drive OAuth Card */}
          <section className="md:col-span-3 vault-glass-strong rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: 'var(--accent-soft)' }}
                  >
                    <Cloud className="w-5 h-5" style={{ color: 'var(--accent)' }} />
                  </div>
                  <div>
                    <h2 className="font-semibold text-base">Google Drive</h2>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Backend pessoal na sua nuvem via OAuth 2.0
                    </p>
                  </div>
                </div>
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-md"
                  style={{ backgroundColor: 'var(--safe-soft)', color: 'var(--safe)' }}
                >
                  Recomendado
                </span>
              </div>

              <div className="space-y-3.5 mt-4">
                {/* Client ID: oculto por padrão quando já salvo ou definido no .env */}
                {!editingClientId && clientIdInput.trim() ? (
                  <div
                    className="rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2
                        className="w-4 h-4 shrink-0"
                        style={{ color: 'var(--safe)' }}
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-xs">Client ID salvo</div>
                        <div
                          className="font-mono-tech text-[10px] truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {maskedClientId}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingClientId(true)}
                      className="text-[11px] px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Pencil className="w-3 h-3" />
                      Alterar
                    </button>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="google-client-id-input"
                        className="block text-xs font-medium"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Google Cloud OAuth Client ID (configurado apenas 1 vez)
                      </label>
                      {hasSavedClientId && (
                        <button
                          type="button"
                          onClick={() => {
                            setClientIdInput(settings.googleClientId);
                            setEditingClientId(false);
                          }}
                          className="text-[11px] cursor-pointer hover:underline"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                    <input
                      id="google-client-id-input"
                      type="text"
                      value={clientIdInput}
                      onChange={(e) => setClientIdInput(e.target.value)}
                      placeholder="xxxxxxxxxxxx-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
                      className="w-full rounded-xl px-3.5 py-2.5 text-xs font-mono-tech outline-none transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </div>
                )}

                <div>
                  <span
                    className="block text-xs font-medium mb-1.5"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Espaço de armazenamento no Drive
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDriveMode('appdata')}
                      className="text-left rounded-xl p-2.5 cursor-pointer transition-all"
                      style={{
                        backgroundColor:
                          settings.driveStorageMode === 'appdata'
                            ? 'var(--accent-soft)'
                            : 'var(--bg-subtle)',
                        border:
                          settings.driveStorageMode === 'appdata'
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="text-xs font-semibold">appDataFolder</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Pasta oculta exclusiva do app
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDriveMode('folder')}
                      className="text-left rounded-xl p-2.5 cursor-pointer transition-all"
                      style={{
                        backgroundColor:
                          settings.driveStorageMode === 'folder'
                            ? 'var(--accent-soft)'
                            : 'var(--bg-subtle)',
                        border:
                          settings.driveStorageMode === 'folder'
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="text-xs font-semibold">MyVault_Vault</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Pasta visível com blobs cifrados
                      </div>
                    </button>
                  </div>
                </div>

                {editingClientId && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowGuide((v) => !v)}
                      className="text-xs flex items-center gap-1 cursor-pointer hover:underline"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {showGuide ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                      Como obter o Client ID no Google Cloud (2 min)
                    </button>

                    {showGuide && (
                      <ol
                        className="text-xs space-y-1.5 rounded-xl p-3.5 list-decimal list-inside leading-relaxed"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <li>
                          Abra o Google Cloud Console → <strong>APIs e Serviços</strong> → ative a{' '}
                          <strong>Google Drive API</strong>.
                        </li>
                        <li>
                          Em <strong>Tela de permissão OAuth</strong>, selecione{' '}
                          <strong>Externo</strong> (modo Teste) e adicione seu e-mail como usuário
                          de teste.
                        </li>
                        <li>
                          Em <strong>Credenciais → Criar credenciais → ID do cliente OAuth</strong>{' '}
                          (Aplicativo da Web), adicione{' '}
                          <code className="font-mono-tech">{window.location.origin}</code> em{' '}
                          <em>Origens JavaScript autorizadas</em>.
                        </li>
                        <li>
                          Cole o Client ID acima (fica salvo automaticamente no navegador ou no{' '}
                          <code className="font-mono-tech">.env</code>).
                        </li>
                      </ol>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="mt-5 space-y-2">
              <button
                id="connect-google-drive-btn"
                type="button"
                disabled={busyMode !== null}
                onClick={() => void handleDriveConnect(false)}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                <Cloud className="w-4 h-4" />
                {busyMode === 'drive'
                  ? 'Conectando ao Google Drive...'
                  : settings.lastGoogleEmail
                    ? `Continuar com ${settings.lastGoogleEmail}`
                    : 'Entrar com Google Drive'}
              </button>

              {settings.lastGoogleEmail && (
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={() => void handleDriveConnect(true)}
                  className="w-full text-center text-[11px] py-1 cursor-pointer hover:underline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Usar outra conta Google
                </button>
              )}
            </div>
          </section>

          {/* Local Offline / Instant Self-Hosted Card */}
          <section className="md:col-span-2 vault-glass rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-4">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <HardDrive className="w-5 h-5" style={{ color: 'var(--text-primary)' }} />
                </div>
                <div>
                  <h2 className="font-semibold text-base">Cofre Local</h2>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Offline no navegador (IndexedDB)
                  </p>
                </div>
              </div>

              <p
                className="text-xs leading-relaxed mb-4"
                style={{ color: 'var(--text-secondary)' }}
              >
                Use imediatamente sem configurar OAuth ou em redes corporativas sem acesso ao Google
                Drive. Aplica a mesma criptografia AES-256-GCM e suporta exportação{' '}
                <span className="font-mono-tech">.myvault</span>.
              </p>

              <ul className="space-y-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--safe)' }} />
                  Chaves apenas em memória RAM
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--safe)' }} />
                  Pastas com senha isoladas
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--safe)' }} />
                  Backup verificável SHA-256
                </li>
              </ul>
            </div>

            <button
              id="connect-local-vault-btn"
              type="button"
              disabled={busyMode !== null}
              onClick={handleLocalConnect}
              className="mt-5 w-full py-2.5 px-4 rounded-xl text-sm font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Lock className="w-4 h-4" />
              {busyMode === 'local' ? 'Inicializando...' : 'Abrir Cofre Local'}
            </button>
          </section>
        </div>
      </main>

      {/* Footer trust badges */}
      <footer
        className="max-w-3xl w-full mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs"
        style={{ color: 'var(--text-muted)' }}
      >
        <span className="flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5" />
          Zero servidores intermediários
        </span>
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" />
          Nomes de arquivos opacos no Drive
        </span>
        <span className="flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" />
          Auto-lock por inatividade
        </span>
      </footer>
    </div>
  );
};
