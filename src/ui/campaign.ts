// Campaign screens (DOM): mission select + briefing, and the debrief shown when a mission ends.
// Everything shown here comes from the server (GET /api/campaign, GET /api/players/:name/progress,
// and the `mission` block of match_end); the client only renders it.
import { nextMission, xpForLevel, type MissionPlayerEnd } from '../../shared/missions';
import type { ServerMsg } from '../../shared/protocol';
import { fetchCampaign, fetchProgress, type CampaignMission, type ProgressInfo } from './api';
import { headerHtml } from './header';
import { ICON } from './icons';
import { thumbUrl } from './lobby';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#39;' })[c]!);
const clock = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const pips = (n: number): string => '●'.repeat(n) + '○'.repeat(Math.max(0, 3 - n));
const REASON: Record<string, string> = { extracted: 'HOSTAGE EXTRACTED', kia: 'OPERATOR DOWN', timeout: 'TIME EXPIRED' };
const RANK_NOTE: Record<string, string> = { S: 'FLAWLESS', A: 'EXEMPLARY', B: 'SOLID', C: 'SCRAPED THROUGH' };

export class Campaign {
  /** Any button was pressed (lets the app unlock audio). */
  onGesture: () => void = () => {};
  /** DEPLOY / RETRY for a mission: the app locks the pointer and asks the server to start it. */
  onDeploy: (missionId: string) => void = () => {};
  /** NEXT MISSION on the debrief: show the briefing of that mission. */
  onNext: (missionId: string) => void = () => {};
  /** MAIN MENU on the debrief. */
  onMenu: () => void = () => {};
  /** BACK on the mission select. */
  onBack: () => void = () => {};
  private readonly el: Record<string, HTMLElement> = {};
  private missions: CampaignMission[] = [];
  private progress: ProgressInfo | null = null;
  private selected = '';
  private loading = false;
  private loadToken = 0;
  private debrief = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly results: HTMLElement,
    private readonly username: () => string,
  ) {
    root.innerHTML = `
      <div class="camp">
        ${headerHtml('snd2', 'OPERATIONS', 'CAMPAIGN // SINGLE OPERATOR', 'c-back', '')}
        <div class="camp-level" id="c-level"></div>
        <div class="camp-main">
          <nav class="camp-list" id="c-missions" aria-label="Missions"></nav>
          <section class="camp-brief" id="c-brief" aria-live="polite"></section>
        </div>
        <div class="err" id="c-err" role="alert"></div>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="c-"]')) this.el[n.id.slice(2)] = n;
    this.el.back!.addEventListener('click', () => {
      this.onGesture();
      this.onBack();
    });
    this.el.missions!.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.cm')?.dataset.id;
      if (!id || id === this.selected) return;
      this.onGesture();
      this.selected = id;
      this.render();
    });
    this.el.brief!.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('#c-deploy')) return;
      this.onGesture();
      if (this.selected && !this.loading && this.unlocked(this.selected)) this.onDeploy(this.selected);
    });
  }

  /** True while the mission debrief is on screen. */
  get resultOpen(): boolean {
    return this.debrief;
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** Open the mission select (optionally on a given mission). Always reloads from the server. */
  async open(selectId?: string): Promise<void> {
    this.closeResult();
    this.root.classList.remove('hidden');
    this.setError('');
    if (selectId) this.selected = selectId; // show the requested mission at once, the reload below refreshes it
    const token = ++this.loadToken;
    this.loading = true;
    this.render();
    const [missions, progress] = await Promise.all([fetchCampaign(), fetchProgress(this.username())]);
    if (token !== this.loadToken) return; // closed or re-opened while loading
    this.loading = false;
    this.missions = missions;
    this.progress = progress;
    const want = this.selected;
    this.selected = missions.some((m) => m.id === want) ? want : (missions.find((m) => this.unlocked(m.id))?.id ?? missions[0]?.id ?? '');
    if (!missions.length) this.setError('The campaign could not be loaded. Check the connection and try again.');
    this.render();
  }

  close(): void {
    this.loadToken++;
    this.loading = false;
    this.root.classList.add('hidden');
  }

  /** Shown on whichever campaign screen is up (mission select or debrief). */
  setError(msg: string): void {
    this.el.err!.textContent = msg;
    const debrief = this.results.querySelector('#mr-err');
    if (debrief) debrief.textContent = msg;
  }

  /** An operator the server does not know yet is treated as new: only level 1 is open. */
  private row(id: string) {
    return this.progress?.missions.find((m) => m.mission_id === id) ?? null;
  }

  private unlocked(id: string): boolean {
    const row = this.row(id);
    return row ? row.unlocked : this.missions.find((m) => m.id === id)?.level === 1;
  }

  private render(): void {
    const p = this.progress?.player;
    if (p) {
      const span = Math.max(1, p.xp_for_next_level - p.xp_for_level);
      const pct = Math.max(0, Math.min(100, ((p.xp - p.xp_for_level) / span) * 100));
      this.el.level!.innerHTML = `<div class="cl-text"><span class="lbl">OPERATOR ${esc(p.username.toUpperCase())}</span><b>LEVEL ${p.level}</b></div><div class="xp-bar"><i style="width:${pct.toFixed(1)}%"></i></div><span class="cl-xp">${p.xp} XP · NEXT LEVEL ${p.xp_for_next_level} XP</span>`;
    } else this.el.level!.innerHTML = '<div class="cl-text"><span class="lbl">OPERATOR</span><b>NO RECORD</b></div><span class="cl-xp">CONNECT TO LOAD YOUR PROGRESS</span>';

    this.el.missions!.innerHTML = this.loading && !this.missions.length
      ? '<div class="empty">LOADING CAMPAIGN…</div>'
      : this.missions
          .map((m) => {
            const row = this.row(m.id);
            const open = this.unlocked(m.id);
            const state = !open
              ? `<span class="cm-state locked">${ICON.lock}COMPLETE LEVEL ${m.level - 1} TO UNLOCK</span>`
              : row?.completed
                ? `<span class="cm-state done">${ICON.check}COMPLETED · BEST ${esc(row.best_rank ?? '—')} · ${row.best_time_ms !== null ? clock(row.best_time_ms) : '—'}</span>`
                : `<span class="cm-state">${row?.attempts ? `${row.attempts} ATTEMPT${row.attempts === 1 ? '' : 'S'} · NOT COMPLETED` : 'READY'}</span>`;
            return `<button type="button" class="cm${m.id === this.selected ? ' sel' : ''}${open ? '' : ' locked'}" data-id="${esc(m.id)}" aria-pressed="${m.id === this.selected}" style="--thumb:url(${thumbUrl(m.map_id)})">
              <span class="cm-lvl">LEVEL ${m.level}</span><b>${esc(m.op_name)}</b>
              <span class="cm-meta">${esc(m.title.toUpperCase())} · ${esc(m.difficulty)} · ${m.enemy_count} HOSTILES · ${clock(m.time_limit_s * 1000)}</span>${state}</button>`;
          })
          .join('');

    const m = this.missions.find((x) => x.id === this.selected);
    if (!m) {
      this.el.brief!.innerHTML = '<div class="empty">Select a mission.</div>';
      return;
    }
    const row = this.row(m.id);
    const open = this.unlocked(m.id);
    const stat = (label: string, value: string, note = ''): string => `<div><dt>${label}</dt><dd>${value}${note ? `<small>${note}</small>` : ''}</dd></div>`;
    this.el.brief!.innerHTML = `
      <div class="br-hero" style="background-image:url(${thumbUrl(m.map_id)})">
        <div class="br-hero-text">
          <span class="lbl">LEVEL ${m.level} // ${esc(m.title.toUpperCase())}</span>
          <h2 class="br-op">${esc(m.op_name)}</h2>
          <span class="br-diff d${m.difficulty_level}">${esc(m.difficulty)} <i>${pips(m.difficulty_level)}</i></span>
        </div>
      </div>
      <div class="br-body">
        <div class="br-cols">
          <div class="br-text"><h3 class="lbl">BRIEFING</h3>${m.briefing.map((line) => `<p>${esc(line)}</p>`).join('')}</div>
          <div class="br-obj"><h3 class="lbl">OBJECTIVES</h3><ol class="br-objs">${m.objectives.map((o, i) => `<li><span class="br-n">${String(i + 1).padStart(2, '0')}</span><div><b>${esc(o.label)}</b><span>${esc(o.detail)}</span></div></li>`).join('')}</ol></div>
        </div>
        <dl class="br-stats">
          ${stat('DIFFICULTY', esc(m.difficulty), pips(m.difficulty_level))}
          ${stat('HOSTILES', String(m.enemy_count))}
          ${stat('TIME LIMIT', clock(m.time_limit_s * 1000), `PAR ${clock(m.par_s * 1000)}`)}
          ${stat('REWARD', `${m.rewards.xp} XP`, `FIRST CLEAR +${m.rewards.first_clear_bonus} XP`)}
          ${stat('BEST RANK', row?.best_rank ? esc(row.best_rank) : '—', row?.completions ? `${row.completions} CLEAR${row.completions === 1 ? '' : 'S'}` : '')}
          ${stat('BEST TIME', row?.best_time_ms !== null && row?.best_time_ms !== undefined ? clock(row.best_time_ms) : '—', row?.attempts ? `${row.attempts} ATTEMPT${row.attempts === 1 ? '' : 'S'}` : '')}
        </dl>
        <div class="br-go">
          <button type="button" class="btn primary big" id="c-deploy" ${open && !this.loading ? '' : 'disabled'}>${open ? `${ICON.play}<span>DEPLOY</span>` : `${ICON.lock}<span>LOCKED · COMPLETE LEVEL ${m.level - 1} FIRST</span>`}</button>
          <span class="hint">RANKS S / A / B / C · TIME, ACCURACY AND DAMAGE TAKEN · HIGHER RANK, MORE XP</span>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ debrief
  /** Mission complete / failed screen (rendered into the results overlay). */
  showResult(m: Extract<ServerMsg, { t: 'match_end' }>): void {
    const end = m.mission;
    if (!end) return;
    const me: MissionPlayerEnd | undefined = end.players.find((p) => p.username.toLowerCase() === this.username().toLowerCase()) ?? end.players[0];
    const ok = end.result === 'success';
    const next = nextMission(end.id);
    // the next mission is open when this clear unlocked it, or when it was completed earlier
    const nextOpen = !!next && (me ? me.unlocked === next.id || me.progress.missions.find((r) => r.mission_id === next.id)?.completed === true : ok);
    const rank = me?.rank ?? null;
    const xp = me?.xp ?? 0;
    const level = me?.progress.level ?? 1;
    const total = me?.progress.xp ?? 0;
    const from = xpForLevel(level);
    const to = xpForLevel(level + 1);
    const pct = Math.max(0, Math.min(100, ((total - from) / Math.max(1, to - from)) * 100));
    const stat = (label: string, value: string): string => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    const unlock = ok && me?.unlocked && next ? `<div class="mr-note ok">${ICON.check}<span>UNLOCKED · LEVEL ${next.level} · ${esc(next.opName)}</span></div>` : '';
    const finale = ok && !next ? `<div class="mr-note ok">${ICON.trophy}<span>CAMPAIGN COMPLETE · ALL THREE OPERATIONS DONE</span></div>` : '';
    this.results.innerHTML = `
      <div class="res mres ${ok ? 'win' : 'loss'}">
        <div class="res-head">
          <span class="lbl">AFTER ACTION REPORT // LEVEL ${end.level} · ${esc(end.opName)}</span>
          <h1 class="res-title ${ok ? 'success' : 'failed'}">${ok ? 'MISSION COMPLETE' : 'MISSION FAILED'}</h1>
          <div class="res-sub">${REASON[end.reason] ?? esc(end.reason)}${ok ? '' : ` · ${end.hostilesLeft} HOSTILE${end.hostilesLeft === 1 ? '' : 'S'} LEFT`} · ${clock(end.duration * 1000)}</div>
        </div>
        <div class="mr-grid">
          <div class="mr-rank ${rank ? `rank-${rank}` : 'none'}"><span class="lbl">RANK</span><b>${rank ?? '—'}</b><i>${rank ? RANK_NOTE[rank] ?? '' : 'NO RANK'}</i></div>
          <dl class="mr-stats">
            ${stat('KILLS', String(me?.kills ?? 0))}
            ${stat('ACCURACY', `${Math.round((me?.accuracy ?? 0) * 100)}%`)}
            ${stat('TIME', clock(end.duration * 1000))}
            ${stat('DAMAGE TAKEN', String(me?.damageTaken ?? 0))}
          </dl>
          <div class="mr-xp">
            <div class="mr-xp-head">${ok ? `XP EARNED <b>+${xp}</b>${me?.firstClear ? ' <span class="mr-bonus">FIRST CLEAR BONUS</span>' : ''}` : 'NO XP AWARDED · ATTEMPT RECORDED'}</div>
            <div class="mr-level"><span>LEVEL <b>${level}</b></span><div class="xp-bar"><i style="width:${pct.toFixed(1)}%"></i></div><span class="dim">${total} / ${to} XP</span></div>
            <div class="mr-src">${ICON.db}<span>PROGRESSION SAVED IN SQLITE</span></div>
          </div>
        </div>
        ${unlock}${finale}
        <div class="res-actions">
          ${next ? `<button type="button" class="btn primary big" id="mr-next" ${nextOpen ? '' : 'disabled'}>${ICON.next}<span>NEXT MISSION</span></button>` : ''}
          <div class="row"><button type="button" class="btn" id="mr-retry">RETRY</button><button type="button" class="btn ghost" id="mr-menu">MAIN MENU</button></div>
          <div class="err" id="mr-err" role="alert"></div>
        </div>
      </div>`;
    this.results.classList.remove('hidden');
    this.debrief = true;
    const on = (id: string, fn: () => void): void =>
      this.results.querySelector(id)!.addEventListener('click', () => {
        this.onGesture();
        fn();
      });
    if (next) on('#mr-next', () => nextOpen && this.onNext(next.id));
    on('#mr-retry', () => this.onDeploy(end.id));
    on('#mr-menu', () => this.onMenu());
  }

  closeResult(): void {
    if (!this.debrief) return;
    this.debrief = false;
    this.results.classList.add('hidden');
    this.results.textContent = '';
  }
}
