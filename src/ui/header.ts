// The top bar shared by the in-game screens (multiplayer, campaign): back, screen title, connection state,
// players online and the audio / settings / credits controls. `prefix` keeps the element ids unique per screen.
import { ICON } from './icons';

export function headerHtml(prefix: string, title: string, kicker: string, backId = 'l-back', onlineId = 'l-online'): string {
  return `<header class="top">
      <button type="button" class="chip back" id="${backId}" data-sound="back">${ICON.back}<span>MENU</span></button>
      <div class="screen-title"><span class="lbl">${kicker}</span><h1>${title}</h1></div>
      <div class="top-right">
        <div class="conn" id="${prefix}-conn">OFFLINE</div>
        ${onlineId ? `<div class="online" id="${onlineId}">0 PLAYERS ONLINE</div>` : ''}
        <button type="button" class="chip" id="${prefix}-mute" aria-pressed="false"></button>
        <button type="button" class="chip" id="${prefix}-settings">${ICON.sliders}<span>SETTINGS</span></button>
        <button type="button" class="chip" id="${prefix}-credits">${ICON.info}<span>CREDITS</span></button>
      </div>
    </header>`;
}
