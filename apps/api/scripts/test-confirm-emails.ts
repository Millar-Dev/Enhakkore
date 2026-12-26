/**
 * Test runner only (scripts/test.js), never production or a development database.
 *
 * Money, hosting and voting actions need a confirmed email (owner decision 2B).
 * The demonstration accounts the tests sign in as were created by the seed with
 * no confirmation, so this marks them confirmed in the fresh test database only,
 * the same as the date fix-up beside it. Tests about confirmation make their own
 * unconfirmed accounts. This must never run anywhere else: real accounts are
 * never confirmed in bulk.
 */
import { PrismaClient } from '@prisma/client';

const url = process.env.DATABASE_URL ?? '';
const isTestDb = process.env.NODE_ENV === 'test' && (url === 'file:./test.db' || (!!process.env.TEST_DATABASE_URL && url === process.env.TEST_DATABASE_URL));
if (!isTestDb) {
  console.error('  Refusing to run: this script is only for the test database prepared by scripts/test.js.');
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  const { count } = await prisma.user.updateMany({ where: { emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
  console.log(`  test accounts: ${count} seeded account(s) marked as email-confirmed (test database only)`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
