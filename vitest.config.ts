import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * `server-only` é um marcador do Next: em Node puro ele lança. Nos testes de
 * unidade ele é resolvido para o módulo vazio — a fronteira continua cobrada
 * pelo `next build` (marcador real) e pelo portão de arquivos do /app.
 */
const serverOnly = fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url));
/** Mesmo `@/*` do tsconfig: sem isso o teste importaria o módulo por caminho relativo. */
const root = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  resolve: {
    alias: { 'server-only': serverOnly, '@': root },
    /**
     * O CI roda `npm ci` em cada Function, então `functions/*` ganha um
     * `node-appwrite` próprio. Sem isto o código da Function importaria uma cópia
     * do SDK diferente da do teste, e um `vi.spyOn(Users.prototype, …)` não
     * alcançaria a classe em uso: a chamada sairia para a rede de verdade.
     */
    dedupe: ['node-appwrite'],
  },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
