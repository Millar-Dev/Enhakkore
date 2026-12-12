import { useLocalSearchParams } from 'expo-router';
import { CampaignScreen } from '@/features/voting/CampaignScreen';

export default function VotingCampaignRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <CampaignScreen key={String(slug)} slug={String(slug)} />;
}
