import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import { formatBytes, formatDateTime } from '../utils/format';

export const BackupView: React.FC = () => {
  const {
    storageLabel,
    lastSyncedAt,
    lastBackupAt,
    integrityReport,
    runIntegrityCheck,
    cleanupOrphans,
    exportLocalBackup,
    importLocalBackup,
    lockVault,
    quota,
    vaultHeader,
  } = useVault();

  const [checking, setChecking] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [lastExportResult, setLastExportResult] = useState<{
    fileName: string;
    payloadSha256: string;
    blobCount: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  const handleCheckIntegrity = async () => {
    setFeedback(null);
    setChecking(true);
    try {
      await runIntegrityCheck();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao verificar integridade.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleCleanupOrphans = async () => {
    if (!integrityReport || integrityReport.orphanBlobs.length === 0) return;
    const ok = window.confirm(
      `Remover ${integrityReport.orphanBlobs.length} arquivo(s) órfão(s) não referenciados pelo manifesto?`
    );
    if (!ok) return;
    setCleaning(true);
    try {
      const removed = await cleanupOrphans(integrityReport.orphanBlobs.map((b) => b.name));
      setFeedback({ kind: 'ok', text: `${removed} arquivo(s) órfão(s) limpo(s) com sucesso.` });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao limpar órfãos.',
      });
    } finally {
      setCleaning(false);
    }
  };

  const handleExport = async () => {
    setFeedback(null);
    setExporting(true);
    try {
      const res = await exportLocalBackup();
      setLastExportResult(res);
      setFeedback({
        kind: 'ok',
        text: `Backup ${res.fileName} exportado (${res.blobCount} blobs cifrados, SHA-256 verificado).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao exportar backup.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ok = window.confirm(
      `Importar "${file.name}" substituirá o manifesto e blobs no armazenamento atual (${storageLabel}) após validar todos os checksums SHA-256. Continuar?`
    );
    if (!ok) {
      e.target.value = '';
      return;
    }

    setFeedback(null);
    setImporting(true);
    try {
      await importLocalBackup(file);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha na importação do backup.',
      });
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  return (
    <div className="flex-1 overflow-y-auto safe-top px-4 sm:px-8 py-5 sm:py-6 pb-32 md:pb-12">
      <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight">Backups & Integridade</h1>
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              Auditoria de sincronização com {storageLabel} e pacotes offline verificáveis{' '}
              <span className="font-mono-tech">.myvault</span>.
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

        {feedback && (
          <div
            className="rounded-xl px-4 py-3 text-xs"
            style={{
              backgroundColor: feedback.kind === 'ok' ? 'var(--safe-soft)' : 'var(--danger-soft)',
              border: `1px solid ${feedback.kind === 'ok' ? 'var(--safe)' : 'var(--danger)'}`,
            }}
          >
            {feedback.text}
          </div>
        )}

        {/* Sync & Integrity Summary */}
        <section className="vault-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-3">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center"
                style={{
                  backgroundColor: integrityReport
                    ? integrityReport.healthy
                      ? 'var(--safe-soft)'
                      : 'var(--warn-soft)'
                    : 'var(--accent-soft)',
                }}
              >
                {integrityReport && !integrityReport.healthy ? (
                  <AlertTriangle className="w-5 h-5" style={{ color: 'var(--warn)' }} />
                ) : (
                  <ShieldCheck
                    className="w-5 h-5"
                    style={{
                      color: integrityReport?.healthy ? 'var(--safe)' : 'var(--accent)',
                    }}
                  />
                )}
              </div>
              <div>
                <h2 className="text-sm font-semibold">Snapshot & Verificação de Integridade</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Manifesto v{vaultHeader?.manifestVersion ?? 1} • Armazenado em {storageLabel}
                </p>
              </div>
            </div>

            <button
              id="run-integrity-check-btn"
              type="button"
              disabled={checking}
              onClick={() => void handleCheckIntegrity()}
              className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Auditando blobs...' : 'Verificar integridade e órfãos'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>Última sincronização</div>
              <div className="font-semibold mt-1">{formatDateTime(lastSyncedAt ?? undefined)}</div>
            </div>
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>Último backup local (.myvault)</div>
              <div className="font-semibold mt-1">{formatDateTime(lastBackupAt ?? undefined)}</div>
            </div>
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>Espaço ocupado pelo cofre</div>
              <div className="font-semibold font-mono-tech mt-1">
                {formatBytes(quota?.vaultUsedBytes ?? 0)}
              </div>
            </div>
          </div>

          {integrityReport && (
            <div
              className="mt-5 rounded-xl p-4 space-y-3 text-xs"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {integrityReport.healthy ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--safe)' }} />
                      <span style={{ color: 'var(--safe)' }}>
                        Integridade 100% saudável — sem divergências ou órfãos
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4" style={{ color: 'var(--warn)' }} />
                      <span style={{ color: 'var(--warn)' }}>
                        Divergências encontradas na auditoria
                      </span>
                    </>
                  )}
                </div>
                <span className="font-mono-tech text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {integrityReport.totalManifestItems} itens • {integrityReport.totalRemoteBlobs}{' '}
                  blobs remotos
                </span>
              </div>

              {integrityReport.missingBlobs.length > 0 && (
                <div
                  className="rounded-lg p-3"
                  style={{
                    backgroundColor: 'var(--danger-soft)',
                    border: '1px solid var(--danger)',
                  }}
                >
                  <div className="font-semibold mb-1">
                    Blobs ausentes ({integrityReport.missingBlobs.length}):
                  </div>
                  <ul className="space-y-1 font-mono-tech text-[11px]">
                    {integrityReport.missingBlobs.map((m) => (
                      <li key={m.fileName}>
                        {m.fileName} — {m.nameHint}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {integrityReport.orphanBlobs.length > 0 && (
                <div
                  className="rounded-lg p-3"
                  style={{
                    backgroundColor: 'var(--warn-soft)',
                    border: '1px solid var(--warn)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="font-semibold">
                      Arquivos órfãos detectados ({integrityReport.orphanBlobs.length})
                    </span>
                    <button
                      type="button"
                      disabled={cleaning}
                      onClick={() => void handleCleanupOrphans()}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      style={{ backgroundColor: 'var(--danger)', color: '#fff' }}
                    >
                      <Trash2 className="w-3 h-3" />
                      {cleaning ? 'Limpando...' : 'Limpar órfãos'}
                    </button>
                  </div>
                  <ul className="space-y-1 font-mono-tech text-[11px]">
                    {integrityReport.orphanBlobs.map((o) => (
                      <li key={o.remoteId} className="flex justify-between">
                        <span>{o.name}</span>
                        <span>{formatBytes(o.size)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Export / Import .myvault Local Encrypted Backup */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="vault-card rounded-2xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-3">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--accent-soft)' }}
                >
                  <Archive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold">Exportar Backup Criptografado</h2>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Pacote único <span className="font-mono-tech">.myvault</span> com SHA-256
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
                Empacota o cabeçalho criptográfico, manifesto cifrado e todos os blobs/miniaturas
                sem descriptografar nenhum dado. Ideal para guardar em HD externo ou pendrive.
              </p>

              {lastExportResult && (
                <div
                  className="mb-4 rounded-xl p-3 text-[11px] font-mono-tech break-all"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ color: 'var(--text-muted)' }}>SHA-256 do payload:</div>
                  <div className="mt-1" style={{ color: 'var(--safe)' }}>
                    {lastExportResult.payloadSha256}
                  </div>
                </div>
              )}
            </div>

            <button
              id="export-myvault-backup-btn"
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Gerando pacote .myvault...' : 'Exportar Backup .myvault'}
            </button>
          </div>

          <div className="vault-card rounded-2xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2.5 mb-3">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border-subtle)' }}
                >
                  <Upload className="w-4 h-4" style={{ color: 'var(--text-primary)' }} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold">Importar Backup .myvault</h2>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Verificação criptográfica antes da restauração
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed mb-4" style={{ color: 'var(--text-secondary)' }}>
                Valida a assinatura <span className="font-mono-tech">MYVAULT1</span>, o SHA-256
                global do pacote e o checksum individual de cada blob antes de restaurar no
                armazenamento conectado.
              </p>
            </div>

            <div>
              <input
                ref={importInputRef}
                type="file"
                accept=".myvault,application/octet-stream"
                onChange={handleImport}
                className="hidden"
              />
              <button
                id="import-myvault-backup-btn"
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Upload className="w-4 h-4" />
                {importing ? 'Verificando SHA-256 e restaurando...' : 'Selecionar arquivo .myvault'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
