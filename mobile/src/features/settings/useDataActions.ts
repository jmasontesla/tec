import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { useDialogs } from '@/components/ui';
import { useDb } from '@/db/provider';
import { exportBackup, importBackup } from '@/db/repos/backup';
import { deleteAllData } from '@/db/repos/maintenance';
import { BackupError, parseBackup, type BackupFile } from '@/domain/backup';
import { canShareFiles, clearTempFiles, pickTextFile, shareTextFile, type PickedFile } from '@/lib/files';

import { chooserAlreadyOpen } from './chooserErrors';
import { addedMessage, backupContents, backupFileName, isTeamFile, restoredMessage, teamFileContents } from './dataText';
import { DEVICE_WORD } from './thisDevice';

export type DataAction = 'backup' | 'restore' | 'delete';

type RestoreMode = 'merge' | 'replace';

/** Two taps on "Restore from a backup" closer together than this open one file chooser, not two. */
const DOUBLE_TAP_MS = 1000;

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
  // True while a question is on screen (which way to restore, "are you sure?"). A hurried double
  // tap on a row would otherwise queue the same question twice, and the second one would pop up
  // after the first was answered - "Delete all data?" again, on top of the home screen.
  const asking = useRef(false);
  const chooserOpenedAt = useRef(0);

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
    if (asking.current || working.current) return;
    // The second tap of a double tap must not ask for a second file chooser: a phone refuses it
    // with an error, which would then be reported as an unreadable file. The guard lasts a moment
    // (or until the chooser closes, if that is sooner) rather than for as long as the chooser is
    // open, because a browser's chooser that is closed without picking anything does not always
    // report back - a lock held until then would leave this row dead.
    const now = Date.now();
    if (now - chooserOpenedAt.current < DOUBLE_TAP_MS) return;
    chooserOpenedAt.current = now;

    let picked: PickedFile | null = null;
    let unreadable = false;
    try {
      picked = await pickTextFile();
    } catch (e) {
      if (chooserAlreadyOpen(e)) return;
      unreadable = true;
    } finally {
      chooserOpenedAt.current = 0;
    }
    if (!picked && !unreadable) return;

    // From here on there are questions on screen: one restore (or delete) at a time.
    if (asking.current || working.current) return;
    asking.current = true;
    try {
      if (!picked) {
        await alert('That file could not be opened', 'Choose the backup file again. Its name starts with “minplay-backup”.');
        return;
      }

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

      // A file that holds one shared team is not a backup: it can be added to what is here, but it
      // must never be offered as something to replace everything with.
      const teamFile = isTeamFile(file);
      const several = file.teams.length > 1;
      let mode: RestoreMode | null;
      if (teamFile) {
        const add = await confirm({
          title: several ? 'Add these teams?' : 'Add this team?',
          message:
            `${teamFileContents(file)}. Everything already on this ${DEVICE_WORD} stays. ` +
            `If you already have ${several ? 'one of these teams' : 'this team'}, it is brought up to date.`,
          confirmLabel: several ? 'Add teams' : 'Add team',
        });
        mode = add ? 'merge' : null;
      } else {
        mode = await choose<RestoreMode>({
          title: 'Restore this backup?',
          message: backupContents(file),
          options: [
            {
              value: 'merge',
              label: `Add to what’s on this ${DEVICE_WORD}`,
              description:
                'Keeps everything you have now and adds what is missing. ' +
                'If a team, player or game is in both, the newer one is kept.',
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
      }
      if (!mode) return;
      const chosen = mode;

      if (chosen === 'replace') {
        const sure = await confirm({
          title: `Replace everything on this ${DEVICE_WORD}?`,
          message:
            `Every team, player and game now on this ${DEVICE_WORD} will be erased and cannot be recovered. ` +
            'Only what is in the backup will be left.',
          confirmLabel: 'Replace',
          destructive: true,
        });
        if (!sure) return;
      }

      await exclusively('restore', async () => {
        try {
          const result = await importBackup(db, file, chosen);
          toast({
            message: teamFile ? addedMessage(result) : restoredMessage(result),
            tone: 'success',
            icon: 'checkmark-circle',
          });
        } catch (e) {
          // Too important for a toast that disappears: the coach has to know nothing was restored.
          await alert(
            teamFile ? (several ? 'The teams were not added' : 'The team was not added') : 'The backup was not restored',
            messageOf(e, 'Something went wrong. Nothing was changed.')
          );
        }
      });
    } finally {
      asking.current = false;
    }
  };

  const deleteAll = async () => {
    if (asking.current || working.current) return;
    asking.current = true;
    try {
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
        // Also the files made for sharing (backups, reports) and any leftover roster photos.
        clearTempFiles();
        toast({ message: 'All data deleted', icon: 'trash-outline' });
        // Back to the home screen, which now shows the welcome again.
        router.dismissTo('/');
      });
    } finally {
      asking.current = false;
    }
  };

  return { busy, backUp, restore, deleteAll };
}
