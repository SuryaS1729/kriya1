"""Convert bare OBJ meshes (no UVs/normals/materials) to gold PBR .glb files.

Usage:
  python3 -m venv /tmp/venv && /tmp/venv/bin/pip install trimesh numpy scipy networkx
  /tmp/venv/bin/python scripts/obj-to-gold-glb.py assets/models/foo.obj [more.obj ...]

Writes foo.glb next to each input: centered, largest dimension = 2 units,
smooth vertex normals, one metallic gold material. Models should face +Z
(glTF front); check before adding to the app.
"""
import os
import sys

import trimesh

GOLD = trimesh.visual.material.PBRMaterial(
    name="gold",
    baseColorFactor=[255, 195, 86, 255],
    metallicFactor=1.0,
    roughnessFactor=0.35,
)

for path in sys.argv[1:]:
    mesh = trimesh.load(path, force="mesh", process=True)
    mesh.merge_vertices()
    mesh.remove_unreferenced_vertices()
    mesh.fix_normals()
    mesh.apply_translation(-mesh.bounds.mean(axis=0))
    mesh.apply_scale(2.0 / mesh.extents.max())
    _ = mesh.vertex_normals  # compute smooth normals so they are exported
    mesh.visual = trimesh.visual.TextureVisuals(material=GOLD)
    out = os.path.splitext(path)[0] + ".glb"
    mesh.export(out, include_normals=True)
    print(f"{out}: {len(mesh.faces)} faces, {os.path.getsize(out) // 1024} KB")
