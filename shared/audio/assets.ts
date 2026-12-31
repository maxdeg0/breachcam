// Audio file inventory shared by the client manifest and the tests (pure data, no Web Audio).

export const LOOP_KEYS = ['music_menu', 'music_combat', 'music_combat_intense', 'amb_safehouse', 'amb_warehouse', 'amb_compound'] as const;
export type LoopKey = (typeof LOOP_KEYS)[number];

export const STEP_SURFACES = ['wood', 'concrete', 'metal', 'gravel'] as const;
export type StepSurface = (typeof STEP_SURFACES)[number];

/** One-shot sound effects (file name without extension). */
export const SFX_FILES = ['rifle_1', 'rifle_2', 'rifle_3', 'rifle_enemy', 'magout', 'magin', 'bolt'] as const;

export const stepFile = (surface: StepSurface, index: 1 | 2): string => `step_${surface}_${index}`;
export const radioFile = (key: string): string => `radio_${key}`;

export const isLoopKey = (key: string): key is LoopKey => (LOOP_KEYS as readonly string[]).includes(key);
