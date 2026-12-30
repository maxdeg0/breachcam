// BREACHCAM client entry: wires lobby ↔ network ↔ game and owns the top-level UI flow.
import './styles.css';
import { isMapId } from '../shared/map';
import { getMission } from '../shared/missions';
import type { ServerMsg } from '../shared/protocol';
import { GameAudio } from './audio/audio';
import { Input } from './core/input';
import { TouchControls } from './core/touch';
import { Game } from './game/game';
import { NetClient } from './net/net';
import { fetchPlayer } from './ui/api';
import { AudioSettings } from './ui/audioSettings';
import { Campaign } from './ui/campaign';
import { mountCredits } from './ui/credits';
import { Dialog } from './ui/dialog';
import { Hud } from './ui/hud';
import { Lobby } from './ui/lobby';
import { RadioSubtitle } from './ui/radioSubtitle';
import { UiSounds } from './ui/uiSounds';

const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const canvas = $<HTMLCanvasElement>('view');
const socketUrl = new URL('/ws', location.href);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const net = new NetClient(socketUrl.toString());
const input = new Input(canvas, params.get('nolock') === '1');
const audio = new GameAudio();
const audioSettings = new AudioSettings(audio);
const radioSub = new RadioSubtitle();
audio.onRadio = (ev) => radioSub.update(ev);
new UiSounds(audio);
const settingsDialog = new Dialog($('settings'));
const creditsDialog = new Dialog($('credits'));
mountCredits($('credits-body'));
audioSettings.mount($('settings-audio'), 'set');
audioSettings.mount($('pause-audio'), 'pause');
const hud = new Hud($('hud'));
const lobby = new Lobby($('lobby'), net);
// lobby header controls exist only after the lobby has rendered
audioSettings.bindMute($<HTMLButtonElement>('snd-mute'));
$('snd-settings').addEventListener('click', () => settingsDialog.open($('snd-settings')));
$('snd-credits').addEventListener('click', () => creditsDialog.open($('snd-credits')));
const resultsEl = $('results');
const campaign = new Campaign($('campaign'), resultsEl, () => net.username);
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
lobby.map = startMap;
const touch = input.isTouch ? new TouchControls(input) : null;
if (touch) {
  touch.enableDetection();
  touch.onStart = () => audio.resume();
  touch.onMenu = () => {
    if (game.mode === 'match') pauseEl.classList.toggle('hidden');
  };
}

// Optional URL automation: ?callsign=NAME&room=CODE&autodeploy=1 jumps straight into a room.
const autoName = params.get('callsign');
const autoRoom = params.get('room')?.trim().toUpperCase() || null;
let wantAuto = params.get('autodeploy') === '1';
let autoJoinPending = autoRoom !== null;
let autoCreatePending = false;
// ?map=<id> picks the map for rooms this client opens (an existing room keeps its own map)
lobby.onMapPreview = (id) => game.setMap(id);

lobby.onGesture = () => audio.resume();
lobby.onCampaign = () => {
  lobby.show(false);
  void campaign.open();
};
campaign.onGesture = () => audio.resume();
campaign.onBack = () => {
  campaign.close();
  lobby.show(true);
};
/** Ask the server to start a mission (from the briefing's DEPLOY or the debrief's RETRY). */
const deployMission = (id: string): void => {
  input.lock(); // Safari only grants pointer lock during the click itself
  campaign.setError('');
  lobby.whenOnline(() => net.send({ t: 'campaign_start', mission: id }));
  if (lobby.error) campaign.setError(lobby.error); // e.g. the callsign in the lobby is not valid
};
campaign.onDeploy = deployMission;
campaign.onNext = (id) => void campaign.open(id);
campaign.onMenu = () => {
  campaign.closeResult();
  hud.show(false);
  pauseEl.classList.add('hidden');
  net.send({ t: 'lobby_return' });
  lobby.show(true);
  game.toLobby();
};
lobby.onConnect = (name) => net.connect(name);
lobby.onPlay = () => {
  // Safari requires pointer lock to be requested during the user's click.
  input.lock();
};
net.onError = (message) => {
  lobby.setError(message);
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
  resultsEl.classList.add('hidden');
  pauseEl.classList.add('hidden');
  hud.show(false);
  lobby.show(true);
  game.toLobby();
});

net.onStatus = (s) => {
  lobby.setStatus(s);
  if (s === 'offline') {
    touch?.setRunning(false);
    campaign.close();
    lobby.clearRoom();
    lobby.show(true);
    hud.show(false);
    resultsEl.classList.add('hidden');
    pauseEl.classList.add('hidden');
    game.toLobby();
  }
};

net.on('welcome', (m) => {
  lobby.setCallsign(m.username);
  try { sessionStorage.setItem('breachcam.callsign', m.username); } catch { /* storage may be blocked */ }
  lobby.setProfile(m.username, m.stats);
  void lobby.refreshBoard();
  if (autoJoinPending && autoRoom) net.send({ t: 'lobby_join', code: autoRoom });
  else if (wantAuto) net.send({ t: 'lobby_quickjoin', ...(urlMap ? { map: urlMap } : {}) });
});

net.on('error', (m) => {
  lobby.setError(m.message);
  if (campaign.isOpen || campaign.resultOpen) {
    campaign.setError(m.message);
    input.unlock(); // the deploy click already took the pointer: hand it back so the screen can be used
  }
  lobby.cancelPendingPlay();
  if (game.mode === 'lobby') input.unlock();
  if (m.code === 'ROOM_NOT_FOUND' && autoJoinPending && autoRoom) {
    // the requested room does not exist yet: create it with exactly that code
    autoJoinPending = false;
    autoCreatePending = true;
    net.send({ t: 'lobby_create', code: autoRoom, ...(urlMap ? { map: urlMap } : {}) });
  }
});

net.on('lobby_state', (m) => {
  autoJoinPending = false;
  autoCreatePending = false;
  lobby.update(m);
  game.setMap(m.map); // the room's map is the room's backdrop (and the level the match will load)
  game.roomCode = m.code;
  game.opCount = m.players.length;
  if (m.status === 'lobby') {
    hud.show(false);
    pauseEl.classList.add('hidden');
    if (campaign.resultOpen || campaign.isOpen) {
      // the room resets itself (or someone else joined it) while the operator is reading the debrief
      // or is in the campaign menu: leave that screen up
      touch?.setRunning(false);
      game.toLobby();
      return;
    }
    resultsEl.classList.add('hidden');
    lobby.show(true);
    game.toLobby();
  } else if (m.status === 'countdown') {
    campaign.close();
    campaign.closeResult();
    resultsEl.classList.add('hidden');
    lobby.show(false);
    hud.show(true);
    hud.setRoom(m.code, m.players.length);
    hud.setObjective((m.mission && getMission(m.mission)?.objectives[0]?.label) || 'LOCATE & SECURE HOSTAGE');
    game.setCountdown(m.countdown);
    input.lock();
  }
  if (m.status === 'lobby') touch?.setRunning(false);
  else if (m.status === 'countdown') touch?.setRunning(true);
  if (wantAuto && m.status === 'lobby') {
    wantAuto = false;
    if (m.hostId === net.pid) net.send({ t: 'lobby_start' });
  }
});

net.on('lobby_list', (m) => lobby.updateList(m.lobbies));

net.on('match_start', () => {
  touch?.setRunning(true);
  resultsEl.classList.add('hidden');
  lobby.show(false);
  hud.show(true);
  input.lock();
  // If the browser refused pointer lock, offer an explicit click to resume.
  window.setTimeout(() => {
    if (game.mode === 'match' && !input.isTouch && !input.locked) pauseEl.classList.remove('hidden');
  }, 500);
});

net.on('match_end', (m) => {
  touch?.setRunning(false);
  game.endMatch(m.result);
  input.unlock();
  pauseEl.classList.add('hidden');
  if (m.mission) campaign.showResult(m);
  else void showResults(m);
});
net.on('mission', (m) => game.setMissionState(m.state));

async function showResults(m: Extract<ServerMsg, { t: 'match_end' }>): Promise<void> {
  const mm = Math.floor(m.duration / 60);
  const ss = String(m.duration % 60).padStart(2, '0');
  const rows = m.standings
    .map(
      (s) =>
        `<tr class="${s.username.toLowerCase() === net.username.toLowerCase() ? 'me' : ''}"><td class="name">${esc(s.username.toUpperCase())}${s.rescuedHostage ? ' ✚' : ''}</td><td>${s.kills}</td><td>${s.deaths}</td><td>${s.shotsFired}</td><td>${s.shotsHit}</td><td>${Math.round(s.accuracy * 100)}%</td><td>${s.rescuedHostage ? 'YES' : '—'}</td></tr>`,
    )
    .join('');
  resultsEl.innerHTML = `
    <div class="res-box">
      <div class="res-title ${m.result}">${m.result === 'success' ? 'MISSION COMPLETE' : 'MISSION FAILED'}</div>
      <div class="res-sub">${m.result === 'success' ? `HOSTAGE SECURED · MVP <b>${esc(m.winnerName.toUpperCase())}</b>` : 'HOSTAGES LOST · NO OPERATORS STANDING'} · MATCH ${m.matchId} · ${mm}:${ss}</div>
      <table><thead><tr><th>OPERATOR</th><th>KILLS</th><th>DEATHS</th><th>SHOTS</th><th>HITS</th><th>ACCURACY</th><th>RESCUE</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="res-career" id="r-career">LOADING CAREER STATS…</div>
      <div class="res-actions">
        <button class="btn primary big" id="r-back">RETURN TO LOBBY</button>
        <div class="row"><button class="btn ghost" id="r-settings">SETTINGS</button><button class="btn ghost" id="r-credits">CREDITS</button></div>
      </div>
    </div>`;
  resultsEl.classList.remove('hidden');
  $('r-back').addEventListener('click', () => {
    audio.resume();
    net.send({ t: 'lobby_return' });
  });
  $('r-settings').addEventListener('click', () => settingsDialog.open($('r-settings')));
  $('r-credits').addEventListener('click', () => creditsDialog.open($('r-credits')));
  const info = await fetchPlayer(net.username);
  const el = document.getElementById('r-career');
  if (el && info) {
    const p = info.player;
    el.innerHTML = `CAREER (DB) · KILLS <b>${p.kills}</b> · DEATHS <b>${p.deaths}</b> · SHOTS <b>${p.shots_fired}</b> · ACC <b>${Math.round(p.accuracy * 100)}%</b> · MATCHES <b>${p.matches_played}</b> · WINS <b>${p.wins}</b> · RESCUES <b>${p.hostages_rescued}</b>`;
  }
}

input.onLockChange = (locked) => pauseEl.classList.toggle('hidden', input.isTouch || locked || game.mode !== 'match');
pauseEl.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('.pause-settings')) return; // the sliders must not re-lock the pointer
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
try { sessionStorage.setItem('breachcam.callsign', initialName); } catch { /* storage may be blocked */ }
lobby.show(true);
net.connect(initialName);

window.addEventListener('online', () => net.ensureConnected());
window.addEventListener('pageshow', () => net.ensureConnected());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) net.ensureConnected();
});

if (params.get('debug') === '1') (window as unknown as Record<string, unknown>).__breachcam = { game, net, input, hud, lobby, campaign, audio, settingsDialog, creditsDialog };

let last = performance.now();
const loop = (now: number): void => {
  game.frame((now - last) / 1000, now / 1000);
  input.endFrame();
  last = now;
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
