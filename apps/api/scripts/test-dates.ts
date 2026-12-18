/**
 * Test runner only (scripts/test.js), never production.
 *
 * The real starting content (prisma/bootstrap.ts) gives Arusha Escape a fixed
 * departure on 18 December 2026. The booking and payment tests need a
 * departure that is still bookable — more than a day away — so on and after
 * 17 December they would start failing just because the calendar moved.
 * This moves that departure, in the fresh test database only, to 60 days from
 * today (same three-day length), so the suite does not depend on the date it
 * runs on.
 */
import { PrismaClient } from '@prisma/client';

const DAY = 86_400_000;
const prisma = new PrismaClient();

async function main() {
  const departures = await prisma.tripDate.findMany({
    where: { trip: { slug: 'arusha-escape' }, status: { notIn: ['CLOSED', 'DEPARTED'] }, startDate: { lt: new Date(Date.now() + 30 * DAY) } },
  });
  const start = new Date(Date.now() + 60 * DAY);
  start.setUTCHours(12, 0, 0, 0);
  for (const d of departures) {
    const length = d.endDate.getTime() - d.startDate.getTime();
    await prisma.tripDate.update({ where: { id: d.id }, data: { startDate: start, endDate: new Date(start.getTime() + length) } });
  }
  console.log(`  test dates: ${departures.length} Arusha Escape departure(s) moved to ${start.toISOString().slice(0, 10)}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
