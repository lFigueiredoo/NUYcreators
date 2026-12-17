import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import {
  DailyActivitiesScreen,
  type DailyActivityFormState,
} from '@/features/admin/components/daily-activities-screen';
import { loadDailyActivities, commandSaveDailyActivity } from '@/features/admin/services/console';
import { getEnvironment } from '@/lib/env/server';
import { requireStaff } from '@/lib/security/authorization';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Desafios diários' };

async function save(
  previous: DailyActivityFormState,
  form: FormData,
): Promise<DailyActivityFormState> {
  'use server';
  const formKey = typeof previous?.formKey === 'string' ? previous.formKey : undefined;
  if ((await headers()).get('origin') !== new URL(getEnvironment().APP_URL).origin)
    return { message: 'Requisição não reconhecida. Recarregue e tente novamente.', formKey };
  await requireStaff('manage-catalog');
  const field = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const activityId = field('activityId');
  const result = await commandSaveDailyActivity({
    activityId,
    expectedVersion: field('expectedVersion') || null,
    name: field('name'),
    platform: field('platform'),
    format: field('format'),
    points: field('points'),
    dailyLimit: field('dailyLimit'),
    active: form.get('active') === 'on',
    rules: field('rules'),
  });
  if (!result.ok) return { message: result.message, formKey };
  revalidatePath('/admin/desafios-diarios');
  revalidatePath('/app/desafios');
  return { success: true, message: result.message, formKey: result.value.activityId };
}

export default async function DailyActivitiesPage() {
  await requireStaff('manage-catalog');
  const result = await loadDailyActivities();
  return <DailyActivitiesScreen result={result} save={save} />;
}
