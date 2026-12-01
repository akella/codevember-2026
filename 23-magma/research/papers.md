# Magma reference board: papers and techniques

Goal: two lava flows joining between black rocks, close up, photographic. That means dark cooled crust plates, bright orange cracks, glossy red wet folds, ropey pahoehoe and hot rims.

Already in the stack: Kedadry & Cordonnier 2024 depth-averaged flow, Stony Brook 2017 CAVW temperature viscosity, Stora/Neyret 1999 lava, PBF (Macklin & Müller 2013), Wyman 2013 blackbody fits.

Every image URL below was fetched on 2026-11-28 and returned HTTP 200 with an `image/*` content type. HAL `thumb.ccsd.cnrs.fr` images are HAL's own renders of each paper's lead figure. I checked several of them by eye.

---

## 0. Already in your stack (for the board)

**Fast simulation of viscous lava flow using Green's functions as a smoothing kernel.** Y. Kedadry, G. Cordonnier. 2024, SCA poster.
- URL: https://hal.science/hal-04714171v1
- Shows: landscape-scale depth-averaged particle lava, with a yellow-to-red temperature map on terrain.
- Image: https://thumb.ccsd.cnrs.fr/9518114/large

**Animating Lava Flows.** D. Stora, P.-O. Agliati, M.-P. Cani, F. Neyret, J.-D. Gascuel. 1999, Graphics Interface.
- URL: https://inria.hal.science/inria-00510066v1 (Neyret's evasion.inrialpes.fr page timed out on 2026-11-28)
- Shows: an SPH lava tongue with a textured crust running down a slope.
- Image: https://thumb.ccsd.cnrs.fr/4999910/large

---

## 1. Lava, viscous flow, buckling and coiling

### 1.1 Accurate Viscous Free Surfaces for Buckling, Coiling, and Rotating Liquids
- **Authors / year / venue:** Christopher Batty, Robert Bridson. 2008, SCA.
- **URL:** https://www.cs.ubc.ca/labs/imager/tr/2008/Batty_ViscousFluids/
- **Shows:** a fully implicit, variational viscosity solve with correct traction-free surfaces. Honey streams coil and fold on their own, and viscosity can vary in space.
- **Helps us:** this gives real folding and rope coiling at the join, where one flow piles onto the other. Variable viscosity maps straight onto our temperature-to-viscosity law.
- **Images:**
  - https://cs.uwaterloo.ca/~c2batty/papers/BattyBridson08.JPG (small thumbnail)
  - https://cs.uwaterloo.ca/~c2batty/videos/honeycoil2.png (honey coiling)
- **Follow-up, Variational Stokes: A Unified Pressure-Viscosity Solver for Accurate Viscous Liquids.** E. Larionov, C. Batty, R. Bridson. 2017, SIGGRAPH (ACM TOG 36(4)). DOI https://doi.org/10.1145/3072959.3073628, files at https://cs.uwaterloo.ca/~c2batty/papers/Larionov2017/
  - Solves pressure and viscosity in one system, which recovers rope coiling more accurately and stops the viscous liquid losing volume.
  - Image: https://cs.uwaterloo.ca/~c2batty/papers/Larionov2017.png

### 1.2 Discrete Viscous Threads
- **Authors / year / venue:** Miklós Bergou, Basile Audoly, Etienne Vouga, Max Wardetzky, Eitan Grinspun. 2010, SIGGRAPH (ACM TOG 29(4)).
- **URL:** https://www.cs.columbia.edu/cg/threads/
- **Shows:** viscous rods falling on a moving belt. They lay down the "fluid sewing machine" patterns (meanders, coils, figure-eights).
- **Helps us:** a cheap way to get ropey pahoehoe surface ridges. Lay viscous threads along the crust surface with a belt speed taken from the flow velocity. The patterns map to belt speed, so the ropes can be art-directed. It also fits our GPU DER rod code.
- **Image:** https://www.cs.columbia.edu/cg/threads/images/patterns.png

### 1.3 Discrete Viscous Sheets
- **Authors / year / venue:** Christopher Batty, Andres Uribe, Basile Audoly, Eitan Grinspun. 2012, SIGGRAPH (ACM TOG 31(4)).
- **URL:** https://www.cs.columbia.edu/cg/DVS/
- **Shows:** thin viscous sheets as triangle meshes. They fold, buckle and wrinkle (folding batter, enrobing chocolate over objects).
- **Helps us:** pahoehoe skin is a thin viscous sheet over a fluid core. Its folding and buckling modes are the ropey wrinkles we want, and the enrobing case looks like lava draping over the black rocks.
- **Images:**
  - https://www.cs.columbia.edu/cg/DVS/folding.png
  - https://www.cs.columbia.edu/cg/DVS/enrobing.png

### 1.4 Augmented MPM for Phase-Change and Varied Materials
- **Authors / year / venue:** Alexey Stomakhin, Craig Schroeder, Chenfanfu Jiang, Lawrence Chai, Joseph Teran, Andrew Selle. 2014, SIGGRAPH (ACM TOG 33(4)).
- **URL:** https://www.disneyanimation.com/publications/augmented-mpm-for-phase-change-and-varied-materials/
- **Shows:** MPM coupled to a heat equation. Material switches between solid and fluid as it heats and cools (melting, refreezing, layered lava-like build-up).
- **Helps us:** this is the reference for crust that is a solid riding on liquid. Plates that are elastic when cold and fluid when hot, and tear at the hot seams, are exactly the cracked-crust look.
- **Image:** https://cdn.disneyanimation.com/uploads/publications/augmented-mpm-for-phase-change-and-varied-materials/augmented-mpm-for-phase-change-and-varied-materials.jpg

### 1.5 A Physically Consistent Implicit Viscosity Solver for SPH Fluids
- **Authors / year / venue:** Marcel Weiler, Dan Koschier, Magnus Brand, Jan Bender. 2018, Eurographics (CGF 37(2)).
- **URL:** https://www.animation.rwth-aachen.de/publication/0558
- **Shows:** implicit SPH viscosity with no spurious free-surface forces, plus spatially varying viscosity and an SPH heat equation for melting objects. Results include coiling and buckling SPH honey.
- **Helps us:** the closest drop-in upgrade for our PBF particles. It gives stiff, coiling high-viscosity lava with per-particle temperature diffusion, so crust and core differ.
- **Image:** https://animation.rwth-aachen.de/media/paper_images/implicit_visco.jpg

---

## 2. Texture advection and crack patterns on moving surfaces

### 2.1 Flow Noise
- **Authors / year / venue:** Ken Perlin, Fabrice Neyret. 2001, SIGGRAPH Technical Sketches.
- **URL:** https://mrl.cs.nyu.edu/~perlin/flownoise-talk/ (paper on HAL: https://inria.hal.science/inria-00537499v1)
- **Shows:** noise whose gradient vectors rotate per octave, which makes swirling, "flowing" turbulence. Pseudo-advection moves the small scales along with the large ones. The talk includes a molten lava fall.
- **Helps us:** it animates crust grain and glow-in-cracks detail without visible texture sliding. Rotating gradients look like local churning, so the texture boils in place instead of stretching.
- **Images:**
  - https://mrl.cs.nyu.edu/~perlin/flownoise-talk/lava5.0000.jpg (lava fall)
  - https://mrl.cs.nyu.edu/~perlin/flownoise-talk/spin1_large.jpg (rotating-gradient noise)
  - https://thumb.ccsd.cnrs.fr/8773175/large (HAL lead figure)

### 2.2 Advected Textures
- **Authors / year / venue:** Fabrice Neyret. 2003, SCA.
- **URL:** https://inria.hal.science/inria-00537472v1 (DOI https://doi.org/10.2312/SCA03/147-153)
- **Shows:** several texture layers, each advected and regenerated on its own schedule. They are blended by how distorted each layer is, which keeps the texture statistics stable while it follows the flow.
- **Helps us:** the standard fix for advected crust textures, which otherwise smear or pop. Run two or three phase-offset layers, weighted by accumulated strain, so crack networks keep a stable look as they ride the flow.
- **Image:** https://thumb.ccsd.cnrs.fr/5066188/large

### 2.3 Lagrangian Texture Advection: Preserving both Spectrum and Velocity Field
- **Authors / year / venue:** Qizhi Yu, Fabrice Neyret, Eric Bruneton, Nicolas Holzschuch. 2011, IEEE TVCG 17(11).
- **URL:** https://inria.hal.science/inria-00536064v2 (DOI https://doi.org/10.1109/TVCG.2010.263)
- **Shows:** texture carried by Lagrangian particles that splat local texture patches. The figure shows the input texture, the flow, and the animated result whose Fourier spectrum still matches the input.
- **Helps us:** a particle-carried texture fits our particle sims. Each PBF or depth-averaged particle carries a crust-plate patch with its own age and temperature, so plates keep their shape while they move. Our sims are already particles, so this is the best fit of the three.
- **Image:** https://thumb.ccsd.cnrs.fr/5084320/large

### 2.4 A Texture Synthesis Method for Liquid Animations
- **Authors / year / venue:** Adam Bargteil, Funshing Sin, Jonathan Michaels, Tolga Goktekin, James F. O'Brien. 2006, SCA.
- **URL:** http://graphics.berkeley.edu/papers/Bargteil-ATS-2006-09/ (redirects to https://objf.ai/papers/Bargteil-ATS-2006-09/)
- **Shows:** a new texture synthesised every frame on a simulated liquid surface. Each frame is guided by the previous frame advected forward, so the texture follows the flow without stretching.
- **Helps us:** the offline gold standard to compare our realtime advection against. Its multi-texture example (different textures by surface property) is like crust vs. molten zones by temperature.
- **Images:**
  - https://objf.ai/papers/Bargteil-ATS-2006-09/multi_texture_shad.jpg
  - https://objf.ai/papers/Bargteil-ATS-2006-09/w_effect_shad.jpg

### 2.5 Generating Surface Crack Patterns
- **Authors / year / venue:** Hayley Iben, James F. O'Brien. 2006, SCA (Best Paper).
- **URL:** http://graphics.berkeley.edu/papers/Iben-GSC-2006-09/ (redirects to https://objf.ai/papers/Iben-GSC-2006-09/)
- **Shows:** crack networks grown from a surface stress field and relaxed as they open. The results are mud cracks, glaze crazing and curling mud plates, and the crack junctions look right (T- and Y-shaped).
- **Helps us:** cooling lava crust cracks the same way under stress. Stress from flow divergence (stretching) plus cooling shrinkage gives crack seeds and directions. The cracks then open into glowing seams with hot rims, and real T-junctions beat plain Voronoi cells.
- **Images:**
  - https://objf.ai/papers/Iben-GSC-2006-09/mud1.jpg (mud crack network)
  - https://objf.ai/papers/Iben-GSC-2006-09/mudCurl.jpg (curling plates)

---

## 3. Gaussian splatting for fluids and dynamic or emissive content

### 3.1 3D Gaussian Splatting for Real-Time Radiance Field Rendering
- **Authors / year / venue:** Bernhard Kerbl, Georgios Kopanas, Thomas Leimkühler, George Drettakis. 2023, SIGGRAPH (ACM TOG 42(4)).
- **URL:** https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/ (arXiv https://arxiv.org/abs/2308.04079)
- **Shows:** scenes as millions of anisotropic 3D Gaussians, depth-sorted and alpha-blended by a tile rasteriser in real time.
- **Helps us:** splat rasterisation is a WebGPU-friendly way to draw emissive lava particles and spatter as soft anisotropic blobs. It could also render a captured splat of real basalt rocks for the photoreal black boulders.
- **Image:** https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/content/images/comparisons/ours_bicycle.png

### 3.2 PhysGaussian: Physics-Integrated 3D Gaussians for Generative Dynamics
- **Authors / year / venue:** Tianyi Xie, Zeshun Zong, Yuxing Qiu, Xuan Li, Yutao Feng, Yin Yang, Chenfanfu Jiang. 2024, CVPR.
- **URL:** https://xpandora.github.io/PhysGaussian/ (arXiv https://arxiv.org/abs/2311.12198)
- **Shows:** the Gaussians themselves are MPM particles. Each kernel deforms by the particle's deformation gradient, so what you simulate is what you render (elastic, plastic, fracture, sand, paste).
- **Helps us:** the trick is to stretch each splat by its F matrix. Applied to crust particles, this makes plates shear, stretch and tear with no extra mesh. Elongated hot splats along tears would make glowing cracks.
- **Images:**
  - https://xpandora.github.io/PhysGaussian/static/images/teaser-1.jpg
  - https://xpandora.github.io/PhysGaussian/static/images/pipeline-1.jpg

### 3.3 Gaussian Splashing: Unified Particles for Versatile Motion Synthesis and Rendering
- **Authors / year / venue:** Yutao Feng, Xiang Feng, Yintong Shang, Ying Jiang, Chang Yu, Zeshun Zong, Tianjia Shao, Hongzhi Wu, Kun Zhou, Chenfanfu Jiang, Yin Yang. 2024, arXiv.
- **URL:** https://gaussiansplashing.github.io/ (arXiv https://arxiv.org/abs/2401.15318)
- **Shows:** PBD fluids and solids drawn as Gaussians. Normals come from the anisotropic kernels, and the fluid surface gets specular highlights and reflections.
- **Helps us:** the closest thing to splatted, shaded liquid. Its normal and specular handling is how to get the glossy wet red folds from a particle fluid without a mesh, and PBD is close to our PBF.
- **Images:**
  - https://gaussiansplashing.github.io/static/image/teaser.jpg
  - https://gaussiansplashing.github.io/static/image/physgs.png
- **Related, Gaussian Fluids: A Grid-Free Fluid Solver based on Gaussian Spatial Representation.** Jingrui Xing, Bin Wang, Mengyu Chu, Baoquan Chen. 2025, SIGGRAPH. https://xjr01.github.io/GaussianFluids (arXiv https://arxiv.org/abs/2405.18133)
  - The velocity field itself is a sum of Gaussians. It is more about the solver than about looks.
  - Image: https://arxiv.org/html/2405.18133v2/images/ring_collide/ring_collide.0178.png

### 3.4 3D Gaussian Ray Tracing: Fast Tracing of Particle Scenes
- **Authors / year / venue:** Nicolas Moenne-Loccoz, Ashkan Mirzaei, Or Perel, Riccardo de Lutio, Janick Martinez Esturo, Gavriel State, Sanja Fidler, Nicholas Sharp, Zan Gojcic. 2024, SIGGRAPH Asia (ACM TOG).
- **URL:** https://gaussiantracer.github.io/ (arXiv https://arxiv.org/abs/2407.07090)
- **Shows:** Gaussians ray traced through a BVH of bounding meshes instead of rasterised. Secondary rays become possible, including reflection, refraction, shadows and distorted cameras.
- **Helps us:** if lava is splats, ray tracing them allows refraction through heat haze and reflections of the glow on wet folds. That is not possible with sorted rasterisation. We have a BVH tracer already (bolt and capsule work).
- **Image:** https://gaussiantracer.github.io/res/method_figure.jpg

### 3.5 Reconstructing Surfaces of Particle-Based Fluids Using Anisotropic Kernels
- **Authors / year / venue:** Jihun Yu, Greg Turk. 2013, ACM TOG 32(1) (SCA 2010 version earlier).
- **URL:** https://doi.org/10.1145/2421636.2421641 (author PDF https://faculty.cc.gatech.edu/~turk/my_papers/particle_surfaces_tog.pdf)
- **Shows:** the covariance (PCA) of each particle's neighbours stretches its kernel along the surface. This gives flat sheets, sharp edges and thin features instead of blobby balls.
- **Helps us:** this is what makes particle lava read as a smooth surface instead of a pile of beads. It feeds either the splat shapes (3.2, 3.3) or a screen-space or marching-cubes surface.
- **Image:** no verified image (no project page found; PDF only)

---

## 4. Raymarching, volumetric emission, screen-space fluids, heat haze

### 4.1 A Narrow-Range Filter for Screen-Space Fluid Rendering
- **Authors / year / venue:** Nghia Truong, Cem Yuksel. 2018, I3D (PACMCGIT 1(1)).
- **URL:** https://ttnghia.github.io/posts/narrow-range-filter (DOI https://doi.org/10.1145/3203201, code https://github.com/ttnghia/RealTimeFluidRendering)
- **Shows:** a screen-space particle-depth filter that only smooths depths within a narrow range. Silhouettes and overlapping layers stay sharp, without the halo and bleed of bilateral filters.
- **Helps us:** our PBF liquid already uses screen-space surfacing. This filter is the upgrade to keep the edges of a fold crisp where it overlaps the other flow, which matters at the join.
- **Images:**
  - https://ttnghia.github.io/images/narrow-range-filter/teaser.png
  - https://ttnghia.github.io/images/narrow-range-filter/emitter.jpg
- **Predecessor, Screen Space Fluid Rendering with Curvature Flow.** Wladimir J. van der Laan, Simon Green, Miguel Sainz. 2009, I3D. https://doi.org/10.1145/1507149.1507164
  - The original depth-splat, smoothing and thickness-shading pipeline.
  - No verified image (no project page; slides and PDF only).

### 4.2 Real-Time 3D Simulation of Heat-Induced Air Turbulence
- **Authors / year / venue:** Wanqi Yuan, Ethan Chung, Man Luo, Suren Jayasuriya, Huaijin Chen, Jinwei Ye, Nianyi Li. 2026, arXiv.
- **URL:** https://arxiv.org/abs/2603.02048
- **Shows:** compressible SPH with temperature and buoyancy, turned into a refractive-index field and rendered with curved-ray tracing. Adaptive steps keep it at about 40 fps, and it matches real heat-shimmer video better than 2D screen warps.
- **Helps us:** heat haze over the lava that is 3D and depth-correct. Bending view rays through a buoyant temperature field above the hot seams is the single most "photographic" cue for very hot things.
- **Images:**
  - https://arxiv.org/html/2603.02048v1/teaser_new.png
  - https://arxiv.org/html/2603.02048v1/rendering_results_updated.png
- **Related, Physically Based Modeling and Animation of Fire.** Duc Quang Nguyen, Ronald Fedkiw, Henrik Wann Jensen. 2002, SIGGRAPH. https://graphics.stanford.edu/papers/fire-sg02/
  - Blackbody emission in a participating medium with chromatic adaptation, which is the classic reference for emissive volumes. Pegoraro & Parker 2006 (https://doi.org/10.2312/NPH/NPH06/051-059) add refraction through hot gas.
  - Image: https://graphics.stanford.edu/papers/fire-sg02/campfire280.jpg

### 4.3 Domain Warping (article)
- **Authors / year / venue:** Inigo Quilez. 2002, updated since, iquilezles.org article.
- **URL:** https://iquilezles.org/articles/warp/
- **Shows:** fBm fed through fBm, `f(p + fbm(p + fbm(p)))`. It gives marbled, folded, flowing patterns, and the intermediate warp values can drive colour.
- **Helps us:** cheap procedural "folded viscous" detail for glossy molten zones and the cooling skin. The warp vectors can be aligned with the simulated velocity. The intermediate `q` and `r` fields make good masks for temperature and colour.
- **Images:**
  - https://iquilezles.org/articles/warp/gfx00.jpg
  - https://iquilezles.org/articles/warp/gfx04.jpg

---

## 5. Other advanced help (surface tension drapes, learned stylisation)

### 5.1 Surface-Only Liquids
- **Authors / year / venue:** Fang Da, David Hahn, Christopher Batty, Chris Wojtan, Eitan Grinspun. 2016, SIGGRAPH (ACM TOG 35(4)).
- **URL:** https://www.cs.columbia.edu/cg/surfaceliquids/
- **Shows:** liquid simulated with only its surface mesh (boundary element method). Surface tension drives it, giving crowns, drips, jets, and droplets that pinch off.
- **Helps us:** surface tension is what rounds the leading edge of a toe and gives the bulbous drape over rock edges. The surface-only view also suggests putting detail where the crust lives, which is on the surface.
- **Images:**
  - https://www.cs.columbia.edu/cg/surfaceliquids/title.jpg
  - https://www.cs.columbia.edu/cg/surfaceliquids/poster.jpg (4.5 MB)

### 5.2 Lagrangian Neural Style Transfer for Fluids
- **Authors / year / venue:** Byungsoo Kim, Vinicius C. Azevedo, Markus Gross, Barbara Solenthaler. 2020, SIGGRAPH (ACM TOG 39(4)).
- **URL:** https://arxiv.org/abs/2005.00803
- **Shows:** style (structure and colour) from a 2D image is transferred onto particle fluids. Style attributes live on the particles, so they stay coherent over time, for smoke and liquids alike.
- **Helps us:** an offline route to photographic crust. Stylise our particle sim with a real lava photo, then bake per-particle colour or detail, or distil it into a small network as in the cocoon-fibre trick.
- **Images:**
  - https://ar5iv.labs.arxiv.org/html/2005.00803/assets/x1.jpg
  - https://ar5iv.labs.arxiv.org/html/2005.00803/assets/fig/results/color/cokeffe.jpg

---

## What to try next (ranked for realism)

1. **Particle-carried crust patches with strain-weighted regeneration** (2.3 Lagrangian Texture Advection + 2.2 Advected Textures). Each particle carries an aged and cooled crust patch, and patches are refreshed where strain is high. This gives stable dark plates that ride the flow. It is the biggest single step from "orange goo" to lava.
2. **Stress-driven cracks with glowing seams** (2.5 Iben & O'Brien). Take crack seeds and directions from flow stretching plus cooling shrinkage, and open the cracks with a hot-rim emission falloff. Real T-junctions beat Voronoi.
3. **Anisotropic, deformation-stretched splats or kernels for the molten surface** (3.5 Yu & Turk + 3.2 PhysGaussian + 3.3 Gaussian Splashing, rendered with 4.1's narrow-range filter). This gives smooth glossy red folds with crisp overlaps where the flows join, and plates that visibly shear and tear.
4. **Viscous buckling for ropey pahoehoe** (1.2 Discrete Viscous Threads and 1.3 Discrete Viscous Sheets). Lay a thin viscous skin or threads over the flow. Its buckling wavelength comes from skin thickness and speed, which gives true ropes at the join. Our DER rod code is a head start.
5. **3D heat haze** (4.2 Heat-Induced Air Turbulence). Bend camera rays through a buoyant temperature field above the hottest seams. A full SPH plume is not needed: an advected noise temperature field at reduced resolution plus curved rays gives most of the effect.
