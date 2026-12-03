# The beeches of canopy.html: four Botaniq Fagus sylvatica (summer), each written as webexport.hazel writes the hazel
# (public/beech-A.bin ... and public/tex/beech_leaf_diffuse.webp, beech_bark_diffuse.webp). Unplaced: the page stands
# them about the clearing itself.
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P blender/forest.py
import os, sys
import bpy

sys.path.insert(0, os.path.dirname(__file__))
import webexport

B = os.path.expanduser("~/Library/Application Support/Blender/5.2/scripts/addons/Botaniq/blends_280/deciduous/")
OUT = os.path.join(os.path.dirname(__file__), "..", "public")
for k in "ABCD":
    name = f"Tree_Fagus-sylvatica_{k}_summer"
    with bpy.data.libraries.load(B + name + ".blend") as (src, dst):
        dst.objects = src.objects
    objs = [o for o in dst.objects if o and o.type == "MESH"]
    for o in objs:
        bpy.context.scene.collection.objects.link(o)
    webexport.hazel(objs, OUT, bpy, name=f"beech-{k}", texName=lambda kind, role: f"beech_{kind}_{role}")
    for o in objs:
        bpy.data.objects.remove(o)
