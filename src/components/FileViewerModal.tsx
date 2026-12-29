import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Music,
  RotateCw,
  ShieldOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useVault } from '../store/VaultContext';
import type { DecryptedVaultItem } from '../types/vault';
import { formatBytes, formatDateTime, isTextPreviewable } from '../utils/format';

interface FileViewerModalProps {
  item: DecryptedVaultItem | null;
  items: DecryptedVaultItem[];
  onSelect: (item: DecryptedVaultItem) => void;
  onClose: () => void;
}

export const FileViewerModal: React.FC<FileViewerModalProps> = ({
  item,
  items,
  onSelect,
  onClose,
}) => {
  const { engine, downloadDecryptedItem } = useVault();

  const [loading, setLoading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  // Suporte a swipe horizontal e double-tap no mobile
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const currentIndex = item ? items.findIndex((it) => it.id === item.id) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < items.length - 1;

  // Decriptação sob demanda exclusivamente em memória
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    setLoading(true);
    setProgressPct(10);
    setError(null);
    setObjectUrl(null);
    setTextContent(null);
    setZoom(1);
    setRotation(0);

    engine
      .decryptItemContent(item.id, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          if (total > 0) {
            setProgressPct(Math.min(95, Math.round((loaded / total) * 90)));
          }
        },
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setObjectUrl(res.objectUrl);
        if (isTextPreviewable(item.meta.mimeType, item.meta.name)) {
          const decoded = new TextDecoder('utf-8', { fatal: false }).decode(
            res.bytes.subarray(0, 512 * 1024)
          );
          setTextContent(decoded);
        }
        setProgressPct(100);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Erro ao descriptografar arquivo.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [engine, item]);

  // Atalhos de teclado no visualizador (Desktop)
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onSelect(items[currentIndex - 1]);
      else if (e.key === 'ArrowRight' && hasNext) onSelect(items[currentIndex + 1]);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      else if (e.key === '0') {
        setZoom(1);
        setRotation(0);
      } else if (e.key.toLowerCase() === 'r' && item.meta.category === 'image') {
        setRotation((r) => (r + 90) % 360);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, items, currentIndex, hasPrev, hasNext, onSelect, onClose]);

  if (!item) return null;

  const isPdf =
    item.meta.mimeType === 'application/pdf' || item.meta.name.toLowerCase().endsWith('.pdf');
  const isText = isTextPreviewable(item.meta.mimeType, item.meta.name);

  const handleCopyText = async () => {
    if (textContent === null) return;
    await navigator.clipboard.writeText(textContent);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || zoom > 1.05) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    const elapsed = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    if (elapsed < 500 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx > 0 && hasPrev) onSelect(items[currentIndex - 1]);
      else if (dx < 0 && hasNext) onSelect(items[currentIndex + 1]);
    }
  };

  const handleImageTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      setZoom((z) => (z > 1 ? 1 : 2));
    }
    lastTapRef.current = now;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col safe-top safe-bottom"
      style={{ backgroundColor: 'rgba(5, 8, 13, 0.95)', backdropFilter: 'blur(16px)' }}
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizador: ${item.meta.name}`}
    >
      {/* Top Toolbar */}
      <header
        className="min-h-14 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 sm:gap-3 shrink-0"
        style={{ borderBottom: '1px solid rgba(255,255,255,0.09)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0 text-slate-100">
          {item.meta.category === 'image' ? (
            <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
          ) : item.meta.category === 'video' ? (
            <Film className="w-4 h-4 text-sky-400 shrink-0" />
          ) : item.meta.category === 'audio' ? (
            <Music className="w-4 h-4 text-sky-400 shrink-0" />
          ) : isText ? (
            <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
          ) : (
            <FileText className="w-4 h-4 text-sky-400 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium truncate">{item.meta.name}</div>
            <div className="text-[11px] font-mono-tech text-slate-400 flex items-center gap-1.5 flex-wrap">
              <span>{formatBytes(item.meta.size)}</span>
              <span className="hidden sm:inline">•</span>
              <span className="hidden sm:inline">Descriptografado em RAM</span>
              {items.length > 1 && (
                <>
                  <span>•</span>
                  <span>
                    {currentIndex + 1}/{items.length}
                  </span>
                </>
              )}
              {item.isFromProtectedFolder && (
                <>
                  <span>•</span>
                  <span className="text-amber-400 flex items-center gap-0.5">
                    <Lock className="w-3 h-3" /> Isolada
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {item.meta.category === 'image' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                className="hidden sm:inline-flex p-2 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
                title="Reduzir zoom (-)"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono-tech text-slate-400 w-11 text-center hidden md:inline">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
                className="hidden sm:inline-flex p-2 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
                title="Ampliar zoom (+)"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-2.5 sm:p-2 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
                title="Girar 90° (R)"
                aria-label="Girar imagem"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </>
          )}

          {isText && textContent !== null && (
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="p-2.5 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/15 flex items-center gap-1.5 cursor-pointer"
              aria-label="Copiar texto"
            >
              {copiedText ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              )}
              <span className="hidden sm:inline">{copiedText ? 'Copiado' : 'Copiar'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            className={`p-2.5 sm:p-2 rounded-lg cursor-pointer ${
              showInfo ? 'bg-sky-500/20 text-sky-300' : 'text-slate-300 hover:bg-white/10'
            }`}
            title="Detalhes criptográficos"
            aria-label="Detalhes criptográficos"
          >
            <Info className="w-4 h-4" />
          </button>

          <button
            id="viewer-download-decrypted-btn"
            type="button"
            onClick={() => void downloadDecryptedItem(item)}
            className="p-2.5 sm:px-3 sm:py-1.5 rounded-lg text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 flex items-center gap-1.5 cursor-pointer"
            title="Baixar arquivo descriptografado explicitamente"
            aria-label="Baixar descriptografado"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span className="hidden sm:inline">Baixar</span>
          </button>

          <button
            id="viewer-close-btn"
            type="button"
            onClick={onClose}
            className="p-2.5 sm:p-2 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
            aria-label="Fechar visualizador"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Preview Canvas (with mobile swipe support) */}
      <div
        className="flex-1 relative flex overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {/* Prev / Next Navigation Buttons */}
        {hasPrev && (
          <button
            type="button"
            onClick={() => onSelect(items[currentIndex - 1])}
            className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/55 text-slate-200 hover:bg-black/80 cursor-pointer border border-white/10"
            aria-label="Arquivo anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {hasNext && (
          <button
            type="button"
            onClick={() => onSelect(items[currentIndex + 1])}
            className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/55 text-slate-200 hover:bg-black/80 cursor-pointer border border-white/10"
            aria-label="Próximo arquivo"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}

        <div className="flex-1 flex items-center justify-center p-3 sm:p-8 overflow-auto">
          {loading ? (
            <div className="text-center max-w-xs w-full px-4">
              <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-3" />
              <div className="text-sm font-medium text-slate-200">
                Descriptografando sob demanda...
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Verificando SHA-256 e autenticando tag AES-256-GCM
              </p>
              <div className="mt-3 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : error ? (
            <div className="max-w-md w-full rounded-2xl p-6 bg-rose-500/10 border border-rose-500/40 text-center">
              <div className="text-sm font-semibold text-rose-200 mb-1">
                Falha na descriptografia
              </div>
              <p className="text-xs text-rose-300/90 leading-relaxed">{error}</p>
            </div>
          ) : objectUrl ? (
            <>
              {item.meta.category === 'image' && (
                <img
                  src={objectUrl}
                  alt={item.meta.name}
                  onClick={handleImageTap}
                  className="max-h-full max-w-full object-contain rounded-lg select-none transition-transform duration-150"
                  style={{
                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  }}
                />
              )}

              {item.meta.category === 'video' && (
                <video
                  src={objectUrl}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-full max-w-full rounded-xl shadow-2xl bg-black"
                />
              )}

              {item.meta.category === 'audio' && (
                <div className="w-full max-w-md rounded-2xl p-6 bg-white/5 border border-white/10 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-sky-500/15 flex items-center justify-center mx-auto mb-4">
                    <Music className="w-8 h-8 text-sky-400" />
                  </div>
                  <div className="text-sm font-semibold text-slate-100 mb-4 truncate">
                    {item.meta.name}
                  </div>
                  <audio src={objectUrl} controls className="w-full" />
                </div>
              )}

              {isPdf && (
                <iframe
                  src={objectUrl}
                  title={item.meta.name}
                  className="w-full h-full max-w-5xl rounded-xl bg-white border border-white/15"
                />
              )}

              {isText && textContent !== null && (
                <div className="w-full max-w-4xl h-full overflow-auto rounded-xl bg-[#0d1117] border border-white/10 p-4 sm:p-5">
                  <pre className="font-mono-tech text-xs sm:text-[13px] leading-relaxed text-slate-200 whitespace-pre-wrap break-words m-0">
                    {textContent}
                  </pre>
                </div>
              )}

              {item.meta.category !== 'image' &&
                item.meta.category !== 'video' &&
                item.meta.category !== 'audio' &&
                !isPdf &&
                !isText && (
                  <div className="max-w-md w-full rounded-2xl p-7 bg-white/5 border border-white/10 text-center">
                    <FileText className="w-12 h-12 text-slate-400 mx-auto mb-3" />
                    <div className="text-sm font-semibold text-slate-100 mb-1">
                      Pré-visualização nativa indisponível
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed mb-5">
                      Arquivo <span className="font-mono-tech">{item.meta.mimeType}</span>{' '}
                      descriptografado e íntegro em memória. Use o botão abaixo para fazer o
                      download explícito.
                    </p>
                    <button
                      type="button"
                      onClick={() => void downloadDecryptedItem(item)}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-sky-500 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Baixar descriptografado ({formatBytes(item.meta.size)})
                    </button>
                  </div>
                )}
            </>
          ) : null}
        </div>

        {/* Cryptographic Metadata Panel: Bottom Sheet on mobile, Side Drawer on md+ desktop */}
        {showInfo && (
          <>
            <div
              className="md:hidden fixed inset-0 z-20 bg-black/50"
              onClick={() => setShowInfo(false)}
            />
            <aside className="fixed md:static inset-x-0 bottom-0 md:inset-auto z-30 md:z-auto w-full md:w-80 max-h-[68dvh] md:max-h-none rounded-t-3xl md:rounded-none shrink-0 bg-[#0c1018] border-t md:border-t-0 md:border-l border-white/15 p-5 safe-bottom overflow-y-auto text-xs text-slate-300 space-y-4">
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto md:hidden" />
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Metadados Criptográficos</h3>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  className="md:hidden p-1.5 rounded-lg text-slate-400 cursor-pointer"
                  aria-label="Fechar metadados"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <dl className="space-y-3">
                <div>
                  <dt className="text-slate-500 mb-0.5">Nome original (local)</dt>
                  <dd className="break-all font-medium text-slate-200">{item.meta.name}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 mb-0.5">Blob opaco no armazenamento</dt>
                  <dd className="font-mono-tech text-[11px] text-sky-300 break-all">
                    {item.blobFileName}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 mb-0.5">Tipo MIME</dt>
                  <dd className="font-mono-tech text-[11px]">{item.meta.mimeType}</dd>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-slate-500 mb-0.5">Tamanho real</dt>
                    <dd className="font-mono-tech">{formatBytes(item.meta.size)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 mb-0.5">Ciphertext</dt>
                    <dd className="font-mono-tech">{formatBytes(item.encryptedSize)}</dd>
                  </div>
                </div>
                {item.meta.width && item.meta.height && (
                  <div>
                    <dt className="text-slate-500 mb-0.5">Dimensões</dt>
                    <dd className="font-mono-tech">
                      {item.meta.width} × {item.meta.height} px
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-slate-500 mb-0.5">SHA-256 do Ciphertext</dt>
                  <dd className="font-mono-tech text-[10px] break-all text-emerald-300 bg-white/5 p-2 rounded-lg">
                    {item.sha256Ciphertext}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 mb-0.5">Enviado em</dt>
                  <dd>{formatDateTime(item.createdAt)}</dd>
                </div>
              </dl>

              <div className="rounded-xl p-3 bg-white/5 border border-white/10 flex items-start gap-2">
                <ShieldOff className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-slate-400 leading-relaxed">
                  <strong className="text-slate-200 block">Compartilhamento desativado</strong>
                  Links públicos externos são desativados por padrão para preservar o modelo
                  zero-knowledge.
                </div>
              </div>
            </aside>
          </>
        )}
      </div>

      {/* Mobile Prev / Next Footer Bar when multiple files exist */}
      {items.length > 1 && (
        <footer
          className="sm:hidden px-4 py-2 flex items-center justify-between text-xs text-slate-300 shrink-0"
          style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}
        >
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => hasPrev && onSelect(items[currentIndex - 1])}
            className="px-3 py-2 rounded-xl bg-white/5 flex items-center gap-1 disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            Anterior
          </button>
          <span className="text-[11px] text-slate-400">Deslize para navegar</span>
          <button
            type="button"
            disabled={!hasNext}
            onClick={() => hasNext && onSelect(items[currentIndex + 1])}
            className="px-3 py-2 rounded-xl bg-white/5 flex items-center gap-1 disabled:opacity-30 cursor-pointer"
          >
            Próximo
            <ChevronRight className="w-4 h-4" />
          </button>
        </footer>
      )}
    </div>
  );
};
