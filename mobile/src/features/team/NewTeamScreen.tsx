import { useRouter } from 'expo-router';
import { useState } from 'react';

import { Screen, useDialogs } from '@/components/ui';
import { useDb } from '@/db/provider';
import { createTeam } from '@/db/repos/teams';
import { successFeedback } from '@/lib/haptics';

import { attempt } from './roster';
import { TeamForm, TeamFormFooter, useTeamForm } from './TeamForm';
import { newTeamDraft } from './teamDraft';

/** "/team/new" - create a team, then land on its (empty) roster. */
export function NewTeamScreen() {
  const db = useDb();
  const router = useRouter();
  const { toast } = useDialogs();
  const [initial] = useState(() => newTeamDraft());
  const form = useTeamForm(initial, 'new');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!form.valid || saving) return;
    setSaving(true);
    const result = await attempt(() => createTeam(db, form.input));
    if (!result.ok) {
      setSaving(false);
      toast({ message: result.message, tone: 'danger' });
      return;
    }
    successFeedback();
    // The new team replaces this form, so "back" from the team goes home rather than to a stale form.
    form.releaseGuard();
    router.replace({ pathname: '/team/[teamId]', params: { teamId: result.value.id } });
  };

  return (
    <Screen
      title="New team"
      back="close"
      footer={<TeamFormFooter form={form} saving={saving} onSave={save} />}
      testID="team-new-screen">
      <TeamForm form={form} />
    </Screen>
  );
}
