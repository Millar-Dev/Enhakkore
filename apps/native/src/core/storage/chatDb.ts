import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { type ChatMessage, compareMessages } from '@/features/chats/engine';
import { KEEP_PER_THREAD, OLDER_PAGE, OPEN_WINDOW, type SavedThread, diffForSave, fromRow, snapshotOf } from '@/features/chats/history';

/**
 * The encrypted SQLite database that keeps chat history on the phone.
 *
 * Encrypted with SQLCipher (AES-256). Its key is made on first use from the
 * system's secure random generator and kept in the Keychain/Keystore, like the
 * cache key. Sign-out, a different member signing in, and account deletion
 * delete the whole database (see wipeChatHistory).
 *
 * Every call fails soft: if the database cannot be opened, chats still work
 * from the server, they just are not kept on the phone.
 */
const DB_NAME = 'chats.db';
const KEY_NAME = 'enhakkore.chatdb-key';

let opening: Promise<SQLiteDatabase | null> | null = null;
/** Writes run one after another so a save never interleaves with another. */
let queue: Promise<unknown> = Promise.resolve();

async function dbKey(): Promise<string> {
  const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  const existing = await SecureStore.getItemAsync(KEY_NAME, options);
  if (existing) return existing;
  // 64 hex characters: a 256-bit key from the system's secure random generator.
  const key = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(KEY_NAME, key, options);
  return key;
}

async function open(): Promise<SQLiteDatabase | null> {
  if (Platform.OS === 'web') return null;
  try {
    // Loaded here, not at the top, so screens and tests that never touch chats do not load the native module.
    const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    // The key must be the first statement on an encrypted database (raw 256-bit key, hex).
    await db.execAsync(`PRAGMA key = "x'${await dbKey()}'"`);
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS messages (
        thread TEXT NOT NULL,
        id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (thread, id)
      );
      CREATE INDEX IF NOT EXISTS messages_order ON messages (thread, created_at, id);
      CREATE TABLE IF NOT EXISTS threads (
        thread TEXT PRIMARY KEY NOT NULL,
        has_more INTEGER NOT NULL DEFAULT 1
      );
    `);
    return db;
  } catch (error) {
    console.warn('[chat history] not available on this phone', error);
    return null;
  }
}

function database(): Promise<SQLiteDatabase | null> {
  if (!opening) opening = open();
  return opening;
}

function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

type Row = { data: string };
const rowsToMessages = (rows: Row[]) => rows.map((r) => fromRow(r.data)).filter((m): m is ChatMessage => !!m);

/** What was last written for each open chat (id → row), so a save writes only changes. */
const saved = new Map<string, Map<string, string>>();

/** The newest messages of a chat on the phone, or null if it has none (or no database). */
export async function loadThread(thread: string): Promise<SavedThread | null> {
  const db = await database();
  if (!db) return null;
  try {
    const rows = await db.getAllAsync<Row>('SELECT data FROM messages WHERE thread = ? ORDER BY created_at DESC, id DESC LIMIT ?', [thread, OPEN_WINDOW + 1]);
    const meta = await db.getFirstAsync<{ has_more: number }>('SELECT has_more FROM threads WHERE thread = ?', [thread]);
    if (rows.length === 0 && !meta) return null;
    const localMore = rows.length > OPEN_WINDOW;
    const messages = rowsToMessages(rows.slice(0, OPEN_WINDOW)).sort(compareMessages);
    saved.set(thread, snapshotOf(messages));
    return { messages, hasMore: meta ? meta.has_more === 1 : true, localMore };
  } catch (error) {
    console.warn('[chat history] read failed', error);
    return null;
  }
}

/** Messages on the phone older than `before`; `more` says whether even older ones are there. */
export async function loadOlderLocal(thread: string, before: Pick<ChatMessage, 'createdAt' | 'id'>): Promise<{ messages: ChatMessage[]; more: boolean }> {
  const db = await database();
  if (!db) return { messages: [], more: false };
  try {
    const rows = await db.getAllAsync<Row>(
      'SELECT data FROM messages WHERE thread = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?',
      [thread, before.createdAt, before.createdAt, before.id, OLDER_PAGE + 1],
    );
    const messages = rowsToMessages(rows.slice(0, OLDER_PAGE)).sort(compareMessages);
    const snapshot = saved.get(thread) ?? new Map<string, string>();
    for (const [id, data] of snapshotOf(messages)) snapshot.set(id, data);
    saved.set(thread, snapshot);
    return { messages, more: rows.length > OLDER_PAGE };
  } catch (error) {
    console.warn('[chat history] read failed', error);
    return { messages: [], more: false };
  }
}

/** Writes what changed in a chat since the last save, and trims the oldest beyond the limit. */
export function saveThread(thread: string, messages: readonly ChatMessage[], hasMore: boolean): Promise<void> {
  return serial(async () => {
    const db = await database();
    if (!db) return;
    const { upserts, deletes, snapshot } = diffForSave(saved.get(thread) ?? new Map(), messages);
    try {
      await db.withTransactionAsync(async () => {
        for (const row of upserts) {
          await db.runAsync('INSERT OR REPLACE INTO messages (thread, id, created_at, data) VALUES (?, ?, ?, ?)', [thread, row.id, row.createdAt, row.data]);
        }
        for (const id of deletes) await db.runAsync('DELETE FROM messages WHERE thread = ? AND id = ?', [thread, id]);
        await db.runAsync('INSERT OR REPLACE INTO threads (thread, has_more) VALUES (?, ?)', [thread, hasMore ? 1 : 0]);
        if (upserts.length) {
          // Keep the newest KEEP_PER_THREAD; anything older is fetched again from the server if needed.
          const cut = await db.getFirstAsync<{ created_at: string; id: string }>(
            'SELECT created_at, id FROM messages WHERE thread = ? ORDER BY created_at DESC, id DESC LIMIT 1 OFFSET ?',
            [thread, KEEP_PER_THREAD],
          );
          if (cut) {
            await db.runAsync('DELETE FROM messages WHERE thread = ? AND (created_at < ? OR (created_at = ? AND id <= ?))', [thread, cut.created_at, cut.created_at, cut.id]);
            await db.runAsync('UPDATE threads SET has_more = 1 WHERE thread = ?', [thread]);
          }
        }
      });
      saved.set(thread, snapshot);
    } catch (error) {
      console.warn('[chat history] write failed', error);
    }
  });
}

/** Deletes every chat kept on the phone: on sign-out, a different member, or account deletion. */
export function wipeChatHistory(): Promise<void> {
  return serial(async () => {
    saved.clear();
    if (Platform.OS === 'web') return;
    const db = opening ? await opening : null;
    opening = null;
    try {
      const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
      if (db) await db.closeAsync();
      await SQLite.deleteDatabaseAsync(DB_NAME);
    } catch {
      // No database yet, or already gone.
    }
  });
}
