// Downloads the real-asset pack into public/assets (idempotent: existing files with the right size are kept).
//   node scripts/fetch-assets.mjs          download everything that is missing
//   node scripts/fetch-assets.mjs --list   only query the APIs and print what would be fetched
// Sources: Poly Haven (CC0) 1k PBR textures, one 1k HDRI, 1k glTF models; three.js example Soldier.glb;
// Poly Pizza (CC-BY 3.0) first-person rifle and arms. See CREDITS.md for attribution.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.join(ROOT, 'public', 'assets');
const UA = { 'User-Agent': 'breachcam-asset-fetch/1.0' };
const LIST_ONLY = process.argv.includes('--list');

const TEXTURES = ['dirty_tiles', 'grey_plaster_02', 'concrete_floor_01', 'container_side', 'black_painted_planks', 'metal_plate'];
const HDRI = 'abandoned_tiled_room';
const MODELS = ['ArmChair_01', 'Barrel_01', 'cardboard_box_01', 'ammo_box', 'Shelf_01', 'caged_hanging_light'];
const SOLDIER = {
  url: 'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb',
  dest: 'models/Soldier.glb',
};
// Poly Pizza (CC-BY 3.0): first-person weapon + arms. Attribution is in CREDITS.md.
const POLY_PIZZA = [
  { url: 'https://static.poly.pizza/80634683-67f8-40f2-ad86-0db9fcf5f0f4.glb', dest: 'models/scar_h.glb' }, // "Scar-H" by Kristian M
  { url: 'https://static.poly.pizza/39b81775-34e9-4894-ba1c-4870f71880c5.glb', dest: 'models/fps_arms.glb' }, // "Rigged Fps Arms" by J-Toastie
];

let total = 0;
const problems = [];

async function getJson(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function download(url, rel, size) {
  total += size ?? 0;
  const dest = path.join(OUT, rel);
  if (fs.existsSync(dest) && (size === undefined || fs.statSync(dest).size === size)) return;
  if (LIST_ONLY) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`  fetched ${rel} (${((size ?? 0) / 1024).toFixed(0)} kB)`);
}

const pick = (entry) => entry?.jpg ?? entry?.png;

/** Map Poly Haven's file keys onto our fixed names, tolerating the few naming variants. */
function textureFiles(json) {
  const out = {};
  const diff = json.Diffuse ?? json.diff ?? json.Color;
  if (pick(diff?.['1k'])) out.diff = pick(diff['1k']);
  if (pick(json.nor_gl?.['1k'])) out.nor = pick(json.nor_gl['1k']);
  if (pick(json.arm?.['1k'])) out.arm = pick(json.arm['1k']);
  else if (pick(json.Rough?.['1k'])) out.rough = pick(json.Rough['1k']);
  return out;
}

async function texture(slug) {
  const json = await getJson(`https://api.polyhaven.com/files/${slug}`);
  const files = textureFiles(json);
  if (!files.diff || !files.nor) throw new Error(`${slug}: no 1k Diffuse/nor_gl in API response (keys: ${Object.keys(json).join(', ')})`);
  for (const [kind, f] of Object.entries(files)) await download(f.url, `textures/${slug}/${kind}.jpg`, f.size);
}

async function hdri(slug) {
  const json = await getJson(`https://api.polyhaven.com/files/${slug}`);
  const f = json.hdri?.['1k']?.hdr;
  if (!f) throw new Error(`${slug}: no hdri.1k.hdr`);
  await download(f.url, `hdri/${slug}_1k.hdr`, f.size);
}

async function model(slug) {
  const json = await getJson(`https://api.polyhaven.com/files/${slug}`);
  const g = json.gltf?.['1k']?.gltf;
  if (!g) throw new Error(`${slug}: no gltf.1k.gltf (keys: ${Object.keys(json).join(', ')})`);
  await download(g.url, `models/${slug}/${slug}.gltf`, g.size);
  for (const [rel, f] of Object.entries(g.include ?? {})) {
    if (rel.includes('..') || path.isAbsolute(rel)) throw new Error(`${slug}: suspicious include path ${rel}`);
    await download(f.url, `models/${slug}/${rel}`, f.size);
  }
}

for (const [label, list, fn] of [
  ['textures', TEXTURES, texture],
  ['hdri', [HDRI], hdri],
  ['models', MODELS, model],
]) {
  console.log(`${label}:`);
  for (const slug of list) {
    try {
      await fn(slug);
      console.log(`  ok ${slug}`);
    } catch (err) {
      problems.push(`${slug}: ${err.message}`);
      console.log(`  FAILED ${slug}: ${err.message}`);
    }
  }
}
await download(SOLDIER.url, SOLDIER.dest).catch((err) => problems.push(`Soldier.glb: ${err.message}`));
console.log('poly.pizza (CC-BY 3.0):');
for (const m of POLY_PIZZA) {
  try {
    await download(m.url, m.dest);
    console.log(`  ok ${m.dest}`);
  } catch (err) {
    problems.push(`${m.dest}: ${err.message}`);
    console.log(`  FAILED ${m.dest}: ${err.message}`);
  }
}
console.log(`\n${LIST_ONLY ? 'would fetch' : 'fetched'} ~${(total / 1048576).toFixed(1)} MB into ${path.relative(ROOT, OUT)}`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
