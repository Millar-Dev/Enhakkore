import { Redirect, useLocalSearchParams } from 'expo-router';
import { ManageListingScreen } from '@/features/account/ManageListingScreen';
import { isManageKind } from '@/features/account/hosting';

/** /account/hosting/activity/{id} and /account/hosting/event/{id}: manage one listing you organise. */
export default function ManageListingRoute() {
  const { kind, id } = useLocalSearchParams<{ kind: string; id: string }>();
  if (!isManageKind(kind) || !id) return <Redirect href={'/account/hosting' as never} />;
  return <ManageListingScreen kind={kind} id={String(id)} />;
}
