// ============================================================================
// LAYOUT: every screen-position number lives here and nowhere else.
// Build 0.9: everything below was measured in the redrawn master picture (frame 0 of take A, public/assets/bg.jpg) by tools/measure_plate.py; re-run it and
// re-copy these numbers if the picture changes. Units are canvas pixels on the fixed 1920x1080 stage.
// ============================================================================
import { COLS } from './logic';

const W = 1920, H = 1080;
/** The chalkboard to the inner edges of the wood: x 603..1315, y 61..927 (712 x 866). COLS (9 since 0.9e, was 11) columns across all of it. */
const CHALK = { x: 603, y: 61, w: 712, h: 866 };
const R = CHALK.w / (2 * COLS); // bubble radius: 712 / 18 = 39.56 (0.9e; was 712 / 22 = 32.36). Row 0 flush under the top beam, outer columns touch both side beams
const ROW_H = R * Math.sqrt(3);
const CX = CHALK.x + CHALK.w / 2; // 959: the cannon and the characters are centred on the chalkboard
const FOOT_Y = 1072; // characters and cannon stand at the very bottom of the screen, on the road below the frame
const CANNON_SCALE = 1; // 0.9 was tried: the danger line only rises 32 px, the 12th row needs the mouth at y 810 (scale 0.82), so full size stays
const MUZZLE = 170 * CANNON_SCALE;
const PIVOT = { x: CX, y: FOOT_Y - 146 * CANNON_SCALE }; // the cannon clip's feet land on FOOT_Y when its pivot is here (clip pivot sits 146 px above its feet at muzzle 170)
const MOUTH_Y = PIVOT.y - MUZZLE; // barrel mouth, aim straight up
/** 0.9c: the SHOTS and PAUSE signs are sprites (tools/signs.py, plate positions in public/assets/signs.json) hung on the right frame post lower down, around the middle of the board's height
 *  (0.9e: SIGN_DY 230, SHOTS plate y 288..460, PAUSE 458..592, kept clear of the mailbox at y 660..900). SIGN_DY is how far they moved from where the plate had them; every number that belongs to them (digit boxes, ROWS, PAUSE box, SOUND, pips) moves with it. */
const SIGN_DY = 230;
const DANGER_Y = MOUTH_Y - 1.2 * ROW_H; // the danger line: a bubble whose bottom edge reaches this loses

export const LAYOUT = {
  W, H,
  R, // bubble radius
  ROW_H,
  /** Playfield = the chalkboard. The playable height runs from its top down to the cannon mouth. */
  board: { x: CHALK.x, y: CHALK.y, w: CHALK.w, h: CHALK.h },
  dangerY: DANGER_Y,
  /** Cannon pivot, and pivot-to-barrel-mouth distance. The loaded bubble sits at the mouth and shots start there. */
  pivot: PIVOT,
  chalkBottom: CHALK.y + CHALK.h, // the aim guide and danger-line dots stay inside the chalkboard
  muzzle: MUZZLE,
  cannonScale: CANNON_SCALE,
  /** HUD, all measured on the picture. Digit centres are per dark box; `tilt` is the sign's slant in radians. */
  hud: {
    score: { xs: [325.5, 351.5, 377.5, 413, 439.5, 465.5], ys: [138.5, 136.5, 134.5, 132.5, 130.5, 129], tilt: -0.062, size: 32 }, // six dark boxes on the SCORE sign
    level: { x: 398, y: 283, size: 44, tilt: 0.03 }, // on the lower blank half of the LEVEL sign, under the word
    shots: { xs: [1490.7, 1546.4], ys: [168.3 + SIGN_DY, 168.4 + SIGN_DY], tilt: 0.002, size: 62 }, // two dark boxes on the SHOTS sign
    pause: { x: 1521.5, y: 310 + SIGN_DY, w: 210, h: 104 }, // hit box = the PAUSE sign
    // the big COMBO METER dial (measure_plate.py): hub, face radius 145.2, tick arc 146.3 -> 394.0 deg (clockwise from 3 o'clock, y down), coloured band mean radius 118
    gauge: { x: 346.6, y: 538.2, faceR: 145.2, arcDeg: [146.3, 394.0] as [number, number], reach: 116, multX: 347, multY: 602, multSize: 64 }, // needle reach 0.8 of the face radius; xN on the lower half
  },
  /** Sign sprites (draw position of the top-left corner on the 1920x1080 stage): the plate positions from signs.json plus SIGN_DY. */
  signs: { dy: SIGN_DY, shots: { x: 1332, y: 58 + SIGN_DY }, pause: { x: 1332, y: 228 + SIGN_DY } },
  /** Pop (left) and Fizz (right) stand on the road, feet on footY. */
  /** 0.9e: Fizz moved 60 px right (was CX + 260) so a full-size next ball fits between the cart's right wheel (x <= 1063 at every aim) and his idle body (x >= 1175). */
  characters: { footY: FOOT_Y, scale: 0.96 * CANNON_SCALE, pop: { x: CX - 260 }, fizz: { x: CX + 320 } },
  /** Next bubble: on the ground between the cart's right wheel and Fizz, exactly board-bubble size (`scale` 1). `y` is its centre at rest: the visible bottom of the ball
   *  (sprite alpha rows 2..126 of 128, so the visible radius is R) sits on y 1071.4, where the wheels (1069) and Fizz's feet (1071.5) touch the pavement. `squash` = how it
   *  sits (wider, lower, bottom kept on the ground). No bob: it rests. */
  next: { x: CX + 160, y: FOOT_Y - 0.6 - R, scale: 1, squash: { sx: 1.05, sy: 0.94 }, slide: 0.15 },
  /** 0.9f: the ROWS tag (assets/ui/rowstag.png, 250x345, cut by tools/uikit.py) hangs by its chain loop (`hook`, sprite px) on a nail in the utility pole right of the SHOTS sign.
   *  `box` = centre of its black box in sprite px; `size` = digit height on screen. Replaces the thin "ROWS n" text and the SOUND ON/OFF text and miss pips (gone from the scene). */
  rowsTag: { nail: { x: 1770, y: 70 + SIGN_DY }, scale: 0.5, tilt: 0.03, hook: { x: 119, y: 8 }, box: { x: 123.5, y: 247 }, size: 40 },
  /** Clay-text callouts. */
  /** The loaded ball sits IN the bore: centre on the measured mouth point (tools/cannon_mouth.py, per cannon frame) moved `along` px down the barrel, drawn at `scale` of a bubble,
   *  so only the top ~37% shows above the rim. The near lip (a strip `below`..`above` px around the mouth point, along the aim) is redrawn over it. */
  seat: { along: -3, scale: 0.8 * 32.36 / R, above: 4, below: 32, half: 62 }, // 0.9e: the bore did not grow, so the seated ball keeps its old pixel size (0.8 of the old R 32.36 = 0.654 of the new R)
  dropIn: { x: CX, y: 46, size: 40, hotSize: 62, hotY: 50 }, // "DROP IN n", on the top beam (0.9g: the row clock's seconds; the last 3 s at hotSize, centred on hotY)
  frenzyBanner: { x: CX, y: 420, size: 150 }, // "FRENZY!" / "FRENZY OVER"
  newColour: { y: 560, size: 80 }, // 0.9g "NEW COLOUR!" over the empty lower chalkboard (fits the board's width), its ball bouncing under it
  frenzyCount: { x: CX, y: 722, size: 46 }, // remaining free rainbow shots, just above the cannon
  /** A bubble within this many rows of the danger line sends both characters into panic. */
  dangerNear: 2,
};
