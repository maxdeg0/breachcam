// BREACHCAM client entry: wires menu ↔ multiplayer ↔ network ↔ game and owns the top-level UI flow.
import './styles.css';
import { TEAM_NAMES } from '../shared/constants';
import { isMapId, MAPS } from '../shared/map';
import { getMission } from '../shared/missions';
import type { RoomMode, ServerMsg } from '../shared/protocol';
import { GameAudio } from './audio/audio';
import { Input } from './core/input';
import { TouchControls } from './core/touch';
import { Game } from './game/game';
import { NetClient } from './net/net';
import { fetchPlayer } from './ui/api';
import { Campaign } from './ui/campaign';
import { mountCredits } from './ui/credits';
import { Dialog } from './ui/dialog';
import { Hud } from './ui/hud';
import { Loading, type LoadingInfo } from './ui/loading';
import { Lobby, MODE_LABEL } from './ui/lobby';
import { Menu } from './ui/menu';
import { RadioSubtitle } from './ui/radioSubtitle';
import { Settings } from './ui/settings';
import { UiSounds } from './ui/uiSounds';
import { Veil } from './ui/veil';

const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;', "'": '&#39;' })[c]!);
const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));
const clock = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const mapTitle = (id: string): string => (MAPS[id]?.title ?? id).toUpperCase();

const canvas = $<HTMLCanvasElement>('view');
// relative connection: wss on https, ws on http, whatever host the page was served from
const socketUrl = new URL('/ws', location.href);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const net = new NetClient(socketUrl.toString());
const input = new Input(canvas, params.get('nolock') === '1');
const audio = new GameAudio();
const settings = new Settings(audio);
const radioSub = new RadioSubtitle();
audio.onRadio = (ev) => radioSub.update(ev);
new UiSounds(audio);
const settingsDialog = new Dialog($('settings'));
const creditsDialog = new Dialog($('credits'));
mountCredits($('credits-body'));
settings.mount($('settings-audio'), 'set');
settings.mount($('pause-audio'), 'pause');
const hud = new Hud($('hud'));
const menu = new Menu($('menu'));
const lobby = new Lobby($('lobby'), net);
const loading = new Loading($('loading'));
const veil = new Veil($('veil'));
const resultsEl = $('results');
const campaign = new Campaign($('campaign'), resultsEl, () => net.username); // (before the loop below: it builds the campaign header)
// every screen header carries the same audio / settings / credits controls
for (const prefix of ['snd', 'snd2', 'm']) {
  settings.bindMute($<HTMLButtonElement>(`${prefix}-mute`));
  $(`${prefix}-settings`).addEventListener('click', () => settingsDialog.open($(`${prefix}-settings`)));
  $(`${prefix}-credits`).addEventListener('click', () => creditsDialog.open($(`${prefix}-credits`)));
}
const pauseEl = $('pause');
// starting map: ?map=<id>, else the last one picked in this session, else the first new map
let startMap = 'safehouse';
try {
  const savedMap = sessionStorage.getItem('breachcam.map');
  if (isMapId(savedMap)) startMap = savedMap;
} catch { /* storage may be blocked */}
const urlMap = isMapId(params.get('map')) ? (params.get('map') as string) : null;
if (urlMap) startMap = urlMap;
const game = new Game(canvas, net, input, audio, hud, startMap);
game.applySettings(settings.get());
settings.onChange = (v) => game.applySettings(v);
lobby.map = startMap;
menu.setMap(startMap);
const touch = input.isTouch ? new TouchControls(input) : null;
if (touch) {
  touch.enableDetection();
  touch.onStart = () => audio.resume();
  touch.onMenu = () => {
    if (game.mode === 'match') pauseEl.classList.toggle('hidden');
  };
}

// URL automation and invite links:
//   ?room=CODE             invite link: join that room as soon as the socket is up (and after every reconnect)
//   ?autodeploy=1          jump straight into a match (with ?room=CODE: create it when it does not exist yet)
//   ?mode=tdm|coop         mode for rooms this client opens
const autoName = params.get('callsign');
const autoRoom = params.get('room')?.trim().toUpperCase() || null;
const urlMode: RoomMode | null = params.get('mode') === 'tdm' || params.get('mode') === 'coop' ? (params.get('mode') as RoomMode) : null;
let wantAuto = params.get('autodeploy') === '1';
let autoJoinPending = autoRoom !== null;

type Screen = 'menu' | 'multi' | 'campaign';
let screen: Screen = 'menu';
const showMenu = (): void => {
  screen = 'menu';
  lobby.show(false);
  campaign.close();
  menu.show(true);
};
const showMulti = (): void => {
  screen = 'multi';
  menu.show(false);
  campaign.close();
  lobby.show(true);
};

/** Swap the backdrop level behind the menus (fades through black so the new level never pops in). */
const switchMap = (id: string): void => {
  try {
    sessionStorage.setItem('breachcam.map', id);
  } catch { /* storage may be blocked */ }
  if (game.map.name === id) return;
  veil.run(() => game.setMap(id), mapTitle(id));
};

/** Loading screen for a multiplayer round (map, mode and roster come from the room state). */
const matchLoading = (m: Extract<ServerMsg, { t: 'lobby_state' }>): LoadingInfo => {
  const mission = m.mission ? getMission(m.mission) : null;
  if (mission) {
    return {
      mapId: mission.mapId,
      kicker: `CAMPAIGN // LEVEL ${mission.level}`,
      title: mission.opName,
      lines: [
        ['LOCATION', mapTitle(mission.mapId)],
        ['HOSTILES', String(mission.enemyCount)],
        ['TIME LIMIT', clock(mission.timeLimitMs)],
        ['DIFFICULTY', mission.difficulty],
      ],
    };
  }
  return {
    mapId: m.map,
    kicker: m.mode === 'tdm' ? 'MULTIPLAYER // TEAM DEATHMATCH' : 'MULTIPLAYER // CO-OP HOSTAGE RESCUE',
    title: mapTitle(m.map),
    lines: [
      ['MODE', MODE_LABEL[m.mode] ?? m.mode],
      ['SQUAD', `${m.players.length} HUMAN${m.players.length === 1 ? '' : 'S'} + ${m.bots.length} AI`],
      ['OBJECTIVE', m.mode === 'tdm' ? 'FIRST TO THE KILL LIMIT' : 'CLEAR · RESCUE · EXTRACT'],
      ['ROOM', m.code],
    ],
  };
};

lobby.onMapPreview = (id) => {
  menu.setMap(id);
  switchMap(id);
};
menu.onGesture = () => audio.resume();
lobby.onGesture = () => audio.resume();
campaign.onGesture = () => audio.resume();
menu.onName = (name) => {
  lobby.defaultName = name;
};
menu.onConnect = (name) => lobby.connect(name);
menu.onSettings = () => settingsDialog.open($('m-nav-settings'));
menu.onCredits = () => creditsDialog.open($('m-nav-credits'));
menu.onMap = (id) => {
  lobby.map = id;
  switchMap(id);
};
menu.onMissions = () => {
  screen = 'campaign';
  menu.show(false);
  lobby.show(false);
  void campaign.open();
};
menu.onMultiplayer = () => {
  audio.resume();
  showMulti();
};
lobby.onBack = () => showMenu();
campaign.onBack = () => {
  campaign.close();
  showMenu();
};
/** Ask the server to start a mission (from the briefing's DEPLOY or the debrief's RETRY). */
const deployMission = (id: string): void => {
  input.lock(); // Safari only grants pointer lock during the click itself
  campaign.setError('');
  lobby.whenOnline(() => net.send({ t: 'campaign_start', mission: id }));
  if (lobby.error) campaign.setError(lobby.error); // e.g. the callsign is not valid
};
campaign.onDeploy = deployMission;
campaign.onNext = (id) => void campaign.open(id);
campaign.onMenu = () => {
  campaign.closeResult();
  hud.show(false);
  pauseEl.classList.add('hidden');
  net.send({ t: 'lobby_return' });
  showMenu();
  game.toLobby();
};
lobby.onConnect = (name) => net.connect(name);
lobby.onPlay = () => {
  // Safari requires pointer lock to be requested during the user's click.
  input.lock();
  const room = lobby.room;
  if (room) {
    loading.show(matchLoading(room));
    loading.setProgress(0.12, 'REQUESTING DEPLOYMENT');
  }
};
net.onError = (message) => {
  lobby.setError(message);
  menu.setError(message);
  if (campaign.isOpen) campaign.setError(message);
  if (game.mode === 'lobby') input.unlock();
};
net.on('lobby_left', () => {
  lobby.clearRoom();
  game.setMap(lobby.map);
  game.roomCode = '-----';
  game.opCount = 1;
  touch?.setRunning(false);
  input.unlock();
  loading.hide();
  resultsEl.classList.add('hidden');
  pauseEl.classList.add('hidden');
  hud.show(false);
  game.toLobby();
  showMulti();
});

net.onStatus = (s) => {
  lobby.setStatus(s);
  menu.setStatus(s);
  const conn = document.getElementById('snd2-conn');
  if (conn) {
    conn.textContent = s === 'online' ? `ONLINE · ${net.username.toUpperCase()}` : s.toUpperCase();
    conn.className = `conn ${s}`;
  }
  if (s === 'offline') {
    touch?.setRunning(false);
    campaign.close();
    lobby.clearRoom();
    loading.hide();
    hud.show(false);
    resultsEl.classList.add('hidden');
    pauseEl.classList.add('hidden');
    game.toLobby();
    if (campaign.resultOpen) {
      // keep the debrief on screen; the campaign screen is the one that owns it
      screen = 'campaign';
      return;
    }
    // an invite link gets its room back by itself once the socket is up again
    if (autoRoom) autoJoinPending = true;
    if (screen === 'campaign' || !lobby.isOpen) showMenu();
    else showMulti();
  }
};

net.on('welcome', (m) => {
  lobby.setCallsign(m.username);
  menu.setCallsign(m.username);
  try { sessionStorage.setItem('breachcam.callsign', m.username); } catch { /* storage may be blocked */ }
  menu.setProfile(m.username, m.stats);
  void menu.refreshBoard();
  if (autoJoinPending && autoRoom) net.send({ t: 'lobby_join', code: autoRoom });
  else if (wantAuto) net.send({ t: 'lobby_quickjoin', ...(urlMap ? { map: urlMap } : {}), ...(urlMode ? { mode: urlMode } : {}) });
});

/** Friendlier wording for the room errors an invite link can run into. */
function roomError(m: Extract<ServerMsg, { t: 'error' }>): string {
  const code = lobby.lastCode || autoRoom || '';
  if (m.code === 'ROOM_NOT_FOUND') return `Room ${code} was not found. The match may have ended, or the invite link is wrong.`;
  if (m.code === 'ROOM_FULL') return `Room ${code} is full (4 players). Ask the host to make space or join another room.`;
  if (m.code === 'ROOM_CLOSED') return `Room ${code} has finished its round. Wait for the host to start a rematch.`;
  return m.message;
}

net.on('error', (m) => {
  const message = roomError(m);
  lobby.setError(message);
  menu.setError(message);
  if (campaign.isOpen || campaign.resultOpen) {
    campaign.setError(message);
    input.unlock(); // the deploy click already took the pointer: hand it back so the screen can be used
  }
  lobby.cancelPendingPlay();
  loading.hide();
  if (game.mode === 'lobby') input.unlock();
  if (m.code === 'ROOM_NOT_FOUND' && autoJoinPending && autoRoom) {
    autoJoinPending = false;
    if (wantAuto) {
      // automation: open the requested room with exactly that code
      net.send({ t: 'lobby_create', code: autoRoom, ...(urlMap ? { map: urlMap } : {}), ...(urlMode ? { mode: urlMode } : {}) });
    } else showMulti(); // a human following an invite link gets the error above, on the multiplayer screen
  }
});

net.on('lobby_state', (m) => {
  autoJoinPending = false;
  lobby.update(m);
  game.setMap(m.map); // the room's map is the room's backdrop (and the level the match will load)
  game.roomCode = m.code;
  game.opCount = m.players.length;
  game.roomMode = m.mode;
  if (m.status === 'lobby') {
    hud.show(false);
    pauseEl.classList.add('hidden');
    loading.hide();
    if (campaign.resultOpen || campaign.isOpen) {
      // the room resets itself (or someone else joined it) while the operator is reading the debrief
      // or is in the campaign menu: leave that screen up
      touch?.setRunning(false);
      game.toLobby();
      return;
    }
    resultsEl.classList.add('hidden');
    if (!menu.isOpen) showMulti(); // (the main menu stays up when the operator went back to it from the room)
    game.toLobby();
  } else if (m.status === 'countdown') {
    campaign.close();
    campaign.closeResult();
    resultsEl.classList.add('hidden');
    screen = 'multi';
    menu.show(false);
    lobby.show(false);
    hud.show(true);
    hud.setRoom(m.code, m.players.length);
    hud.setObjective((m.mission && getMission(m.mission)?.objectives[0]?.label) || (m.mode === 'tdm' ? 'TEAM DEATHMATCH' : 'LOCATE & SECURE HOSTAGE'));
    game.setCountdown(m.countdown);
    input.lock();
    if (!loading.isOpen) loading.show(matchLoading(m));
    loading.setCountdown(m.countdown);
    if (m.countdown >= 2) loading.setProgress(0.45, 'LEVEL READY · STREAMING ASSETS');
    void game.whenReady().then(() => loading.setProgress(0.88, 'ASSETS STREAMED'));
  }
  if (m.status === 'lobby') touch?.setRunning(false);
  else if (m.status === 'countdown') touch?.setRunning(true);
  if (wantAuto && m.status === 'lobby') {
    wantAuto = false;
    if (m.hostId === net.pid) net.send({ t: 'lobby_start' });
  }
});

net.on('lobby_list', (m) => {
  lobby.updateList(m.lobbies, m.online);
  menu.setOnline(m.online);
});

net.on('match_start', () => {
  screen = 'multi';
  menu.show(false);
  touch?.setRunning(true);
  resultsEl.classList.add('hidden');
  lobby.show(false);
  hud.show(true);
  input.lock();
  // The loading screen leaves once the level's textures are in (or after a few seconds at most).
  loading.setCountdown(0);
  loading.setProgress(1, 'FEED LIVE');
  const done = (): void => loading.hide(350);
  if (game.assetsReady()) done();
  else void Promise.race([game.whenReady(), sleep(4000)]).then(done);
  // If the browser refused pointer lock, offer an explicit click to resume.
  window.setTimeout(() => {
    if (game.mode === 'match' && !input.isTouch && !input.locked) pauseEl.classList.remove('hidden');
  }, 500);
});

net.on('match_end', (m) => {
  touch?.setRunning(false);
  loading.hide();
  const won = m.mode === 'tdm' ? m.winnerTeam === game.myTeam : m.result === 'success';
  game.endMatch(m.result, won);
  input.unlock();
  pauseEl.classList.add('hidden');
  if (m.mission) campaign.showResult(m);
  else void showResults(m, won);
});
net.on('mission', (m) => game.setMissionState(m.state));

/** Round-end scoreboard for the multiplayer modes (campaign missions use the campaign debrief). */
async function showResults(m: Extract<ServerMsg, { t: 'match_end' }>, won: boolean): Promise<void> {
  const tdm = m.mode === 'tdm';
  const mm = Math.floor(m.duration / 60);
  const ss = String(m.duration % 60).padStart(2, '0');
  const isHost = lobby.room?.hostId === net.pid;
  const me = net.username.toLowerCase();
  const row = (s: (typeof m.standings)[number]): string =>
    `<tr class="${s.username.toLowerCase() === me ? 'me' : ''}${s.bot ? ' bot' : ''}"><td class="name">${esc(s.username.toUpperCase())}${s.rescuedHostage ? ' <span class="rsq" title="Rescued the hostage">✚</span>' : ''}</td><td>${s.kills}</td><td>${s.deaths}</td><td>${s.shotsFired}</td><td>${s.shotsHit}</td><td>${Math.round(s.accuracy * 100)}%</td><td>${s.rescuedHostage ? 'YES' : '—'}</td></tr>`;
  const table = (title: string, cls: string, list: typeof m.standings): string =>
    `<table class="${cls}"><thead><tr><th>${title}</th><th>KILLS</th><th>DEATHS</th><th>SHOTS</th><th>HITS</th><th>ACCURACY</th><th>RESCUE</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>`;
  const title = tdm ? (m.winnerTeam === null || m.winnerTeam === undefined ? 'DRAW' : `${TEAM_NAMES[m.winnerTeam]} TEAM WINS`) : m.result === 'success' ? 'MISSION COMPLETE' : 'MISSION FAILED';
  const sub = tdm
    ? `${won ? 'VICTORY' : 'DEFEAT'} · ${TEAM_NAMES[0]} ${m.scores?.[0] ?? 0} : ${m.scores?.[1] ?? 0} ${TEAM_NAMES[1]}`
    : m.result === 'success' ? `HOSTAGE SECURED · MVP <b>${esc(m.winnerName.toUpperCase())}</b>` : 'HOSTAGES LOST · NO OPERATORS STANDING';
  const tables = tdm
    ? `<div class="res-cols">${table(`${TEAM_NAMES[0]} TEAM`, 'blue', m.standings.filter((s) => s.team === 0))}${table(`${TEAM_NAMES[1]} TEAM`, 'red', m.standings.filter((s) => s.team === 1))}</div>`
    : table(m.mode === 'coop' ? 'RESCUE TEAM' : 'OPERATORS', 'blue', m.standings);
  resultsEl.innerHTML = `
    <div class="res ${won ? 'win' : 'loss'}">
      <div class="res-head">
        <span class="lbl">ROUND END // ${esc(MODE_LABEL[m.mode] ?? m.mode)} · MATCH ${m.matchId} · ${mm}:${ss}</span>
        <h1 class="res-title ${tdm ? (won ? 'success' : 'failed') : m.result}">${title}</h1>
        <div class="res-sub">${sub}</div>
      </div>
      ${tables}
      <div class="res-career" id="r-career">LOADING CAREER STATS…</div>
      <div class="res-actions">
        <button class="btn primary big" id="r-rematch" ${isHost ? '' : 'disabled'}>${isHost ? 'REMATCH' : 'WAITING FOR THE HOST TO REMATCH'}</button>
        <button class="btn" id="r-back">${m.mode === 'classic' ? 'RETURN TO LOBBY' : 'LEAVE ROOM'}</button>
        <div class="row"><button class="btn ghost" id="r-settings">SETTINGS</button><button class="btn ghost" id="r-credits">CREDITS</button></div>
      </div>
    </div>`;
  resultsEl.classList.remove('hidden');
  $('r-rematch').addEventListener('click', () => {
    audio.resume();
    input.lock();
    net.send({ t: 'lobby_rematch' });
  });
  $('r-back').addEventListener('click', () => {
    audio.resume();
    net.send(m.mode === 'classic' ? { t: 'lobby_return' } : { t: 'lobby_leave' });
  });
  $('r-settings').addEventListener('click', () => settingsDialog.open($('r-settings')));
  $('r-credits').addEventListener('click', () => creditsDialog.open($('r-credits')));
  const info = await fetchPlayer(net.username);
  const el = document.getElementById('r-career');
  if (el && info) {
    const p = info.player;
    el.innerHTML = `<span class="lbl">CAREER · SQLITE</span><span>KILLS <b>${p.kills}</b></span><span>DEATHS <b>${p.deaths}</b></span><span>ACC <b>${Math.round(p.accuracy * 100)}%</b></span><span>MATCHES <b>${p.matches_played}</b></span><span>WINS <b>${p.wins}</b></span><span>RESCUES <b>${p.hostages_rescued}</b></span>`;
  }
}

// live scoreboard: hold Tab on desktop, tap SCORES on touch devices
let scoreboardPinned = false;
hud.onScoreboardButton = () => {
  scoreboardPinned = !scoreboardPinned;
};
hud.showScoreboardButton(input.isTouch);

input.onLockChange = (locked) => pauseEl.classList.toggle('hidden', input.isTouch || locked || game.mode !== 'match');
pauseEl.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('.pause-box') && !t.closest('#pause-resume')) return; // the settings controls must not re-lock the pointer
  if (input.isTouch) pauseEl.classList.add('hidden');
  else input.lock();
});
canvas.addEventListener('click', () => {
  if (game.mode === 'match' || game.mode === 'countdown') input.lock();
});

const validName = (name: string | null): name is string => !!name && /^[A-Za-z0-9_-]{2,16}$/.test(name);
let saved: string | null = null;
try { saved = sessionStorage.getItem('breachcam.callsign'); } catch { /* storage may be blocked */ }
const generatedName = 'VIPER-' + Math.floor(100 + Math.random() * 900);
const initialName = validName(autoName) ? autoName : validName(saved) ? saved : generatedName;
lobby.defaultName = initialName;
lobby.setCallsign(initialName);
menu.setCallsign(initialName);
try { sessionStorage.setItem('breachcam.callsign', initialName); } catch { /* storage may be blocked */ }
if (autoRoom || wantAuto) showMulti();
else showMenu();
net.connect(initialName);

window.addEventListener('online', () => net.ensureConnected());
window.addEventListener('pageshow', () => net.ensureConnected());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) net.ensureConnected();
});

if (params.get('debug') === '1') (window as unknown as Record<string, unknown>).__breachcam = { game, net, input, hud, lobby, menu, campaign, audio, settings, settingsDialog, creditsDialog, loading, veil };

let last = performance.now();
const loop = (now: number): void => {
  game.frame((now - last) / 1000, now / 1000);
  game.setScoreboard(game.mode === 'match' && (input.down('Tab') || scoreboardPinned));
  input.endFrame();
  last = now;
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
