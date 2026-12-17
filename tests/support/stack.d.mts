/**
 * Tipos do ajudante de pilha (`stack.mjs`).
 *
 * O ajudante é JavaScript puro porque roda direto no Node fora do build; aqui
 * fica só a assinatura que os testes escritos em TypeScript consomem.
 */
export type StubHandle = {
  port: number;
  endpoint: string;
  verificationLink: (email: string) => string | null;
  dataset: {
    users: { id: string; email: string }[];
    tables: Record<string, Record<string, unknown>[]>;
  };
  /** Registro das requisições atendidas — usado para provar o escopo das consultas. */
  journal: {
    method: string;
    path: string;
    search: string;
    userId: string | null;
    admin: boolean;
    at: string;
  }[];
  close: () => Promise<void>;
};

export type StackHandle = {
  stub: StubHandle;
  app: unknown;
  origin: string;
  close: () => Promise<void>;
};

export const TEST_ORIGIN: string;

export function startStack(options?: {
  startApp?: boolean;
  /** Chave de mídia do app. Padrão: ligada com uma chave de teste; `''` desliga. */
  mediaKey?: string;
  /** Ativa apenas as fixtures de Academia do stub local. */
  academyTest?: boolean;
  /** Ativa solicitações sintéticas de aprovação e gravação somente no stub. */
  approvalTest?: boolean;
  registrationTest?: boolean;
  verificationFailures?: number;
}): Promise<StackHandle>;
