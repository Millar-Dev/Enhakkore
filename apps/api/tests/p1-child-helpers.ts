import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { prisma, startApi, type Api } from './helpers';

/**
 * Shared set-up for the P1 child-safety tests (trip chats, chat identity leaks, match chats):
 * members of a chosen age, and socket clients on a realtime server in this process, the same way
 * tests/realtime-safety.test.ts opens them.
 */
export interface Member { token: string; id: string; username: string; name: string; email: string }

export interface Harness {
  api: Api;
  base: string;
  member(prefix: string, age: number, extra?: { country?: string }): Promise<Member>;
  open(token: string): Promise<{ s: Socket; events: { name: string; payload: any }[] }>;
  join(s: Socket, conversationId: string): Promise<{ ok: boolean; error?: string }>;
  close(): Promise<void>;
}

/** A date of birth that makes someone `age` today (40 days past their last birthday, in UTC calendar terms). */
export function dobFor(age: number, now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate()) - 40 * 86_400_000).toISOString().slice(0, 10);
}

export async function harness(tag: string): Promise<Harness> {
  const api = await startApi();
  const server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: Socket[] = [];
  const stamp = Date.now().toString(36).slice(-6);
  let counter = 0;

  async function member(prefix: string, age: number, extra: { country?: string } = {}): Promise<Member> {
    counter += 1;
    const username = `${prefix}${tag}${stamp}${counter}`.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
    const email = `${prefix}-${tag}-${stamp}-${counter}@test.local`;
    const name = `${prefix} Person${counter}`;
    const r = await api.request('POST', '/auth/register', {
      body: { name, email, password: 'TestPass-123', acceptedTerms: true, country: extra.country ?? 'Tanzania', city: 'Arusha', dateOfBirth: dobFor(age), username },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.user.id as string;
    // Under-18 accounts start hidden; these tests look at age rules, so profiles are visible to members.
    await prisma.user.update({ where: { id }, data: { profileVisibility: 'MEMBERS', avatarUrl: `https://res.cloudinary.com/demo/image/upload/${username}.jpg` } });
    return { token: r.body.token as string, id, username, name, email };
  }

  async function open(token: string) {
    const s = connect(base, { path: '/realtime', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(s);
    const events: { name: string; payload: any }[] = [];
    s.onAny((name: string, payload: unknown) => events.push({ name, payload }));
    const outcome = await new Promise<string>((resolve) => {
      const t = setTimeout(() => resolve('timeout'), 5000);
      s.once('connect', () => { clearTimeout(t); resolve('connected'); });
      s.once('connect_error', (e) => { clearTimeout(t); resolve(`error:${e.message}`); });
    });
    assert.equal(outcome, 'connected');
    return { s, events };
  }

  function join(s: Socket, conversationId: string) {
    return new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no ack for conversation:join')), 4000);
      s.emit('conversation:join', conversationId, (r: { ok: boolean; error?: string }) => { clearTimeout(t); resolve(r); });
    });
  }

  async function close() {
    for (const s of sockets) s.close();
    await new Promise((r) => server.close(r));
    await api.close();
  }

  return { api, base, member, open, join, close };
}

/** Polls until `fn` returns something truthy (or gives up and returns null). */
export async function eventually<T>(fn: () => Promise<T | null | undefined> | T | null | undefined, ms = 4000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 40));
  }
  return null;
}

export const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
