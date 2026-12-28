/**
 * Serviço de Criptografia Zero-Knowledge do MyVault (Web Crypto API).
 *
 * Primitivas utilizadas:
 * - Cifra simétrica autenticada: AES-256-GCM (IV de 96 bits aleatório por operação, tag de 128 bits).
 * - Derivação de chave (KDF): PBKDF2-HMAC-SHA256 (600.000 iterações padrão conforme recomendação OWASP).
 * - Integridade / Checksum: SHA-256.
 * - Envelope binário autenticado (MVEC):
 *     [0..3]   Magic bytes "MVEC" (0x4D, 0x56, 0x45, 0x43)
 *     [4]      Versão do formato (0x01)
 *     [5..16]  IV de 12 bytes (96 bits) gerado por CSPRNG
 *     [17..N]  Ciphertext + Authentication Tag (16 bytes)
 *
 * AAD (Additional Authenticated Data) é vinculada em todas as cifragens para impedir
 * ataques de troca de arquivos (ciphertext swapping) no backend remoto (Google Drive).
 */

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MVEC_MAGIC = new Uint8Array([0x4d, 0x56, 0x45, 0x43]); // "MVEC"
export const MVEC_VERSION = 1;
export const IV_BYTE_LENGTH = 12; // 96-bit IV recomendado pela NIST SP 800-38D para AES-GCM
export const SALT_BYTE_LENGTH = 16; // 128-bit salt
export const AES_KEY_BYTE_LENGTH = 32; // 256-bit key
export const MVEC_HEADER_LENGTH = 4 + 1 + IV_BYTE_LENGTH; // 17 bytes

// Alfabeto Crockford Base32 sem caracteres ambíguos (0/O/1/I/L) para a Chave de Recuperação
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class CryptoError extends Error {
  public readonly code:
    | 'INVALID_PASSWORD_OR_CORRUPTED'
    | 'INVALID_FORMAT'
    | 'UNSUPPORTED_VERSION'
    | 'WEB_CRYPTO_UNAVAILABLE';

  constructor(
    code:
      | 'INVALID_PASSWORD_OR_CORRUPTED'
      | 'INVALID_FORMAT'
      | 'UNSUPPORTED_VERSION'
      | 'WEB_CRYPTO_UNAVAILABLE',
    message: string,
    cause?: unknown
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'CryptoError';
    this.code = code;
  }
}

function getSubtle(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) {
    throw new CryptoError(
      'WEB_CRYPTO_UNAVAILABLE',
      'Web Crypto API indisponível. Execute o MyVault em contexto seguro (HTTPS ou localhost).'
    );
  }
  return globalThis.crypto.subtle;
}

/**
 * Converte Uint8Array para ArrayBuffer puro (compatível com BufferSource estrito no TypeScript 5.7+/7).
 */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Gera bytes criptograficamente seguros usando CSPRNG do sistema/navegador.
 */
export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

/**
 * Gera UUID v4 seguro para identificadores opacos de arquivos/pastas.
 */
export function generateId(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Zera um buffer em memória após o uso (boas práticas para material de chave bruto).
 */
export function wipeBytes(bytes: Uint8Array | null | undefined): void {
  if (!bytes) return;
  bytes.fill(0);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Calcula hash SHA-256 em hexadecimal (usado para integridade de blobs e pacotes `.myvault`).
 */
export async function sha256Hex(data: Uint8Array | ArrayBuffer): Promise<string> {
  const subtle = getSubtle();
  const input = data instanceof Uint8Array ? toArrayBuffer(data) : data;
  const digest = await subtle.digest('SHA-256', input);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Gera uma chave simétrica AES-256-GCM aleatória.
 * `extractable` deve ser `true` apenas quando a chave precisar ser encapsulada (wrapped)
 * durante a criação do cofre, criação de pasta protegida ou rotação de senha.
 */
export async function generateAesKey(extractable = false): Promise<CryptoKey> {
  const subtle = getSubtle();
  return subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

/**
 * Exporta bytes brutos (32 bytes) de uma CryptoKey AES-256 extractable.
 * O chamador DEVE chamar `wipeBytes` assim que concluir o wrapping.
 */
export async function exportRawKey(key: CryptoKey): Promise<Uint8Array> {
  const subtle = getSubtle();
  const raw = await subtle.exportKey('raw', key);
  return new Uint8Array(raw);
}

/**
 * Importa 32 bytes brutos como uma CryptoKey AES-256-GCM (não-extractable por padrão).
 */
export async function importRawAesKey(
  rawBytes: Uint8Array,
  extractable = false
): Promise<CryptoKey> {
  if (rawBytes.byteLength !== AES_KEY_BYTE_LENGTH) {
    throw new CryptoError(
      'INVALID_FORMAT',
      `Tamanho de chave AES inválido: esperado ${AES_KEY_BYTE_LENGTH} bytes.`
    );
  }
  const subtle = getSubtle();
  return subtle.importKey(
    'raw',
    toArrayBuffer(rawBytes),
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

/**
 * Deriva uma chave KEK (Key Encryption Key) AES-256-GCM a partir de uma senha ou PIN
 * usando PBKDF2-HMAC-SHA256. A chave derivada nunca é extractable.
 */
export async function deriveKeyFromSecret(
  secret: string,
  salt: Uint8Array,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const subtle = getSubtle();
  // Normalização NFKC evita falhas entre teclados/SOs com caracteres acentuados
  const secretBytes = textEncoder.encode(secret.normalize('NFKC'));
  try {
    const baseKey = await subtle.importKey(
      'raw',
      toArrayBuffer(secretBytes),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    return await subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: toArrayBuffer(salt),
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    wipeBytes(secretBytes);
  }
}

/**
 * Criptografa um buffer arbitrário usando AES-256-GCM e retorna o envelope binário MVEC.
 *
 * @param plaintext Dados em texto claro / binário original.
 * @param key Chave AES-256-GCM em memória.
 * @param aad Contexto autenticado opcional (ex.: `myvault:v1:blob:<id>`) para evitar troca de blocos.
 */
export async function encryptBytes(
  plaintext: Uint8Array,
  key: CryptoKey,
  aad?: string
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = randomBytes(IV_BYTE_LENGTH);
  const additionalData = aad ? toArrayBuffer(textEncoder.encode(aad)) : undefined;

  const ciphertextBuf = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      ...(additionalData ? { additionalData } : {}),
      tagLength: 128,
    },
    key,
    toArrayBuffer(plaintext)
  );

  const ciphertext = new Uint8Array(ciphertextBuf);
  const output = new Uint8Array(MVEC_HEADER_LENGTH + ciphertext.byteLength);
  output.set(MVEC_MAGIC, 0);
  output[4] = MVEC_VERSION;
  output.set(iv, 5);
  output.set(ciphertext, MVEC_HEADER_LENGTH);
  return output;
}

/**
 * Descriptografa um envelope binário MVEC com AES-256-GCM.
 * Falha com `CryptoError('INVALID_PASSWORD_OR_CORRUPTED')` se a chave, AAD ou tag de
 * autenticação forem inválidos (garantia de integridade e autenticidade).
 */
export async function decryptBytes(
  envelope: Uint8Array,
  key: CryptoKey,
  aad?: string
): Promise<Uint8Array> {
  if (envelope.byteLength < MVEC_HEADER_LENGTH + 16) {
    throw new CryptoError('INVALID_FORMAT', 'Envelope criptográfico truncado ou inválido.');
  }

  for (let i = 0; i < MVEC_MAGIC.length; i++) {
    if (envelope[i] !== MVEC_MAGIC[i]) {
      throw new CryptoError(
        'INVALID_FORMAT',
        'Cabeçalho MVEC ausente — o arquivo não está no formato criptografado do MyVault.'
      );
    }
  }

  const version = envelope[4];
  if (version !== MVEC_VERSION) {
    throw new CryptoError(
      'UNSUPPORTED_VERSION',
      `Versão de envelope criptográfico não suportada: v${version}.`
    );
  }

  const iv = envelope.subarray(5, 5 + IV_BYTE_LENGTH);
  const ciphertext = envelope.subarray(MVEC_HEADER_LENGTH);
  const additionalData = aad ? toArrayBuffer(textEncoder.encode(aad)) : undefined;

  const subtle = getSubtle();
  try {
    const plainBuf = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        ...(additionalData ? { additionalData } : {}),
        tagLength: 128,
      },
      key,
      toArrayBuffer(ciphertext)
    );
    return new Uint8Array(plainBuf);
  } catch (err) {
    throw new CryptoError(
      'INVALID_PASSWORD_OR_CORRUPTED',
      'Falha na autenticação AES-GCM: senha incorreta ou dados adulterados/corrompidos.',
      err
    );
  }
}

/**
 * Criptografa um objeto JSON para envelope MVEC em Base64 ou Uint8Array.
 */
export async function encryptJson<T>(
  data: T,
  key: CryptoKey,
  aad?: string
): Promise<Uint8Array> {
  const bytes = textEncoder.encode(JSON.stringify(data));
  return encryptBytes(bytes, key, aad);
}

/**
 * Descriptografa um envelope MVEC de volta para objeto tipado.
 */
export async function decryptJson<T>(
  envelope: Uint8Array,
  key: CryptoKey,
  aad?: string
): Promise<T> {
  const bytes = await decryptBytes(envelope, key, aad);
  const json = textDecoder.decode(bytes);
  return JSON.parse(json) as T;
}

/**
 * Encapsula (wrap) uma chave simétrica (ex.: MVK ou FolderKey) usando uma KEK derivada.
 */
export async function wrapSymmetricKey(
  keyToWrap: CryptoKey,
  kek: CryptoKey,
  aad: string
): Promise<string> {
  const raw = await exportRawKey(keyToWrap);
  try {
    const wrapped = await encryptBytes(raw, kek, aad);
    return bytesToBase64(wrapped);
  } finally {
    wipeBytes(raw);
  }
}

/**
 * Desencapsula (unwrap) uma chave simétrica e a importa como CryptoKey em memória.
 */
export async function unwrapSymmetricKey(
  wrappedBase64: string,
  kek: CryptoKey,
  aad: string,
  extractable = false
): Promise<CryptoKey> {
  const envelope = base64ToBytes(wrappedBase64);
  const raw = await decryptBytes(envelope, kek, aad);
  try {
    return await importRawAesKey(raw, extractable);
  } finally {
    wipeBytes(raw);
  }
}

/**
 * Gera uma Chave de Recuperação (Recovery Key) de alta entropia (~198 bits)
 * em formato legível de 8 blocos de 5 caracteres sem caracteres ambíguos.
 * Exemplo: `7H4KM-9PQ2V-X8W3N-R6TYZ-5BCDE-FGHJK-MNPQR-STVWX`
 */
export function generateRecoveryKey(): string {
  // 40 caracteres de um alfabeto de 31 símbolos => log2(31^40) ≈ 198 bits de entropia
  const chars: string[] = [];
  const limit = 256 - (256 % RECOVERY_ALPHABET.length); // Evita viés de módulo (rejection sampling)

  while (chars.length < 40) {
    const batch = randomBytes(64);
    for (let i = 0; i < batch.length && chars.length < 40; i++) {
      if (batch[i] < limit) {
        chars.push(RECOVERY_ALPHABET[batch[i] % RECOVERY_ALPHABET.length]);
      }
    }
  }

  const groups: string[] = [];
  for (let i = 0; i < 40; i += 5) {
    groups.push(chars.slice(i, i + 5).join(''));
  }
  return groups.join('-');
}

/**
 * Normaliza uma Recovery Key digitada pelo usuário (ignora espaços, hífens e caixa).
 */
export function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Avalia a força de uma Master Password ou PIN para orientar o usuário na UI.
 */
export function evaluateSecretStrength(secret: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  isPin: boolean;
  hint: string;
} {
  const trimmed = secret.trim();
  const isPin = /^\d+$/.test(trimmed);

  if (trimmed.length === 0) {
    return { score: 0, label: 'Vazia', isPin: false, hint: 'Digite uma senha forte ou PIN de 6+ dígitos.' };
  }

  if (isPin) {
    const uniqueDigits = new Set(trimmed).size;
    if (trimmed.length < 6) {
      return { score: 1, label: 'PIN curto', isPin: true, hint: 'Use pelo menos 6 dígitos para PIN.' };
    }
    if (uniqueDigits <= 2 || /^012345|123456|654321|987654/.test(trimmed)) {
      return { score: 1, label: 'PIN previsível', isPin: true, hint: 'Evite sequências ou dígitos repetidos.' };
    }
    if (trimmed.length >= 8 && uniqueDigits >= 5) {
      return { score: 3, label: 'PIN forte', isPin: true, hint: 'Bom PIN. Para máxima proteção, considere frase-senha.' };
    }
    return { score: 2, label: 'PIN aceitável', isPin: true, hint: 'Adicione mais dígitos ou letras para maior entropia.' };
  }

  let classes = 0;
  if (/[a-z]/.test(trimmed)) classes++;
  if (/[A-Z]/.test(trimmed)) classes++;
  if (/\d/.test(trimmed)) classes++;
  if (/[^a-zA-Z0-9]/.test(trimmed)) classes++;

  if (trimmed.length < 8) {
    return { score: 1, label: 'Fraca', isPin: false, hint: 'Use pelo menos 10 caracteres variados.' };
  }
  if (trimmed.length >= 14 && classes >= 3) {
    return { score: 4, label: 'Excelente', isPin: false, hint: 'Alta entropia para criptografia zero-knowledge.' };
  }
  if (trimmed.length >= 10 && classes >= 3) {
    return { score: 3, label: 'Forte', isPin: false, hint: 'Boa combinação de comprimento e caracteres.' };
  }
  return { score: 2, label: 'Média', isPin: false, hint: 'Misture maiúsculas, números e símbolos ou use uma frase longa.' };
}
