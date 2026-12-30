// The header shared by the main menu and the multiplayer screen: brand, connection state, audio controls.
// `prefix` keeps the element ids unique per screen.
export function headerHtml(prefix: string, extra = ''): string {
  return `<div class="lobby-head"><div class="brand">BREACH<b>CAM</b></div><div class="tag">AXON-SIM // TACTICAL BODYCAM</div>
      <div class="conn" id="${prefix}-conn">OFFLINE</div>
      <div class="head-actions">
        <button type="button" class="btn ghost mini" id="${prefix}-mute" aria-pressed="false">AUDIO ON</button>
        <button type="button" class="btn ghost mini" id="${prefix}-settings">SETTINGS</button>
        <button type="button" class="btn ghost mini" id="${prefix}-credits">CREDITS</button>
      </div>${extra}</div>`;
}
