#!/usr/bin/env python3
"""Shrink the Tripo GLBs in public/assets/models/tripo/ by resizing their embedded textures.

Tripo embeds 4K PNG/JPEG textures (15-18 MB per model). This re-packs each GLB with every texture capped at
MAX px on its long edge: albedo as JPEG (quality 82), normal and ORM maps as JPEG (quality 88). Geometry,
UVs, skins and materials are untouched. The original file is moved to .cache/tripo/originals/ so the step is
reversible, and each result is re-parsed to confirm it is still a valid GLB.

    python3 scripts/optimize-tripo-glbs.py            optimize everything not yet optimized
    python3 scripts/optimize-tripo-glbs.py --force    redo files that were already optimized
    python3 scripts/optimize-tripo-glbs.py --max 512  use a smaller texture cap

Requires Pillow (pip install pillow). Idempotent: optimized files are marked in asset.extras and skipped.
"""
import io
import json
import os
import struct
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "public", "assets", "models", "tripo")
ORIG_DIR = os.path.join(ROOT, ".cache", "tripo", "originals")
MAX = 1024
FORCE = "--force" in sys.argv
if "--max" in sys.argv:
    MAX = int(sys.argv[sys.argv.index("--max") + 1])
GLB_MAGIC = 0x46546C67
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != 2:
        raise ValueError(f"{path}: not a GLB v2 file")
    off = 12
    gltf, binary = None, b""
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8 : off + 8 + clen]
        if ctype == JSON_CHUNK:
            gltf = json.loads(chunk.decode("utf8"))
        elif ctype == BIN_CHUNK:
            binary = chunk
        off += 8 + clen
    if gltf is None:
        raise ValueError(f"{path}: no JSON chunk")
    return gltf, binary


def write_glb(path, gltf, binary):
    js = json.dumps(gltf, separators=(",", ":")).encode("utf8")
    js += b" " * ((4 - len(js) % 4) % 4)
    binary += b"\x00" * ((4 - len(binary) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", GLB_MAGIC, 2, total))
        f.write(struct.pack("<II", len(js), JSON_CHUNK))
        f.write(js)
        f.write(struct.pack("<II", len(binary), BIN_CHUNK))
        f.write(binary)


def verify(path):
    """Re-parse the file and check every bufferView lies inside the binary chunk."""
    gltf, binary = read_glb(path)
    for i, bv in enumerate(gltf.get("bufferViews", [])):
        end = bv.get("byteOffset", 0) + bv["byteLength"]
        if end > len(binary):
            raise ValueError(f"{path}: bufferView {i} runs past the binary chunk")
    for mesh in gltf.get("meshes", []):
        for prim in mesh["primitives"]:
            if "POSITION" not in prim["attributes"]:
                raise ValueError(f"{path}: primitive without POSITION")
    return len(gltf.get("meshes", [])), sum(len(s.get("joints", [])) for s in gltf.get("skins", []))


def image_role(gltf, image_index):
    """'color' for the base-colour texture, 'data' for normal / ORM maps."""
    textures = gltf.get("textures", [])
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        tex = pbr.get("baseColorTexture")
        if tex is not None and 0 <= tex["index"] < len(textures) and textures[tex["index"]].get("source") == image_index:
            return "color"
    return "data"


def optimize(path):
    gltf, binary = read_glb(path)
    if gltf.get("asset", {}).get("extras", {}).get("tripo_optimized") and not FORCE:
        return None
    views = gltf.get("bufferViews", [])
    images = gltf.get("images", [])
    new_bytes = {}
    for i, img in enumerate(images):
        if "bufferView" not in img:
            continue
        bv = views[img["bufferView"]]
        raw = binary[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
        im = Image.open(io.BytesIO(raw))
        im.load()
        w, h = im.size
        if max(w, h) > MAX:
            k = MAX / max(w, h)
            im = im.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
        role = image_role(gltf, i)
        out = io.BytesIO()
        if im.mode in ("RGBA", "LA") and im.getextrema()[-1][0] < 255:
            im.save(out, "PNG", optimize=True)  # real transparency: keep PNG
            img["mimeType"] = "image/png"
        else:
            im.convert("RGB").save(out, "JPEG", quality=82 if role == "color" else 88, optimize=True)
            img["mimeType"] = "image/jpeg"
        new_bytes[img["bufferView"]] = out.getvalue()
    # re-pack the binary chunk with the new image bytes (4-byte aligned)
    packed = bytearray()
    for i, bv in enumerate(views):
        if i in new_bytes:
            chunk = new_bytes[i]
        else:
            start = bv.get("byteOffset", 0)
            chunk = binary[start : start + bv["byteLength"]]
        packed += b"\x00" * ((4 - len(packed) % 4) % 4)
        bv["byteOffset"] = len(packed)
        bv["byteLength"] = len(chunk)
        packed += chunk
    gltf["buffers"][0]["byteLength"] = len(packed)
    gltf.setdefault("asset", {}).setdefault("extras", {})["tripo_optimized"] = {"max": MAX, "color_q": 82, "data_q": 88}
    os.makedirs(ORIG_DIR, exist_ok=True)
    original = os.path.join(ORIG_DIR, os.path.basename(path))
    if not os.path.exists(original):
        os.replace(path, original)  # keep the untouched download
    before = os.path.getsize(original)
    write_glb(path, gltf, bytes(packed))
    meshes, joints = verify(path)
    return before, os.path.getsize(path), len(new_bytes), meshes, joints


def main():
    if not os.path.isdir(SRC_DIR):
        print(f"nothing to do: {SRC_DIR} does not exist")
        return 0
    total_before = total_after = 0
    for name in sorted(os.listdir(SRC_DIR)):
        if not name.endswith(".glb"):
            continue
        path = os.path.join(SRC_DIR, name)
        try:
            res = optimize(path)
        except Exception as err:  # keep going: one bad file must not block the rest
            print(f"  {name}: FAILED: {err}")
            continue
        if res is None:
            print(f"  {name}: already optimized, skipped")
            total_after += os.path.getsize(path)
            continue
        before, after, images, meshes, joints = res
        total_before += before
        total_after += after
        print(f"  {name}: {before / 1048576:.1f} MB -> {after / 1048576:.2f} MB ({images} textures, {meshes} mesh(es), {joints} joints, parses OK)")
    print(f"total: {total_before / 1048576:.1f} MB -> {total_after / 1048576:.1f} MB in {os.path.relpath(SRC_DIR, ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
