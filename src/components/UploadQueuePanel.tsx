import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import { formatDateTime } from '../utils/format';

export const UploadQueuePanel: React.FC = () => {
  const { operations, logs, cancelOperation, clearFinishedOperations, clearLogs } = useVault();
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<'queue' | 'logs'>('queue');

  const activeCount = operations.filter(
    (o) => o.status === 'queued' || o.status === 'processing'
  ).length;
  const errorCount = operations.filter((o) => o.status === 'error').length;

  if (operations.length === 0 && logs.length === 0) return null;

  return (
    <div
      className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-4 right-3 md:right-4 z-30 transition-all ${
        expanded ? 'w-[calc(100vw-1.5rem)] max-w-sm' : 'w-auto'
      }`}
    >
      <div className="vault-glass-strong rounded-2xl overflow-hidden">
        {/* Header pill */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium cursor-pointer"
        >
          <div className="flex items-center gap-2">
            {activeCount > 0 ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
            ) : errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
            ) : (
              <Activity className="w-3.5 h-3.5" style={{ color: 'var(--safe)' }} />
            )}
            <span>
              {activeCount > 0
                ? `${activeCount} operação(ões) em andamento`
                : `Atividade & Logs (${operations.length})`}
            </span>
          </div>
          {expanded ? (
            <ChevronDown className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          ) : (
            <ChevronUp className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          )}
        </button>

        {expanded && (
          <div style={{ borderTop: '1px solid var(--border-subtle)' }}>
            {/* Tabs */}
            <div
              className="flex items-center justify-between px-3 py-2 text-[11px]"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setTab('queue')}
                  className="px-2.5 py-1 rounded-lg font-medium cursor-pointer"
                  style={{
                    backgroundColor: tab === 'queue' ? 'var(--accent-soft)' : 'transparent',
                    color: tab === 'queue' ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  Fila ({operations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('logs')}
                  className="px-2.5 py-1 rounded-lg font-medium flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor: tab === 'logs' ? 'var(--accent-soft)' : 'transparent',
                    color: tab === 'logs' ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  <Terminal className="w-3 h-3" />
                  Logs ({logs.length})
                </button>
              </div>

              <button
                type="button"
                onClick={tab === 'queue' ? clearFinishedOperations : clearLogs}
                className="p-1 rounded-md cursor-pointer flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
                title="Limpar concluídos"
              >
                <Trash2 className="w-3 h-3" />
                <span>Limpar</span>
              </button>
            </div>

            {/* Body */}
            <div className="max-h-72 overflow-y-auto p-3 space-y-2">
              {tab === 'queue' ? (
                operations.length === 0 ? (
                  <p className="text-xs text-center py-4" style={{ color: 'var(--text-muted)' }}>
                    Nenhuma operação na fila.
                  </p>
                ) : (
                  operations.map((op) => (
                    <div
                      key={op.id}
                      className="rounded-xl p-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-medium truncate">{op.label}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {op.status === 'done' && (
                            <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--safe)' }} />
                          )}
                          {op.status === 'error' && (
                            <XCircle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                          )}
                          {(op.status === 'queued' || op.status === 'processing') && op.cancellable && (
                            <button
                              type="button"
                              onClick={() => cancelOperation(op.id)}
                              className="p-0.5 rounded cursor-pointer"
                              style={{ color: 'var(--danger)' }}
                              title="Cancelar operação"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className="flex items-center justify-between text-[11px] mb-1.5"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span className="truncate">{op.stage}</span>
                        <span className="font-mono-tech ml-2">{op.progress}%</span>
                      </div>

                      <div
                        className="h-1 rounded-full overflow-hidden"
                        style={{ backgroundColor: 'var(--border-subtle)' }}
                      >
                        <div
                          className="h-full transition-all duration-150"
                          style={{
                            width: `${op.progress}%`,
                            backgroundColor:
                              op.status === 'error'
                                ? 'var(--danger)'
                                : op.status === 'done'
                                  ? 'var(--safe)'
                                  : 'var(--accent)',
                          }}
                        />
                      </div>

                      {op.error && (
                        <p
                          className="mt-1.5 text-[11px] leading-snug break-words"
                          style={{ color: 'var(--danger)' }}
                        >
                          {op.error}
                        </p>
                      )}
                    </div>
                  ))
                )
              ) : logs.length === 0 ? (
                <p className="text-xs text-center py-4" style={{ color: 'var(--text-muted)' }}>
                  Sem registros recentes.
                </p>
              ) : (
                logs.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-lg p-2 text-[11px] leading-relaxed"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderLeft: `2px solid ${
                        entry.level === 'error'
                          ? 'var(--danger)'
                          : entry.level === 'warn'
                            ? 'var(--warn)'
                            : entry.level === 'success'
                              ? 'var(--safe)'
                              : 'var(--accent)'
                      }`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        {entry.message}
                      </span>
                    </div>
                    {entry.detail && (
                      <div
                        className="font-mono-tech text-[10px] break-all mb-0.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {entry.detail}
                      </div>
                    )}
                    <div className="text-[10px] font-mono-tech" style={{ color: 'var(--text-muted)' }}>
                      {formatDateTime(entry.timestamp)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
