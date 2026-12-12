import { ApiError } from '@enhakkore/api-client';
import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { api } from '@/core/api';
import { SessionProvider, useSession } from '@/core/session/SessionProvider';
import { tokenStore } from '@/core/session/tokenStore';
import { memoryStore, setStoreForTests, getStore } from '@/core/storage/store';

function Status() {
  const { status, user } = useSession();
  return <Text testID="status">{`${status}:${user?.name ?? '-'}`}</Text>;
}

const savedUser = { id: 'u1', name: 'Saved Member', email: 'm@example.com', locale: 'en' };

beforeEach(async () => {
  setStoreForTests(memoryStore());
  await tokenStore.set('header.payload.signature');
});
afterEach(() => jest.restoreAllMocks());

describe('Opening the app', () => {
  test('a signed-in member sees the app at once, without waiting for the server', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockReturnValue(new Promise(() => undefined)); // the server never answers
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Saved Member'));
  });

  test('the background check still signs the member out when the session has ended', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockRejectedValue(new ApiError(401, 'unauthorized', 'Session ended'));
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedOut:-'));
  });

  test('the fresh profile from the server replaces the saved one', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockResolvedValue({ user: { ...savedUser, name: 'Fresh Member' } } as never);
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Fresh Member'));
  });

  test('no saved profile: waits for the server as before', async () => {
    jest.spyOn(api.auth, 'session').mockReturnValue(new Promise(() => undefined));
    await render(<SessionProvider><Status /></SessionProvider>);
    expect(screen.getByTestId('status')).toHaveTextContent('loading:-');
  });
});
