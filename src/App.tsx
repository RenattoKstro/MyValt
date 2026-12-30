import React, { useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { BackupView } from './components/BackupView';
import { DecoyNotesApp } from './components/DecoyNotesApp';
import { FileBrowser } from './components/FileBrowser';
import { FileViewerModal } from './components/FileViewerModal';
import { FolderModal, type FolderModalMode } from './components/FolderModal';
import { MobileNav } from './components/MobileNav';
import { RecoveryKitModal } from './components/RecoveryKitModal';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { UnlockScreen } from './components/UnlockScreen';
import { UploadQueuePanel } from './components/UploadQueuePanel';
import { VaultProvider, useVault } from './store/VaultContext';
import type { DecryptedVaultItem } from './types/vault';

const MyVaultShell: React.FC = () => {
  const { stage, section } = useVault();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);
  const [folderModalMode, setFolderModalMode] = useState<FolderModalMode | null>(null);
  const [viewerState, setViewerState] = useState<{
    item: DecryptedVaultItem;
    list: DecryptedVaultItem[];
  } | null>(null);

  const uploadInputRef = useRef<HTMLInputElement>(null);

  if (stage === 'disconnected') {
    return <AuthScreen />;
  }

  if (stage === 'connected-locked') {
    return (
      <>
        <UnlockScreen />
        <UploadQueuePanel />
      </>
    );
  }

  if (stage === 'decoy') {
    return <DecoyNotesApp />;
  }

  return (
    <div className="h-full w-full flex overflow-hidden vault-ambient">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onOpenFolderModal={setFolderModalMode}
      />

      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {section === 'vault' && (
          <FileBrowser
            onOpenViewer={(item, list) => setViewerState({ item, list })}
            onOpenFolderModal={setFolderModalMode}
            uploadInputRef={uploadInputRef}
          />
        )}
        {section === 'backup' && <BackupView />}
        {section === 'settings' && <SettingsView />}
      </main>

      <MobileNav
        onTriggerUpload={() => uploadInputRef.current?.click()}
        onOpenFoldersSheet={() => setMobileFoldersOpen(true)}
        foldersSheetOpen={mobileFoldersOpen}
        onCloseFoldersSheet={() => setMobileFoldersOpen(false)}
        onOpenFolderModal={setFolderModalMode}
      />

      <FolderModal mode={folderModalMode} onClose={() => setFolderModalMode(null)} />

      <FileViewerModal
        item={viewerState?.item ?? null}
        items={viewerState?.list ?? []}
        onSelect={(item) =>
          setViewerState((prev) => (prev ? { ...prev, item } : { item, list: [item] }))
        }
        onClose={() => setViewerState(null)}
      />

      <RecoveryKitModal />
      <UploadQueuePanel />
    </div>
  );
};

export function App() {
  return (
    <VaultProvider>
      <MyVaultShell />
    </VaultProvider>
  );
}

export default App;
