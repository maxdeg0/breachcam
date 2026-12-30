// Inline SVG icon set (stroke icons on a 24 grid, drawn in currentColor). No icon font, no external requests.
const svg = (body: string, extra = ''): string =>
  `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false" ${extra}>${body}</svg>`;

export const ICON = {
  users: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.6 2.7-5.6 6-5.6s6 2 6 5.6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16.5 14.2c2.6.2 4.5 1.9 4.5 4.9"/>'),
  target: svg('<circle cx="12" cy="12" r="7.2"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'),
  trophy: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H3.5v1.5A3.5 3.5 0 0 0 7 11M17 6h3.5v1.5A3.5 3.5 0 0 1 17 11M12 14v4M8 21h8M9.5 18h5v3h-5z"/>'),
  sliders: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><rect x="13" y="4.6" width="4" height="4.8"/><rect x="7" y="14.6" width="4" height="4.8"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.2v.6"/>'),
  back: svg('<path d="M14.5 5l-7 7 7 7"/>'),
  next: svg('<path d="M9.5 5l7 7-7 7"/>'),
  sound: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.6 7.6 0 0 1 0 11"/>'),
  mute: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="9.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
  play: svg('<path d="M7 4.5l12 7.5-12 7.5z"/>'),
  bolt: svg('<path d="M13.5 2.5L5 13.5h6l-1 8 9-12h-6z"/>'),
  pencil: svg('<path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19zM14.5 6l3.5 3.5"/>'),
  shield: svg('<path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z"/><path d="M12 7.5v9M8.5 11.5h7"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.8"/><path d="M12 7v5.4l3.4 2"/>'),
  pin: svg('<path d="M12 21.5s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0c0 5-6.5 11.2-6.5 11.2z"/><circle cx="12" cy="10" r="2.3"/>'),
  check: svg('<path d="M4.5 12.5l5 5 10-11"/>'),
  close: svg('<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="11"/><path d="M15.5 8.5v-4h-11v11h4"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  skull: svg('<path d="M5 11a7 7 0 0 1 14 0c0 2.4-1 4-2.5 5v3h-9v-3C6 15 5 13.4 5 11z"/><circle cx="9.3" cy="11.5" r="1.5"/><circle cx="14.7" cy="11.5" r="1.5"/><path d="M10.5 19v-2M13.5 19v-2"/>'),
  exit: svg('<path d="M14 4H5v16h9M10 12h10M16.5 8l4 4-4 4"/>'),
  wifi: svg('<path d="M3 9.5a13 13 0 0 1 18 0M6.5 13a8.5 8.5 0 0 1 11 0M10 16.5a3.6 3.6 0 0 1 4 0"/><path d="M12 19.5v.1"/>'),
  db: svg('<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>'),
  server: svg('<rect x="4" y="4" width="16" height="6.5"/><rect x="4" y="13.5" width="16" height="6.5"/><path d="M7.5 7.2v.1M7.5 16.7v.1"/>'),
  bot: svg('<rect x="5" y="8" width="14" height="10"/><path d="M12 8V4.5M9.5 13v1.5M14.5 13v1.5M9 21h6"/>'),
} as const;

export type IconName = keyof typeof ICON;
