# MyVault — Cofre Pessoal Zero-Knowledge no Google Drive

**MyVault** é um Web App pessoal de privacidade zero-knowledge (no estilo Gallery Vault) que usa o **Google Drive** (ou **IndexedDB local** para uso offline/self-hosted) apenas como armazenamento de blobs opacos criptografados.

Todos os arquivos, miniaturas e metadados sensíveis são criptografados localmente no navegador com **AES-256-GCM** e derivação de chave **PBKDF2-HMAC-SHA256 (600.000 iterações)** antes de qualquer envio.

---

## Principais Funcionalidades

- **Zero-Knowledge Real**:
  - Arquivos, miniaturas e manifesto interno são cifrados com **AES-256-GCM (256-bit, IV de 96 bits aleatório por operação, AAD vinculada ao ID do item)**.
  - Nomes de arquivos no Google Drive são 100% opacos (`blob_<uuid>.mvb`, `thumb_<uuid>.mvt`, `myvault.manifest.enc`).
  - Chaves criptográficas (`CryptoKey`) existem exclusivamente em memória RAM (não-extractable em execução) e são descartadas ao bloquear.
- **Autenticação & Auto-Lock**:
  - OAuth 2.0 via Google Identity Services (GIS) com escolha entre `drive.appdata` (pasta oculta dedicada ao app) ou pasta visível `MyVault_Vault` (`drive.file`).
  - **Modo Cofre Local (IndexedDB)** incluso para uso imediato sem servidor ou em redes corporativas restritas.
  - Auto-lock configurável (`1 min`, `5 min`, `15 min`, ou `Ao trocar de aba`) e bloqueio imediato (`Ctrl+Shift+L`).
- **Pastas com Senha Individual (Cofre Aninhado)**:
  - Criação, renomeação, movimentação e exclusão de pastas hierárquicas.
  - Cada pasta protegida gera sua própria chave AES-256 isolada (`FolderKey`) independente da Master Password — cifrando blobs, miniaturas e até mesmo os nomes/metadados dos itens nela contidos.
  - Mover arquivos entre pastas com chaves diferentes executa re-criptografia automática.
- **Visualização Rica sob Demanda**:
  - Visualizador nativo em memória para **imagens** (zoom e rotação), **vídeos**, **áudio**, **PDFs** e **texto/código**, com cache LRU em RAM e revogação automática de `blob:` URLs.
  - Miniaturas criptografadas com carregamento preguiçoso (*IntersectionObserver*).
  - Download descriptografado explícito e compartilhamento externo desativado por padrão.
- **Backups `.myvault`, Integridade & Recovery Kit**:
  - Geração obrigatória de **Recovery Kit** (256-bit KEK) na criação do cofre e após rotação de senha.
  - Exportação/importação de pacote binário criptografado `.myvault` com verificação integral **SHA-256** (global e por blob).
  - Auditoria de integridade e limpeza de arquivos órfãos no Google Drive.
- **Configurações & UI Minimalista**:
  - **Alterar Master Password** com re-criptografia em lote, barra de progresso e **rollback automático** em caso de falha.
  - Temas **Claro**, **Escuro** e **OLED (True Black)** + **Modo Discreto** (`Ctrl+Shift+D`).
  - Fila de operações com progresso por arquivo, cancelamento (`AbortController`) e logs legíveis.

---

## Estrutura Modular

```text
src/
├── crypto/
│   ├── cryptoService.ts        # AES-256-GCM (MVEC), PBKDF2-SHA256, SHA-256, Recovery Key
│   ├── keyManager.ts           # Hierarquia MVK / FolderKey em memória e AADs
│   └── __tests__/              # Testes unitários de criptografia
├── storage/
│   ├── storageAdapter.ts       # Contrato VaultStorageAdapter + InMemoryStorageAdapter
│   ├── googleDriveAdapter.ts   # OAuth 2.0 (GIS) + Google Drive API v3 (appdata / MyVault_Vault)
│   └── localIndexedDbAdapter.ts# Cofre local persistente no navegador (IndexedDB)
├── services/
│   ├── vaultEngine.ts          # Orquestrador principal, re-criptografia e rollback seguro
│   ├── backupService.ts        # Empacotamento e verificação SHA-256 do formato .myvault
│   ├── memoryCache.ts          # Cache LRU estritamente em RAM com revogação de Object URLs
│   ├── thumbnailService.ts     # Geração local de miniaturas WebP (imagens e vídeos)
│   └── __tests__/              # Testes end-to-end do cofre e rollback
├── store/
│   └── VaultContext.tsx        # Estado reativo, auto-lock, atalhos globais e fila
├── components/                 # Telas, sidebar, navegação mobile, viewer, backup e ajustes
├── types/vault.ts              # Tipos de domínio
└── utils/format.ts             # Formatação, MIME e mascaramento do Modo Discreto
```

---

## Configuração Rápida do `Client ID` no Google Cloud (OAuth 2.0)

Para conectar o MyVault ao seu Google Drive pessoal:

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/) e crie um projeto pessoal (ex.: `MyVault`).
2. Vá em **APIs e Serviços → Biblioteca**, pesquise por **Google Drive API** e clique em **Ativar**.
3. Vá em **APIs e Serviços → Tela de permissão OAuth**:
   - Escolha **Externo** (se usar conta Gmail pessoal).
   - Preencha o nome do app (`MyVault`) e seu e-mail.
   - Em **Usuários de teste**, adicione o seu próprio e-mail do Google (enquanto o app ficar em modo *Teste*, apenas sua conta poderá autorizar — ideal para uso pessoal, sem precisar de verificação pública do Google!).
4. Vá em **APIs e Serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - Tipo de aplicativo: **Aplicativo da Web**.
   - Em **Origens JavaScript autorizadas**, adicione:
     - `http://localhost:5173` (desenvolvimento local)
     - A URL do seu host estático, se hospedar em domínio próprio (ex.: `https://myvault.seudominio.com`).
5. Copie o **ID do cliente** gerado (`xxxx.apps.googleusercontent.com`) e:
   - Cole diretamente na tela inicial do MyVault (ou em **Configurações → Google Drive**), **ou**
   - Crie um arquivo `.env` na raiz baseado no `.env.example`:
     ```bash
     VITE_GOOGLE_CLIENT_ID=seu-client-id.apps.googleusercontent.com
     ```

> **Dica:** Você pode testar todas as funcionalidades imediatamente clicando em **Abrir Cofre Local** (IndexedDB) sem precisar criar o Client ID antes.

---

## Executando Localmente e Rodando os Testes

```bash
# Instalar dependências
npm install

# Rodar servidor de desenvolvimento
npm run dev

# Executar suíte de testes de criptografia, isolamento de pastas, rollback e backups
npm test

# Gerar build estático para deploy self-hosted (Netlify, Cloudflare Pages, Nginx, GitHub Pages, etc.)
npm run build
```

---

## Atalhos de Teclado

| Atalho | Ação |
| --- | --- |
| `Ctrl + Shift + L` (`⌘ + Shift + L`) | Bloquear o cofre imediatamente |
| `Ctrl + Shift + D` (`⌘ + Shift + D`) | Alternar Modo Discreto (oculta capas e nomes) |
| `Esc` / `←` / `→` | Fechar ou navegar no visualizador de arquivos |
| `+` / `-` / `0` / `R` | Zoom e rotação ao visualizar imagens |
