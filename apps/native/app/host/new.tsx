import { useLocalSearchParams } from 'expo-router';
import { BuilderScreen } from '@/features/host/BuilderScreen';

export default function NewListingRoute() {
  const { kind, draft, resume } = useLocalSearchParams<{ kind?: string; draft?: string; resume?: string }>();
  const k = kind ? String(kind) : undefined;
  const d = draft ? String(draft) : undefined;
  return <BuilderScreen key={d ?? k ?? resume ?? 'new'} kind={k} draftId={d} resumeLocal={resume === 'local'} />;
}
