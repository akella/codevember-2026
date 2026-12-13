import bpy, sys, mathutils
argv = sys.argv[sys.argv.index("--")+1:]
pre, frames, out = argv[0], argv[1].split(','), argv[2]
views = [('front',(0.3,-1,0.15)),('side',(1,0.2,0.1))]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.light='STUDIO'; sc.display.shading.color_type='OBJECT'
sc.render.resolution_x = 400; sc.render.resolution_y = 600
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type='ORTHO'; cam.data.ortho_scale = 2.1
for f in frames:
    for o in list(bpy.data.objects):
        if o.type == 'MESH': bpy.data.objects.remove(o)
    for name, col in [('cloth',(0.85,0.85,0.9,1)),('body',(0.9,0.4,0.3,1))]:
        bpy.ops.wm.ply_import(filepath=f"{pre}_{f}_{name}.ply")
        o = bpy.context.selected_objects[0]; o.color = col
    for vn, d in views:
        d = mathutils.Vector(d).normalized(); t = mathutils.Vector((0,0,1.0))
        cam.location = t + d*5; cam.rotation_euler = (-d).to_track_quat('-Z','Y').to_euler()
        sc.render.filepath = f"{out}_{f}_{vn}.png"; bpy.ops.render.render(write_still=True)
