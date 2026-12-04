import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { useDialogs } from '@/components/ui';
import { useDb } from '@/db/provider';
import { exportBackup, importBackup } from '@/db/repos/backup';
import { deleteAllData } from '@/db/repos/maintenance';
import { BackupError, parseBackup, type BackupFile } from '@/domain/backup';
import { canShareFiles, pickTextFile, shareTextFile, type PickedFile } from '@/lib/files';

import { backupContents, backupFileName, restoredMessage } from './dataText';
import { DEVICE_WORD } from './thisDevice';

export type DataAction = 'backup' | 'restore' | 'delete';

type RestoreMode = 'merge' | 'replace';

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The three things the "Your data" section can do - back up, restore and
 * delete everything - including every question asked along the way.
 * `busy` names the one that is working, so its row can show a spinner.
 */
export function useDataActions() {
  const db = useDb();
  const router = useRouter();
  const { alert, choose, confirm, toast } = useDialogs();
  const [busy, setBusy] = useState<DataAction | null>(null);
  // `busy` only changes on the next render; the ref also stops a second tap that lands before it.
  const working = useRef(false);

  /** Run one piece of database / file work at a time. */
  const exclusively = async (action: DataAction, work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(action);
    try {
      await work();
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  const backUp = () =>
    exclusively('backup', async () => {
      try {
        const file = await exportBackup(db);
        if (file.teams.length === 0) {
          toast({ message: 'There is nothing to back up yet. Add a team first.', icon: 'information-circle' });
          return;
        }
        await shareTextFile(backupFileName(), JSON.stringify(file), 'application/json', 'Save your backup');
        // Phones show their own share sheet; the browser just downloads, so say what happened.
        if (!canShareFiles) {
          toast({ message: 'Backup downloaded. Keep the file somewhere safe.', tone: 'success', icon: 'checkmark-circle' });
        }
      } catch (e) {
        toast({
          message: `The backup could not be made. ${messageOf(e, 'Please try again.')}`,
          tone: 'danger',
          icon: 'alert-circle',
        });
      }
    });

  const restore = async () => {
    // Choosing a file is deliberately outside `exclusively`: a file chooser that is closed
    // without picking anything does not always report back, and that must not lock the screen.
    let picked: PickedFile | null;
    try {
      picked = await pickTextFile();
    } catch {
      await alert('That file could not be opened', 'Choose the backup file again. Its name starts with “minplay-backup”.');
      return;
    }
    if (!picked) return;

    let file: BackupFile;
    try {
      file = parseBackup(picked.text);
    } catch (e) {
      await alert(
        'That file can’t be restored',
        e instanceof BackupError ? e.message : 'That file is not a backup from this app.'
      );
      return;
    }

    const mode = await choose<RestoreMode>({
      title: 'Restore this backup?',
      message: backupContents(file),
      options: [
        {
          value: 'merge',
          label: `Add to what’s on this ${DEVICE_WORD}`,
          description: 'Keeps everything you have now. A team that is in both is updated from the backup.',
          icon: 'add-circle-outline',
        },
        {
          value: 'replace',
          label: `Replace everything on this ${DEVICE_WORD}`,
          description: 'Erases the teams, players and games you have now, then loads the backup.',
          icon: 'swap-horizontal',
          destructive: true,
        },
      ],
    });
    if (!mode) return;

    if (mode === 'replace') {
      const sure = await confirm({
        title: `Replace everything on this ${DEVICE_WORD}?`,
        message:
          `Every team, player and game on this ${DEVICE_WORD} now will be erased and cannot be recovered. ` +
          'Only what is in the backup will be left.',
        confirmLabel: 'Replace',
        destructive: true,
      });
      if (!sure) return;
    }

    await exclusively('restore', async () => {
      try {
        const result = await importBackup(db, file, mode);
        toast({ message: restoredMessage(result), tone: 'success', icon: 'checkmark-circle' });
      } catch (e) {
        // Too important for a toast that disappears: the coach has to know nothing was restored.
        await alert('The backup was not restored', messageOf(e, 'Something went wrong. Nothing was changed.'));
      }
    });
  };

  const deleteAll = async () => {
    const sure = await confirm({
      title: 'Delete all data?',
      message:
        `Every team, player and game will be erased from this ${DEVICE_WORD} and cannot be recovered. ` +
        'If you might want them again, cancel and back up first.',
      confirmLabel: 'Delete all',
      destructive: true,
    });
    if (!sure) return;

    await exclusively('delete', async () => {
      try {
        await deleteAllData(db);
      } catch (e) {
        toast({
          message: `Nothing was deleted. ${messageOf(e, 'Please try again.')}`,
          tone: 'danger',
          icon: 'alert-circle',
        });
        return;
      }
      toast({ message: 'All data deleted', icon: 'trash-outline' });
      // Back to the home screen, which now shows the welcome again.
      router.dismissTo('/');
    });
  };

  return { busy, backUp, restore, deleteAll };
}
