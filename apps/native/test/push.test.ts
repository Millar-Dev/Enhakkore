import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from '@/core/api';
import { disablePushHere, enablePush, hasPushToken, pushAsked, sendToken, syncPush } from '@/core/push';
import { pushNotificationId, pushTarget } from '@/core/push/route';
import { memoryStore, setStoreForTests } from '@/core/storage/store';

const N = Notifications as jest.Mocked<typeof Notifications>;

beforeEach(() => {
  setStoreForTests(memoryStore());
  Platform.OS = 'android';
  jest.spyOn(api.me, 'registerDevice').mockResolvedValue({ ok: true });
  jest.spyOn(api.me, 'removeDevice').mockResolvedValue({ ok: true });
});
afterEach(() => jest.restoreAllMocks());

describe('Push taps', () => {
  test('website paths and Enhakkore addresses are followed; anything else opens the notification centre', () => {
    expect(pushTarget({ link: '/account/messages/abc' })).toBe('https://www.theenhakkore.com/account/messages/abc');
    expect(pushTarget({ link: 'https://www.theenhakkore.com/chats' })).toBe('https://www.theenhakkore.com/chats');
    expect(pushTarget({ link: 'https://evil.example/x' })).toBe('https://www.theenhakkore.com/account/notifications');
    expect(pushTarget({ link: '//evil.example' })).toBe('https://www.theenhakkore.com/account/notifications');
    expect(pushTarget(null)).toBe('https://www.theenhakkore.com/account/notifications');
  });

  test('only a plain id is used to mark the notification read', () => {
    expect(pushNotificationId({ notificationId: 'ck_123-abc' })).toBe('ck_123-abc');
    expect(pushNotificationId({ notificationId: '../x' })).toBeNull();
    expect(pushNotificationId({})).toBeNull();
  });
});

describe('Turning push on and off', () => {
  test('allowed: the phone is registered with the account and remembered', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: true, canAskAgain: true } as never);
    expect(await enablePush()).toBe('enabled');
    expect(api.me.registerDevice).toHaveBeenCalledWith('device-token-1', 'ANDROID', expect.objectContaining({ appVersion: expect.any(String) }));
    expect(hasPushToken()).toBe(true);
    expect(pushAsked()).toBe(true);
    await disablePushHere();
    expect(api.me.removeDevice).toHaveBeenCalledWith('device-token-1');
    expect(hasPushToken()).toBe(false);
  });

  test('not allowed: nothing is registered', async () => {
    expect(await enablePush()).toBe('denied');
    expect(api.me.registerDevice).not.toHaveBeenCalled();
  });

  test('no Firebase settings in the build yet: says so, registers nothing', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: true, canAskAgain: true } as never);
    N.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('Default FirebaseApp is not initialized'));
    expect(await enablePush()).toBe('unavailable');
    expect(api.me.registerDevice).not.toHaveBeenCalled();
  });
});

describe('Keeping the server copy current without flooding it', () => {
  test('the same token is sent once, however often the phone announces it', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true } as never);
    await syncPush();
    // Android announces the token again every time it is asked for; each announcement calls sendToken.
    for (let i = 0; i < 20; i++) await sendToken('device-token-1');
    await syncPush();
    expect(api.me.registerDevice).toHaveBeenCalledTimes(1);
  });

  test('overlapping starts share one request', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true } as never);
    await Promise.all([syncPush(), syncPush(), syncPush(), syncPush()]);
    expect(api.me.registerDevice).toHaveBeenCalledTimes(1);
  });

  test('a new token is sent and the old one removed', async () => {
    await sendToken('device-token-1');
    await sendToken('device-token-2');
    expect(api.me.registerDevice).toHaveBeenCalledTimes(2);
    expect(api.me.removeDevice).toHaveBeenCalledWith('device-token-1');
  });
});

