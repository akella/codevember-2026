import bpy, sys, mathutils
argv = sys.argv[sys.argv.index("--")+1:]
pre, ks, out = argv[0], argv[1].split(','), argv[2]
import os
views = eval(os.environ['VIEWS']) if 'VIEWS' in os.environ else [('front',(0.15,-1,0.1),1.0,2.2),('side',(1,0.1,0.05),1.0,2.2),('cuff',(0.6,-1,0.0),1.0,0.9)]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.light='STUDIO'; sc.display.shading.color_type='OBJECT'
sc.render.resolution_x = 420; sc.render.resolution_y = 600
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type='ORTHO'
for k in ks:
    for o in list(bpy.data.objects):
        if o.type == 'MESH': bpy.data.objects.remove(o)
    for name, col in [('cloth',(0.75,0.78,0.85,1)),('body',(0.9,0.45,0.3,1))]:
        bpy.ops.wm.ply_import(filepath=f"{pre}_{k}_{name}.ply")
        o = bpy.context.selected_objects[0]; o.color = col
    for vn, d, z, sz in views:
        d = mathutils.Vector(d).normalized(); t = mathutils.Vector((0,0,z))
        cam.data.ortho_scale = sz
        cam.location = t + d*5; cam.rotation_euler = (-d).to_track_quat('-Z','Y').to_euler()
        sc.render.filepath = f"{out}_{k}_{vn}.png"; bpy.ops.render.render(write_still=True)
