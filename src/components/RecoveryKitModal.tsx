import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, Download, Printer, ShieldCheck } from 'lucide-react';
import { useVault } from '../store/VaultContext';

export const RecoveryKitModal: React.FC = () => {
  const { pendingRecoveryKey, clearPendingRecoveryKey, vaultHeader, account } = useVault();
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  if (!pendingRecoveryKey) return null;

  const buildKitText = () =>
    [
      '============================================================',
      '               MYVAULT — RECOVERY KIT OFICIAL',
      '============================================================',
      `Data de emissão : ${new Date().toISOString()}`,
      `Vault ID        : ${vaultHeader?.vaultId ?? '—'}`,
      `Conta associada : ${account?.email ?? 'Cofre Local'}`,
      `Criptografia    : AES-256-GCM + PBKDF2-HMAC-SHA256 (${vaultHeader?.kdf.iterations ?? 600000} iterações)`,
      '',
      'CHAVE DE RECUPERAÇÃO (GUARDE EM LOCAL FÍSICO SEGURO / OFFLINE):',
      pendingRecoveryKey,
      '',
      'AVISO ZERO-KNOWLEDGE:',
      'O MyVault não possui servidor nem pode redefinir sua senha.',
      'Se você esquecer sua Master Password, esta chave é a ÚNICA forma',
      'de recuperar acesso aos seus arquivos criptografados.',
      '============================================================',
    ].join('\n');

  const handleCopy = async () => {
    await navigator.clipboard.writeText(pendingRecoveryKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([buildKitText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MyVault-Recovery-Kit-${(vaultHeader?.vaultId ?? 'vault').slice(0, 8)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=720,height=640');
    if (!win) return;
    win.document.write(`
      <html>
        <head><title>MyVault Recovery Kit</title></head>
        <body style="font-family: ui-monospace, monospace; padding: 36px; color: #0f172a;">
          <pre style="white-space: pre-wrap; line-height: 1.6; font-size: 13px;">${buildKitText()}</pre>
        </body>
      </html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.72)', backdropFilter: 'blur(8px)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="recovery-kit-title"
    >
      <div className="vault-glass-strong rounded-2xl max-w-lg w-full p-6 animate-fade-in-up">
        <div className="flex items-start gap-3 mb-4">
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--warn-soft)' }}
          >
            <AlertTriangle className="w-5 h-5" style={{ color: 'var(--warn)' }} />
          </div>
          <div>
            <h2 id="recovery-kit-title" className="text-lg font-semibold">
              Salve seu Recovery Kit agora
            </h2>
            <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Esta chave de recuperação será exibida <strong>apenas uma vez</strong>. Como o MyVault
              é 100% zero-knowledge, sem ela e sem sua Master Password seus arquivos não podem ser
              descriptografados.
            </p>
          </div>
        </div>

        <div
          className="rounded-xl p-4 my-4 text-center"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div
            className="text-[10px] uppercase tracking-widest mb-2.5"
            style={{ color: 'var(--text-muted)' }}
          >
            Recovery Key (256-bit KEK)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 select-all">
            {pendingRecoveryKey.split('-').map((chunk, idx) => (
              <span
                key={`${chunk}-${idx}`}
                className="font-mono-tech text-xs sm:text-sm font-semibold tracking-wider py-1.5 px-2 rounded-lg"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {chunk}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="py-2 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {copied ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--safe)' }} /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <button
            type="button"
            onClick={handleDownloadTxt}
            className="py-2 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Download className="w-3.5 h-3.5" />
            Baixar .txt
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="py-2 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir
          </button>
        </div>

        <label className="flex items-start gap-2.5 text-xs mb-5 cursor-pointer select-none">
          <input
            id="recovery-kit-confirm-checkbox"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 accent-sky-400"
          />
          <span style={{ color: 'var(--text-secondary)' }}>
            Guardei minha Chave de Recuperação em um local seguro (gerenciador de senhas ou papel
            offline) e entendo que ela não pode ser reexibida.
          </span>
        </label>

        <button
          id="recovery-kit-continue-btn"
          type="button"
          disabled={!confirmed}
          onClick={clearPendingRecoveryKey}
          className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
          style={{
            backgroundColor: 'var(--accent)',
            color: 'var(--accent-contrast)',
          }}
        >
          <ShieldCheck className="w-4 h-4" />
          Continuar para o Cofre
        </button>
      </div>
    </div>
  );
};
