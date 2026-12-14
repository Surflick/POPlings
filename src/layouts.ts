// Hand-designed 4-row start layouts (0.9e: 9 columns, 4 rows; was 11 columns, 5 rows). Pure data and rules: no drawing, no timing. Tested in layouts.test.ts.
//
// Each row is a string: rows alternate 9 and 8 cells (row 0 is the wide one), left to right.
//   A-F  a plain clay ball in colour slot A..F   (slots are mapped to the stage's colours at random when a stage starts)
//   a-f  a clear item bubble holding a power-up item, clay colour = that slot (lower case of the slot letter)
//   .    empty
// The shapes were drawn by hand (see `name`); tools/gen_layouts.ts only paints the colour letters into them so that the rules below hold
// for every template, with 4, 5 and 6 colour slots (variants `4`, `5`, `6`).
import { Grid, mk, COLS, ITEMS, type Cell } from './logic';

export interface Layout { name: string; variants: Record<4 | 5 | 6, string[]> }

/** Rules every template must meet (checked by layouts.test.ts over all templates and many random colour mappings). */
export const RULES = { rows: 4, minExposedPairs: 2, maxExposedPairs: 5, minPerColor: 3, minItems: 1, maxItems: 2 };

/* BEGIN DATA */
export const LAYOUTS: Layout[] = [
  {
    name: "interlocked pairs",
    variants: {
      4: ["DBDCDABDA", "CAA.CACB", "D.BDaBD.A", ".CD..AD."],
      5: ["BDEDACDAC", "BAB.EAEB", "A.DAbCE.C", ".CC..CA."],
      6: ["BDFAECEED", "CAE.FBDC", "A.AFdFB.C", ".BC..EF."],
    },
  },
  {
    name: "broken diagonals",
    variants: {
      4: ["ADDBBDADB", "C.CDA.AB", "AC.bCDB.A", ".D.AB.C."],
      5: ["ABDAAEBAB", "C.DBC.CE", "AB.aDBC.C", ".A.DE.A."],
      6: ["ACECFCABD", "F.BED.AD", "FB.fCAF.F", ".E.BA.E."],
    },
  },
  {
    name: "pocket",
    variants: {
      4: ["CDBCDBDBA", "CABaBABD", "B.D..CD.A", "..CDB..."],
      5: ["BCEBEAEBE", "CDCbCDBE", "D.E..CA.A", "..AAE..."],
      6: ["CAAFBBAEC", "DBEdCFCB", "D.E..FA.D", "..FAA..."],
    },
  },
  {
    name: "gapped pyramid",
    variants: {
      4: ["CBDADABCB", ".ACBBAD.", "..BDaDB..", "..DC.BC."],
      5: ["CDBBDCDCB", ".ACAEBE.", "..DEaEB..", "..AB.DC."],
      6: ["CACEFDAFD", ".ADBAFC.", "..EEfBE..", "..BB.BA."],
    },
  },
  {
    name: "two towers and a bridge",
    variants: {
      4: ["DBCABACAB", "CbDCDBBC", "DA.....AD", "BC....CB"],
      5: ["CBCACDEAB", "AdEAEBEC", "BD.....DE", "AB....DE"],
      6: ["EABDBABDA", "DdFEEACF", "BC.....CA", "FD....BA"],
    },
  },
  {
    name: "checker of pairs",
    variants: {
      4: ["BDCBCBCAC", "CB.DA.BC", "C.CAbCA.A", ".DB..DD."],
      5: ["BBCADACAD", "DC.EB.AE", "A.EAaCE.D", ".BC..BD."],
      6: ["EADBCBFAD", "EA.FF.EB", "C.DAaDF.E", ".FC..DE."],
    },
  },
  {
    name: "ring around a clear",
    variants: {
      4: ["CADCCDAAD", "B.BDaBD.", ".D.ACD.C.", ".CC..BA."],
      5: ["DADAECEDB", "D.BCeAB.", ".B.AAB.E.", ".BE..AC."],
      6: ["CBEFDDAAF", "B.BCeFC.", ".C.BAB.D.", ".CF..AE."],
    },
  },
  {
    name: "staggered zigzag",
    variants: {
      4: ["CBCBDCDAD", "AACABC..", "..BDCdAAD", ".ACAB..."],
      5: ["BCBCBEDCD", "AEEDAB..", "..ABCbDAB", ".EEAD..."],
      6: ["BFEBACEDE", "DDFEBD..", "..EDAfAAC", ".FCDF..."],
    },
  },
];
/* END DATA */

/**
 * Build the start grid for `layout` with colour slots mapped to `colors` (colors[0] is slot A ...). Item bubbles get a random item from `rand`.
 * Row parity matches an unflipped Grid: row 0 has COLS cells, row 1 has COLS-1, and so on.
 */
export function buildLayout(layout: Layout, colors: number[], rand: () => number): Grid {
  const rows = layout.variants[colors.length as 4 | 5 | 6];
  if (!rows) throw new Error(`layout ${layout.name} has no ${colors.length}-colour variant`);
  const grid = new Grid();
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      const slot = ch.toLowerCase().charCodeAt(0) - 97, item = ch >= 'a' ? Math.floor(rand() * ITEMS.length) : -1;
      grid.set(r, c, mk(colors[slot], item));
    }
  });
  return grid;
}

/** Pick `n` of `pool` at random (Fisher-Yates), in random order: the stage's colours, and so the A..F mapping. */
export function pickColors(pool: number[], n: number, rand: () => number): number[] {
  const a = pool.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

/** A random layout index that is not `prev` (and has a variant for `n` colours). */
export function pickLayout(n: 4 | 5 | 6, prev: number, rand: () => number): number {
  const ok = LAYOUTS.map((l, i) => (l.variants[n] && i !== prev ? i : -1)).filter((i) => i >= 0);
  return ok.length ? ok[Math.floor(rand() * ok.length)] : Math.max(0, prev);
}

export { COLS };
export type { Cell };
