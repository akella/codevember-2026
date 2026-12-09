// Global constants. Everything that repeats in the world is periodic in Z with
// period LOOP_LENGTH, and the rider covers exactly LOOP_LENGTH during one loop,
// so frame N and frame 0 of a loop are pixel-identical (seamless export).

export const LOOP_SECONDS = 20;
export const LOOP_LENGTH = 160; // metres travelled per loop == one hill period
export const SPEED = LOOP_LENGTH / LOOP_SECONDS; // 8 m/s

// layout (world units are metres). Rider travels towards -Z, +X is right.
export const PATH_X = 11; // centre line of the dirt road
export const ROAD_HALF = 1.35; // half width of the road (two ruts + grassy crown)
export const RUT_OFFSET = 0.52; // wheel tracks either side of the road's centre line
export const RIDE_OFFSET = RUT_OFFSET; // the hero rides in the right-hand wheel track
export const PYLON_X = 31; // the power line runs parallel to the road, on the right
export const PYLON_SPACING = 80; // two pylons per loop (must divide LOOP_LENGTH)

// planetary curvature applied in every world vertex shader: y -= d^2 / (2R)
export const CURVATURE_R = 14000;

// tileable noise texture repeats every NOISE_TILE metres (LOOP_LENGTH must be a multiple)
export const NOISE_TILE = 40;

// wind: scroll of the noise field per loop must be whole tiles to stay periodic
export const WIND_TILES_PER_LOOP: [number, number] = [1, 3];

// sun (direction *towards* the sun) – high, behind-left of the camera: a bright,
// front-lit anime midday; sunflower heads face it (and so the camera)
export const SUN_DIR: [number, number, number] = [-0.5, 0.72, 0.48];

const params = new URLSearchParams(location.search);
export const QUALITY = params.get("q") ?? "high"; // high | mid | low
export const DEBUG = params.has("debug");
/** the screen can show more than SDR white (an XDR / EDR display, an HDR monitor with HDR on) */
export const HDR_SCREEN = typeof matchMedia === "function" && matchMedia("(dynamic-range: high)").matches;
/**
 * Live HDR on such a screen: a half-float canvas in extended range (1 = SDR white, highlights above),
 * switched between SDR and HDR at the top of the page. ?hdr forces it, ?hdr=0 turns it off; films
 * (?size) are drawn into their own targets and keep the plain canvas.
 */
export const HDR_PREVIEW = params.get("hdr") === "0" ? false : params.has("hdr") || (HDR_SCREEN && !params.has("size"));
/** ?size=1024 (square) or ?size=1080x1920: a fixed canvas size in pixels (films); default fills the window */
const sz = (params.get("size") ?? "").split("x").map(Number);
export const SIZE: [number, number] | null = sz[0] ? [sz[0], sz[1] || sz[0]] : null;
