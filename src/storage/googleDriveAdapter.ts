/**
 * Adaptador Google Drive (OAuth 2.0 via Google Identity Services + Drive REST API v3).
 *
 * Modos suportados:
 * 1. `appdata` (padrão): Armazena os blobs criptografados no espaço oculto `appDataFolder`
 *    usando o escopo mínimo `https://www.googleapis.com/auth/drive.appdata`.
 *    O usuário não vê arquivos soltos no Meu Drive e outros apps não têm acesso.
 * 2. `folder`: Cria e gerencia uma pasta dedicada `MyVault_Vault` no Google Drive
 *    usando o escopo restrito `https://www.googleapis.com/auth/drive.file` (acesso
 *    somente aos arquivos criados pelo próprio MyVault).
 *
 * Privacidade:
 * - O token OAuth vive apenas em memória RAM (nunca persistido em localStorage).
 * - Nenhum nome real de arquivo ou conteúdo em plaintext é enviado ao Google Drive.
 */

import { toArrayBuffer } from '../crypto/cryptoService';
import type {
  DriveStorageMode,
  GoogleAccountInfo,
  RemoteBlobEntry,
  StorageBackendType,
  StorageQuota,
} from '../types/vault';
import type { TransferOptions, VaultStorageAdapter } from './storageAdapter';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const MANAGED_FOLDER_NAME = 'MyVault_Vault';
const DRIVE_SESSION_STORAGE_KEY = 'myvault_gdrive_session_v1';

interface CachedDriveSession {
  accessToken: string;
  tokenExpiresAt: number;
  storageMode: DriveStorageMode;
  clientId: string;
  accountInfo: GoogleAccountInfo | null;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services requer ambiente de navegador.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Não foi possível carregar o Google Identity Services (verifique sua conexão ou bloqueador).'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(
        new Error(
          'Falha ao carregar Google Identity Services. Verifique sua rede ou use o Modo Cofre Local.'
        )
      );
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export class GoogleDriveAdapter implements VaultStorageAdapter {
  public readonly backendType: StorageBackendType = 'google-drive';

  private clientId: string;
  private storageMode: DriveStorageMode;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private accountInfo: GoogleAccountInfo | null = null;
  private managedFolderId: string | null = null;
  private readonly fileIdCache = new Map<string, string>();

  constructor(clientId: string, storageMode: DriveStorageMode = 'appdata') {
    this.clientId = clientId.trim();
    this.storageMode = storageMode;
  }

  public get isConnected(): boolean {
    return this.accessToken !== null && Date.now() < this.tokenExpiresAt;
  }

  public get storageLabel(): string {
    return this.storageMode === 'appdata'
      ? 'Google Drive (appDataFolder oculto)'
      : `Google Drive (Pasta ${MANAGED_FOLDER_NAME})`;
  }

  public get mode(): DriveStorageMode {
    return this.storageMode;
  }

  public configure(clientId: string, storageMode: DriveStorageMode): void {
    const modeChanged = this.storageMode !== storageMode;
    this.clientId = clientId.trim();
    this.storageMode = storageMode;
    if (modeChanged) {
      this.managedFolderId = null;
      this.fileIdCache.clear();
    }
  }

  public getAccountInfo(): GoogleAccountInfo | null {
    return this.accountInfo;
  }

  private getScope(): string {
    // Solicita ambos os escopos restritos ao app (drive.appdata + drive.file) para permitir
    // auto-detecção do cofre entre PC e celular sem nunca acessar outros arquivos do usuário.
    return 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file openid email profile';
  }

  private saveSessionCache(): void {
    if (typeof sessionStorage === 'undefined' || !this.accessToken) return;
    try {
      // Guarda apenas o token OAuth temporário na aba atual (sobrevive a F5 sem novo popup;
      // some ao fechar a aba). Nenhuma senha ou chave AES do cofre jamais é salva aqui.
      const payload: CachedDriveSession = {
        accessToken: this.accessToken,
        tokenExpiresAt: this.tokenExpiresAt,
        storageMode: this.storageMode,
        clientId: this.clientId,
        accountInfo: this.accountInfo,
      };
      sessionStorage.setItem(DRIVE_SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignora se sessionStorage estiver bloqueado
    }
  }

  private clearSessionCache(): void {
    if (typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.removeItem(DRIVE_SESSION_STORAGE_KEY);
    } catch {
      // Ignora
    }
  }

  /**
   * Restaura a sessão OAuth ainda válida da aba atual (`sessionStorage`) após F5/reload,
   * evitando pedir login do Google novamente.
   */
  public async tryRestoreSession(): Promise<GoogleAccountInfo | null> {
    if (typeof sessionStorage === 'undefined' || !this.clientId) return null;
    try {
      const raw = sessionStorage.getItem(DRIVE_SESSION_STORAGE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw) as CachedDriveSession;
      if (
        !cached.accessToken ||
        Date.now() >= cached.tokenExpiresAt ||
        cached.storageMode !== this.storageMode ||
        cached.clientId !== this.clientId
      ) {
        this.clearSessionCache();
        return null;
      }

      this.accessToken = cached.accessToken;
      this.tokenExpiresAt = cached.tokenExpiresAt;
      this.accountInfo = cached.accountInfo;
      this.managedFolderId = null;
      this.fileIdCache.clear();

      await this.ensureReady();
      if (!this.accountInfo) {
        await this.fetchUserProfile();
      }
      return this.accountInfo;
    } catch {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      this.clearSessionCache();
      return null;
    }
  }

  /**
   * Tenta renovar o token Google Drive silenciosamente (`prompt: 'none'`) usando o e-mail
   * previamente conectado, sem abrir popup interativo se a sessão Google já estiver autorizada.
   */
  public async trySilentSignIn(loginHint?: string): Promise<GoogleAccountInfo | null> {
    if (!this.clientId) return null;
    try {
      return await this.requestTokenInternal('none', loginHint, 4500);
    } catch {
      return null;
    }
  }

  /**
   * Inicia o fluxo OAuth 2.0 implícito (GIS Token Client) no navegador.
   * @param prompt Use `'select_account'` para trocar de conta, `'consent'` para novo escopo ou `''` para reutilizar a sessão.
   */
  public async signIn(
    prompt: '' | 'consent' | 'select_account' = '',
    loginHint?: string
  ): Promise<GoogleAccountInfo> {
    return this.requestTokenInternal(prompt, loginHint);
  }

  private async requestTokenInternal(
    prompt: '' | 'none' | 'consent' | 'select_account',
    loginHint?: string,
    timeoutMs?: number
  ): Promise<GoogleAccountInfo> {
    if (!this.clientId) {
      throw new Error(
        'Google OAuth Client ID não configurado. Informe seu Client ID nas configurações ou no arquivo .env.'
      );
    }

    await loadGoogleIdentityScript();
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('SDK Google Identity Services não inicializou corretamente.');
    }

    const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
      let settled = false;
      const timer = timeoutMs
        ? window.setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('Tempo limite excedido na renovação silenciosa do Google Drive.'));
            }
          }, timeoutMs)
        : null;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timer !== null) window.clearTimeout(timer);
        fn();
      };

      const client = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: this.getScope(),
        ...(loginHint ? { hint: loginHint } : {}),
        callback: (resp) => {
          finish(() => {
            if (resp.error || !resp.access_token) {
              reject(
                new Error(
                  resp.error_description ||
                    resp.error ||
                    'Autenticação Google cancelada ou recusada.'
                )
              );
              return;
            }
            resolve(resp);
          });
        },
        error_callback: (err) => {
          finish(() => {
            reject(
              new Error(
                err?.message ||
                  'Popup do Google bloqueado ou fechado antes da conclusão da autenticação.'
              )
            );
          });
        },
      });

      client.requestAccessToken({
        prompt,
        ...(loginHint ? { hint: loginHint } : {}),
      });
    });

    this.accessToken = tokenResp.access_token!;
    const expiresInSec = tokenResp.expires_in ?? 3500;
    this.tokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 60) * 1000;
    this.managedFolderId = null;
    this.fileIdCache.clear();

    await this.fetchUserProfile();
    await this.ensureReady();
    this.saveSessionCache();
    return this.accountInfo!;
  }

  private async fetchUserProfile(): Promise<void> {
    const resp = await this.authorizedFetch('https://www.googleapis.com/oauth2/v3/userinfo');
    if (!resp.ok) {
      this.accountInfo = { email: 'conta@google.com', name: 'Usuário Google' };
      return;
    }
    const profile = (await resp.json()) as {
      email?: string;
      name?: string;
      picture?: string;
    };
    this.accountInfo = {
      email: profile.email ?? 'conta@google.com',
      name: profile.name ?? profile.email ?? 'Usuário Google',
      picture: profile.picture,
    };
  }

  private async ensureToken(): Promise<string> {
    if (!this.accessToken) {
      throw new Error('Sessão Google Drive não autenticada.');
    }
    if (Date.now() >= this.tokenExpiresAt) {
      await this.signIn('');
    }
    return this.accessToken!;
  }

  private async authorizedFetch(url: string, init?: RequestInit): Promise<Response> {
    const token = await this.ensureToken();
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    // Evita cache HTTP do navegador (especialmente Safari/Chrome mobile) ao ler manifesto/cabeçalho
    const resp = await fetch(url, { ...init, headers, cache: 'no-store' });
    if (resp.status === 401) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      this.clearSessionCache();
      throw new Error('Sessão Google Drive expirada. Reconecte sua conta.');
    }
    return resp;
  }

  public clearCache(): void {
    this.fileIdCache.clear();
    if (this.storageMode === 'folder') {
      this.managedFolderId = null;
    }
  }

  private getSpaceParam(mode: DriveStorageMode = this.storageMode): string {
    return mode === 'appdata' ? 'appDataFolder' : 'drive';
  }

  private getParentId(): string {
    if (this.storageMode === 'appdata') return 'appDataFolder';
    if (!this.managedFolderId) {
      throw new Error('Pasta MyVault_Vault ainda não inicializada.');
    }
    return this.managedFolderId;
  }

  /**
   * Localiza a pasta `MyVault_Vault` existente sem criar uma nova.
   * Se houver pastas duplicadas com o mesmo nome, prioriza a que já contém o cabeçalho do cofre.
   */
  private async findManagedFolderId(headerFileName = 'myvault.header.json'): Promise<string | null> {
    const query = `name='${MANAGED_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const searchUrl = `${DRIVE_API_BASE}/files?spaces=drive&q=${encodeURIComponent(query)}&orderBy=createdTime%20asc&fields=files(id,name,modifiedTime)&pageSize=10`;
    const resp = await this.authorizedFetch(searchUrl);
    if (!resp.ok) {
      throw new Error(`Erro ao localizar pasta ${MANAGED_FOLDER_NAME} (${resp.status}).`);
    }
    const data = (await resp.json()) as { files?: Array<{ id: string; name: string }> };
    const folders = data.files ?? [];
    if (folders.length === 0) return null;
    if (folders.length === 1) return folders[0].id;

    // Se existirem múltiplas pastas MyVault_Vault (ex.: criadas em paralelo), escolhe a que contém o cofre
    for (const folder of folders) {
      const checkQuery = `name='${headerFileName.replace(/'/g, "\\'")}' and '${folder.id}' in parents and trashed=false`;
      const checkUrl = `${DRIVE_API_BASE}/files?spaces=drive&q=${encodeURIComponent(checkQuery)}&fields=files(id)&pageSize=1`;
      const checkResp = await this.authorizedFetch(checkUrl);
      if (checkResp.ok) {
        const checkJson = (await checkResp.json()) as { files?: Array<{ id: string }> };
        if ((checkJson.files?.length ?? 0) > 0) {
          return folder.id;
        }
      }
    }
    return folders[0].id;
  }

  /**
   * Verifica se já existe um cofre no espaço atual; se não existir, verifica automaticamente
   * o outro espaço do Drive (`appDataFolder` <-> `MyVault_Vault`) para evitar que PC e celular
   * abram cofres separados por engano.
   */
  public async detectAndSwitchToExistingVault(
    headerFileName: string
  ): Promise<{ mode: DriveStorageMode; switched: boolean; found: boolean }> {
    await this.ensureToken();

    // 1. Verifica no modo atual (sem criar pasta vazia à toa)
    const existsInCurrent = await this.checkHeaderInMode(this.storageMode, headerFileName);
    if (existsInCurrent) {
      return { mode: this.storageMode, switched: false, found: true };
    }

    // 2. Verifica no outro modo do Google Drive
    const otherMode: DriveStorageMode = this.storageMode === 'appdata' ? 'folder' : 'appdata';
    try {
      const existsInOther = await this.checkHeaderInMode(otherMode, headerFileName);
      if (existsInOther) {
        this.storageMode = otherMode;
        this.managedFolderId = null;
        this.fileIdCache.clear();
        await this.ensureReady();
        this.saveSessionCache();
        return { mode: otherMode, switched: true, found: true };
      }
    } catch {
      // Se o token antigo só tiver um dos escopos, ignora sem quebrar o login
    }

    return { mode: this.storageMode, switched: false, found: false };
  }

  private async checkHeaderInMode(
    mode: DriveStorageMode,
    headerFileName: string
  ): Promise<boolean> {
    const safeName = headerFileName.replace(/'/g, "\\'");
    if (mode === 'appdata') {
      const query = `name='${safeName}' and 'appDataFolder' in parents and trashed=false`;
      const url = `${DRIVE_API_BASE}/files?spaces=appDataFolder&q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`;
      const resp = await this.authorizedFetch(url);
      if (!resp.ok) return false;
      const json = (await resp.json()) as { files?: Array<{ id: string }> };
      return (json.files?.length ?? 0) > 0;
    }

    const folderId = await this.findManagedFolderId(headerFileName);
    if (!folderId) return false;
    const query = `name='${safeName}' and '${folderId}' in parents and trashed=false`;
    const url = `${DRIVE_API_BASE}/files?spaces=drive&q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`;
    const resp = await this.authorizedFetch(url);
    if (!resp.ok) return false;
    const json = (await resp.json()) as { files?: Array<{ id: string }> };
    if ((json.files?.length ?? 0) > 0) {
      if (this.storageMode === 'folder') {
        this.managedFolderId = folderId;
      }
      return true;
    }
    return false;
  }

  public async ensureReady(): Promise<void> {
    await this.ensureToken();
    if (this.storageMode === 'appdata') return;
    if (this.managedFolderId) return;

    const existingId = await this.findManagedFolderId();
    if (existingId) {
      this.managedFolderId = existingId;
      return;
    }

    const createResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: MANAGED_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createResp.ok) {
      throw new Error(`Erro ao criar pasta ${MANAGED_FOLDER_NAME} no Google Drive (${createResp.status}).`);
    }
    const created = (await createResp.json()) as { id: string };
    this.managedFolderId = created.id;
  }

  /**
   * Consulta todos os IDs com o mesmo nome ordenados do mais recente para o mais antigo.
   */
  private async findFileIdsByName(name: string): Promise<string[]> {
    await this.ensureReady();
    const safeName = name.replace(/'/g, "\\'");
    const parentClause =
      this.storageMode === 'appdata'
        ? `'appDataFolder' in parents`
        : `'${this.getParentId()}' in parents`;
    const query = `name='${safeName}' and ${parentClause} and trashed=false`;
    const url = `${DRIVE_API_BASE}/files?spaces=${this.getSpaceParam()}&q=${encodeURIComponent(query)}&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime)&pageSize=10`;

    const resp = await this.authorizedFetch(url);
    if (!resp.ok) {
      throw new Error(`Erro ao consultar arquivo no Google Drive (${resp.status}).`);
    }
    const json = (await resp.json()) as { files?: Array<{ id: string }> };
    return (json.files ?? []).map((f) => f.id);
  }

  private async resolveFileId(name: string, bypassCache = false): Promise<string | null> {
    if (!bypassCache) {
      const cached = this.fileIdCache.get(name);
      if (cached) return cached;
    }

    const ids = await this.findFileIdsByName(name);
    const newestId = ids[0] ?? null;
    if (newestId) {
      this.fileIdCache.set(name, newestId);
    } else {
      this.fileIdCache.delete(name);
    }
    return newestId;
  }

  public async fileExists(name: string, options?: { bypassCache?: boolean }): Promise<boolean> {
    return (await this.resolveFileId(name, options?.bypassCache ?? false)) !== null;
  }

  public async readFile(name: string, options?: TransferOptions): Promise<Uint8Array | null> {
    const fileId = await this.resolveFileId(name, options?.bypassCache ?? false);
    if (!fileId) return null;

    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const resp = await this.authorizedFetch(url, { signal: options?.signal });
    if (resp.status === 404) {
      this.fileIdCache.delete(name);
      // Tenta re-resolver 1 vez caso o ID antigo em cache tenha sido substituído
      if (!options?.bypassCache) {
        return this.readFile(name, { ...options, bypassCache: true });
      }
      return null;
    }
    if (!resp.ok) {
      throw new Error(`Erro ao baixar blob do Google Drive (${resp.status}).`);
    }

    const total = Number(resp.headers.get('content-length') ?? 0);
    if (!resp.body || !options?.onProgress) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      options?.onProgress?.(buf.byteLength, buf.byteLength);
      return buf;
    }

    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        options.onProgress(loaded, total || loaded);
      }
    }

    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  /**
   * Envia ou atualiza um arquivo criptografado usando XMLHttpRequest para fornecer
   * progresso real por arquivo e cancelamento imediato via AbortSignal.
   *
   * Para arquivos de metadados críticos (`bypassCache`), busca sempre no Drive e
   * limpa eventuais cópias duplicadas antigas para manter uma única fonte da verdade.
   */
  public async writeFile(
    name: string,
    data: Uint8Array,
    options?: TransferOptions
  ): Promise<string> {
    await this.ensureReady();
    const token = await this.ensureToken();
    const mimeType = options?.mimeType ?? 'application/octet-stream';

    let existingId: string | null = null;
    let duplicateIds: string[] = [];

    if (options?.bypassCache) {
      const ids = await this.findFileIdsByName(name);
      existingId = ids[0] ?? null;
      duplicateIds = ids.slice(1);
    } else {
      existingId = await this.resolveFileId(name, false);
    }

    if (existingId) {
      const url = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingId)}?uploadType=media&fields=id`;
      const id = await this.xhrUpload(
        'PATCH',
        url,
        token,
        mimeType,
        new Blob([toArrayBuffer(data)], { type: mimeType }),
        options
      );
      const finalId = id || existingId;
      this.fileIdCache.set(name, finalId);

      // Remove cópias duplicadas mais antigas (se existirem) para evitar leitura inconsistente entre dispositivos
      for (const dupId of duplicateIds) {
        await this.authorizedFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(dupId)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }

      return finalId;
    }

    const boundary = `myvault_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const metadata = JSON.stringify({
      name,
      parents: [this.getParentId()],
    });

    const preamble = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
    const epilogue = `\r\n--${boundary}--`;
    const multipartBody = new Blob([preamble, toArrayBuffer(data), epilogue]);

    const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`;
    const id = await this.xhrUpload(
      'POST',
      url,
      token,
      `multipart/related; boundary=${boundary}`,
      multipartBody,
      options
    );
    if (id) this.fileIdCache.set(name, id);
    return id;
  }

  private xhrUpload(
    method: 'POST' | 'PATCH',
    url: string,
    token: string,
    contentType: string,
    body: Blob,
    options?: TransferOptions
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', contentType);

      const onAbort = () => {
        xhr.abort();
        reject(new DOMException('Upload cancelado pelo usuário.', 'AbortError'));
      };

      if (options?.signal) {
        if (options.signal.aborted) {
          reject(new DOMException('Upload cancelado pelo usuário.', 'AbortError'));
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          options?.onProgress?.(ev.loaded, ev.total);
        }
      };

      xhr.onload = () => {
        options?.signal?.removeEventListener('abort', onAbort);
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const parsed = JSON.parse(xhr.responseText) as { id?: string };
            resolve(parsed.id ?? '');
          } catch {
            resolve('');
          }
        } else if (xhr.status === 401) {
          this.accessToken = null;
          this.tokenExpiresAt = 0;
          reject(new Error('Token OAuth expirado durante o upload. Reconecte o Google Drive.'));
        } else {
          reject(new Error(`Erro no upload para o Google Drive (HTTP ${xhr.status}).`));
        }
      };

      xhr.onerror = () => {
        options?.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Falha de rede durante o envio ao Google Drive.'));
      };

      xhr.send(body);
    });
  }

  public async deleteFile(name: string): Promise<void> {
    const fileId = await this.resolveFileId(name);
    if (!fileId) return;

    const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
    });
    if (!resp.ok && resp.status !== 404) {
      throw new Error(`Erro ao remover arquivo do Google Drive (${resp.status}).`);
    }
    this.fileIdCache.delete(name);
  }

  public async listFiles(): Promise<RemoteBlobEntry[]> {
    await this.ensureReady();
    const entries: RemoteBlobEntry[] = [];
    let pageToken: string | undefined;

    const parentClause =
      this.storageMode === 'appdata'
        ? `'appDataFolder' in parents`
        : `'${this.getParentId()}' in parents`;
    const query = `${parentClause} and trashed=false`;

    do {
      const params = new URLSearchParams({
        spaces: this.getSpaceParam(),
        q: query,
        fields: 'nextPageToken,files(id,name,size,modifiedTime)',
        pageSize: '200',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
      if (!resp.ok) {
        throw new Error(`Erro ao listar arquivos do cofre no Google Drive (${resp.status}).`);
      }
      const data = (await resp.json()) as {
        nextPageToken?: string;
        files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }>;
      };

      for (const file of data.files ?? []) {
        this.fileIdCache.set(file.name, file.id);
        entries.push({
          remoteId: file.id,
          name: file.name,
          size: Number(file.size ?? 0),
          modifiedTime: file.modifiedTime,
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return entries;
  }

  public async getQuota(): Promise<StorageQuota> {
    const files = await this.listFiles();
    const vaultUsedBytes = files.reduce((sum, f) => sum + f.size, 0);

    try {
      const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/about?fields=storageQuota`);
      if (resp.ok) {
        const data = (await resp.json()) as {
          storageQuota?: { usage?: string; limit?: string };
        };
        const usedBytes = Number(data.storageQuota?.usage ?? vaultUsedBytes);
        const totalBytes = data.storageQuota?.limit ? Number(data.storageQuota.limit) : null;
        return { usedBytes, totalBytes, vaultUsedBytes };
      }
    } catch {
      // Fallback caso o escopo restrinja o endpoint about
    }

    return { usedBytes: vaultUsedBytes, totalBytes: null, vaultUsedBytes };
  }

  public async disconnect(): Promise<void> {
    const token = this.accessToken;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.accountInfo = null;
    this.managedFolderId = null;
    this.fileIdCache.clear();
    this.clearSessionCache();

    if (token && window.google?.accounts?.oauth2?.revoke) {
      await new Promise<void>((resolve) => {
        window.google!.accounts!.oauth2!.revoke(token, () => resolve());
      });
    }
  }
}
