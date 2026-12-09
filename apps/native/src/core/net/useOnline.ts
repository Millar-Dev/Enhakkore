import { useNetworkState } from 'expo-network';

/** True unless the phone reports no internet. Unknown counts as online. */
export function useOnline(): boolean {
  const state = useNetworkState();
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}
