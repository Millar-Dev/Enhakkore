import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from './Dialog';

export interface ConfirmOptions {
  title: string;
  body?: string;
  /** The yes button ("Leave group"). */
  confirmLabel: string;
  /** The no button. Default common.cancel ("Cancel" / "Ghairi"). */
  cancelLabel?: string;
  /** The yes button turns red: for deleting, leaving, cancelling a booking. */
  destructive?: boolean;
}

/** Asks a yes/no question in a dialog; true only when the member presses the confirm button. */
export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

interface Ask {
  options: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

const ConfirmContext = createContext<Confirm | null>(null);

/** Outside a ConfirmProvider nothing can be shown, so the answer is always no. */
const notMounted: Confirm = async () => false;

/**
 * Shows the dialogs that useConfirm() asks for, one at a time (the next waits).
 * Mount it once near the root, inside ThemeProvider.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation();
  const [asks, setAsks] = useState<Ask[]>([]);
  // The last question shown stays on screen while its dialog closes.
  const [shown, setShown] = useState<Ask | null>(null);
  const current = asks[0];
  if (current && current !== shown) setShown(current);

  const confirm = useCallback<Confirm>((options) => new Promise<boolean>((resolve) => setAsks((list) => [...list, { options, resolve }])), []);

  const answer = useCallback((ask: Ask, ok: boolean) => {
    // A promise settles once, so a second tap changes nothing.
    ask.resolve(ok);
    setAsks((list) => list.filter((item) => item !== ask));
  }, []);

  // Questions still open when the provider goes away are answered no.
  const open = useRef<Ask[]>([]);
  useEffect(() => {
    open.current = asks;
  }, [asks]);
  useEffect(
    () => () => {
      for (const ask of open.current) ask.resolve(false);
    },
    [],
  );

  const ask = current ?? shown;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {ask ? (
        <Dialog
          visible={!!current}
          title={ask.options.title}
          body={ask.options.body}
          onClose={() => answer(ask, false)}
          testID="confirm-dialog"
          actions={[
            { label: ask.options.confirmLabel, variant: ask.options.destructive ? 'danger' : 'primary', onPress: () => answer(ask, true), testID: 'confirm-ok' },
            { label: ask.options.cancelLabel ?? tr('common.cancel'), variant: 'ghost', onPress: () => answer(ask, false), testID: 'confirm-cancel' },
          ]}
        />
      ) : null}
    </ConfirmContext.Provider>
  );
}

/**
 * `const confirm = useConfirm(); if (await confirm({ title, confirmLabel, destructive: true })) leave();`
 * Needs a ConfirmProvider above it; without one every answer is no.
 */
export function useConfirm(): Confirm {
  return useContext(ConfirmContext) ?? notMounted;
}
