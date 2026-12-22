import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';
import { env } from '../env';

// A single client per process. `globalThis` caching keeps hot-reload in dev from
// opening a new connection pool on every file change.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const base =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: env.isProduction ? ['error'] : ['warn', 'error'],
  });

if (!env.isProduction) {
  globalForPrisma.prisma = base;
}

/**
 * The interactive transaction a piece of code is running in, so the file
 * guard below reads through the same transaction as the write it checks
 * (never a second connection while the transaction holds one).
 */
const openTransaction = new AsyncLocalStorage<{ tx: unknown; open: boolean }>();

// Loaded on first use: the guard's rules live with the held-post cleanup.
let guardModule: Promise<typeof import('../services/fileReferenceGuard')> | null = null;

/**
 * Every database write passes the guard that stops new uses of files waiting
 * to be deleted (services/fileReferenceGuard). Reads are untouched.
 */
const guarded = base.$extends({
  name: 'file-reference-guard',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!/^(create|update|upsert)/.test(operation)) return query(args);
        guardModule ??= import('../services/fileReferenceGuard');
        const { guardWrite } = await guardModule;
        const store = openTransaction.getStore();
        const db = (store?.open ? store.tx : base) as Record<string, unknown>;
        return guardWrite({ model, operation, args: args as Record<string, unknown>, query, db });
      },
    },
  },
});

type AnyTransaction = (fn: unknown, options?: unknown) => Promise<unknown>;

/**
 * The client the app uses: the guarded one, with interactive transactions
 * remembered for the guard's reads. Same API as a plain PrismaClient.
 */
export const prisma = new Proxy(guarded, {
  get(target, prop) {
    if (prop === '$transaction') {
      const run = (Reflect.get(target, prop) as AnyTransaction).bind(target);
      return (arg: unknown, options?: unknown) => {
        if (typeof arg !== 'function') return run(arg, options); // a batch of queries
        return run(async (tx: unknown) => {
          const store = { tx, open: true };
          try {
            return await openTransaction.run(store, () => (arg as (tx: unknown) => unknown)(tx));
          } finally {
            store.open = false;
          }
        }, options);
      };
    }
    return Reflect.get(target, prop);
  },
}) as unknown as PrismaClient;
