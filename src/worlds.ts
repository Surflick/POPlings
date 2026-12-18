// The worlds: one level each, in play order (index = Game.stage). Every picture is a full 1920x1080 scene with the same HUD art in the same place
// (tools/worldplate.py puts the Neighborhood plate's own HUD pixels back on top), so layout.ts holds for all of them.
export interface World {
  id: string;
  /** Shown in the level picker and when the level starts (clay letters: A-Z, 0-9, ! , . - only). */
  name: string;
  bg: string;
  /** x of the post or pipe at the far right that the ROWS tag hangs on. */
  nailX: number;
  /** Has filmed performances (assets/worlds/<id>.json). */
  anim?: boolean;
}
const w = (id: string, name: string, nailX: number, anim = false): World => ({ id, name, bg: `assets/worlds/${id}.jpg`, nailX, anim });
export const WORLDS: World[] = [ // bright and dark take turns
  { id: 'neighborhood', name: 'THE NEIGHBORHOOD', bg: 'assets/bg.jpg', nailX: 1770 },
  w('bbq', 'BACKYARD BARBECUE', 1768, true),
  w('laundromat', 'HAUNTED LAUNDROMAT', 1808, true),
  w('boardwalk', 'SPRING BREAK BOARDWALK', 1760, true),
  w('office', 'OFFICE CUBICLE HELL', 1800, true),
  w('pool', 'RETIREMENT POOL PARTY', 1860, true),
  w('sewer', 'SEWER RAVE', 1850, true),
  w('aerobics', 'AEROBICS FROM HELL', 1808, true),
  w('lab', 'MAD GARAGE LAB', 1850, true),
  w('carwash', 'BERSERK CAR WASH', 1855, true),
  w('cornfield', 'ALIEN CORNFIELD', 1765, true),
  w('tropical', 'RESORT GONE BANANAS', 1766, true),
  w('swamp', 'TOXIC BRAIN SWAMP', 1850, true),
  w('mouth', 'MONSTER MOUTH', 1830, true),
  w('arcade', 'THE ARCADE', 1808, true),
];
