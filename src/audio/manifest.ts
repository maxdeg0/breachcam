// Audio asset manifest: asset key → file URL, and the radio subtitle lines.
import { LOOP_KEYS, SFX_FILES, STEP_SURFACES, isLoopKey, radioFile, stepFile } from '../../shared/audio/assets';
import radioLines from './radio.json';

export const AUDIO_DIR = `${import.meta.env.BASE_URL}assets/audio/`;

export const RADIO_LINES = radioLines as Record<string, string>;

const mp3 = (name: string): string => `${AUDIO_DIR}${name}.mp3`;

function build(): Record<string, string> {
  const list: Record<string, string> = {};
  for (const k of [...LOOP_KEYS, ...SFX_FILES]) list[k] = mp3(k);
  for (const s of STEP_SURFACES) for (const i of [1, 2] as const) list[stepFile(s, i)] = mp3(stepFile(s, i));
  for (const k of Object.keys(RADIO_LINES)) list[radioFile(k)] = mp3(radioFile(k));
  return list;
}

/** Every audio file the game can request, by key. */
export const ASSETS: Record<string, string> = build();

export { isLoopKey };
