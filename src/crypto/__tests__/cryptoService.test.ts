import { describe, expect, it } from 'vitest';
import {
  CryptoError,
  decryptBytes,
  decryptJson,
  deriveKeyFromSecret,
  encryptBytes,
  encryptJson,
  evaluateSecretStrength,
  generateAesKey,
  generateRecoveryKey,
  normalizeRecoveryKey,
  randomBytes,
  sha256Hex,
} from '../cryptoService';
import { KeyManager } from '../keyManager';

const FAST_ITERATIONS = 10_000;

describe('cryptoService — AES-256-GCM & PBKDF2-SHA256', () => {
  it('cifra e decifra bytes binários com integridade e IV aleatório único', async () => {
    const key = await generateAesKey(false);
    const plaintext = new TextEncoder().encode('Segredo pessoal MyVault — teste AES-256-GCM');
    const aad = 'myvault:v1:blob:item-001';

    const env1 = await encryptBytes(plaintext, key, aad);
    const env2 = await encryptBytes(plaintext, key, aad);

    // IVs aleatórios garantem ciphertexts distintos para o mesmo plaintext
    expect(env1).not.toEqual(env2);

    const dec1 = await decryptBytes(env1, key, aad);
    const dec2 = await decryptBytes(env2, key, aad);
    expect(dec1).toEqual(plaintext);
    expect(dec2).toEqual(plaintext);
  });

  it('rejeita adulteração de 1 bit no ciphertext (autenticação GCM)', async () => {
    const key = await generateAesKey(false);
    const plaintext = new TextEncoder().encode('Documento confidencial');
    const envelope = await encryptBytes(plaintext, key, 'myvault:v1:blob:doc-1');

    const tampered = new Uint8Array(envelope);
    tampered[tampered.length - 1] ^= 0x01; // Inverte 1 bit na tag/ciphertext

    await expect(decryptBytes(tampered, key, 'myvault:v1:blob:doc-1')).rejects.toThrow(CryptoError);
  });

  it('impede ataque de troca de arquivos via AAD divergente', async () => {
    const key = await generateAesKey(false);
    const payload = { name: 'passaporte.pdf', size: 12345 };
    const encrypted = await encryptJson(payload, key, 'myvault:v1:blob:item-A');

    // Tentar decifrar com AAD de outro item deve falhar
    await expect(decryptJson(encrypted, key, 'myvault:v1:blob:item-B')).rejects.toThrow(CryptoError);

    const valid = await decryptJson<typeof payload>(encrypted, key, 'myvault:v1:blob:item-A');
    expect(valid).toEqual(payload);
  });

  it('deriva chaves determinísticas com PBKDF2-SHA256 e rejeita senha incorreta', async () => {
    const salt = randomBytes(16);
    const rightKey = await deriveKeyFromSecret('MinhaSenhaForte#2026', salt, FAST_ITERATIONS);
    const wrongKey = await deriveKeyFromSecret('MinhaSenhaErrada#2026', salt, FAST_ITERATIONS);

    const data = new TextEncoder().encode('payload protegido por PBKDF2');
    const encrypted = await encryptBytes(data, rightKey);

    await expect(decryptBytes(encrypted, wrongKey)).rejects.toThrow(CryptoError);
    expect(await decryptBytes(encrypted, rightKey)).toEqual(data);
  });

  it('gera Recovery Key de alta entropia no formato esperado e normaliza entrada do usuário', () => {
    const rk = generateRecoveryKey();
    expect(rk.split('-')).toHaveLength(8);
    expect(rk.replace(/-/g, '')).toHaveLength(40);
    // Sem caracteres ambíguos (0, O, 1, I, L)
    expect(rk).not.toMatch(/[0O1IL]/);

    expect(normalizeRecoveryKey(`  ${rk.toLowerCase()}  `)).toBe(rk.replace(/-/g, ''));
  });

  it('calcula SHA-256 determinístico e avalia força de senhas/PINs', async () => {
    const hash = await sha256Hex(new TextEncoder().encode('myvault'));
    expect(hash).toHaveLength(64);
    expect(evaluateSecretStrength('123456').score).toBe(1);
    expect(evaluateSecretStrength('C0fre!Pessoal#ZeroKnowledge2026').score).toBe(4);
  });
});

describe('KeyManager — Envelope Encryption, Recovery Kit e Pastas Isoladas', () => {
  it('cria cofre, desbloqueia com senha, bloqueia e recupera via Recovery Kit', async () => {
    const km = new KeyManager();
    const { header, recoveryKey } = await km.initializeNewVault('SenhaInicial!99', FAST_ITERATIONS);

    expect(km.isUnlocked).toBe(true);
    const secret = new TextEncoder().encode('dado do cofre');
    const encrypted = await encryptBytes(secret, km.getMasterKey());

    // Bloqueia e garante que a chave sumiu da memória
    km.lockAll();
    expect(km.isUnlocked).toBe(false);
    expect(() => km.getMasterKey()).toThrow();

    // Senha errada falha
    await expect(km.unlockWithPassword(header, 'SenhaErrada')).rejects.toThrow(CryptoError);

    // Senha correta desbloqueia e decifra o mesmo dado
    await km.unlockWithPassword(header, 'SenhaInicial!99');
    expect(await decryptBytes(encrypted, km.getMasterKey())).toEqual(secret);

    // Recuperação via Recovery Kit redefine a Master Password preservando a mesma MVK
    km.lockAll();
    const updatedHeader = await km.recoverWithRecoveryKey(header, recoveryKey, 'NovaSenhaRecuperada!42');
    expect(await decryptBytes(encrypted, km.getMasterKey())).toEqual(secret);

    km.lockAll();
    await expect(km.unlockWithPassword(updatedHeader, 'SenhaInicial!99')).rejects.toThrow(CryptoError);
    await km.unlockWithPassword(updatedHeader, 'NovaSenhaRecuperada!42');
    expect(await decryptBytes(encrypted, km.getMasterKey())).toEqual(secret);
  });

  it('isola chaves de pastas protegidas da Master Vault Key', async () => {
    const km = new KeyManager();
    await km.initializeNewVault('Master#12345', FAST_ITERATIONS);

    const { protection, folderKey } = await km.createFolderProtection(
      'folder-secret',
      'PinPasta9876',
      FAST_ITERATIONS
    );

    const secretBytes = new TextEncoder().encode('foto ultra privada');
    const encryptedWithFolderKey = await encryptBytes(secretBytes, folderKey, 'myvault:v1:blob:f1');

    // A Master Key NÃO consegue decifrar o item da pasta protegida!
    await expect(
      decryptBytes(encryptedWithFolderKey, km.getMasterKey(), 'myvault:v1:blob:f1')
    ).rejects.toThrow(CryptoError);

    // Rebloqueia apenas a pasta; cofre principal continua aberto
    km.lockFolder('folder-secret');
    expect(km.isUnlocked).toBe(true);
    expect(km.isFolderUnlocked('folder-secret')).toBe(false);

    // Senha errada da pasta falha; senha correta desbloqueia
    await expect(km.unlockFolder('folder-secret', protection, 'PinErrado')).rejects.toThrow(CryptoError);
    const restoredFk = await km.unlockFolder('folder-secret', protection, 'PinPasta9876');
    expect(await decryptBytes(encryptedWithFolderKey, restoredFk, 'myvault:v1:blob:f1')).toEqual(
      secretBytes
    );
  });
});
