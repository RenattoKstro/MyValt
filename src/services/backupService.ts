/**
 * Gerenciador de Backups Locais Criptografados (`.myvault`).
 *
 * Formato binário verificável `MYVAULT1`:
 *   [0..7]          Magic ASCII "MYVAULT1" (8 bytes)
 *   [8..11]         Tamanho em bytes do índice JSON (uint32 Big-Endian)
 *   [12..12+L-1]    Índice JSON UTF-8 contendo:
 *                     - formatVersion: 1
 *                     - exportedAt, vaultId
 *                     - header (VaultHeader público)
 *                     - manifestBase64 (manifesto criptografado com MVK)
 *                     - blobs: [{ name, byteOffset, byteLength, sha256 }]
 *                     - payloadSha256: SHA-256 de todo o bloco binário concatenado
 *   [12+L..fim]     Bytes brutos concatenados de todos os blobs e miniaturas já criptografados.
 *
 * Nenhum dado em plaintext é gravado no arquivo `.myvault`.
 */

import { base64ToBytes, bytesToBase64, sha256Hex } from '../crypto/cryptoService';
import type { VaultHeader } from '../types/vault';

const BACKUP_MAGIC = new Uint8Array([0x4d, 0x59, 0x56, 0x41, 0x55, 0x4c, 0x54, 0x31]); // "MYVAULT1"
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface BackupBlobDescriptor {
  name: string;
  byteOffset: number;
  byteLength: number;
  sha256: string;
}

export interface BackupIndexMetadata {
  formatVersion: 1;
  exportedAt: string;
  vaultId: string;
  header: VaultHeader;
  manifestBase64: string;
  blobs: BackupBlobDescriptor[];
  payloadSha256: string;
}

export interface ParsedBackupPackage {
  metadata: BackupIndexMetadata;
  manifestBytes: Uint8Array;
  blobs: Array<{ name: string; data: Uint8Array; sha256: string }>;
  totalBytes: number;
}

export class BackupVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupVerificationError';
  }
}

/**
 * Empacota o cabeçalho, manifesto criptografado e todos os blobs criptografados em um
 * arquivo `.myvault` único com checksums SHA-256 individuais e global.
 */
export async function createEncryptedBackupPackage(params: {
  header: VaultHeader;
  manifestBytes: Uint8Array;
  blobs: Array<{ name: string; data: Uint8Array }>;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{ bytes: Uint8Array; payloadSha256: string; blobCount: number }> {
  const { header, manifestBytes, blobs, onProgress } = params;

  const descriptors: BackupBlobDescriptor[] = [];
  let totalPayloadBytes = 0;

  for (let i = 0; i < blobs.length; i++) {
    const entry = blobs[i];
    onProgress?.(i + 1, blobs.length + 1, `Calculando SHA-256 (${entry.name})`);
    const digest = await sha256Hex(entry.data);
    descriptors.push({
      name: entry.name,
      byteOffset: totalPayloadBytes,
      byteLength: entry.data.byteLength,
      sha256: digest,
    });
    totalPayloadBytes += entry.data.byteLength;
  }

  const payload = new Uint8Array(totalPayloadBytes);
  let cursor = 0;
  for (const entry of blobs) {
    payload.set(entry.data, cursor);
    cursor += entry.data.byteLength;
  }

  onProgress?.(blobs.length + 1, blobs.length + 1, 'Selando pacote .myvault com SHA-256');
  const payloadSha256 = await sha256Hex(payload);

  const indexMeta: BackupIndexMetadata = {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    vaultId: header.vaultId,
    header,
    manifestBase64: bytesToBase64(manifestBytes),
    blobs: descriptors,
    payloadSha256,
  };

  const metaBytes = textEncoder.encode(JSON.stringify(indexMeta));
  const totalSize = BACKUP_MAGIC.byteLength + 4 + metaBytes.byteLength + payload.byteLength;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  output.set(BACKUP_MAGIC, 0);
  view.setUint32(8, metaBytes.byteLength, false); // Big-endian
  output.set(metaBytes, 12);
  output.set(payload, 12 + metaBytes.byteLength);

  return { bytes: output, payloadSha256, blobCount: blobs.length };
}

/**
 * Lê e valida integralmente um pacote `.myvault`, verificando magic bytes,
 * checksum SHA-256 do payload completo e SHA-256 individual de cada blob.
 */
export async function parseAndVerifyBackupPackage(
  packageBytes: Uint8Array,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<ParsedBackupPackage> {
  if (packageBytes.byteLength < 16) {
    throw new BackupVerificationError('Arquivo .myvault truncado ou corrompido.');
  }

  for (let i = 0; i < BACKUP_MAGIC.byteLength; i++) {
    if (packageBytes[i] !== BACKUP_MAGIC[i]) {
      throw new BackupVerificationError('Assinatura MYVAULT1 ausente — arquivo não é um backup válido.');
    }
  }

  const view = new DataView(packageBytes.buffer, packageBytes.byteOffset, packageBytes.byteLength);
  const metaLength = view.getUint32(8, false);
  const payloadStart = 12 + metaLength;

  if (metaLength === 0 || payloadStart > packageBytes.byteLength) {
    throw new BackupVerificationError('Cabeçalho de metadados do pacote .myvault está corrompido.');
  }

  let metadata: BackupIndexMetadata;
  try {
    const metaJson = textDecoder.decode(packageBytes.subarray(12, payloadStart));
    metadata = JSON.parse(metaJson) as BackupIndexMetadata;
  } catch {
    throw new BackupVerificationError('Índice JSON do backup .myvault inválido.');
  }

  if (metadata.formatVersion !== 1 || metadata.header?.magic !== 'MYVAULT_HEADER') {
    throw new BackupVerificationError('Versão ou estrutura de backup .myvault não suportada.');
  }

  const payloadSlice = packageBytes.subarray(payloadStart);
  const actualPayloadSha = await sha256Hex(payloadSlice);
  if (actualPayloadSha !== metadata.payloadSha256) {
    throw new BackupVerificationError(
      'Checksum SHA-256 global divergente! O arquivo .myvault foi alterado ou corrompido.'
    );
  }

  const manifestBytes = base64ToBytes(metadata.manifestBase64);
  if (metadata.header.manifestChecksum) {
    const manifestSha = await sha256Hex(manifestBytes);
    if (manifestSha !== metadata.header.manifestChecksum) {
      throw new BackupVerificationError(
        'Checksum SHA-256 do manifesto criptografado não confere com o cabeçalho.'
      );
    }
  }

  const verifiedBlobs: Array<{ name: string; data: Uint8Array; sha256: string }> = [];
  for (let i = 0; i < metadata.blobs.length; i++) {
    const desc = metadata.blobs[i];
    onProgress?.(i + 1, metadata.blobs.length, `Verificando integridade (${desc.name})`);

    const end = desc.byteOffset + desc.byteLength;
    if (desc.byteOffset < 0 || end > payloadSlice.byteLength) {
      throw new BackupVerificationError(`Deslocamento inválido para o blob ${desc.name}.`);
    }

    const data = new Uint8Array(payloadSlice.subarray(desc.byteOffset, end));
    const blobSha = await sha256Hex(data);
    if (blobSha !== desc.sha256) {
      throw new BackupVerificationError(
        `Falha de integridade SHA-256 no blob ${desc.name}. Restauração abortada.`
      );
    }
    verifiedBlobs.push({ name: desc.name, data, sha256: blobSha });
  }

  return {
    metadata,
    manifestBytes,
    blobs: verifiedBlobs,
    totalBytes: packageBytes.byteLength,
  };
}
