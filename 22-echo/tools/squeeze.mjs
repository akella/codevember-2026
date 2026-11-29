// node tools/squeeze.mjs akella3_full.glb akella3.glb [webp quality]: the character cut to what the tracer reads and
// packed, 3.2 MB to 0.7 MB. The tracer samples only the base colour, at 1024 (see textureLayers in src/person/model.ts),
// so the normal and metal/roughness maps go and the colour is made 1024; the TestPoses animation goes; the mesh is
// quantized (positions 16 bit, weights 16) and meshopt-packed (GLTFLoader decodes it with three's MeshoptDecoder).
// Its tools are not dependencies of the page:
//   npm i --no-save @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions meshoptimizer sharp
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune, dedup, textureCompress, meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";
const [src, out, q = "88"] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(src);
for (const m of doc.getRoot().listMaterials()) { m.setNormalTexture(null); m.setMetallicRoughnessTexture(null); m.setOcclusionTexture(null); }
for (const a of doc.getRoot().listAnimations()) a.dispose();
await doc.transform(
  prune(), dedup(),
  textureCompress({ encoder: sharp, targetFormat: "webp", resize: [1024, 1024], quality: +q }),
  meshopt({ encoder: MeshoptEncoder, level: "high", quantizePosition: 16, quantizeNormal: 12, quantizeTexcoord: 14, quantizeWeight: 16 }),
);
await io.write(out, doc);
