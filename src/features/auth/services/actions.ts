'use server';
import { ID, Functions } from 'node-appwrite';
import { randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  authConfigured,
  registrationConfigured,
  createAccount,
  createSessionAccount,
  currentUser,
  readOwnProfile,
  SESSION_COOKIE,
  sessionClient,
} from '@/lib/appwrite/server';
import { getEnvironment } from '@/lib/env/server';
import { databaseId, operationsConfigured, opsTables } from '@/lib/appwrite/data';
import {
  currentAccountApproval,
  ensureCurrentCreatorApplication,
} from '@/features/accounts/services/creator';
import {
  CreatorOnboardingError,
  resubmitCreatorApplication,
  savePendingCreatorProfile,
} from '@/features/accounts/core/onboarding';
import { isApplicationRevision } from '@/features/accounts/domain/approval';
import { isAtLeastAge } from '@/features/profiles/domain/age';
import { sessionRoles } from '@/lib/security/authorization';
import type { AdminRole } from '@/lib/security/permissions';
import {
  loginSchema,
  recoverySchema,
  resetSchema,
  signupSchema,
  verificationSchema,
} from '../schemas/auth';
import { onboardingSchema } from '@/features/profiles/schemas/onboarding';
import { CURRENT_TERMS_VERSION } from '@/features/legal/versions';
import { signedInRoute } from './onboarding-gate';
import { failureMessage, refusalMessage } from './onboarding-refusal';
import {
  definitiveActionTokenError,
  parseActionToken,
  RESET_TOKEN_COOKIE,
  RESET_TOKEN_PATH,
  VERIFICATION_TOKEN_COOKIE,
  VERIFICATION_TOKEN_PATH,
  type ActionToken,
} from './action-token';

export type FormState = { message: string; success?: boolean };

function logSignupFailure(step: 'account' | 'session' | 'application' | 'email', error?: unknown) {
  const code = (error as { code?: unknown } | undefined)?.code;
  // Appwrite pode incluir dados da conta no erro. Registre só a etapa e o status.
  if (step === 'account' && code === 409) return;
  console.error('[auth:signup] falha no cadastro', {
    step,
    code: typeof code === 'number' ? code : undefined,
  });
}

function emailVerificationUrl() {
  return new URL(VERIFICATION_TOKEN_PATH, getEnvironment().APP_URL).href;
}

async function allowedRequest() {
  try {
    const origin = (await headers()).get('origin');
    return origin === new URL(getEnvironment().APP_URL).origin;
  } catch (error) {
    console.error('Não foi possível validar a origem da ação de autenticação:', error);
    return false;
  }
}
async function saveSession(email: string, password: string) {
  const session = await createSessionAccount().createEmailPasswordSession({ email, password });
  if (!session.secret) throw new Error('Session secret unavailable');
  (await cookies()).set(SESSION_COOKIE, session.secret, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: new Date(session.expire),
  });
  return session;
}
export async function loginAction(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await allowedRequest()) || !authConfigured())
    return { message: 'A autenticação ainda não está disponível.' };
  const parsed = loginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success)
    return { message: 'Confira seu email e sua senha (mínimo de 8 caracteres).' };
  let session;
  try {
    session = await saveSession(parsed.data.email, parsed.data.password);
  } catch {
    return {
      message: 'Não foi possível entrar. Confira seus dados ou tente novamente mais tarde.',
    };
  }
  // Prioridade do destino: sessão → membership confirmada em `nuy-admins` →
  // `/admin`; fora dela, a fonte de verdade do onboarding (o perfil privado que
  // a função `complete-onboarding` grava). Operador administrativo não passa
  // pelo onboarding de criadora. Nenhuma das duas leituras derruba o login já
  // feito: sem confirmação, o destino conservador é o onboarding, que é
  // resumível e regrava por upsert.
  let roles: AdminRole[] = [];
  try {
    roles = await sessionRoles(session.secret, session.userId);
  } catch {
    /* indiferente: sem papéis confirmados, o destino é o de criadora */
  }
  // Operador confirmado não tem perfil de criadora a consultar.
  let profile: { onboardingCompletedAt?: unknown } | null = null;
  if (!roles.length) {
    try {
      profile = await readOwnProfile(session.secret, session.userId);
    } catch {
      /* indiferente: `null` manda para o onboarding */
    }
  }
  const approval = roles.length
    ? 'active'
    : await currentAccountApproval(session.secret, session.userId);
  redirect(signedInRoute(profile, roles, approval));
}
export async function signupAction(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await allowedRequest()))
    return { message: 'Abra a página oficial de cadastro e tente novamente.' };
  if (!registrationConfigured() || !operationsConfigured())
    return {
      message: 'O cadastro aguarda a conexão segura e a aprovação das políticas de participação.',
    };
  const parsed = signupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const messages = {
      name: 'Informe um nome com pelo menos 2 caracteres.',
      email: 'Confira o endereço de e-mail.',
      password: 'Use uma senha de 8 a 256 caracteres.',
      terms: 'Confirme a declaração de idade e o aceite dos documentos para continuar.',
    };
    const field = parsed.error.issues[0]?.path[0];
    return {
      message:
        typeof field === 'string' && Object.hasOwn(messages, field)
          ? messages[field as keyof typeof messages]
          : 'Confira os campos do cadastro.',
    };
  }
  try {
    await createAccount().create({
      userId: ID.unique(),
      email: parsed.data.email,
      password: parsed.data.password,
      name: parsed.data.name,
    });
  } catch (error) {
    logSignupFailure('account', error);
    return {
      message:
        'Não foi possível criar a conta agora. Se você já tem conta, entre ou recupere sua senha.',
    };
  }

  let session;
  try {
    session = await saveSession(parsed.data.email, parsed.data.password);
  } catch (error) {
    logSignupFailure('session', error);
    return { message: 'Sua conta foi criada. Entre com sua senha para continuar o cadastro.' };
  }
  try {
    // O pedido é privado e nasce antes de liberar qualquer participação.
    // O status nunca é derivado de preferências que a própria conta pode editar.
    if (!(await ensureCurrentCreatorApplication())) logSignupFailure('application');
  } catch (error) {
    logSignupFailure('application', error);
  }

  // Se a solicitação privada falhou, o perfil retoma a gravação após novo
  // aceite. A conta continua bloqueada para participação até aprovação.
  let sent = true;
  try {
    await createAccount(session.secret).createVerification({ url: emailVerificationUrl() });
  } catch (error) {
    logSignupFailure('email', error);
    sent = false;
  }
  redirect(sent ? VERIFICATION_TOKEN_PATH : `${VERIFICATION_TOKEN_PATH}?envio=pendente`);
}
export async function recoveryAction(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await allowedRequest()) || !authConfigured())
    return { message: 'A recuperação ainda não está disponível.' };
  const parsed = recoverySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: 'Informe um email válido.' };
  try {
    await createAccount().createRecovery({
      email: parsed.data.email,
      url: new URL(RESET_TOKEN_PATH, getEnvironment().APP_URL).href,
    });
  } catch {
    /* Uniform response prevents account enumeration. */
  }
  return {
    success: true,
    message: 'Se houver uma conta com esse email, você receberá as instruções de recuperação.',
  };
}

function recoveryPasswordError(error: unknown): string | null {
  switch ((error as { type?: unknown } | null)?.type) {
    case 'password_recently_used':
      return 'Escolha uma senha diferente das suas senhas recentes.';
    case 'password_personal_data':
      return 'Escolha uma senha sem informações pessoais, como seu nome ou e-mail.';
    case 'password_pwned':
      return 'Esta senha apareceu em um vazamento de dados. Escolha outra senha.';
    default:
      return null;
  }
}

export async function resetAction(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await allowedRequest()) || !authConfigured())
    return { message: 'A recuperação ainda não está disponível.' };
  const store = await cookies();
  const token = parseActionToken(store.get(RESET_TOKEN_COOKIE)?.value);
  if (!token) {
    store.delete({ name: RESET_TOKEN_COOKIE, path: RESET_TOKEN_PATH });
    return { message: 'Link inválido ou expirado. Solicite outro email.' };
  }
  const parsed = resetSchema.safeParse({
    userId: token.userId,
    secret: token.secret,
    password: form.get('password'),
  });
  if (!parsed.success) return { message: 'Use uma senha com pelo menos 8 caracteres.' };
  try {
    await createAccount().updateRecovery(parsed.data);
  } catch (error) {
    const passwordError = recoveryPasswordError(error);
    if (passwordError) return { message: passwordError };
    if (definitiveActionTokenError(error)) {
      store.delete({ name: RESET_TOKEN_COOKIE, path: RESET_TOKEN_PATH });
      return { message: 'Link inválido ou expirado. Solicite outro email.' };
    }
    return {
      message: 'Não foi possível redefinir a senha agora. Tente novamente em instantes.',
    };
  }
  store.delete({ name: RESET_TOKEN_COOKIE, path: RESET_TOKEN_PATH });
  return { success: true, message: 'Senha redefinida. Você já pode entrar.' };
}
export async function verifyAction(_previous: FormState, _form: FormData): Promise<FormState> {
  void _previous;
  void _form;
  if (!(await allowedRequest()) || !authConfigured())
    return { message: 'A verificação ainda não está disponível.' };
  const store = await cookies();
  const token = parseActionToken(store.get(VERIFICATION_TOKEN_COOKIE)?.value);
  const result = await verifyEmailToken(token);
  if (result.discardToken)
    store.delete({ name: VERIFICATION_TOKEN_COOKIE, path: VERIFICATION_TOKEN_PATH });
  if (result.success) {
    const signedIn = await currentUser().catch(() => null);
    if (signedIn?.$id === token?.userId) redirect('/onboarding?verification=verified');
    return { success: true, message: result.message };
  }
  return { message: result.message };
}

type TokenAttempt = FormState & { discardToken: boolean };

async function verifyEmailToken(token: ActionToken | null): Promise<TokenAttempt> {
  if (!authConfigured())
    return { message: 'A verificação ainda não está disponível.', discardToken: false };
  const parsed = verificationSchema.safeParse(token);
  if (!parsed.success) return { message: 'Link inválido.', discardToken: true };
  try {
    await createAccount().updateVerification(parsed.data);
  } catch (error) {
    if (definitiveActionTokenError(error))
      return { message: 'Link inválido ou expirado.', discardToken: true };
    return {
      message: 'Não foi possível confirmar o email agora. Tente novamente em instantes.',
      discardToken: false,
    };
  }
  return { success: true, message: 'Email verificado.', discardToken: true };
}
export async function resendAction(): Promise<FormState> {
  if (!(await allowedRequest()) || !authConfigured())
    return { message: 'O envio está indisponível agora. Tente novamente em instantes.' };
  const secret = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!secret) return { message: 'Entre na sua conta para solicitar outro e-mail.' };
  try {
    const account = createAccount(secret);
    const user = await account.get();
    if (user.emailVerification)
      return { success: true, message: 'Seu e-mail já está confirmado. Continue para o perfil.' };
    await account.createVerification({ url: emailVerificationUrl() });
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === 401) return { message: 'Sua sessão expirou. Entre para solicitar outro e-mail.' };
    if (code === 429) return { message: 'Aguarde alguns minutos antes de solicitar outro e-mail.' };
    return { message: 'Não foi possível enviar o e-mail agora. Tente novamente em instantes.' };
  }
  return { success: true, message: 'Confira sua caixa de entrada e a pasta de spam.' };
}
export async function logoutAction(): Promise<void> {
  if (!(await allowedRequest())) return;
  const store = await cookies();
  const secret = store.get(SESSION_COOKIE)?.value;
  if (secret) {
    try {
      await createAccount(secret).deleteSession({ sessionId: 'current' });
    } catch (error) {
      const code = (error as { code?: number }).code;
      if (code !== 401) console.error('[auth:logout] sessão remota não revogada', { code });
    }
  }
  store.delete(SESSION_COOKIE);
  redirect('/login');
}
export async function onboardingAction(_previous: FormState, form: FormData): Promise<FormState> {
  if (!(await allowedRequest())) return { message: 'Solicitação não permitida.' };
  const env = getEnvironment();
  const parsed = onboardingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? 'Confira os dados.' };
  const revisionField = form.get('applicationRevision');
  const correcting = revisionField !== null;
  if (correcting && revisionField !== '' && !isApplicationRevision(revisionField))
    return { message: 'Atualize a página para carregar a versão atual do seu cadastro.' };
  if (env.NUY_TERMS_VERSION !== CURRENT_TERMS_VERSION || !env.NUY_MINIMUM_AGE)
    return {
      message: 'O salvamento do perfil aguarda a configuração das políticas de participação.',
    };
  if (!isAtLeastAge(parsed.data.birthDate, env.NUY_MINIMUM_AGE))
    return { message: 'Você ainda não tem a idade mínima para participar do NUY Creators.' };
  let destination = '/app';
  try {
    const user = await currentUser();
    if (!user?.emailVerification)
      return { message: 'Verifique seu email antes de salvar o perfil.' };
    const secret = (await cookies()).get(SESSION_COOKIE)!.value;
    if ((await sessionRoles(secret, user.$id)).length)
      return { message: 'Use a área administrativa para gerenciar sua conta.' };
    if (!correcting && (await readOwnProfile(secret, user.$id))?.onboardingCompletedAt)
      return {
        message: 'Seu perfil já está completo. Para alterá-lo, acesse Meu perfil no painel.',
      };
    let approval = await currentAccountApproval(secret, user.$id);
    if (!correcting && approval === 'missing') {
      if (!(await ensureCurrentCreatorApplication()))
        return {
          message: 'Não foi possível registrar sua solicitação. Tente novamente em instantes.',
        };
      approval = await currentAccountApproval(secret, user.$id);
    }
    if (correcting) {
      if (approval !== 'rejected')
        return { message: 'Seu cadastro mudou. Volte à situação do cadastro para conferir.' };
      if (!operationsConfigured())
        return { message: 'O reenvio do cadastro ainda não está disponível.' };
      const result = await resubmitCreatorApplication(
        {
          tables: opsTables(),
          databaseId: databaseId(),
          actor: { userId: user.$id, roles: [] },
          now: new Date(),
          correlationId: randomUUID(),
        },
        {
          profile: parsed.data,
          expectedRevision: typeof revisionField === 'string' ? revisionField || null : null,
          email: user.email,
        },
      );
      if (!result.ok)
        return {
          message:
            result.failure.code === 'conflict'
              ? 'Seu cadastro mudou durante o envio. Volte à situação do cadastro para conferir.'
              : 'Não foi possível reenviar o cadastro. Confira seus dados e tente novamente.',
        };
      revalidatePath('/admin/aprovacoes');
      destination = '/aguardando-aprovacao';
    } else if (approval === 'pending_review') {
      if (!operationsConfigured())
        return { message: 'O envio do cadastro para análise ainda não está disponível.' };
      await savePendingCreatorProfile(
        {
          tables: opsTables(),
          databaseId: databaseId(),
          actor: { userId: user.$id, roles: [] },
          now: new Date(),
          correlationId: randomUUID(),
        },
        parsed.data,
      );
      destination = '/aguardando-aprovacao';
    } else if (approval !== 'active') {
      return {
        message:
          'Esta conta não pode enviar um novo cadastro. Consulte o status da sua solicitação.',
      };
    } else {
      if (env.APPWRITE_FUNCTIONS_ENABLED !== 'true')
        return { message: 'O salvamento do perfil aguarda a ativação segura do Appwrite.' };
      const result = await new Functions(sessionClient(secret)).createExecution({
        functionId: 'complete-onboarding',
        body: JSON.stringify(parsed.data),
        async: false,
      });
      // O motivo da recusa existe e tem conserto na maioria das vezes: a frase que
      // a pessoa lê sai do que a Function respondeu, não de um "tente mais tarde"
      // que convidava a insistir para sempre.
      if (result.responseStatusCode !== 200)
        return { message: refusalMessage(result.responseStatusCode, result.responseBody) };
    }
  } catch (error) {
    if (error instanceof CreatorOnboardingError)
      return {
        message: refusalMessage(
          error.code === 'profile_unavailable'
            ? 503
            : error.code === 'account_disabled'
              ? 403
              : 409,
          JSON.stringify({ error: error.code }),
        ),
      };
    return { message: failureMessage(error) };
  }
  redirect(destination);
}
