'use server';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { getEnvironment } from '@/lib/env/server';
import { requireStaff } from '@/lib/security/authorization';
import { rankingTimeZone } from '@/features/workspace/domain/ranking';
import {
  campaignIssues,
  challengeIssues,
  rewardIssues,
  type CampaignDraft,
  type ChallengeDraft,
  type RewardDraft,
} from '@/features/workspace/domain/catalog';
import {
  commandChallengeStatus,
  commandArchiveChallenge,
  commandArchiveCampaign,
  commandRewardStatus,
  commandRewardStock,
  commandSaveCampaign,
  commandSaveChallenge,
  commandSaveReward,
} from './console';
import { discardUploaded, imageForForm, retireReplaced } from './media';
import { changeInfluencerImage, readStoredInfluencers } from './influencers';
import { influencerByHandle } from '@/features/public-landing/influencers';
import { operationsConfigured } from '@/lib/appwrite/data';

/**
 * Server Actions da administração.
 *
 * Mesmo contrato do resto do produto: `FormState` com uma mensagem em português,
 * origem conferida antes de olhar o formulário, e identidade NUNCA vinda de
 * campo — quem age é a sessão, e o papel é apurado na Function, do outro lado.
 * A validação aqui existe para o operador ver o problema sem uma ida ao servidor
 * de função; a Function valida de novo, porque este formulário não é confiável.
 */
export type FormState = { message: string; success?: boolean };

const DENIED = 'Requisição não reconhecida. Recarregue a página e tente novamente.';

async function allowedRequest() {
  const origin = (await headers()).get('origin');
  return origin === new URL(getEnvironment().APP_URL).origin;
}

function field(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function numberField(data: FormData, key: string): number | null {
  const raw = field(data, key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Campo de arquivo do formulário. Sem arquivo escolhido, o navegador manda um vazio. */
function fileField(data: FormData, key: string): File | null {
  const value = data.get(key);
  return value instanceof File && value.size > 0 ? value : null;
}

function integerField(data: FormData, key: string): number {
  const raw = field(data, key);
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : Number.NaN;
}

function requirementConfigField(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return JSON.stringify(parsed);
  } catch {
    // The admin form accepts a human-readable value; normalize it below.
  }
  return JSON.stringify({ value: trimmed });
}

/** Mensagem de validação: o que impede a gravação, sem esconder nada atrás de "inválido". */
function problems(issues: string[]): FormState | null {
  if (!issues.length) return null;
  return { message: `Revise o formulário: ${issues.slice(0, 4).join(' ')}` };
}

function challengeDraft(data: FormData): ChallengeDraft {
  const types = data.getAll('requirementType').map(String);
  const required = data.getAll('requirementRequired').map(String);
  const configs = data.getAll('requirementConfig').map(String);
  return {
    slug: field(data, 'slug'),
    name: field(data, 'name'),
    description: field(data, 'description'),
    platform: field(data, 'platform'),
    startsAt: field(data, 'startsAt'),
    endsAt: field(data, 'endsAt'),
    points: integerField(data, 'points'),
    imageFileId: field(data, 'imageFileId'),
    requiredLevelId: field(data, 'requiredLevelId'),
    participantLimit: numberField(data, 'participantLimit'),
    campaignId: field(data, 'campaignId'),
    productId: field(data, 'productId'),
    hashtags: field(data, 'hashtags'),
    mentions: field(data, 'mentions'),
    requirements: types
      .map((type, index) => ({
        type,
        required: required[index] === 'true',
        configJson: requirementConfigField(configs[index] ?? ''),
      }))
      .filter((requirement) => requirement.type !== '' || requirement.configJson !== ''),
  };
}

function rewardDraft(data: FormData): RewardDraft {
  return {
    name: field(data, 'name'),
    type: field(data, 'type'),
    description: field(data, 'description'),
    pointsCost: integerField(data, 'pointsCost'),
    stock: integerField(data, 'stock'),
    perUserLimit: integerField(data, 'perUserLimit'),
    startsAt: field(data, 'startsAt'),
    endsAt: field(data, 'endsAt'),
    imageFileId: field(data, 'imageFileId'),
  };
}

function campaignDraft(data: FormData): CampaignDraft {
  return {
    name: field(data, 'name'),
    description: field(data, 'description'),
    startsAt: field(data, 'startsAt'),
    endsAt: field(data, 'endsAt'),
    status: field(data, 'status') as CampaignDraft['status'],
  };
}

export async function challengeSaveAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const draft = challengeDraft(data);
  const invalid = problems(challengeIssues(draft));
  if (invalid) return invalid;
  // A imagem sobe DEPOIS da validação e ANTES da gravação: formulário inválido não
  // cria arquivo, e arquivo criado cuja linha não gravou é desfeito logo abaixo.
  // A política inteira (inclusive o que sobra quando algo falha) está em `media.ts`.
  const image = await imageForForm({
    file: fileField(data, 'image'),
    keep: draft.imageFileId,
    clear: field(data, 'imageClear') === 'true',
  });
  if (!image.ok) return { message: image.message };
  draft.imageFileId = image.fileId;
  // "Salvar rascunho" e "Publicar" são o MESMO formulário com intenções
  // diferentes: o rascunho não aparece para ninguém até a publicação.
  const publish = field(data, 'intent') === 'publish';
  // O id do desafio é derivado do slug no núcleo: o formulário manda o conteúdo, e
  // o identificador volta na resposta — é ele que diz qual página revalidar.
  let persisted = false;
  const outcome = await (async () => {
    try {
      const saved = await commandSaveChallenge(
        {
          draft,
          expectedVersion: numberField(data, 'expectedVersion'),
          timeZone: rankingTimeZone,
        },
        publish,
      );
      if (saved.ok) persisted = true;
      return saved;
    } finally {
      if (!persisted) await discardUploaded(image.uploaded);
    }
  })();
  if (!outcome.ok) return { message: outcome.message };
  await retireReplaced(image.replaced, image.fileId);
  revalidatePath('/admin/desafios');
  revalidatePath(`/admin/desafios/${outcome.value.challengeId}`);
  revalidatePath('/app/desafios');
  revalidatePath('/app');
  return { message: outcome.message, success: true };
}

export async function influencerImageAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  const { user, roles } = await requireStaff('manage-catalog');
  const handle = field(data, 'handle');
  const remove = field(data, 'remove') === 'true';
  if (!influencerByHandle(handle))
    return { message: 'Influencer não identificada. Recarregue a página.' };
  if (!operationsConfigured())
    return { message: 'A edição de fotos está indisponível neste ambiente.' };
  const file = fileField(data, 'image');
  if (!remove && !file) return { message: 'Escolha uma foto para salvar.' };
  let currentFileId: string;
  try {
    currentFileId =
      (await readStoredInfluencers()).find((item) => item.handle === handle)?.fileId ?? '';
  } catch {
    return { message: 'Não foi possível consultar a foto atual. Tente novamente em instantes.' };
  }
  if (currentFileId !== field(data, 'currentFileId'))
    return { message: 'Esta foto mudou. Recarregue a página antes de salvar.' };
  const image = await imageForForm({
    file: remove ? null : file,
    keep: currentFileId,
    clear: remove,
  });
  if (!image.ok) return { message: image.message };
  let persisted = false;
  try {
    const result = await changeInfluencerImage(
      { userId: user.$id, roles },
      handle,
      currentFileId,
      image.fileId,
    );
    if (!result.ok)
      return {
        message:
          result.failure.code === 'conflict'
            ? 'Esta lista de fotos mudou. Recarregue a página antes de salvar.'
            : 'Não foi possível confirmar a alteração da foto. Recarregue a página.',
      };
    persisted = true;
  } catch {
    return { message: 'Não foi possível confirmar a alteração da foto. Recarregue a página.' };
  } finally {
    if (!persisted) await retireReplaced(image.uploaded, '');
  }
  await retireReplaced(image.replaced, image.fileId);
  revalidatePath('/admin/influencers');
  revalidatePath('/');
  return {
    message: remove ? 'Foto removida da landing.' : 'Foto da influencer atualizada.',
    success: true,
  };
}

export async function challengeStatusAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const intent = field(data, 'intent');
  if (intent !== 'publish' && intent !== 'close') return { message: 'Ação não reconhecida.' };
  const challengeId = field(data, 'challengeId');
  if (!challengeId) return { message: 'Desafio não identificado. Recarregue a página.' };
  const outcome = await commandChallengeStatus(
    challengeId,
    numberField(data, 'expectedVersion'),
    intent,
  );
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/desafios');
  revalidatePath(`/admin/desafios/${challengeId}`);
  revalidatePath('/app/desafios');
  return { message: outcome.message, success: true };
}

export async function challengeArchiveAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const challengeId = field(data, 'challengeId');
  if (!challengeId) return { message: 'Desafio não identificado. Recarregue a página.' };
  const outcome = await commandArchiveChallenge(challengeId, numberField(data, 'expectedVersion'));
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/desafios');
  revalidatePath(`/admin/desafios/${challengeId}`);
  revalidatePath('/app/desafios');
  revalidatePath('/app/ranking');
  return { message: outcome.message, success: true };
}

export async function rewardSaveAction(_previous: FormState, data: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const draft = rewardDraft(data);
  const invalid = problems(rewardIssues(draft));
  if (invalid) return invalid;
  const rewardId = field(data, 'rewardId');
  // A chave é sorteada pela tela no clique: repetir o envio não cria duas vezes.
  const key = field(data, 'key');
  if (!rewardId && (key.length < 8 || key.length > 120))
    return { message: 'Recarregue a página antes de salvar.' };
  const image = await imageForForm({
    file: fileField(data, 'image'),
    keep: draft.imageFileId,
    clear: field(data, 'imageClear') === 'true',
  });
  if (!image.ok) return { message: image.message };
  draft.imageFileId = image.fileId;
  let persisted = false;
  const outcome = await (async () => {
    try {
      const saved = await commandSaveReward(
        {
          key,
          rewardId: rewardId || '',
          draft,
          expectedVersion: numberField(data, 'expectedVersion'),
          timeZone: rankingTimeZone,
        },
        field(data, 'intent') === 'publish',
      );
      if (saved.ok) persisted = true;
      return saved;
    } finally {
      if (!persisted) await discardUploaded(image.uploaded);
    }
  })();
  if (!outcome.ok) return { message: outcome.message };
  await retireReplaced(image.replaced, image.fileId);
  revalidatePath('/admin/recompensas');
  revalidatePath(`/admin/recompensas/${outcome.value.rewardId}`);
  revalidatePath('/app/recompensas');
  revalidatePath('/app');
  return { message: outcome.message, success: true };
}

export async function rewardStatusAction(_previous: FormState, data: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const intent = field(data, 'intent');
  if (intent !== 'publish' && intent !== 'close') return { message: 'Ação não reconhecida.' };
  const rewardId = field(data, 'rewardId');
  if (!rewardId) return { message: 'Recompensa não identificada. Recarregue a página.' };
  const outcome = await commandRewardStatus(rewardId, numberField(data, 'expectedVersion'), intent);
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/recompensas');
  revalidatePath(`/admin/recompensas/${rewardId}`);
  revalidatePath('/app/recompensas');
  return { message: outcome.message, success: true };
}

export async function rewardStockAction(_previous: FormState, data: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const rewardId = field(data, 'rewardId');
  const stock = numberField(data, 'stock');
  const reason = field(data, 'reason');
  if (!rewardId) return { message: 'Recompensa não identificada. Recarregue a página.' };
  if (stock === null || !Number.isInteger(stock) || stock < 0)
    return { message: 'Informe o estoque como um número inteiro maior ou igual a zero.' };
  if (reason.length < 3) return { message: 'Escreva o motivo do ajuste — ele fica na auditoria.' };
  const outcome = await commandRewardStock(
    rewardId,
    stock,
    reason,
    numberField(data, 'expectedVersion'),
  );
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/recompensas');
  revalidatePath(`/admin/recompensas/${rewardId}`);
  revalidatePath('/app/recompensas');
  return { message: outcome.message, success: true };
}

export async function campaignSaveAction(_previous: FormState, data: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const draft = campaignDraft(data);
  const invalid = problems(campaignIssues(draft));
  if (invalid) return invalid;
  const campaignId = field(data, 'campaignId');
  const key = field(data, 'key');
  if (!campaignId && (key.length < 8 || key.length > 120))
    return { message: 'Recarregue a página antes de salvar.' };
  const outcome = await commandSaveCampaign({
    key,
    campaignId: campaignId || '',
    draft,
    timeZone: rankingTimeZone,
  });
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/campanhas');
  return { message: outcome.message, success: true };
}

export async function campaignArchiveAction(
  _previous: FormState,
  data: FormData,
): Promise<FormState> {
  if (!(await allowedRequest())) return { message: DENIED };
  await requireStaff('manage-catalog');
  const campaignId = field(data, 'campaignId');
  if (!campaignId) return { message: 'Campanha não identificada. Recarregue a página.' };
  const outcome = await commandArchiveCampaign(campaignId);
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath('/admin/campanhas');
  revalidatePath('/app/desafios');
  revalidatePath('/app/ranking');
  return { message: outcome.message, success: true };
}
