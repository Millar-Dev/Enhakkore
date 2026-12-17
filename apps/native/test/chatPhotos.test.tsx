import { fireEvent, render, screen } from '@testing-library/react-native';
import { initI18n } from '@/core/i18n';
import type { ChatMessage } from '@/features/chats/engine';
import { Bubble, PhotoViewer } from '@/features/chats/ThreadScreen';

jest.mock('@/core/api', () => ({ api: {} }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

/* A photo as the live site stores it: on Cloudinary, sent from the website with its file name as the body. */
const PHOTO = 'https://res.cloudinary.com/demo/image/upload/v1/enhakkore/chat-media/abc.jpg';
const message = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1', clientId: null, authorId: 'u2', authorName: 'Ozaa', mine: false, kind: 'IMAGE', body: 'Screenshot_20261217-092600.png',
  attachments: [PHOTO], createdAt: '2026-12-17T08:00:00.000Z', removed: false, replyTo: null, state: 'sent', ...over,
});
const bubble = (m: ChatMessage, handlers: { onOpenPhoto?: jest.Mock; onOpenAttachment?: jest.Mock } = {}) =>
  render(<Bubble message={m} showName locale="en" onFailed={jest.fn()} onOpenPhoto={handlers.onOpenPhoto ?? jest.fn()} onOpenAttachment={handlers.onOpenAttachment ?? jest.fn()} />);

beforeAll(() => initI18n('en'));

describe('photos in the app chat', () => {
  it('a photo message shows the picture, not the word "Attachment"', async () => {
    await bubble(message());
    expect((screen.getByTestId('chat-photo-image').props.source as { uri: string }).uri).toBe(PHOTO);
    expect(screen.queryByText(/Attachment/)).toBeNull();
    expect(screen.queryByText('Screenshot_20261217-092600.png')).toBeNull();
  });

  it('a real caption shows under the photo', async () => {
    await bubble(message({ body: 'At the stadium!' }));
    expect(screen.getByTestId('chat-photo-image')).toBeTruthy();
    expect(screen.getByText('At the stadium!')).toBeTruthy();
  });

  it('tapping the photo opens it full screen', async () => {
    const onOpenPhoto = jest.fn();
    await bubble(message(), { onOpenPhoto });
    fireEvent.press(screen.getByTestId('chat-bubble-photo'));
    expect(onOpenPhoto).toHaveBeenCalledWith(PHOTO);
  });

  it('a photo still sending shows straight away', async () => {
    await bubble(message({ mine: true, state: 'sending', body: 'Photo' }));
    expect(screen.getByTestId('chat-photo-image')).toBeTruthy();
    expect(screen.getByText('Sending…')).toBeTruthy();
  });

  it('a removed photo is never shown', async () => {
    await bubble(message({ removed: true, kind: 'REMOVED' }));
    expect(screen.queryByTestId('chat-photo-image')).toBeNull();
    expect(screen.getByText('This message was removed')).toBeTruthy();
  });

  it('a document opens as a link instead of sending people to the website', async () => {
    const onOpenAttachment = jest.fn();
    await bubble(message({ kind: 'DOCUMENT', body: 'notes.pdf', attachments: ['https://res.cloudinary.com/demo/raw/upload/v1/notes.pdf'] }), { onOpenAttachment });
    expect(screen.queryByTestId('chat-photo-image')).toBeNull();
    fireEvent.press(screen.getByText('notes.pdf'));
    expect(onOpenAttachment).toHaveBeenCalledWith('https://res.cloudinary.com/demo/raw/upload/v1/notes.pdf');
  });

  it('the full-screen view shows the photo and closes on tap', async () => {
    const onClose = jest.fn();
    const view = await render(<PhotoViewer uri={PHOTO} onClose={onClose} />);
    expect((screen.getByTestId('chat-photo-full').props.source as { uri: string }).uri).toBe(PHOTO);
    fireEvent.press(screen.getByLabelText('Close photo'));
    expect(onClose).toHaveBeenCalled();
    view.unmount();
  });
});
