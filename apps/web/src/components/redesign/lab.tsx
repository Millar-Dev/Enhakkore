'use client';

import { compactCount, type Person, type Viewer } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Avatar, AvatarStack, Button, ButtonLink, Card, Chip, ChipRow, EmptyState, ErrorState, HoldButton, Icon, IconButton, Loading, MainNav, Notice, Photo, PickField, Refreshing,
  Row, RowList, SearchField, Segments, Sheet, Stepper, Surface, Switch, Tabs, Tag, TextArea, TextField, ToggleButton, tabPanel,
} from './index';
import './lab.css';

/*
 * The private test page: every part in every state, on made-up sample content.
 * It never calls the server and saves nothing.
 */

const PEOPLE: Person[] = ['Ash Sample', 'Bex Sample', 'Cai Sample', 'Dee Sample', 'Eli Sample'].map((name, i) => ({ id: `p${i}`, name }));
const ME: Person = { id: 'me', name: 'You There', me: true };
const PLACES = ['Arusha', 'Dar es Salaam', 'Dodoma', 'Moshi', 'Mwanza', 'Zanzibar'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Part({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return <section id={id} className="lab-part"><h2>{title}</h2>{note && <p className="lab-note">{note}</p>}<div className="lab-in">{children}</div></section>;
}
const Set = ({ name, children, wide }: { name: string; children: ReactNode; wide?: boolean }) => <div className={wide ? 'lab-set lab-wide' : 'lab-set'}><h3>{name}</h3>{children}</div>;

export function Lab({ photos }: { photos: { feature: string; one: string; two: string } }) {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'system') delete html.dataset.theme; else html.dataset.theme = theme;
    return () => { delete html.dataset.theme; };
  }, [theme]);

  const [viewer, setViewer] = useState<Viewer>('member');
  return (
    <main id="main" className="lab">
      <header className="lab-head">
        <h1>Shared parts</h1>
        <p>Private test page. Everything here is a sample: nothing is saved or sent.</p>
        <div className="lab-bar">
          <Segments label="Theme" chosen={theme} onChoose={setTheme} items={[{ key: 'system', label: 'System' }, { key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }]} />
          <Segments label="Viewing as" chosen={viewer} onChoose={setViewer} items={[{ key: 'member', label: 'Signed in' }, { key: 'visitor', label: 'Signed out' }]} />
        </div>
      </header>
      <Buttons /><Cards photos={photos} viewer={viewer} /><People viewer={viewer} /><TabsPart /><Sheets /><Fields /><Rows /><LoadingPart /><Errors /><Navigation />
    </main>
  );
}

function Buttons() {
  const [busy, setBusy] = useState(false);
  const [like, setLike] = useState(false);
  const [saved, setSaved] = useState(false);
  const [gone, setGone] = useState(false);
  return (
    <Part id="buttons" title="Buttons">
      <Set name="Kinds"><div className="lab-row"><Button>Join activity</Button><Button kind="quiet">Not now</Button><Button kind="text">See all</Button><Button kind="danger" icon="trash-2">Remove</Button></div></Set>
      <Set name="Small, with an icon, unavailable"><div className="lab-row"><Button size="small" icon="plus">Create</Button><Button size="small" kind="quiet" icon="share-2">Share</Button><Button disabled>Sold out</Button><ButtonLink href="#cards" kind="quiet" size="small">A link</ButtonLink></div></Set>
      <Set name="Working on it"><Button full busy={busy} busyLabel="Sending" onClick={async () => { setBusy(true); await wait(1800); setBusy(false); }}>Tap to send</Button></Set>
      <Set name="Icons only"><div className="lab-row"><IconButton icon="search" label="Search" /><IconButton icon="plus" label="Create" /><IconButton icon="messages-square" label="Chats" count={12} /><IconButton icon="messages-square" label="Chats" count={240} /><IconButton icon="share-2" label="Share" disabled /></div></Set>
      <Set name="Like and save. Tap quickly to interrupt"><div className="lab-row"><ToggleButton icon="heart" effect="drop" label="Like" count={like ? 25 : 24} on={like} onChange={setLike} /><ToggleButton icon="bookmark" label="Save" on={saved} onChange={setSaved} /></div></Set>
      <Set name="Hold for one second. Let go early to cancel">
        {gone ? <Notice tone="good" action={{ label: 'Put it back', onPress: () => setGone(false) }}>Sample deleted</Notice>
          : <HoldButton full hint="Hold for one second" confirmLabel="Press again to delete" onConfirm={() => setGone(true)}>Hold to delete</HoldButton>}
      </Set>
    </Part>
  );
}

function useSampleJoin() {
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async (fail = false) => {
    setFailed(false); setBusy(true);
    await wait(900);
    setBusy(false);
    if (fail) setFailed(true); else setJoined((j) => !j);
  };
  return { joined, busy, failed, go };
}

function Cards({ photos, viewer }: { photos: { feature: string; one: string; two: string }; viewer: Viewer }) {
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const save = (id: string) => <ToggleButton icon="bookmark" label="Save" on={!!saved[id]} onChange={(on) => setSaved({ ...saved, [id]: on })} />;
  const stack = (total: number, over?: boolean) => <AvatarStack viewer={viewer} people={PEOPLE.slice(0, total)} total={total} noun="going" empty="Be the first to join" over={over} />;
  return (
    <Part id="cards" title="Cards">
      <Set name="Feature" wide><Card shape="feature" heading="h4" eager href="#cards" title="Sample hike to the waterfall" photo={photos.feature} icon="mountain" facts={['Saturday, 7:00', 'Arusha']} tag={<Tag tone="good">Places left</Tag>} people={stack(18, true)} action={save('a')} /></Set>
      <Set name="In a grid" wide>
        <div className="lab-grid">
          <Card heading="h4" href="#cards" title="Sample market walk" photo={photos.one} facts={['Sunday, 9:00', 'Free']} people={stack(5)} action={save('b')} />
          <Card heading="h4" href="#cards" title="A sample with a much longer title that has to wrap on to a second line" photo={photos.two} facts={['Friday, 18:30', 'TSh 15,000']} tag={<Tag tone="warn">Waiting for approval</Tag>} people={stack(1240)} action={save('c')} />
          <Card heading="h4" href="#cards" title="Photo that does not load" photo="/missing-sample.jpg" icon="calendar" facts={['Date to be confirmed']} people={stack(0)} />
        </div>
      </Set>
      <Set name="In a list"><Card shape="side" heading="h4" href="#cards" title="Sample football evening" photo={photos.two} facts={['Today, 17:00', 'Mwanza']} people={stack(11)} action={save('d')} /><Card shape="side" heading="h4" href="#cards" title="No photo yet" icon="users" facts={['Community', 'Dodoma']} /></Set>
      <Set name="Surfaces and tags"><Surface><b>Plain surface</b><div className="lab-row lab-gap"><Tag tone="good" icon="check">Confirmed</Tag><Tag tone="info">New</Tag><Tag tone="bad">Cancelled</Tag><Tag>Draft</Tag></div></Surface><Surface quiet>Quiet surface</Surface></Set>
    </Part>
  );
}

function People({ viewer }: { viewer: Viewer }) {
  const { joined, busy, failed, go } = useSampleJoin();
  const [list, setList] = useState(false);
  const people = joined ? [...PEOPLE, ME] : PEOPLE;
  const total = 11 + Number(joined);
  return (
    <Part id="people" title="People" note={viewer === 'visitor' ? 'Signed out: the count only, with no faces and no names.' : 'Signed in: faces of the people the server allows. Hidden profiles stay in the count and are never drawn.'}>
      <Set name="Join, and your face goes first">
        <Surface>
          <AvatarStack viewer={viewer} people={people} total={total} noun="going" empty="Be the first to join" size={36} onOpen={() => setList(true)} />
          <div className="lab-row lab-gap"><Button busy={busy} busyLabel="Saving" kind={joined ? 'quiet' : 'main'} onClick={() => go()}>{joined ? 'Leave' : 'Join'}</Button><Button kind="text" onClick={() => go(true)}>Join, but fail</Button></div>
          {failed && <Notice tone="bad" action={{ label: 'Try again', onPress: () => go() }}>You have not joined. The count is unchanged.</Notice>}
        </Surface>
      </Set>
      <Set name="Every size of crowd">
        {[0, 1, 3, 4, 1240].map((n) => <div key={n}><AvatarStack viewer={viewer} people={PEOPLE.slice(0, n)} total={n} noun={n === 1 ? 'member' : 'members'} empty="No members yet" /></div>)}
        <div><AvatarStack viewer={viewer} total={42} noun="members, count only" empty="" /></div>
      </Set>
      <Set name="Faces"><div className="lab-row"><Avatar name="Ash Sample" size={28} /><Avatar name="Bex Sample" size={40} /><Avatar name="@sample" size={56} /><Avatar name="" size={56} /><Avatar name="Broken Photo" photo="/missing-sample.jpg" size={56} /></div></Set>
      <Sheet open={list} onClose={() => setList(false)} title={`${compactCount(total)} going`}>
        <RowList label="People going">{people.map((p) => <Row key={p.id} lead={<Avatar name={p.name} me={p.me} size={44} />} title={p.me ? 'You' : p.name} detail="Sample profile" onPress={() => undefined} />)}</RowList>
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
    <Part id="tabs" title="Tabs">
      <Set name="Main tabs. Arrow keys work">
        <Tabs id="lab" label="Explore" chosen={tab} onChoose={setTab} items={[{ key: 'activities', label: 'Activities' }, { key: 'communities', label: 'Communities', count: 3 }, { key: 'events', label: 'Events' }]} />
        <div {...tabPanel('lab', tab)} className="lab-panel">{tab[0].toUpperCase() + tab.slice(1)} go here.</div>
      </Set>
      <Set name="Views of the same thing"><Segments label="Show" chosen={view} onChoose={setView} items={[{ key: 'discover', label: 'Discover' }, { key: 'upcoming', label: 'Upcoming' }, { key: 'recaps', label: 'Recaps' }]} /></Set>
      <Set name="Filters"><ChipRow label="Filters">{['Free', 'Today', 'This weekend', 'Sports', 'Learning', 'Outdoors'].map((c) => <Chip key={c} on={on.includes(c)} onToggle={() => setOn(on.includes(c) ? on.filter((x) => x !== c) : [...on, c])}>{c}</Chip>)}</ChipRow></Set>
    </Part>
  );
}

function Sheets() {
  const [open, setOpen] = useState<'' | 'short' | 'long' | 'must'>('');
  const close = () => setOpen('');
  return (
    <Part id="sheets" title="Sheets" note="A sheet from the bottom on phones, a dialog on wider screens. On a phone, drag it, flick it away, or catch it while it moves.">
      <Set name="Open one" wide><div className="lab-row"><Button kind="quiet" onClick={() => setOpen('short')}>Short sheet</Button><Button kind="quiet" onClick={() => setOpen('long')}>Long list</Button><Button kind="quiet" onClick={() => setOpen('must')}>Needs an answer</Button></div></Set>
      <Sheet open={open === 'short'} onClose={close} title="Share this activity"><RowList label="Ways to share"><Row icon="link" title="Copy link" onPress={close} /><Row icon="messages-square" title="Send in a chat" onPress={close} /><Row icon="qr-code" title="Show a QR code" onPress={close} /></RowList></Sheet>
      <Sheet open={open === 'long'} onClose={close} title="Choose a place" size="tall" footer={<Button onClick={close}>Done</Button>}><RowList label="Places">{Array.from({ length: 30 }, (_, i) => <Row key={i} icon="map-pin" title={`Sample place ${i + 1}`} onPress={close} />)}</RowList></Sheet>
      <Sheet open={open === 'must'} onClose={close} dismissible={false} title="Leave without saving?" footer={<><Button kind="quiet" onClick={close}>Keep editing</Button><Button kind="danger" onClick={close}>Discard changes</Button></>}><p>Your changes to this sample will be lost.</p></Sheet>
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
    <Part id="fields" title="Fields">
      <Set name="Text">
        <TextField label="Name" hint="As it should appear on the page" value={name} onChange={(e) => setName(e.target.value)} error={name.length > 0 && name.length < 3 ? 'Use at least 3 letters' : undefined} />
        <TextField label="Password" type="password" defaultValue="sample-only" autoComplete="off" />
        <TextField label="Not available" disabled defaultValue="Locked while it is being reviewed" />
        <TextArea label="About" optional="(optional)" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={120} hint="Up to 120 letters" />
      </Set>
      <Set name="Search as you type">
        <SearchField label="Search places" value={q} onChange={setQ} onSearch={search} busy={busy} />
        <p className="lab-note" aria-live="polite">{found ? (found.length ? found.join(', ') : 'No place matches') : 'Try "ar" or "mo"'}{log && `. ${log}`}</p>
      </Set>
      <Set name="Choices">
        <PickField label="City" placeholder="Choose a city" icon="map-pin" value={place} onChange={setPlace} options={PLACES.map((p) => ({ key: p, label: p }))} />
        <Stepper label="Seats" hint="Up to 6" value={seats} onChange={setSeats} min={1} max={6} less="One seat fewer" more="One seat more" />
        <Switch label="Reminders" hint="A message the day before" on={on} onChange={setOn} />
        <Switch label="Not available" on={false} disabled onChange={() => undefined} />
      </Set>
    </Part>
  );
}

function Rows() {
  return (
    <Part id="rows" title="Rows">
      <Set name="Settings"><RowList title="Account"><Row icon="user" title="Edit profile" href="#rows" /><Row icon="globe" title="Language" value="English" href="#rows" /><Row icon="lock" title="Privacy and safety" detail="Who can see you and message you" href="#rows" /><Row icon="log-out" title="Sign out" danger onPress={() => undefined} /></RowList></Set>
      <Set name="People and facts"><RowList title="Members"><Row lead={<Avatar name="Ash Sample" size={44} />} title="Ash Sample" detail="Organiser" end={<Button size="small" kind="quiet">Message</Button>} /><Row lead={<Avatar name="Bex Sample" size={44} />} title="Bex Sample" end={<Button size="small">Add friend</Button>} /><Row icon="clock" title="Starts" value="Saturday, 7:00" /></RowList></Set>
    </Part>
  );
}

function LoadingPart() {
  const [again, setAgain] = useState(false);
  return (
    <Part id="loading" title="Loading">
      <Set name="First visit, rows"><Loading label="Loading people" wait={0} /></Set>
      <Set name="First visit, list"><Loading label="Loading activities" shape="side" count={2} wait={0} /></Set>
      <Set name="First visit, cards" wide><Loading label="Loading cards" shape="cards" wait={0} /></Set>
      <Set name="Coming back: saved content stays while it updates" wide>
        <Refreshing on={again} label="Updating" />
        <RowList label="Saved content"><Row icon="calendar" title="Saved sample, still readable and still tappable" onPress={() => undefined} /></RowList>
        <Button kind="quiet" size="small" onClick={async () => { setAgain(true); await wait(2400); setAgain(false); }}>Update</Button>
      </Set>
    </Part>
  );
}

function Errors() {
  const [busy, setBusy] = useState(false);
  const again = async () => { setBusy(true); await wait(1400); setBusy(false); };
  return (
    <Part id="errors" title="Empty and error states">
      <Set name="Nothing yet"><EmptyState icon="calendar" title="No upcoming activities" body="When you join one, it shows here." action={{ label: 'Find something to do', onPress: () => undefined }} /></Set>
      <Set name="No connection"><ErrorState kind="offline" title="You are offline" body="Check your connection. What you saved is still here." action={{ label: 'Try again', onPress: again, busy }} /></Set>
      <Set name="Failed"><ErrorState title="This did not load" body="Something went wrong on our side." action={{ label: 'Try again', onPress: again, busy }} second={{ label: 'Go back', onPress: () => undefined }} /></Set>
      <Set name="Inside a page"><Notice tone="warn">Your receipt is being checked. Your place is not confirmed yet.</Notice><Notice tone="bad" action={{ label: 'Try again', onPress: again, busy }}>Your message was not sent.</Notice><Notice tone="good">Your changes are saved.</Notice><Notice tone="info">Times are shown in your own time zone.</Notice></Set>
    </Part>
  );
}

function Navigation() {
  return (
    <Part id="navigation" title="The six destinations" note="Always six and always separate. A bottom bar on phones, a row at the top on wider screens. This is a sample: today's navigation is unchanged.">
      <Set name="Main navigation" wide><MainNav label="Sample navigation" current="explore" href={() => '#navigation'} counts={{ chats: 4 }} /></Set>
      <Set name="Photo on its own" wide><div className="lab-photo"><Photo icon="image" alt="No photo" /></div><p className="lab-note"><Icon name="info" size={16} /> A missing photo shows a calm panel.</p></Set>
    </Part>
  );
}
