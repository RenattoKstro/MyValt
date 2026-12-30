import { describe, expect, it } from 'vitest';
import { InMemoryStorageAdapter } from '../../storage/storageAdapter';
import { canMoveFolderTo } from '../../utils/dnd';
import { BackupVerificationError } from '../backupService';
import { VaultEngine } from '../vaultEngine';

const FAST_ITERATIONS = 10_000;

const NO_THUMB_SETTINGS = {
  enableThumbnails: false,
  thumbnailQuality: 'medium' as const,
  thumbnailMaxDimension: 320 as const,
};

function makeFile(name: string, content: string, type = 'text/plain'): File {
  return new File([content], name, { type });
}

describe('VaultEngine — Zero-Knowledge, Cofre Aninhado, Rotação com Rollback e Backup .myvault', () => {
  it('envia arquivos com zero vazamento de nomes ou conteúdo em texto puro no storage', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('MasterZeroKnowledge!1', FAST_ITERATIONS);
    const file = makeFile('extrato-bancario-secreto.txt', 'CONTEUDO_SECRETO_123456');
    const uploaded = await engine.uploadFile(file, null, NO_THUMB_SETTINGS);

    // Inspeciona todos os arquivos gravados no backend opaco
    const storedFiles = await storage.listFiles();
    for (const entry of storedFiles) {
      expect(entry.name).not.toContain('extrato-bancario-secreto');
      const raw = await storage.readFile(entry.name);
      const rawText = new TextDecoder('utf-8', { fatal: false }).decode(raw ?? new Uint8Array());
      expect(rawText).not.toContain('CONTEUDO_SECRETO_123456');
      expect(rawText).not.toContain('extrato-bancario-secreto.txt');
    }

    // Descriptografia sob demanda devolve exatamente o conteúdo original
    const decrypted = await engine.decryptItemContent(uploaded.id);
    expect(new TextDecoder().decode(decrypted.bytes)).toBe('CONTEUDO_SECRETO_123456');
    expect(decrypted.fileName).toBe('extrato-bancario-secreto.txt');
  });

  it('isola pastas com senha individual e re-criptografa ao mover arquivo entre Raiz e Pasta Protegida', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('MasterPass!2026', FAST_ITERATIONS);
    const protectedFolder = await engine.createFolder({
      name: 'Cofre Secreto',
      password: 'FolderSecret#77',
    });

    // Envia arquivo na raiz (cifrado com MVK) e move para a pasta protegida (re-cifrado com FolderKey)
    const rootItem = await engine.uploadFile(
      makeFile('nota-privada.md', 'Segredo movido para pasta com senha'),
      null,
      NO_THUMB_SETTINGS
    );
    const normalRootItem = await engine.uploadFile(
      makeFile('arquivo-comum.txt', 'Visivel em Todos os arquivos'),
      null,
      NO_THUMB_SETTINGS
    );
    await engine.moveItem(rootItem.id, protectedFolder.id);

    // Subpasta dentro da pasta protegida também deve ficar isolada de "Todos os arquivos"
    const nestedSubfolder = await engine.createFolder({
      name: 'Subpasta Interna',
      parentId: protectedFolder.id,
    });
    const subItem = await engine.uploadFile(
      makeFile('item-subpasta.txt', 'Dentro de subpasta de pasta protegida'),
      nestedSubfolder.id,
      NO_THUMB_SETTINGS
    );

    // MESMO COM A PASTA PROTEGIDA DESBLOQUEADA, seus itens e subpastas NUNCA aparecem em "Todos os arquivos"
    const allWhileUnlocked = engine.getAccessibleItems('ALL');
    expect(allWhileUnlocked.map((i) => i.id)).toEqual([normalRootItem.id]);

    // Ao rebloquear a pasta, o item e a subpasta ficam inacessíveis e não podem ser decifrados
    engine.lockFolder(protectedFolder.id);
    expect(engine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([normalRootItem.id]);
    expect(engine.getAccessibleItems(protectedFolder.id)).toHaveLength(0);
    expect(engine.getAccessibleItems(nestedSubfolder.id)).toHaveLength(0);
    await expect(engine.decryptItemContent(rootItem.id)).rejects.toThrow();
    await expect(engine.decryptItemContent(subItem.id)).rejects.toThrow();

    // Desbloqueando com a senha correta da pasta, os itens só aparecem dentro da própria pasta (nunca em ALL)
    await engine.unlockFolder(protectedFolder.id, 'FolderSecret#77');
    expect(engine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([normalRootItem.id]);

    const accessible = engine.getAccessibleItems(protectedFolder.id);
    expect(accessible).toHaveLength(1);
    expect(accessible[0].meta.name).toBe('nota-privada.md');
    expect(accessible[0].isFromProtectedFolder).toBe(true);

    const decrypted = await engine.decryptItemContent(rootItem.id);
    expect(new TextDecoder().decode(decrypted.bytes)).toBe('Segredo movido para pasta com senha');
  });

  it('altera Master Password com re-criptografia em lote e faz ROLLBACK seguro em caso de falha', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('SenhaAntiga#11', FAST_ITERATIONS);
    const itemA = await engine.uploadFile(makeFile('a.txt', 'Conteudo A'), null, NO_THUMB_SETTINGS);
    const itemB = await engine.uploadFile(makeFile('b.txt', 'Conteudo B'), null, NO_THUMB_SETTINGS);

    // 1. Simula erro de rede/storage no meio da rotação -> deve executar rollback automático
    storage.failNextWritePattern = new RegExp(`blob_${itemB.id}_r`);
    await expect(
      engine.changeMasterPassword('SenhaAntiga#11', 'SenhaNova#22')
    ).rejects.toThrow(/rollback/i);

    // Verifica que nenhum blob staged órfão sobrou e a senha antiga continua abrindo tudo
    const reportAfterRollback = await engine.checkIntegrity();
    expect(reportAfterRollback.healthy).toBe(true);
    expect(reportAfterRollback.orphanBlobs).toHaveLength(0);

    engine.lock();
    await engine.unlock('SenhaAntiga#11');
    expect(new TextDecoder().decode((await engine.decryptItemContent(itemA.id)).bytes)).toBe('Conteudo A');
    expect(new TextDecoder().decode((await engine.decryptItemContent(itemB.id)).bytes)).toBe('Conteudo B');

    // 2. Agora executa a rotação completa sem falhas
    const { reencryptedItemsCount } = await engine.changeMasterPassword(
      'SenhaAntiga#11',
      'SenhaNova#22'
    );
    expect(reencryptedItemsCount).toBe(2);

    // Bloqueia: senha antiga não abre mais; senha nova abre e decifra ambos os itens
    engine.lock();
    await expect(engine.unlock('SenhaAntiga#11')).rejects.toThrow();
    await engine.unlock('SenhaNova#22');

    expect(new TextDecoder().decode((await engine.decryptItemContent(itemA.id)).bytes)).toBe('Conteudo A');
    expect(new TextDecoder().decode((await engine.decryptItemContent(itemB.id)).bytes)).toBe('Conteudo B');

    const finalIntegrity = await engine.checkIntegrity();
    expect(finalIntegrity.healthy).toBe(true);
  });

  it('exporta e importa Backup Local Criptografado (.myvault) com verificação SHA-256 e detecta corrupção', async () => {
    const sourceStorage = new InMemoryStorageAdapter();
    const sourceEngine = new VaultEngine(sourceStorage);

    await sourceEngine.createVault('BackupMaster!88', FAST_ITERATIONS);
    const item = await sourceEngine.uploadFile(
      makeFile('chaves.txt', 'conteudo-do-backup-verificavel'),
      null,
      NO_THUMB_SETTINGS
    );

    const exported = await sourceEngine.exportBackup();
    expect(exported.blobCount).toBe(1);
    expect(exported.payloadSha256).toHaveLength(64);

    // Corrompe 1 byte do pacote .myvault -> restauração deve falhar com BackupVerificationError
    const corruptedPackage = new Uint8Array(exported.bytes);
    corruptedPackage[corruptedPackage.length - 1] ^= 0xff;
    const destStorageCorrupt = new InMemoryStorageAdapter();
    const destEngineCorrupt = new VaultEngine(destStorageCorrupt);
    await expect(destEngineCorrupt.importBackup(corruptedPackage)).rejects.toThrow(
      BackupVerificationError
    );

    // Importa pacote íntegro em um novo armazenamento limpo e desbloqueia
    const destStorage = new InMemoryStorageAdapter();
    const destEngine = new VaultEngine(destStorage);
    const imported = await destEngine.importBackup(exported.bytes);
    expect(imported.restoredBlobs).toBe(1);

    await destEngine.unlock('BackupMaster!88');
    const restoredContent = await destEngine.decryptItemContent(item.id);
    expect(new TextDecoder().decode(restoredContent.bytes)).toBe('conteudo-do-backup-verificavel');
  });

  it('detecta e limpa arquivos órfãos no armazenamento', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('OrphanTest!99', FAST_ITERATIONS);
    await storage.writeFile('blob_fantasma_orfao.mvb', new Uint8Array([1, 2, 3, 4]));

    const report = await engine.checkIntegrity();
    expect(report.healthy).toBe(false);
    expect(report.orphanBlobs.map((o) => o.name)).toContain('blob_fantasma_orfao.mvb');

    const cleaned = await engine.deleteOrphanFiles(report.orphanBlobs.map((o) => o.name));
    expect(cleaned).toBe(1);

    const afterClean = await engine.checkIntegrity();
    expect(afterClean.healthy).toBe(true);
  });

  it('sincroniza novos arquivos entre computador e celular e faz merge seguro em envios concorrentes', async () => {
    const sharedCloud = new InMemoryStorageAdapter();
    const pcEngine = new VaultEngine(sharedCloud);
    const mobileEngine = new VaultEngine(sharedCloud);

    // 1. PC cria o cofre e envia a foto 1
    await pcEngine.createVault('MultiDevice!2026', FAST_ITERATIONS);
    const foto1 = await pcEngine.uploadFile(
      makeFile('foto-pc-1.jpg', 'bytes-foto-1', 'image/jpeg'),
      null,
      NO_THUMB_SETTINGS
    );

    // 2. Celular desbloqueia o mesmo cofre e vê a foto 1 imediatamente
    await mobileEngine.unlock('MultiDevice!2026');
    expect(mobileEngine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([foto1.id]);

    // 3. Enquanto o celular continua aberto, o PC envia a foto 2
    const foto2 = await pcEngine.uploadFile(
      makeFile('foto-pc-2.jpg', 'bytes-foto-2', 'image/jpeg'),
      null,
      NO_THUMB_SETTINGS
    );

    // Celular executa syncFromRemote() e recebe a foto 2
    const syncRes = await mobileEngine.syncFromRemote();
    expect(syncRes.updated).toBe(true);
    expect(syncRes.addedItems).toBe(1);
    expect(mobileEngine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([foto1.id, foto2.id]);

    // 4. Envio concorrente: PC envia foto 3 e celular (sem sincronizar antes) envia foto 4
    const foto3 = await pcEngine.uploadFile(
      makeFile('foto-pc-3.jpg', 'bytes-foto-3', 'image/jpeg'),
      null,
      NO_THUMB_SETTINGS
    );
    const foto4 = await mobileEngine.uploadFile(
      makeFile('foto-celular-4.jpg', 'bytes-foto-4', 'image/jpeg'),
      null,
      NO_THUMB_SETTINGS
    );

    // O merge anti-sobrescrita garante que AMBAS (foto 3 e foto 4) foram preservadas!
    expect(mobileEngine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([
      foto1.id,
      foto2.id,
      foto4.id,
      foto3.id,
    ]);

    await pcEngine.syncFromRemote();
    const pcIds = new Set(pcEngine.getAccessibleItems('ALL').map((i) => i.id));
    expect(pcIds).toEqual(new Set([foto1.id, foto2.id, foto3.id, foto4.id]));
  });

  it('move e exclui vários arquivos em lote com 1 gravação de manifesto e valida ciclos ao arrastar pastas', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('BatchAndDnd!2026', FAST_ITERATIONS);
    const folderA = await engine.createFolder({ name: 'Pasta A' });
    const folderB = await engine.createFolder({ name: 'Pasta B', parentId: folderA.id });
    const protectedC = await engine.createFolder({ name: 'Cofre C', password: 'PinC#99' });

    // Valida regras de Drag & Drop de pastas (evita ciclo A -> B e auto-drop A -> A)
    const folders = engine.getFolders();
    expect(canMoveFolderTo(folders, folderA.id, folderA.id)).toBe(false);
    expect(canMoveFolderTo(folders, folderA.id, folderB.id)).toBe(false);
    expect(canMoveFolderTo(folders, folderB.id, null)).toBe(true);
    expect(canMoveFolderTo(folders, folderA.id, protectedC.id)).toBe(true);

    // Move Pasta B para a raiz via moveFolder
    await engine.moveFolder(folderB.id, null);
    expect(engine.getFolderById(folderB.id)?.parentId).toBeNull();

    // Envia 3 arquivos na raiz e move 2 em lote para a pasta protegida Cofre C
    const f1 = await engine.uploadFile(makeFile('1.txt', 'um'), null, NO_THUMB_SETTINGS);
    const f2 = await engine.uploadFile(makeFile('2.txt', 'dois'), null, NO_THUMB_SETTINGS);
    const f3 = await engine.uploadFile(makeFile('3.txt', 'tres'), null, NO_THUMB_SETTINGS);

    const versionBeforeMove = engine.getHeader()!.manifestVersion;
    const moved = await engine.moveItems([f1.id, f2.id], protectedC.id);
    expect(moved).toBe(2);
    // Apenas 1 incremento de versão do manifesto para mover o lote inteiro!
    expect(engine.getHeader()!.manifestVersion).toBe(versionBeforeMove + 1);
    expect(engine.getAccessibleItems(protectedC.id)).toHaveLength(2);
    expect(engine.getAccessibleItems(null).map((i) => i.id)).toEqual([f3.id]);

    // Exclui os 2 arquivos da pasta protegida em lote
    const deleted = await engine.deleteItems([f1.id, f2.id]);
    expect(deleted).toBe(2);
    expect(engine.getAccessibleItems(protectedC.id)).toHaveLength(0);
    expect((await engine.checkIntegrity()).healthy).toBe(true);
  });

  it('abre modo chamariz (App de Notas) com PIN Falso sem carregar chaves reais e persiste notas cifradas', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new VaultEngine(storage);

    await engine.createVault('MasterReal!2026', FAST_ITERATIONS);
    const realFile = await engine.uploadFile(
      makeFile('contrato-real.txt', 'CONTEUDO_CONFIDENCIAL_REAL'),
      null,
      NO_THUMB_SETTINGS
    );

    // Rejeita PIN Falso igual à Master Password real
    await expect(engine.configureDecoyPin('MasterReal!2026')).rejects.toThrow(/igual/i);

    // Configura PIN Falso 4321
    await engine.configureDecoyPin('4321');
    expect(engine.hasDecoyPin()).toBe(true);

    // Garante que o PIN Falso e o texto das notas NÃO estão em texto puro no cabeçalho salvo
    const rawHeaderBytes = await storage.readFile('myvault.header.json');
    const rawHeaderText = new TextDecoder().decode(rawHeaderBytes!);
    expect(rawHeaderText).not.toContain('4321');
    expect(rawHeaderText).not.toContain('Lista de compras');

    // Bloqueia e entra com o PIN Falso
    engine.lock();
    const mode = await engine.unlockOrEnterDecoy('4321');
    expect(mode).toBe('decoy');
    // Chave real do cofre NÃO pode estar carregada na memória!
    expect(engine.isUnlocked).toBe(false);
    expect(engine.keyManager.isUnlocked).toBe(false);
    expect(engine.getAccessibleItems('ALL')).toHaveLength(0);

    // Notas padrão carregadas e editáveis
    const notes = engine.getDecoyNotes();
    expect(notes.length).toBeGreaterThanOrEqual(3);
    const addedNote = {
      id: 'nota-teste-1',
      title: 'Receita de bolo',
      content: 'Farinha, ovos e açúcar',
      tag: 'Pessoal' as const,
      pinned: true,
      updatedAt: new Date().toISOString(),
    };
    await engine.saveDecoyNotes([addedNote, ...notes]);

    // Trava e reabre com o PIN Falso -> nota nova persistiu!
    engine.lock();
    expect(await engine.unlockOrEnterDecoy('4321')).toBe('decoy');
    expect(engine.getDecoyNotes()[0].title).toBe('Receita de bolo');

    // Trava e abre com a Master Password real -> arquivos reais 100% intactos
    engine.lock();
    expect(await engine.unlockOrEnterDecoy('MasterReal!2026')).toBe('vault');
    expect(engine.isUnlocked).toBe(true);
    expect(engine.getAccessibleItems('ALL').map((i) => i.id)).toEqual([realFile.id]);

    // Desativa PIN Falso -> PIN antigo passa a ser rejeitado
    await engine.disableDecoyPin();
    expect(engine.hasDecoyPin()).toBe(false);
    engine.lock();
    await expect(engine.unlockOrEnterDecoy('4321')).rejects.toThrow();
  });
});
