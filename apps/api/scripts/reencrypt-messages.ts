/**
 * Moves stored encrypted values onto the current key (docs/MESSAGE-ENCRYPTION-KEY-PLAN.md, step 6).
 *
 *   npx tsx scripts/reencrypt-messages.ts --dry-run   # counts only, writes nothing
 *   npx tsx scripts/reencrypt-messages.ts             # re-encrypts, then counts again
 *
 * Safe to stop and run again. Prints counts by key label only: never message text, keys or ids.
 * Exit code 2 when any value does not decrypt: stop and find out why before going on.
 * Each production run needs the owner's approval (plan, section 4).
 */
import { prisma } from '../src/lib/prisma';
import { reencryptStoredValues } from '../src/services/messageKeys';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const result = await reencryptStoredValues({ dryRun });
  console.log(JSON.stringify({ mode: dryRun ? 'dry-run' : 'run', ...result }, null, 2));
  if (!dryRun) {
    const after = await reencryptStoredValues({ dryRun: true });
    console.log(JSON.stringify({ mode: 'check-after-run', ...after }, null, 2));
  }
  return result.unreadable > 0 ? 2 : 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (error: unknown) => {
    // The message only: never a stack that could carry values.
    console.error(error instanceof Error ? error.message : 'Re-encryption stopped.');
    await prisma.$disconnect();
    process.exit(1);
  });
