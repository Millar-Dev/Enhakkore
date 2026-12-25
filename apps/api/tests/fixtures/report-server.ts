/**
 * A separate API server process for the cross-instance test (repair3-instances.test.ts): the real app, on its
 * own port, sharing the test database. No scheduled jobs. Prints "PORT <n>" once it is listening.
 */
import http from 'node:http';
import { createApp } from '../../src/app';

const server = http.createServer(createApp());
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(`PORT ${typeof address === 'object' && address ? address.port : 0}\n`);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
