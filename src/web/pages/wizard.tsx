// Onboarding-Assistent: ein Screen, eine Aufgabe. Jeder Schritt speichert den Entwurf.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { buildKoStructure, describeSource, KO_LABEL_NAMES } from '../../core/knockout.ts';
import { hallCoveragePossible } from '../../core/schedule/generate.ts';
import { gamesPerTeam } from '../../core/schedule/pairings.ts';
import { formatTime, maxSlots, parseTime, slotStart } from '../../core/time.ts';
import { parseTeamList } from '../../core/teamlist.ts';
import type { Competition, Group, Rules } from '../../core/types.ts';
import { get, post, put } from '../lib/api.ts';
import { compOf, matchLabel, plural, teamName } from '../lib/format.ts';
import { navigate } from '../lib/router.ts';
import { BackButton, BottomBar, Cta, ErrorPage, Field, Icon, ListRow, Loading, PageTitle, Toggle, haptic, toast, useTitle } from '../ui.tsx';

const STEPS = ['Turnier', 'Zeiten', 'Hallen', 'Wettbewerbe', 'Teams', 'Gruppen', 'Endrunde', 'Regeln', 'Vorschau', 'Festschreiben'];
const COLORS = ['#E5478B', '#2F5BF5', '#16A34A', '#F59E0B', '#7C3AED', '#0EA5E9', '#141414', '#DE2E36'];

const rid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

export function Wizard({ slug, step: stepParam }: { slug: string; step: string }) {
  const step = Math.max(1, Math.min(10, Number(stepParam) || 1));
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useTitle(state ? `${STEPS[step - 1]} · ${state.tournament.name}` : 'Einrichten');

  const load = async () => {
    try {
      const s = await get(`/api/t/${slug}`);
      setState(s);
      setData({ name: s.tournament.name, date: s.tournament.date ?? '', venue: s.tournament.venue ?? '', config: s.config });
    } catch (e: any) {
      if (e.status === 401) navigate(`/anmelden?weiter=${encodeURIComponent(location.pathname)}`, true);
      else setError(e.message);
    }
  };
  useEffect(() => { load(); }, [slug]);

  if (error) return <ErrorPage message={error} />;
  if (!state || !data) return <Loading />;

  if (state.tournament.status !== 'entwurf') {
    return (
      <div class="page step-enter">
        <PageTitle eyebrow={state.tournament.name} title="Der Spielplan ist festgeschrieben" sub="Änderungen am Plan sind nur möglich, solange noch kein Ergebnis eingetragen ist." />
        <ListRow icon="ball" title="Zur Turnierleitung" href={`/t/${slug}/admin`} />
        {state.role === 'besitzer' && (
          <ListRow icon="unlock" title="Plan entsperren" subtitle="Zurück in die Vorschau. Geht nur ohne Ergebnisse." onClick={async () => {
            try { await post(`/api/t/${slug}/reopen`); toast('Plan entsperrt'); await load(); navigate(`/t/${slug}/einrichten/9`, true); }
            catch (e) { toast((e as Error).message, true); }
          }} />
        )}
      </div>
    );
  }
  if (state.role !== 'besitzer') return <ErrorPage message="Nur der Besitzer kann das Turnier einrichten." />;

  const cfg = data.config;
  const setCfg = (patch: any) => setData({ ...data, config: { ...cfg, ...patch } });

  const save = async (nextStep: number) => {
    setBusy(true);
    try {
      const s = await put(`/api/t/${slug}/setup`, { name: data.name, date: data.date || null, venue: data.venue, config: data.config, step: nextStep });
      setState(s);
      setData({ ...data, config: s.config });
      return s;
    } catch (e) {
      toast((e as Error).message, true);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const go = async (n: number) => {
    if (n > step || step <= 8) { if (!(await save(Math.max(n, state.wizardStep > n ? state.wizardStep : n)))) return; }
    navigate(`/t/${slug}/einrichten/${n}`);
  };

  const canNext = validStep(step, data, state);
  const props = { data, setData, cfg, setCfg, state, setState, slug, reload: load, save };
  return (
    <div class={`page${step === 9 || step === 6 ? ' wide' : ''}`}>
      <div key={step} class="step-enter">
        <div class="eyebrow" style={{ marginBottom: '8px' }}>Schritt {step} von 10 · {STEPS[step - 1]}</div>
        {step === 1 && <StepInfo {...props} />}
        {step === 2 && <StepTimes {...props} />}
        {step === 3 && <StepHalls {...props} />}
        {step === 4 && <StepCompetitions {...props} />}
        {step === 5 && <StepTeams {...props} />}
        {step === 6 && <StepGroups {...props} />}
        {step === 7 && <StepKo {...props} />}
        {step === 8 && <StepRules {...props} />}
        {step === 9 && <StepPreview {...props} />}
        {step === 10 && <StepFinalize {...props} />}
      </div>
      {step < 10 && (
        <BottomBar>
          <BackButton onClick={() => (step === 1 ? navigate('/turniere') : go(step - 1))} />
          <Cta label="Weiter" disabled={!canNext} busy={busy} onClick={() => go(step + 1)} testId="wizard-next" />
        </BottomBar>
      )}
    </div>
  );
}

function validStep(step: number, d: any, st?: any): boolean {
  const c = d.config;
  switch (step) {
    case 1: return !!d.name.trim();
    case 2: return c.time.latestEnd > c.time.start && c.time.matchMinutes > 0;
    case 3: return c.halls.length > 0 && c.halls.every((h: any) => h.name.trim());
    case 4: return c.competitions.length > 0 && c.competitions.every((x: any) => x.name.trim());
    case 5: return c.competitions.every((comp: any) => c.teams.filter((t: any) => t.competitionId === comp.id).length >= 2);
    case 6: return c.competitions.every((comp: any) => {
      const gs = c.groups.filter((g: any) => g.competitionId === comp.id);
      const teams = c.teams.filter((t: any) => t.competitionId === comp.id);
      return gs.length > 0 && gs.every((g: any) => g.teamIds.length >= 2) && teams.every((t: any) => gs.some((g: any) => g.teamIds.includes(t.id)));
    });
    case 7: return c.competitions.every((comp: Competition) => { try { buildKoStructure(comp, c.groups); return true; } catch { return false; } });
    case 9: return (st?.draft?.matches?.length ?? 0) > 0;
    default: return true;
  }
}

type StepProps = { data: any; setData: (d: any) => void; cfg: any; setCfg: (p: any) => void; state: any; setState: (s: any) => void; slug: string; reload: () => Promise<void>; save: (n: number) => Promise<any> };

// ---------------------------------------------------------------- 1 Turnier
function StepInfo({ data, setData, slug, reload }: StepProps) {
  const loadExample = async () => {
    if (data.config.teams.length && !confirm('Vorhandene Eingaben durch das Beispiel-Turnier ersetzen?')) return;
    await post(`/api/t/${slug}/example`);
    await reload();
    toast('Beispiel geladen');
  };
  return (
    <>
      <PageTitle title="Wie heißt dein Turnier?" />
      <div class="stack-lg">
        <input class="input input-big" aria-label="Name" placeholder="Schulturnier 2027" value={data.name} onInput={(e) => setData({ ...data, name: e.currentTarget.value })} data-testid="info-name" />
        <Field label="Datum">
          <input class="input" type="date" value={data.date} onInput={(e) => setData({ ...data, date: e.currentTarget.value })} data-testid="info-date" />
        </Field>
        <Field label="Ort">
          <input class="input" placeholder="z. B. Sporthalle der Schule" value={data.venue} onInput={(e) => setData({ ...data, venue: e.currentTarget.value })} data-testid="info-venue" />
        </Field>
        <p class="caption">Nur zum Ausprobieren: <button class="text-btn" onClick={loadExample}>Beispiel-Turnier laden</button> (14 Teams, zwei Hallen).</p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- 2 Zeiten
function StepTimes({ cfg, setCfg }: StepProps) {
  const t = cfg.time;
  const set = (p: any) => setCfg({ time: { ...t, ...p } });
  const slots = maxSlots(t);
  return (
    <>
      <PageTitle title="Wann wird gespielt?" />
      <div class="stack-lg">
        <div class="spread">
          <TimeField label="Beginn" value={t.start} onChange={(v) => set({ start: v })} testId="time-start" />
          <TimeField label="Spätestes Ende" value={t.latestEnd} onChange={(v) => set({ latestEnd: v })} testId="time-end" />
        </div>
        <Stepper label="Spielzeit" unit="Min." value={t.matchMinutes} min={1} max={90} onChange={(v) => set({ matchMinutes: v })} />
        <Stepper label="Wechselpause" unit="Min." value={t.breakMinutes} min={0} max={60} onChange={(v) => set({ breakMinutes: v })} />
        <div class="tile-sunken">
          <div class="headline">{t.matchMinutes + t.breakMinutes}-Minuten-Takt</div>
          <div class="subhead" style={{ marginTop: '4px' }}>
            {slots > 0 ? `Bis ${formatTime(t.latestEnd)} passen ${slots} Zeitfenster (letzter Anstoß ${formatTime(slotStart(t, slots - 1))}).` : 'Das Ende liegt zu früh.'}
          </div>
        </div>
      </div>
    </>
  );
}

function TimeField({ label, value, onChange, testId }: { label: string; value: number; onChange: (v: number) => void; testId?: string }) {
  return (
    <label class="field grow">
      <span class="field-label subhead">{label}</span>
      <input class="input input-big num" type="time" value={formatTime(value)} data-testid={testId}
        onInput={(e) => { try { onChange(parseTime(e.currentTarget.value)); } catch { /* unvollständig */ } }} />
    </label>
  );
}

export function Stepper({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <div class="spread">
      <div class="headline">{label}</div>
      <div class="row">
        <button class="round-btn" aria-label={`${label} verringern`} disabled={value <= min} onClick={() => { onChange(value - 1); haptic(); }}><Icon name="minus" size={22} /></button>
        <span class="title-m num" style={{ minWidth: '64px', textAlign: 'center' }}>{value}<span class="subhead"> {unit}</span></span>
        <button class="round-btn plus" aria-label={`${label} erhöhen`} disabled={value >= max} onClick={() => { onChange(value + 1); haptic(); }}><Icon name="plus" size={22} /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 3 Hallen
function StepHalls({ cfg, setCfg }: StepProps) {
  const halls = cfg.halls as any[];
  const set = (h: any[]) => setCfg({ halls: h });
  useEffect(() => { if (!halls.length) set([{ id: rid('h'), name: '', isFinalHall: true }]); }, []);
  return (
    <>
      <PageTitle title="Wo wird gespielt?" sub="Hallen oder Felder, die gleichzeitig bespielt werden. Wähle die Halle für die Finals." />
      <div class="stack">
        {halls.map((h, i) => (
          <div class="tile" key={h.id}>
            <div class="row">
              <input class="input grow" placeholder={i === 0 ? 'Große Halle' : 'Kleine Halle'} value={h.name} data-testid={`hall-${i}`}
                onInput={(e) => set(halls.map((x) => (x.id === h.id ? { ...x, name: e.currentTarget.value } : x)))} />
              {halls.length > 1 && <button class="round-btn" aria-label="Halle entfernen" onClick={() => set(halls.filter((x) => x.id !== h.id).map((x, k, arr) => ({ ...x, isFinalHall: arr.some((y) => y.isFinalHall) ? x.isFinalHall : k === 0 })))}><Icon name="x" /></button>}
            </div>
            <button class="row" style={{ marginTop: '12px' }} onClick={() => set(halls.map((x) => ({ ...x, isFinalHall: x.id === h.id })))} data-testid={`final-hall-${i}`}>
              <span class={`toggle${h.isFinalHall ? ' on' : ''}`} style={{ transform: 'scale(0.8)' }} />
              <span class={h.isFinalHall ? 'headline' : 'subhead'}>Finals hier</span>
            </button>
          </div>
        ))}
        {halls.length < 8 && <button class="btn light" onClick={() => set([...halls, { id: rid('h'), name: '', isFinalHall: false }])} data-testid="add-hall"><span>Halle hinzufügen</span><Icon name="plus" /></button>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- 4 Wettbewerbe
function StepCompetitions({ cfg, setCfg }: StepProps) {
  const comps = cfg.competitions as Competition[];
  const set = (c: Competition[]) => setCfg({ competitions: c });
  const add = () => set([...comps, { id: rid('c'), name: '', color: COLORS[comps.length % COLORS.length], ko: { advancePerGroup: 2, crossover: true, thirdPlace: true, fifthPlace: false } }]);
  useEffect(() => { if (!comps.length) add(); }, []);
  return (
    <>
      <PageTitle title="Welche Wettbewerbe gibt es?" sub="Zum Beispiel Mädchen und Jungen. Jeder Wettbewerb hat eigene Gruppen und eine eigene Endrunde. Die Farbe erkennt man in allen Ansichten wieder." />
      <div class="stack">
        {comps.map((c, i) => (
          <div class="tile" key={c.id}>
            <div class="row">
              <input class="input grow" placeholder={i === 0 ? 'Mädchen' : 'Jungen'} value={c.name} data-testid={`comp-${i}`} onInput={(e) => set(comps.map((x) => (x.id === c.id ? { ...x, name: e.currentTarget.value } : x)))} />
              {comps.length > 1 && <button class="round-btn" aria-label="Wettbewerb entfernen" onClick={() => setCfg({ competitions: comps.filter((x) => x.id !== c.id), teams: cfg.teams.filter((t: any) => t.competitionId !== c.id), groups: cfg.groups.filter((g: any) => g.competitionId !== c.id) })}><Icon name="x" /></button>}
            </div>
            <div class="chips" style={{ marginTop: '12px' }}>
              {COLORS.map((col) => (
                <button key={col} aria-label={`Farbe ${col}`} onClick={() => set(comps.map((x) => (x.id === c.id ? { ...x, color: col } : x)))}
                  style={{ width: '32px', height: '32px', borderRadius: '50%', background: col, boxShadow: c.color === col ? `0 0 0 3px #fff, 0 0 0 5px ${col}` : 'none', transition: 'box-shadow 200ms' }} />
              ))}
            </div>
          </div>
        ))}
        {comps.length < 6 && <button class="btn light" onClick={add} data-testid="add-comp"><span>Wettbewerb hinzufügen</span><Icon name="plus" /></button>}
      </div>
    </>
  );
}

function CompTabs({ comps, active, onChange }: { comps: Competition[]; active: string; onChange: (id: string) => void }) {
  if (comps.length < 2) return null;
  return (
    <div class="top-tabs title-xl" style={{ marginBottom: '32px' }} role="tablist">
      {comps.map((c) => (
        <button key={c.id} role="tab" aria-selected={c.id === active} class={c.id === active ? 'active' : ''} onClick={() => onChange(c.id)}>{c.name}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 5 Teams
function StepTeams({ cfg, setCfg }: StepProps) {
  const comps = cfg.competitions as Competition[];
  const [active, setActive] = useState(comps[0]?.id);
  const teams = cfg.teams.filter((t: any) => t.competitionId === active);
  // Text je Wettbewerb merken (keine Effekt-Synchronisation → kein Überschreiben beim Tab-Wechsel)
  const [texts, setTexts] = useState<Record<string, string>>({});
  const text = texts[active] ?? teams.map((t: any) => t.name).join('\n');

  const apply = (value: string) => {
    setTexts({ ...texts, [active]: value });
    const names = parseTeamList(value);
    const seen = new Set<string>();
    const existing = cfg.teams.filter((t: any) => t.competitionId === active);
    const next = names.filter((n) => (seen.has(n.toLowerCase()) ? false : (seen.add(n.toLowerCase()), true))).map((n) => existing.find((t: any) => t.name === n) ?? { id: rid('t'), competitionId: active, name: n });
    const others = cfg.teams.filter((t: any) => t.competitionId !== active);
    const ids = new Set(next.map((t: any) => t.id));
    setCfg({
      teams: [...others, ...next],
      groups: cfg.groups.map((g: any) => (g.competitionId === active ? { ...g, teamIds: g.teamIds.filter((id: string) => ids.has(id)) } : g)),
    });
  };
  const comp = compOf(cfg, active);
  return (
    <>
      <PageTitle title="Wer spielt mit?" sub="Ein Team pro Zeile. Du kannst eine Liste einfach einfügen." />
      <CompTabs comps={comps} active={active} onChange={setActive} />
      <textarea class="textarea" style={{ '--comp': comp.color } as any} aria-label={`Teams ${comp.name}`} placeholder={'Pink Pony Club\nLorax\n…'} value={text} onInput={(e) => apply(e.currentTarget.value)} data-testid={`teams-${comps.findIndex((c) => c.id === active)}`} />
      <p class="subhead" style={{ marginTop: '12px' }}>
        <span class="dot" style={{ '--comp': comp.color, marginRight: '8px' } as any} />
        {comp.name}: {plural(teams.length, 'Team', 'Teams')}
        {comps.filter((c) => c.id !== active).map((c) => ` · ${c.name}: ${cfg.teams.filter((t: any) => t.competitionId === c.id).length}`)}
      </p>
    </>
  );
}

// ---------------------------------------------------------------- 6 Gruppen
function StepGroups({ cfg, setCfg }: StepProps) {
  const comps = cfg.competitions as Competition[];
  const [active, setActive] = useState(comps[0]?.id);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const groups = (cfg.groups as Group[]).filter((g) => g.competitionId === active);
  const teams = cfg.teams.filter((t: any) => t.competitionId === active);
  const unassigned = teams.filter((t: any) => !groups.some((g) => g.teamIds.includes(t.id)));
  const letters = 'ABCDEFGH';

  const setGroups = (next: Group[]) => setCfg({ groups: [...cfg.groups.filter((g: Group) => g.competitionId !== active), ...next] });
  const setCount = (n: number) => {
    const cur = [...groups];
    while (cur.length < n) cur.push({ id: rid('g'), competitionId: active, name: letters[cur.length], mode: 'einfach', teamIds: [] });
    setGroups(cur.slice(0, n).map((g, i) => ({ ...g, name: letters[i] })));
  };
  useEffect(() => { if (!groups.length && teams.length) setCount(teams.length >= 6 ? 2 : 1); }, [active]);

  const moveTeam = (teamId: string, groupId: string | null) => {
    setGroups(groups.map((g) => ({ ...g, teamIds: g.id === groupId ? [...g.teamIds.filter((x) => x !== teamId), teamId] : g.teamIds.filter((x) => x !== teamId) })));
    haptic();
  };
  const fillInOrder = () => {
    const per = Math.ceil(teams.length / groups.length);
    setGroups(groups.map((g, i) => ({ ...g, teamIds: teams.slice(i * per, (i + 1) * per).map((t: any) => t.id) })));
  };
  const comp = compOf(cfg, active);
  const multiHall = cfg.halls.length > 1;

  const chip = (t: any) => (
    <div class="team-chip" key={t.id} draggable onDragStart={(e) => { setDragId(t.id); e.dataTransfer?.setData('text/plain', t.id); }} onDragEnd={() => { setDragId(null); setOver(null); }}>
      <span>{t.name}</span>
      <select aria-label={`Gruppe für ${t.name}`} value={groups.find((g) => g.teamIds.includes(t.id))?.id ?? ''} onChange={(e) => moveTeam(t.id, e.currentTarget.value || null)} data-testid={`assign-${t.name}`}>
        <option value="">–</option>
        {groups.map((g) => <option key={g.id} value={g.id}>Gr. {g.name}</option>)}
      </select>
    </div>
  );
  const dropProps = (groupId: string | null) => ({
    onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(groupId ?? 'pool'); },
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => { e.preventDefault(); const id = e.dataTransfer?.getData('text/plain') || dragId; if (id) moveTeam(id, groupId); setOver(null); },
  });

  return (
    <>
      <PageTitle title="Wie sind die Gruppen gelost?" sub="Trag die bereits geloste Zuordnung ein: Team in eine Gruppe ziehen oder rechts auswählen." />
      <CompTabs comps={comps} active={active} onChange={setActive} />
      <div class="spread" style={{ marginBottom: '16px' }}>
        <span class="headline">Anzahl Gruppen</span>
        <div class="chips">
          {[1, 2, 3, 4].map((n) => <button key={n} class={`chip${groups.length === n ? ' active' : ''}`} onClick={() => setCount(n)} data-testid={`groups-${n}`}>{n}</button>)}
        </div>
      </div>
      {unassigned.length > 0 && (
        <div class={`group-col${over === 'pool' ? ' drop' : ''}`} style={{ minHeight: 0, marginBottom: '12px', background: '#fff', border: '1px dashed var(--text-disabled)' }} {...dropProps(null)}>
          <div class="spread"><span class="subhead">Noch ohne Gruppe ({unassigned.length})</span><button class="text-btn" onClick={fillInOrder} style={{ fontSize: '13px' }}>Nach Liste verteilen</button></div>
          {unassigned.map(chip)}
        </div>
      )}
      <div class="groups-board" style={{ '--comp': comp.color } as any}>
        {groups.map((g) => {
          const n = g.teamIds.length;
          const singleTriangle = multiHall && cfg.rules.everyHall && g.mode === 'einfach' && n > 1 && !hallCoveragePossible(g, cfg.halls.length);
          return (
            <div key={g.id} class={`group-col${over === g.id ? ' drop' : ''}`} {...dropProps(g.id)} data-testid={`group-${g.name}`}>
              <div class="spread"><span class="headline">Gruppe {g.name}</span><span class="subhead">{n}</span></div>
              {g.teamIds.map((id) => chip(teams.find((t: any) => t.id === id)))}
              <div class="chips" style={{ marginTop: '12px' }}>
                <button class={`chip${g.mode === 'einfach' ? ' active' : ''}`} onClick={() => setGroups(groups.map((x) => (x.id === g.id ? { ...x, mode: 'einfach' } : x)))}>Einfach</button>
                <button class={`chip${g.mode === 'hin_rueck' ? ' active' : ''}`} onClick={() => setGroups(groups.map((x) => (x.id === g.id ? { ...x, mode: 'hin_rueck' } : x)))} data-testid={`mode-hr-${g.name}`}>Hin & Rück</button>
              </div>
              {n > 1 && <p class="caption" style={{ marginTop: '8px' }}>{plural(gamesPerTeam(g), 'Spiel', 'Spiele')} pro Team</p>}
              {singleTriangle && (
                <p class="caption" style={{ marginTop: '4px' }}>Einfacher Durchgang: nicht jedes Team kommt in jede Halle. Der Plan verteilt es so gut es geht.</p>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- 7 Endrunde
function StepKo({ cfg, setCfg }: StepProps) {
  const comps = cfg.competitions as Competition[];
  const [active, setActive] = useState(comps[0]?.id);
  const comp = comps.find((c) => c.id === active)!;
  const setKo = (p: Partial<Competition['ko']>) => setCfg({ competitions: comps.map((c) => (c.id === active ? { ...c, ko: { ...c.ko, ...p } } : c)) });
  let preview: ReturnType<typeof buildKoStructure> = [];
  let err = '';
  try { preview = buildKoStructure(comp, cfg.groups); } catch (e) { err = (e as Error).message; }
  const finalHall = cfg.halls.find((h: any) => h.isFinalHall);
  return (
    <>
      <PageTitle title="Wie geht es nach den Gruppen weiter?" />
      <CompTabs comps={comps} active={active} onChange={setActive} />
      <div class="spread" style={{ padding: '12px 0' }}>
        <span class="headline">Weiter pro Gruppe</span>
        <div class="chips">{[1, 2, 4].map((n) => <button key={n} class={`chip${comp.ko.advancePerGroup === n ? ' active' : ''}`} onClick={() => setKo({ advancePerGroup: n })}>{n}</button>)}</div>
      </div>
      <SettingRow title="Halbfinals über Kreuz" sub="Erster A gegen Zweiter B, Erster B gegen Zweiter A" on={comp.ko.crossover} onChange={(v) => setKo({ crossover: v })} />
      <SettingRow title="Spiel um Platz 3" sub="Die Verlierer der Halbfinals" on={comp.ko.thirdPlace} onChange={(v) => setKo({ thirdPlace: v })} />
      <SettingRow title="Spiel um Platz 5" sub="Die Gruppendritten (optional)" on={comp.ko.fifthPlace} onChange={(v) => setKo({ fifthPlace: v })} />
      <div class="section">
        <div class="headline section-title">So sieht die Endrunde aus</div>
        {err && <p class="error-text">{err}</p>}
        {preview.map((d) => (
          <div class="kv" key={d.koLabel}><span>{KO_LABEL_NAMES[d.koLabel]}</span><span>{describeSource(d.homeSrc)} – {describeSource(d.awaySrc)}</span></div>
        ))}
        {finalHall && <p class="caption" style={{ marginTop: '12px' }}>Finale in <b>{finalHall.name}</b>{cfg.halls.length > 1 ? ', Platzierungsspiele parallel in der anderen Halle.' : '.'}</p>}
      </div>
    </>
  );
}

function SettingRow({ title, sub, on, onChange, tag, testId }: { title: string; sub: string; on: boolean; onChange: (v: boolean) => void; tag?: string; testId?: string }) {
  return (
    <div class="spread" style={{ padding: '20px 0' }} data-testid={testId}>
      <div class="grow">
        <div class="headline">{title}{tag && <span class="caption" style={{ marginLeft: '8px' }}>{tag}</span>}</div>
        <div class="subhead" style={{ marginTop: '6px' }}>{sub}</div>
      </div>
      <Toggle on={on} onChange={onChange} label={title} />
    </div>
  );
}

// ---------------------------------------------------------------- 8 Regeln
function StepRules({ cfg, setCfg }: StepProps) {
  const r = cfg.rules as Rules;
  const set = (p: Partial<Rules>) => setCfg({ rules: { ...r, ...p } });
  return (
    <>
      <PageTitle title="Nach welchen Regeln planen wir?" sub="Harte Regeln hält der Spielplan immer ein. Weiche Regeln erfüllt er so oft wie möglich." />
      <SettingRow title="Jedes Team in jeder Halle" tag="hart" sub="Jedes Team spielt mindestens einmal in jeder Halle. In 3er-Gruppen mit einfachem Durchgang nur soweit möglich." on={r.everyHall} onChange={(v) => set({ everyHall: v })} />
      <SettingRow title="Pause zwischen zwei Spielen" tag="hart" sub="Kein Team spielt zwei Zeitfenster direkt hintereinander." on={r.noBackToBack} onChange={(v) => set({ noBackToBack: v })} />
      <SettingRow title="Freies Fenster vor der Endrunde" tag="hart" sub="Zwischen letztem Gruppenspiel und Halbfinale eines Wettbewerbs bleibt ein Zeitfenster frei – Zeit zum Auswerten." on={r.bufferBeforeKo} onChange={(v) => set({ bufferBeforeKo: v })} />
      <SettingRow title="Wettbewerbe abwechseln" tag="weich" sub="In jeder Halle wechseln sich die Wettbewerbe möglichst oft ab." on={r.alternateCompetitions} onChange={(v) => set({ alternateCompetitions: v })} />
    </>
  );
}

// ---------------------------------------------------------------- 9 Vorschau
function StepPreview({ state, setState, slug, setData, data }: StepProps) {
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<{ slot: number; hallId: string } | null>(null);
  const [dragFrom, setDragFrom] = useState<{ slot: number; hallId: string } | null>(null);
  const [overCell, setOverCell] = useState<string | null>(null);
  const draft = state.draft;
  const started = useRef(false);

  const generate = async () => {
    setBusy(true);
    try { const s = await post(`/api/t/${slug}/generate`); setState(s); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  useEffect(() => { if ((!draft || !draft.matches?.length) && !started.current) { started.current = true; generate(); } }, []);

  const [dropMode, setDropMode] = useState<'move' | 'swap'>('move');
  const edit = async (op: any, done: string) => {
    try {
      const s = await post(`/api/t/${slug}/plan/edit`, op);
      setState(s);
      haptic();
      toast(s.draft.ok ? `${done} – alle harten Regeln erfüllt` : `${done} – Regelverstoß markiert`, !s.draft.ok);
    } catch (e) { toast((e as Error).message, true); }
  };
  const swap = (a: { slot: number; hallId: string }, b: { slot: number; hallId: string }) => {
    if (a.slot === b.slot && a.hallId === b.hallId) return;
    if (!matches.some((x: any) => x.slot === a.slot && x.hallId === a.hallId) && !matches.some((x: any) => x.slot === b.slot && x.hallId === b.hallId)) return;
    if (dropMode === 'swap') edit({ type: 'swap', a, b }, 'Getauscht');
    else {
      // Leeres Startfeld? Dann ist das Ziel das bewegte Spiel – Richtung umdrehen
      const fromHas = matches.some((x: any) => x.slot === a.slot && x.hallId === a.hallId);
      edit(fromHas ? { type: 'move', from: a, to: b } : { type: 'move', from: b, to: a }, 'Verschoben');
    }
  };

  const applyFix = async (fix: any) => {
    const cfg = structuredClone(data.config);
    if (fix.type === 'hin_rueck') cfg.groups = cfg.groups.map((g: any) => (g.id === fix.groupId ? { ...g, mode: 'hin_rueck' } : g));
    if (fix.type === 'regel_aus') cfg.rules[fix.rule] = false;
    if (fix.type === 'ende_spaeter') cfg.time.latestEnd = Math.min(24 * 60, cfg.time.latestEnd + fix.minutes);
    setBusy(true);
    try {
      await put(`/api/t/${slug}/setup`, { config: cfg, step: 9 });
      setData({ ...data, config: cfg });
      const s = await post(`/api/t/${slug}/generate`);
      setState(s);
      toast('Vorschlag übernommen');
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };

  const halls = state.config.halls;
  const s = { ...state, teams: state.config.teams, competitions: state.config.competitions, groups: state.config.groups, halls };
  const matches = draft?.matches ?? [];
  const lastSlot = matches.length ? Math.max(...matches.map((m: any) => m.slot)) : -1;
  const rows = lastSlot + 3; // zwei freie Zeilen am Ende, damit Spiele nach hinten wandern können
  const firstKo = matches.filter((m: any) => m.phase === 'ko').reduce((a: number, m: any) => Math.min(a, m.slot), Infinity);
  const endTooEarly = (draft?.violations ?? []).some((v: any) => v.rule === 'ende' && v.severity === 'hart');
  const bad = new Set<string>((draft?.violations ?? []).filter((v: any) => v.severity === 'hart').flatMap((v: any) => v.matchIds));
  const hard = (draft?.violations ?? []).filter((v: any) => v.severity === 'hart');
  const soft = (draft?.violations ?? []).filter((v: any) => v.severity === 'weich');
  const key = (c: { slot: number; hallId: string }) => `${c.slot}|${c.hallId}`;

  const onCellTap = (cell: { slot: number; hallId: string }) => {
    if (!selected) { setSelected(cell); haptic(); return; }
    const a = selected;
    setSelected(null);
    swap(a, cell);
  };

  return (
    <>
      <PageTitle title="Dein Spielplan" sub="Zieh ein Spiel auf ein anderes Feld (oder klick erst das Spiel, dann das Ziel). Mit „+ Pause“ links fügst du vor einer Uhrzeit eine freie Zeile ein. Jede Änderung wird sofort gegen die Regeln geprüft – z. B. dass kein Team gleichzeitig in beiden Hallen spielt." />
      {busy && <p class="subhead">Spielplan wird berechnet …</p>}
      {draft && draft.problems?.length > 0 && (
        <div class="stack" style={{ marginBottom: '32px' }}>
          {draft.problems.map((p: any, i: number) => (
            <div class="notice warn" key={i} data-testid="plan-problem">
              <div class="headline">So geht es nicht</div>
              <p style={{ margin: '6px 0 0' }}>{p.message}</p>
              {p.suggestion && <p class="subhead" style={{ marginTop: '8px' }}>{p.suggestion}</p>}
              {p.fix && <button class="btn small" style={{ marginTop: '12px' }} onClick={() => applyFix(p.fix)} data-testid="apply-fix"><span>Vorschlag übernehmen</span><Icon name="check" size={16} /></button>}
            </div>
          ))}
        </div>
      )}
      {draft && matches.length > 0 && (
        <>
          <div class={`notice${draft.ok ? '' : ' warn'}`} style={{ marginBottom: '24px' }} data-testid="plan-status">
            <div class="headline">{draft.ok ? 'Alle harten Regeln erfüllt' : `${plural(hard.length, 'Regelverstoß', 'Regelverstöße')}`}</div>
            <p class="subhead" style={{ marginTop: '4px' }}>
              {plural(matches.length, 'Spiel', 'Spiele')} · Vorrunde {formatTime(state.config.time.start)}–{formatTime(slotStart(state.config.time, draft.groupSlots - 1))} · Siegerehrung {draft.ceremony != null ? formatTime(draft.ceremony) : '–'}
              {soft.length > 0 && ` · ${plural(soft.length, 'Hinweis', 'Hinweise')} zu weichen Regeln`}
            </p>
            {hard.map((v: any, i: number) => <p key={i} class="caption" style={{ color: 'var(--accent)', marginTop: '4px' }}>{v.message}</p>)}
            {endTooEarly && (
              <button class="btn small" style={{ marginTop: '12px' }} onClick={() => edit({ type: 'fitEnd' }, 'Spätestes Ende angepasst')} data-testid="fit-end">
                <span>Spätestes Ende auf {formatTime(slotStart(state.config.time, lastSlot) + state.config.time.matchMinutes)} setzen</span><Icon name="check" size={16} />
              </button>
            )}
            {soft.length > 0 && (
              <details style={{ marginTop: '8px' }}>
                <summary class="caption" style={{ cursor: 'pointer' }}>Hinweise anzeigen</summary>
                {soft.map((v: any, i: number) => <p key={i} class="caption" style={{ marginTop: '4px' }}>{v.message}</p>)}
              </details>
            )}
          </div>
          <div class="plan-tools">
            <div class="row" style={{ gap: '12px' }}>
              <span class="subhead">Beim Ablegen</span>
              <div class="chips" data-testid="drop-mode">
                <button class={`chip${dropMode === 'move' ? ' active' : ''}`} onClick={() => setDropMode('move')}>Einschieben</button>
                <button class={`chip${dropMode === 'swap' ? ' active' : ''}`} onClick={() => setDropMode('swap')}>Tauschen</button>
              </div>
            </div>
            {Number.isFinite(firstKo) && (
              <button class="btn light small" onClick={() => edit({ type: 'insertSlot', slot: firstKo }, 'Pause eingefügt')} data-testid="pause-before-ko">
                <span>Pause vor der Endrunde (+{state.config.time.matchMinutes + state.config.time.breakMinutes} Min.)</span><Icon name="plus" size={16} />
              </button>
            )}
          </div>
          <div class="grid-plan" style={{ gridTemplateColumns: `72px repeat(${halls.length}, minmax(0, 1fr))` }} data-testid="plan-grid">
            <span />
            {halls.map((h: any) => <span key={h.id} class="subhead" style={{ fontWeight: 700 }}>{h.name}</span>)}
            {Array.from({ length: rows }, (_, slot) => {
              const emptyRow = !matches.some((m: any) => m.slot === slot);
              return (
              <>
                <span class="gp-time" key={`t${slot}`}>
                  <span>{formatTime(slotStart(state.config.time, slot))}</span>
                  {slot <= lastSlot && (emptyRow
                    ? <button class="gp-row-btn" onClick={() => edit({ type: 'removeSlot', slot }, 'Pause entfernt')} title="Diese freie Zeile entfernen" data-testid={`remove-row-${slot}`}>− Pause</button>
                    : <button class="gp-row-btn" onClick={() => edit({ type: 'insertSlot', slot }, 'Pause eingefügt')} title="Vor dieser Uhrzeit eine freie Zeile einfügen" data-testid={`insert-row-${slot}`}>+ Pause</button>)}
                </span>
                {halls.map((h: any) => {
                  const cell = { slot, hallId: h.id };
                  const m = matches.find((x: any) => x.slot === slot && x.hallId === h.id);
                  const comp = m ? compOf(s, m.competitionId) : null;
                  const cls = ['gp-cell', !m && 'empty', m?.phase === 'ko' && 'ko', m && bad.has(m.id) && 'bad', selected && key(selected) === key(cell) && 'selected', overCell === key(cell) && 'drop', dragFrom && key(dragFrom) === key(cell) && 'dragging'].filter(Boolean).join(' ');
                  return (
                    <div key={key(cell)} class={cls} style={comp ? ({ '--comp': comp.color } as any) : undefined} role="button" tabIndex={0}
                      data-testid={`cell-${slot}-${h.id}`}
                      draggable={!!m}
                      onClick={() => onCellTap(cell)}
                      onKeyDown={(e) => e.key === 'Enter' && onCellTap(cell)}
                      onDragStart={() => setDragFrom(cell)}
                      onDragEnd={() => { setDragFrom(null); setOverCell(null); }}
                      onDragOver={(e) => { e.preventDefault(); setOverCell(key(cell)); }}
                      onDragLeave={() => setOverCell(null)}
                      onDrop={(e) => { e.preventDefault(); setOverCell(null); if (dragFrom) swap(dragFrom, cell); setDragFrom(null); setSelected(null); }}>
                      {m && (
                        <>
                          <div class="gp-comp">{comp!.name} · {matchLabel(s, m)}</div>
                          <div style={{ fontWeight: 600 }}>{teamName(s, m.homeTeamId, m.homeSrc)}</div>
                          <div style={{ fontWeight: 600 }}>{teamName(s, m.awayTeamId, m.awaySrc)}</div>
                        </>
                      )}
                    </div>
                  );
                })}
              </>
              );
            })}
          </div>
          <div class="row" style={{ marginTop: '24px' }}>
            <button class="btn light" onClick={generate} disabled={busy}><span>Neu berechnen</span><Icon name="refresh" size={18} /></button>
          </div>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 10 Festschreiben
function StepFinalize({ state, slug, data }: StepProps) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const draft = state.draft;
  const cfg = state.config;
  const total = draft?.matches?.length ?? 0;
  const lastKick = total ? Math.max(...draft.matches.map((m: any) => m.kickoff)) : 0;
  const summary = useMemo(() => {
    const parts = cfg.competitions.map((c: any) => `${cfg.teams.filter((t: any) => t.competitionId === c.id).length} ${c.name === 'Mädchen' || c.name === 'Jungen' ? `${c.name}-Teams` : `Teams (${c.name})`}`);
    return `${data.name}: ${parts.join(' und ')}, ${total} Spiele von ${formatTime(cfg.time.start)} bis ${formatTime(lastKick + cfg.time.matchMinutes)}`;
  }, [state]);

  const finalize = async (force = false) => {
    setBusy(true);
    try {
      await post(`/api/t/${slug}/finalize`, { force });
      setDone(true);
      haptic([10, 40, 20]);
      setTimeout(() => navigate(`/t/${slug}/admin`), 900);
    } catch (e) { toast((e as Error).message, true); setBusy(false); }
  };

  if (!draft || !total) {
    return (
      <>
        <PageTitle title="Noch kein Spielplan" sub="Geh einen Schritt zurück und lass den Spielplan erzeugen." />
        <BottomBar><BackButton onClick={() => navigate(`/t/${slug}/einrichten/9`)} /></BottomBar>
      </>
    );
  }
  return (
    <>
      <h1 class="title-m" style={{ marginBottom: '48px' }}>{summary}.</h1>
      <div>
        <div class="kv"><span>Datum</span><span>{data.date ? data.date.split('-').reverse().join('.') : '–'}</span></div>
        <div class="kv"><span>Ort</span><span>{data.venue || '–'}</span></div>
        <div class="kv"><span>Hallen</span><span>{cfg.halls.map((h: any) => h.name).join(', ')}</span></div>
        <div class="kv"><span>Takt</span><span>{cfg.time.matchMinutes} + {cfg.time.breakMinutes} Min.</span></div>
        <div class="kv"><span>Siegerehrung</span><span>{draft.ceremony != null ? formatTime(draft.ceremony) : '–'}</span></div>
        <div class="kv"><span>Regeln</span><span>{draft.ok ? 'alle harten erfüllt' : 'mit Verstößen'}</span></div>
      </div>
      <p class="caption" style={{ marginTop: '32px' }}>
        Nach dem Festschreiben ist das Turnier unter <b>/t/{slug}/live</b> öffentlich sichtbar. Den Plan kannst du wieder entsperren, solange noch kein Ergebnis eingetragen ist.
      </p>
      <BottomBar>
        <BackButton onClick={() => navigate(`/t/${slug}/einrichten/9`)} />
        {done ? (
          <button class="cta" style={{ minWidth: '64px', width: '64px', padding: 0, justifyContent: 'center', borderRadius: '32px', transition: 'all 450ms var(--ease-snappy)' }} aria-label="Festgeschrieben"><Icon name="check" size={26} stroke={3} /></button>
        ) : (
          <Cta label={draft.ok ? 'Festschreiben' : 'Trotzdem festschreiben'} icon="check" busy={busy} onClick={() => finalize(!draft.ok)} testId="finalize" />
        )}
      </BottomBar>
    </>
  );
}
