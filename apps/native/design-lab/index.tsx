import '@expo/metro-runtime';
import { useFonts } from 'expo-font';
import { registerRootComponent } from 'expo';
import Constants from 'expo-constants';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { onPhoto, type Destination, type Person, type Viewer } from '@enhakkore/design-tokens/redesign';
import '@/core/i18n';
import { openStore } from '@/core/storage/store';
import {
  Avatar, AvatarStack, Button, ButtonRow, Card, Chip, ChipRow, EmptyState, ErrorState, HoldButton, IconButton, Loading, MainTabBar, Notice, PickField, Refreshing, RedesignThemeProvider,
  Row, RowList, SearchField, Segments, Sheet, Stepper, Surface, Switch, Tabs, Tag, Text, TextField, ThemePicker, ToggleButton, applySavedTheme, useColors, useIsDark,
} from '@/redesign';
import { REDESIGN_FONT_FILES } from '@/redesign/fonts';
import { photo } from './photos';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/*
 * The private test screen for the app's redesigned parts, on made-up sample
 * content. It never calls the server, and saves only the theme choice. It is its
 * own entry file and its own Android app, "Enhakkore Test": the real app starts
 * from expo-router and has no route or link to it. How to build and open it:
 * docs/redesign/TEST-APP.md.
 */

const PEOPLE: Person[] = ['Ash Sample', 'Bex Sample', 'Cai Sample', 'Dee Sample', 'Eli Sample'].map((name, i) => ({ id: `p${i}`, name }));
const ME: Person = { id: 'me', name: 'You There', me: true };
const PLACES = ['Arusha', 'Dar es Salaam', 'Dodoma', 'Moshi', 'Mwanza', 'Zanzibar'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const none = () => undefined;

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <View style={{ paddingTop: 44, gap: 16 }}><View style={{ gap: 4 }}><Text role="screenTitle" accessibilityRole="header">{title}</Text>{note && <Text role="supporting" ink="textSecondary">{note}</Text>}</View>{children}</View>;
}
const Set = ({ name, children }: { name: string; children: ReactNode }) => <View style={{ gap: 12, paddingTop: 6 }}><Text role="supporting" ink="textSecondary">{name}</Text>{children}</View>;

function Buttons() {
  const [busy, setBusy] = useState(false);
  const [like, setLike] = useState(false);
  const [saved, setSaved] = useState(false);
  const [gone, setGone] = useState(false);
  return (
    <Part title="Buttons">
      <Set name="Kinds"><ButtonRow><Button onPress={none}>Join activity</Button><Button kind="quiet" onPress={none}>Not now</Button><Button kind="text" onPress={none}>See all</Button><Button kind="danger" icon="trash-2" onPress={none}>Remove</Button></ButtonRow></Set>
      <Set name="Small, with an icon, unavailable"><ButtonRow><Button size="small" icon="plus" onPress={none}>Create</Button><Button size="small" kind="quiet" icon="share-2" onPress={none}>Share</Button><Button disabled onPress={none}>Sold out</Button></ButtonRow></Set>
      <Set name="Working on it"><Button full busy={busy} onPress={async () => { setBusy(true); await wait(1800); setBusy(false); }}>Tap to send</Button></Set>
      <Set name="Icons only"><ButtonRow><IconButton icon="search" label="Search" onPress={none} /><IconButton icon="plus" label="Create" onPress={none} /><IconButton icon="messages-square" label="Chats" count={12} onPress={none} /><IconButton icon="messages-square" label="Chats" count={240} onPress={none} /><IconButton icon="share-2" label="Share" disabled onPress={none} /></ButtonRow></Set>
      <Set name="Like and save. Tap quickly to interrupt"><ButtonRow><ToggleButton testID="like" icon="heart" effect="drop" label="Like" count={like ? 25 : 24} on={like} onChange={setLike} /><ToggleButton icon="bookmark" label="Save" on={saved} onChange={setSaved} /></ButtonRow></Set>
      <Set name="Hold for one second. Let go early to cancel">
        {gone ? <Notice tone="good" action={{ label: 'Put it back', onPress: () => setGone(false) }}>Sample deleted</Notice> : <HoldButton testID="hold" full hint="Hold for one second" confirmLabel="Press again to delete" onConfirm={() => setGone(true)}>Hold to delete</HoldButton>}
      </Set>
    </Part>
  );
}

function Cards({ viewer, width }: { viewer: Viewer; width: number }) {
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const save = (id: string, color?: string) => <ToggleButton icon="bookmark" label="Save" color={color} on={!!saved[id]} onChange={(on) => setSaved({ ...saved, [id]: on })} />;
  const stack = (total: number, over?: boolean) => <AvatarStack viewer={viewer} people={PEOPLE.slice(0, total)} total={total} noun="going" empty="Be the first to join" over={over} />;
  const half = Math.min(230, width * 0.7);
  return (
    <Part title="Cards">
      <Set name="Feature"><Card shape="feature" width={width} title="Sample hike to the waterfall" photo={photo('waterfall')} icon="mountain" facts={['Saturday, 7:00', 'Arusha']} status="Places left" tag={<Tag tone="good">Places left</Tag>} people={stack(18, true)} action={save('a', onPhoto.text)} onPress={none} /></Set>
      <Set name="In a rail">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ gap: 14, paddingHorizontal: 16 }}>
          <Card width={half} title="Sample market walk" photo={photo('centre')} facts={['Sunday, 9:00', 'Free']} people={stack(5)} action={save('b')} onPress={none} />
          <Card width={half} title="A sample with a much longer title that has to wrap" photo={photo('mountain')} facts={['Friday, 18:30', 'TSh 15,000']} status="Waiting for approval" tag={<Tag tone="warn">Waiting for approval</Tag>} people={stack(1240)} action={save('c')} onPress={none} />
          <Card width={half} title="Photo that does not load" photo={photo('missing')} icon="calendar" facts={['Date to be confirmed']} people={stack(0)} onPress={none} />
        </ScrollView>
      </Set>
      <Set name="In a list"><Card shape="side" width={width} title="Sample football evening" photo={photo('mountain')} facts={['Today, 17:00', 'Mwanza']} people={stack(11)} action={save('d')} onPress={none} /><Card shape="side" width={width} title="No photo yet" icon="users" facts={['Community', 'Dodoma']} onPress={none} /></Set>
      <Set name="Surfaces and tags"><Surface><Text role="cardTitle" style={{ marginBottom: 10 }}>Plain surface</Text><ButtonRow><Tag tone="good" icon="check">Confirmed</Tag><Tag tone="info">New</Tag><Tag tone="bad">Cancelled</Tag><Tag>Draft</Tag></ButtonRow></Surface><Surface quiet><Text>Quiet surface</Text></Surface></Set>
    </Part>
  );
}

function People({ viewer }: { viewer: Viewer }) {
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState(false);
  const go = async (fail = false) => { setFailed(false); setBusy(true); await wait(900); setBusy(false); if (fail) setFailed(true); else setJoined((j) => !j); };
  const people = joined ? [...PEOPLE, ME] : PEOPLE;
  const total = 11 + Number(joined);
  return (
    <Part title="People" note={viewer === 'visitor' ? 'Signed out: the count only, with no faces and no names.' : 'Signed in: faces of the people the server allows. Hidden profiles stay in the count and are never drawn.'}>
      <Set name="Join, and your face goes first">
        <Surface>
          <View style={{ gap: 12 }}>
            <AvatarStack testID="going" viewer={viewer} people={people} total={total} noun="going" empty="Be the first to join" size={36} onOpen={() => setList(true)} />
            <ButtonRow><Button busy={busy} kind={joined ? 'quiet' : 'main'} onPress={() => go()}>{joined ? 'Leave' : 'Join'}</Button><Button kind="text" onPress={() => go(true)}>Join, but fail</Button></ButtonRow>
            {failed && <Notice tone="bad" action={{ label: 'Try again', onPress: () => go() }}>You have not joined. The count is unchanged.</Notice>}
          </View>
        </Surface>
      </Set>
      <Set name="Every size of crowd">
        {[0, 1, 3, 4, 1240].map((n) => <AvatarStack key={n} viewer={viewer} people={PEOPLE.slice(0, n)} total={n} noun={n === 1 ? 'member' : 'members'} empty="No members yet" />)}
        <AvatarStack viewer={viewer} total={42} noun="members, count only" empty="" />
      </Set>
      <Set name="Faces"><ButtonRow><Avatar name="Ash Sample" size={28} /><Avatar name="Bex Sample" size={40} /><Avatar name="@sample" size={56} /><Avatar name="" size={56} /></ButtonRow></Set>
      <Sheet open={list} onClose={() => setList(false)} title={`${total} going`}>
        <RowList>{people.map((p) => <Row key={p.id} lead={<Avatar name={p.name} size={44} />} title={p.me ? 'You' : p.name} detail="Sample profile" onPress={none} />)}</RowList>
        <Notice>{`${total - people.length} more people keep their profile hidden.`}</Notice>
      </Sheet>
    </Part>
  );
}

function TabsPart() {
  const [tab, setTab] = useState<'activities' | 'communities' | 'events'>('activities');
  const [view, setView] = useState<'discover' | 'upcoming' | 'recaps'>('discover');
  const [on, setOn] = useState<string[]>(['Free']);
  return (
    <Part title="Tabs">
      <Set name="Main tabs"><Tabs testID="tabs" label="Explore" chosen={tab} onChoose={setTab} items={[{ key: 'activities', label: 'Activities' }, { key: 'communities', label: 'Communities', count: 3 }, { key: 'events', label: 'Events' }]} /><Text>{tab[0].toUpperCase() + tab.slice(1)} go here.</Text></Set>
      <Set name="Views of the same thing"><Segments testID="views" label="Show" chosen={view} onChoose={setView} items={[{ key: 'discover', label: 'Discover' }, { key: 'upcoming', label: 'Upcoming' }, { key: 'recaps', label: 'Recaps' }]} /></Set>
      <Set name="Filters"><ChipRow label="Filters">{['Free', 'Today', 'This weekend', 'Sports', 'Learning'].map((x) => <Chip key={x} on={on.includes(x)} onToggle={() => setOn(on.includes(x) ? on.filter((y) => y !== x) : [...on, x])}>{x}</Chip>)}</ChipRow></Set>
    </Part>
  );
}

function Sheets() {
  const [open, setOpen] = useState<'' | 'short' | 'long' | 'must'>('');
  const close = () => setOpen('');
  return (
    <Part title="Sheets" note="Drag it, flick it away, or catch it while it moves.">
      <ButtonRow><Button kind="quiet" onPress={() => setOpen('short')}>Short sheet</Button><Button kind="quiet" onPress={() => setOpen('long')}>Long list</Button><Button kind="quiet" onPress={() => setOpen('must')}>Needs an answer</Button></ButtonRow>
      <Sheet testID="short" open={open === 'short'} onClose={close} title="Share this activity"><RowList><Row icon="link" title="Copy link" onPress={close} /><Row icon="messages-square" title="Send in a chat" onPress={close} /><Row icon="qr-code" title="Show a QR code" onPress={close} /></RowList></Sheet>
      <Sheet testID="long" open={open === 'long'} onClose={close} title="Choose a place" size="tall" footer={<Button full style={{ flex: 1 }} onPress={close}>Done</Button>}><RowList>{Array.from({ length: 30 }, (_, i) => <Row key={i} icon="map-pin" title={`Sample place ${i + 1}`} onPress={close} />)}</RowList></Sheet>
      <Sheet testID="must" open={open === 'must'} onClose={close} dismissible={false} title="Leave without saving?" footer={<><Button kind="quiet" style={{ flex: 1 }} onPress={close}>Keep editing</Button><Button kind="danger" style={{ flex: 1 }} onPress={close}>Discard</Button></>}><Text>Your changes to this sample will be lost.</Text></Sheet>
    </Part>
  );
}

function Fields() {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [place, setPlace] = useState<string | null>(null);
  const [seats, setSeats] = useState(2);
  const [on, setOn] = useState(true);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const runs = useRef(0);
  const [log, setLog] = useState('');
  const search = async (text: string, signal: AbortSignal) => {
    if (!text) { setFound(null); setBusy(false); return; }
    setBusy(true);
    runs.current += 1;
    setLog(`${runs.current} ${runs.current === 1 ? 'search' : 'searches'} so far`);
    await wait(700);
    if (signal.aborted) return;
    setBusy(false);
    setFound(PLACES.filter((p) => p.toLowerCase().includes(text.toLowerCase())));
  };
  return (
    <Part title="Fields">
      <TextField label="Name" hint="As it should appear on the page" value={name} onChangeText={setName} error={name.length > 0 && name.length < 3 ? 'Use at least 3 letters' : undefined} />
      <TextField label="Password" secureTextEntry defaultValue="sample-only" autoComplete="off" />
      <TextField label="Not available" editable={false} value="Locked while it is being reviewed" />
      <TextField label="About" optional="(optional)" multiline value={about} onChangeText={setAbout} maxLength={120} left={(n) => `${n} characters left`} hint="Up to 120 letters" />
      <Set name="Search as you type"><SearchField testID="search" label="Search places" value={q} onChange={setQ} onSearch={search} busy={busy} /><Text testID="found" role="supporting" ink="textSecondary">{found ? (found.length ? found.join(', ') : 'No place matches') : 'Try "ar" or "mo"'}{log ? `. ${log}` : ''}</Text></Set>
      <PickField label="City" placeholder="Choose a city" icon="map-pin" value={place} onChange={setPlace} options={PLACES.map((p) => ({ key: p, label: p }))} />
      <Stepper label="Seats" hint="Up to 6" value={seats} onChange={setSeats} min={1} max={6} less="One seat fewer" more="One seat more" />
      <Switch label="Reminders" hint="A message the day before" on={on} onChange={setOn} />
      <Switch label="Not available" on={false} disabled onChange={none} />
    </Part>
  );
}

function States() {
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const retry = async () => { setBusy(true); await wait(1400); setBusy(false); };
  return (
    <>
      <Part title="Rows">
        <RowList title="Account"><Row icon="user" title="Edit profile" onPress={none} /><Row icon="globe" title="Language" value="English" onPress={none} /><Row icon="lock" title="Privacy and safety" detail="Who can see you and message you" onPress={none} /><Row icon="log-out" title="Sign out" danger onPress={none} /></RowList>
        <RowList title="Members"><Row lead={<Avatar name="Ash Sample" size={44} />} title="Ash Sample" detail="Organiser" end={<Button size="small" kind="quiet" onPress={none}>Message</Button>} /><Row icon="clock" title="Starts" value="Saturday, 7:00" /></RowList>
      </Part>
      <Part title="Loading">
        <Set name="First visit"><Loading label="Loading people" wait={0} count={2} /><Loading label="Loading activities" shape="side" count={1} wait={0} /><Loading label="Loading cards" shape="cards" count={1} wait={0} /></Set>
        <Set name="Coming back: saved content stays while it updates"><Refreshing on={again} label="Updating" /><Row icon="calendar" title="Saved sample, still readable and still tappable" onPress={none} /><Button kind="quiet" size="small" onPress={async () => { setAgain(true); await wait(2400); setAgain(false); }}>Update</Button></Set>
      </Part>
      <Part title="Empty and error states">
        <EmptyState icon="calendar" title="No upcoming activities" body="When you join one, it shows here." action={{ label: 'Find something to do', onPress: none }} />
        <ErrorState kind="offline" title="You are offline" body="Check your connection. What you saved is still here." action={{ label: 'Try again', onPress: retry, busy }} />
        <ErrorState title="This did not load" body="Something went wrong on our side." action={{ label: 'Try again', onPress: retry, busy }} second={{ label: 'Go back', onPress: none }} />
        <Notice tone="warn">Your receipt is being checked. Your place is not confirmed yet.</Notice><Notice tone="bad" action={{ label: 'Try again', onPress: retry, busy }}>Your message was not sent.</Notice><Notice tone="good">Your changes are saved.</Notice><Notice tone="info">Times are shown in your own time zone.</Notice>
      </Part>
    </>
  );
}

function Screen() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const inner = Math.min(width, 560) - 32;
  const [viewer, setViewer] = useState<Viewer>('member');
  const [place, setPlace] = useState<Destination['key']>('explore');
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <ScrollView testID="lab" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingTop: 56, paddingBottom: 48, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <Text role="pageTitle" accessibilityRole="header">Shared parts</Text>
        <Text ink="textSecondary" style={{ marginVertical: 8 }}>{`A private test app. Everything here is a sample and nothing is sent. Only the theme you choose is remembered, on this phone.${BUILD ? ` Build ${BUILD}.` : ''}`}</Text>
        <View style={{ gap: 20 }}>
          <ThemePicker label="Theme" words={{ light: 'Light', dark: 'Dark', system: 'System' }} />
          <Segments testID="viewer" label="Viewing as" chosen={viewer} onChoose={setViewer} items={[{ key: 'member', label: 'Signed in' }, { key: 'visitor', label: 'Signed out' }]} />
        </View>
        <Buttons /><Cards viewer={viewer} width={inner} /><People viewer={viewer} /><TabsPart /><Sheets /><Fields /><States />
      </ScrollView>
      <MainTabBar label="Sample navigation" current={place} onChoose={setPlace} counts={{ chats: 4 }} />
    </View>
  );
}

const BUILD = Constants.expoConfig?.extra?.build as string | undefined;
function Bar() { return <StatusBar style={useIsDark() ? 'light' : 'dark'} />; }

export function DesignLab() {
  const [ready, failed] = useFonts(REDESIGN_FONT_FILES);
  const [open, setOpen] = useState(false);
  // The saved theme is read before anything is drawn, so the first screen is already the right one.
  useEffect(() => { void openStore().then(applySavedTheme).catch(() => undefined).finally(() => setOpen(true)); }, []);
  const show = open && (ready || !!failed);
  useEffect(() => { if (show) void SplashScreen.hideAsync().catch(() => undefined); }, [show]);
  if (!show) return null;
  return <SafeAreaProvider><RedesignThemeProvider><Bar /><Screen /></RedesignThemeProvider></SafeAreaProvider>;
}

registerRootComponent(DesignLab);
