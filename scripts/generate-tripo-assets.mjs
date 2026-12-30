#!/usr/bin/env node
// Generates AI PBR models with the Tripo 3D OpenAPI (v2) and records exactly what they cost.
//
//   node scripts/generate-tripo-assets.mjs --pilot            the two pilot assets only (existing GLBs are skipped)
//   node scripts/generate-tripo-assets.mjs --pilot --force    regenerate the pilots even if the GLBs exist
//   node scripts/generate-tripo-assets.mjs --batch            the full batch (existing GLBs are skipped)
//   node scripts/generate-tripo-assets.mjs --batch --force    regenerate the batch even if the GLBs exist
//
// Spend safety: assets run in waves of CONCURRENCY; GET /user/balance is read before and after each wave and
// the delta is split evenly across the assets that wave generated (waves hold same-priced assets, so the
// per-asset figure is exact). The ledger total is always starting balance - ending balance.
// An asset is never generated twice in one run; on error it is logged and skipped.
//
// SECURITY: the API key is read from process.env.TRIPO_API_KEY and is only ever sent in the Authorization
// header. It is never printed, logged or written to disk.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'models', 'tripo');
const STATIC_DIR = path.join(ROOT, '.cache', 'tripo'); // un-rigged fallbacks: never served
const SPEND_FILE = path.join(ROOT, 'workflow', 'tripo_spend.json');
const API = 'https://api.tripo3d.ai/v2/openapi';
const MODEL_PRIMARY = 'v3.0-20250812';
const MODEL_FALLBACK = 'v2.5-20250123';
const POLL_MS = 4000;
const TIMEOUT_MS = 30 * 60 * 1000;
const CONCURRENCY = 4;

const ASSETS = {
  // ---- pilot
  enemy_tactical: {
    file: 'enemy_tactical.glb',
    faceLimit: 16000,
    rig: true,
    prompt:
      'Photorealistic tactical armed militant soldier standing in neutral A-pose, wearing dark olive-gray combat jacket, black balaclava mask, plate carrier tactical vest with pouches, dark cargo pants, combat boots, gritty weathered fabric and gear, realistic game character asset, clean topology, no base or pedestal',
  },
  shipping_container: {
    file: 'shipping_container.glb',
    faceLimit: 10000,
    rig: false,
    prompt:
      'Photorealistic weathered rust-brown industrial 20ft corrugated steel shipping container, scratched worn paint, subtle white stenciled ID numbers on the side, heavy steel corner castings and doors, realistic gritty warehouse prop, PBR metal roughness, no ground plane',
  },
  // ---- batch: rigged characters
  operator_swat: {
    file: 'operator_swat.glb',
    faceLimit: 16000,
    rig: true,
    prompt:
      'Photorealistic tactical SWAT police operator standing in neutral A-pose, wearing matte black ballistic helmet with visor rail, black tactical plate carrier vest with magazine pouches, dark navy combat uniform, tactical gloves, knee pads, combat boots, gritty weathered fabric, realistic game character asset, no base',
  },
  hostage_civilian: {
    file: 'hostage_civilian.glb',
    faceLimit: 16000,
    rig: true,
    prompt:
      'Photorealistic civilian male hostage standing in neutral A-pose, wearing worn faded brown utility jacket, wrinkled gray t-shirt, dark blue jeans, scuffed sneakers, realistic weathered clothing, grounded game character asset, no base or pedestal',
  },
  // ---- batch: props
  wooden_pallet: {
    file: 'wooden_pallet.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic weathered stack of three wooden industrial shipping pallets, splintered stained pine planks, rusty nails, gritty warehouse prop, no ground plane',
  },
  cardboard_box_stack: {
    file: 'cardboard_box_stack.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic messy stack of five battered brown corrugated cardboard shipping boxes sealed with packing tape, dented corners, warehouse storage prop, no ground plane',
  },
  metal_warehouse_shelf: {
    file: 'metal_warehouse_shelf.glb',
    faceLimit: 12000,
    rig: false,
    prompt:
      'Photorealistic tall weathered industrial steel warehouse shelving rack stocked with cardboard boxes, cans, and storage bottles on four shelves, scratched gray painted metal, gritty realistic prop, no ground plane',
  },
  oil_drum_barrel: {
    file: 'oil_drum_barrel.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic dented weathered industrial 55-gallon steel oil drum barrel, chipped dark blue and rusted metal paint, gritty warehouse prop, no ground plane',
  },
  wooden_ammo_crate: {
    file: 'wooden_ammo_crate.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic heavy weathered olive-drab wooden military supply crate with rusted metal corner brackets and latches, gritty realistic warehouse prop, no ground plane',
  },
  forklift: {
    file: 'forklift.glb',
    faceLimit: 12000,
    rig: false,
    prompt:
      'Photorealistic weathered scratched yellow industrial warehouse counterbalance forklift truck, black rubber tires, steel mast and forks, worn driver seat, gritty realistic game prop, no ground plane',
  },
  pallet_jack: {
    file: 'pallet_jack.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic worn rusted orange industrial hydraulic steel pallet jack hand truck, scuffed paint, gritty warehouse prop, no ground plane',
  },
  concrete_barrier: {
    file: 'concrete_barrier.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic chipped weathered gray concrete jersey barrier block with rebar scuff marks and dirt stains, gritty industrial prop, no ground plane',
  },
  plastic_tote_crates: {
    file: 'plastic_tote_crates.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic stack of three heavy-duty dark gray industrial plastic storage tote bins with hinged lids, dusty scuffed plastic, gritty warehouse prop, no ground plane',
  },
  generator_unit: {
    file: 'generator_unit.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic weathered industrial diesel generator metal cabinet box with vents, gauges, and rust streaks, gritty warehouse equipment prop, no ground plane',
  },
  work_table_clutter: {
    file: 'work_table_clutter.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic worn stained wooden industrial workbench table with rusted metal legs, toolbox, and scattered spray cans on top, gritty warehouse prop, no ground plane',
  },
  sandbag_wall: {
    file: 'sandbag_wall.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic low tactical barricade wall made of stacked dirty tan burlap sandbags, weathered gritty combat cover prop, no ground plane',
  },
  tactical_sofa: {
    file: 'tactical_sofa.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic worn dark charcoal fabric three-seater living room sofa with wrinkled cushions and scuffed wooden feet, gritty abandoned house furniture prop, no ground plane',
  },
  office_desk_monitor: {
    file: 'office_desk_monitor.glb',
    faceLimit: 8000,
    rig: false,
    prompt: 'Photorealistic worn scratched wooden office desk with an old dusty dark-gray computer monitor, keyboard, and stack of papers on top, gritty realistic interior prop, no ground plane',
  },
};
const PILOT = ['enemy_tactical', 'shipping_container'];
// The two characters lead (same price, rigged), then props four at a time.
const BATCH = [
  'operator_swat',
  'hostage_civilian',
  'wooden_pallet',
  'cardboard_box_stack',
  'metal_warehouse_shelf',
  'oil_drum_barrel',
  'wooden_ammo_crate',
  'forklift',
  'pallet_jack',
  'concrete_barrier',
  'plastic_tote_crates',
  'generator_unit',
  'work_table_clutter',
  'sandbag_wall',
  'tactical_sofa',
  'office_desk_monitor',
];

const KEY = process.env.TRIPO_API_KEY;
if (!KEY) {
  console.error('TRIPO_API_KEY is not set in the environment.');
  process.exit(1);
}
const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const names = args.has('--pilot') ? PILOT : args.has('--batch') ? BATCH : [];
if (names.length === 0) {
  console.error('Nothing to do. Pass --pilot (the two pilot assets) or --batch.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, endpoint, body) {
  const res = await fetch(API + endpoint, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${endpoint}: HTTP ${res.status} (non-JSON response)`);
  }
  if (!res.ok || (json.code !== undefined && json.code !== 0)) {
    throw new Error(`${method} ${endpoint}: HTTP ${res.status} code=${json.code ?? '?'} ${json.message ?? ''}`.trim());
  }
  return json.data ?? json;
}

async function balance() {
  const d = await api('GET', '/user/balance');
  const b = d.balance ?? d.credit ?? d.credits;
  if (typeof b !== 'number') throw new Error(`unexpected /user/balance response: ${JSON.stringify(d)}`);
  return b;
}

async function createTask(body) {
  const d = await api('POST', '/task', body);
  const id = d.task_id ?? d.taskId;
  if (!id) throw new Error(`POST /task returned no task_id: ${JSON.stringify(d)}`);
  return id;
}

async function waitFor(taskId, label) {
  const t0 = Date.now();
  let lastLog = 0;
  for (;;) {
    await sleep(POLL_MS);
    const d = await api('GET', `/task/${taskId}`);
    const status = d.status;
    if (status === 'success') return d;
    if (['failed', 'cancelled', 'banned', 'error'].includes(status)) {
      throw new Error(`${label}: task ${taskId} ended with status "${status}"`);
    }
    const elapsed = Date.now() - t0;
    if (elapsed > TIMEOUT_MS) throw new Error(`${label}: task ${taskId} timed out after 30 min (last status "${status}")`);
    if (elapsed - lastLog >= 30000) {
      lastLog = elapsed;
      const pct = typeof d.progress === 'number' ? (d.progress <= 1 ? d.progress * 100 : d.progress) : null; // the API reports 0-100
      console.log(`  ${label}: ${status}${pct !== null ? ` ${Math.round(pct)}%` : ''} (${Math.round(elapsed / 1000)} s)`);
    }
  }
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

function loadSpend() {
  try {
    return JSON.parse(fs.readFileSync(SPEND_FILE, 'utf8'));
  } catch {
    return { api: API, note: 'credits_spent per asset = balance delta of its wave, split evenly; total_spent = starting - ending balance', starting_balance: null, ending_balance: null, total_spent: 0, assets: [], history: [] };
  }
}

function saveSpend(spend) {
  fs.mkdirSync(path.dirname(SPEND_FILE), { recursive: true });
  fs.writeFileSync(SPEND_FILE, JSON.stringify(spend, null, 2) + '\n');
}

/** One asset, start to finish. Returns null when the GLB already exists (idempotent skip). */
async function generate(name) {
  const a = ASSETS[name];
  const dest = path.join(OUT_DIR, a.file);
  if (fs.existsSync(dest) && !FORCE) {
    console.log(`- ${name}: ${path.relative(ROOT, dest)} already exists, skipping (use --force to regenerate)`);
    return null;
  }
  const started = new Date().toISOString();
  const body = (model_version) => ({ type: 'text_to_model', prompt: a.prompt, model_version, texture: true, pbr: true, texture_quality: 'detailed', face_limit: a.faceLimit });
  let version = MODEL_PRIMARY;
  let taskId;
  try {
    taskId = await createTask(body(version));
  } catch (err) {
    if (!/version|unsupported|invalid/i.test(err.message)) throw err;
    version = MODEL_FALLBACK;
    console.log(`  ${name}: model_version "${MODEL_PRIMARY}" was rejected, falling back once to "${MODEL_FALLBACK}"`);
    taskId = await createTask(body(version));
  }
  console.log(`- ${name}: task ${taskId} (${version})`);
  const done = await waitFor(taskId, name);
  const url = done.output?.pbr_model ?? done.output?.model;
  if (!url) throw new Error(`${name}: task succeeded without a model URL`);
  const size = await download(url, dest);
  const rec = {
    name,
    file: path.relative(ROOT, dest),
    task_id: taskId,
    model_version: version,
    face_limit: a.faceLimit,
    prompt: a.prompt,
    file_size: size,
    started_at: started,
    finished_at: new Date().toISOString(),
    rig: null,
  };
  console.log(`  ${name}: saved ${rec.file} (${(size / 1024).toFixed(0)} kB)`);

  if (a.rig) {
    // optional rigging: a failed or impossible rig leaves the textured PBR model in place
    const rig = { prerigcheck_task_id: null, riggable: false, rig_task_id: null, rig_type: 'biped', static_file: null, file_size: null, error: null };
    try {
      const preId = await createTask({ type: 'animate_prerigcheck', original_model_task_id: taskId });
      const pre = await waitFor(preId, `${name} prerigcheck`);
      rig.prerigcheck_task_id = preId;
      rig.riggable = pre.output?.riggable === true;
      if (!rig.riggable) console.log(`  ${name}: not riggable, keeping the textured PBR model`);
      else {
        const rigId = await createTask({ type: 'animate_rig', original_model_task_id: taskId, out_format: 'glb', rig_type: 'biped' });
        const rigged = await waitFor(rigId, `${name} rig`);
        const rigUrl = rigged.output?.model ?? rigged.output?.pbr_model;
        if (!rigUrl) throw new Error('rig task succeeded without a model URL');
        const staticPath = path.join(STATIC_DIR, path.basename(dest).replace(/\.glb$/, '_static.glb'));
        fs.mkdirSync(STATIC_DIR, { recursive: true });
        fs.renameSync(dest, staticPath);
        rig.static_file = path.relative(ROOT, staticPath);
        rig.file_size = await download(rigUrl, dest);
        rig.rig_task_id = rigId;
        console.log(`  ${name}: rigged biped saved (${(rig.file_size / 1024).toFixed(0)} kB); un-rigged model kept as ${rig.static_file}`);
      }
    } catch (err) {
      rig.error = err.message;
      console.log(`  ${name}: rigging skipped: ${err.message}`);
    }
    rec.rig = rig;
  }
  rec.finished_at = new Date().toISOString();
  return rec;
}

const spend = loadSpend();
let failed = 0;
// Waves hold same-priced assets only (a rigged character costs text_to_model + rig, a prop just text_to_model),
// so splitting each wave's balance delta evenly gives the exact per-asset cost.
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const valid = names.filter((n) => ASSETS[n]);
for (const n of names) {
  if (!ASSETS[n]) {
    console.error(`- ${n}: unknown asset`);
    failed++;
  }
}
const waves = [...chunk(valid.filter((n) => ASSETS[n].rig), 2), ...chunk(valid.filter((n) => !ASSETS[n].rig), CONCURRENCY)];
for (let w = 0; w < waves.length; w++) {
  const wave = waves[w];
  const before = await balance();
  console.log(`\nwave ${w + 1}: ${wave.join(', ')} (balance ${before})`);
  const results = await Promise.all(
    wave.map(async (name) => {
      try {
        return { name, rec: await generate(name) };
      } catch (err) {
        return { name, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  const after = await balance();
  const made = results.filter((r) => r.rec);
  const delta = Number((before - after).toFixed(2));
  const share = made.length ? Number((delta / made.length).toFixed(2)) : 0;
  for (const r of results) {
    if (r.error) {
      failed++;
      console.error(`- ${r.name}: FAILED: ${r.error}`);
      spend.history.push({ name: r.name, error: r.error, at: new Date().toISOString() });
      continue;
    }
    if (!r.rec) continue;
    Object.assign(r.rec, { credits_before: before, credits_after: after, credits_spent: share, cost_method: 'wave balance delta split evenly' });
    spend.assets = spend.assets.filter((x) => x.name !== r.name).concat(r.rec);
    spend.history.push(r.rec);
  }
  spend.starting_balance ??= before;
  spend.ending_balance = after;
  if (spend.starting_balance !== null) spend.total_spent = Number((spend.starting_balance - after).toFixed(2));
  saveSpend(spend);
  console.log(`wave done: balance ${after}, spent ${delta}${made.length ? ` (${share} each of ${made.length})` : ''}`);
}

console.log(`\nTripo spend (${path.relative(ROOT, SPEND_FILE)}):`);
console.log(`  starting balance: ${spend.starting_balance}`);
for (const x of spend.assets) console.log(`  ${x.name}: ${x.credits_spent} credits (task ${x.task_id}, ${x.model_version}${x.rig ? `, rig ${x.rig.riggable ? 'yes' : 'no'}` : ''})`);
console.log(`  ending balance:   ${spend.ending_balance}`);
console.log(`  total spent:      ${spend.total_spent}`);
process.exit(failed ? 1 : 0);
