# Nest: papers

Found by web search on 2026-11-29. Items marked (?) had details I could not confirm.

## Bird nests: how they hold together
- **Weiner, Bhosale, Gazzola, King (2020)**, "Mechanics of randomly packed filaments: the bird nest as meta-material", *J. Appl. Phys.* 127, 050902. A random pile of elastic sticks holds together with no glue, and the pile as a whole deforms plastically. https://arxiv.org/abs/1911.00163
- **Bhosale et al. (2022)**, "Micromechanical origin of plasticity and hysteresis in nest-like packings", *PRL* 128, 198003. X-ray scans plus Cosserat-rod (Elastica) simulations with friction: the pile stiffens as contacts slip and form again. https://arxiv.org/abs/2112.00784
- **Jung, Plumb-Reyes, Lin, Mahadevan (2025)**, "Entanglement transition in random rod packings", *PNAS*. Above a certain stick length-to-thickness ratio, the tangled patches join up and the pile suddenly becomes stable. Shaking increases the tangling. https://arxiv.org/abs/2310.04903
- (?) "Self-supporting structure of bird nests" (arXiv 2401.05371, 2024). Units of 3 to 5 rods. https://arxiv.org/abs/2401.05371
- **Jessel et al. (2019)**, "A modeling algorithm for exploring the architecture and construction of bird nests", *Sci. Rep.* 9:14772. CT scans of real nests split into individual branches, with lengths and orientations. https://pmc.ncbi.nlm.nih.gov/articles/PMC6791838
- **Hansell (2000)**, *Bird Nests and Construction Behaviour*, Cambridge UP. The standard book on nest types and materials.
- **Muth and Healy (2014)**, "Zebra finches select nest material appropriate for a building task", *Animal Behaviour* 90. Birds learn which material works. https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4043081/
- **Collias and Collias (1962)**, building sequence of the village weaver, *The Auk* 79: ring, then chamber, then entrance.

## Graphics and fabrication
- **Bergou et al. (2008)**, "Discrete Elastic Rods", SIGGRAPH. The rod model behind bending, twisting twigs.
- **Wu et al. (2020)**, "Weavecraft", SIGGRAPH Asia. Yarn-level 3D weaves. https://www.cs.cornell.edu/projects/weavecraft
- **Vekhter et al. (2019)**, "Weaving Geodesic Foliations", *ACM TOG*. A ribbon weave laid out on any surface.
- (?) **Ren et al.**, "3D weaving with curved ribbons", SIGGRAPH. Smooth woven domes.
- **Ayres et al. (2018)**, "Beyond the basket case", kagome weaving (AAG).
- **Fiberbots (MIT, 2018)**: robots that wind fibre into tubes they then climb.

## Social insect nests
- **Ocko, Heyde, Mahadevan (2019)**, "Morphogenesis of termite mounds", *PNAS* 116:3379. Heat and pheromone fields drive the building and grow floors, pillars and helical ramps.
- **King, Ocko, Mahadevan (2015)**, "Termite mounds harness diurnal temperature oscillations for ventilation", *PNAS*. A mound that breathes once a day.
- **Facchini et al. (2020)**, "A growth model driven by curvature reproduces geometric features of arboreal termite nests", *J. R. Soc. Interface*. https://arxiv.org/abs/2002.03975
- **Werfel, Petersen, Nagpal (2014)**, TERMES robots, *Science* 343:754. Builders that coordinate only through what is already built (stigmergy).
- **Theraulaz and Bonabeau (1995)**: lattice swarms building wasp nests as a 3D cellular automaton.
- **Karsai and Pénzes** (1993?), "Comb building in social wasps", *J. Theor. Biol.*
- **Grassé (1959)**, *Insectes Sociaux* 6: the paper that named stigmergy.
- **Karihaloo, Zhang, Wang (2013)**, "Honeybee combs: how the circular cells transform into rounded hexagons", *J. R. Soc. Interface*.
- **Gautrais et al. (2014)**, how colony size changes tunnel branching in ant nests, *PLoS ONE*.
- (?) **Feinerman lab (2025)**, weaver-ant leaf nests that come out round because of the theorema egregium, *Current Biology*.

## Other nests
- **Kawase, Okata, Ito (2013)**, "Role of huge geometric circular structures in the reproduction of a marine pufferfish", *Sci. Rep.* 3:2106. A 10 cm fish builds a 2 m radial sand mandala. https://www.nature.com/articles/srep02106
- **Verhille et al. (2017)**, "Structure and mechanics of aegagropilae fiber network", *PNAS*. Sea-rolled balls of seagrass fibre held together by friction alone.

## Demo ideas
1. Elastic sticks dropped into a bowl that lock into a nest once they pass the entanglement threshold (Jung 2025, Weiner 2020). The GPU rods from day 4 already do most of this.
2. The pufferfish sand mandala, under caustics (day 10's sand and caustics).
3. A termite mound grown from fields and builders, breathing through a day and night.
4. Turning the nest inside out with a Möbius map: the cup becomes the sky around the camera. Rotate S³ in a plane that includes the 4th axis, then project back stereographically. Angle 0 is the identity and angle π swaps the origin with infinity. It is conformal, so twigs keep their shape locally. Render by mapping the strand points (radius × r²/|x−c|²), by tracing circular arcs through the untouched nest, or with an SDF inversion warp.
