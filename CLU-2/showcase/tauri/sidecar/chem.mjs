// CLU: chemistry checked by RDKit (the RDKit cheminformatics toolkit, BSD-3-Clause, as its WebAssembly build
// @rdkit/rdkit). Every molecule CLU draws is read by RDKit first: a structure RDKit can't read (wrong valences, broken
// rings) is refused with its reason rather than drawn; one it reads gets its formula from RDKit, and a standard 2D
// depiction saved as an SVG file beside CLU's own drawing of it. Loaded on first use, offline (the .wasm ships with CLU).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let ready = null;
/** The RDKit module, loaded once; null where it isn't available (then CLU's own checks alone apply). */
export function rdkit() {
  if (!ready) ready = (async () => {
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      // Beside the bundle (bundle.sh copies it), else in node_modules.
      const nearWasm = path.join(here, 'RDKit_minimal.wasm');
      let init;
      try { init = createRequire(import.meta.url)('@rdkit/rdkit'); } catch { init = null; }
      if (!init) { const js = path.join(here, 'RDKit_minimal.js'); if (!fs.existsSync(js)) return null; init = createRequire(import.meta.url)(js); }
      const mod = await init(fs.existsSync(nearWasm) ? { locateFile: () => nearWasm } : {});
      return mod;
    } catch { return null; }
  })();
  return ready;
}

const FORMULA_ORDER = (a, b) => (a === 'C' ? -1 : b === 'C' ? 1 : a === 'H' ? -1 : b === 'H' ? 1 : a.localeCompare(b));
/** The formula from RDKit's molecule (its JSON, with implicit hydrogens), e.g. "C8H10N4O2". */
function formulaOf(mol) {
  const j = JSON.parse(mol.get_json()), atoms = j.molecules?.[0]?.atoms ?? [], def = j.defaults?.atom ?? {};
  const n = {};
  for (const a of atoms) { const z = a.z ?? def.z ?? 6, el = SYMBOLS[z] ?? `Z${z}`; n[el] = (n[el] ?? 0) + 1; const h = a.impHs ?? def.impHs ?? 0; if (h) n.H = (n.H ?? 0) + h; }
  return Object.keys(n).sort(FORMULA_ORDER).map((el) => `${el}${n[el] > 1 ? n[el] : ''}`).join('');
}
const SYMBOLS = { 1: 'H', 5: 'B', 6: 'C', 7: 'N', 8: 'O', 9: 'F', 11: 'Na', 12: 'Mg', 14: 'Si', 15: 'P', 16: 'S', 17: 'Cl', 19: 'K', 20: 'Ca', 26: 'Fe', 29: 'Cu', 30: 'Zn', 35: 'Br', 53: 'I' };

/**
 * Checks a SMILES with RDKit. → { ok: true, canonical, formula, atoms, rings, svg } or { ok: false, why },
 * or null when RDKit isn't available.
 */
export async function checkSmiles(smiles) {
  const RD = await rdkit();
  if (!RD) return null;
  let mol = null;
  try {
    mol = RD.get_mol(String(smiles));
    if (!mol || !mol.is_valid()) return { ok: false, why: `RDKit can't read "${String(smiles).slice(0, 80)}" as a molecule (a wrong valence, an unclosed ring or a bad symbol).` };
    const d = JSON.parse(mol.get_descriptors());
    return { ok: true, canonical: mol.get_smiles(), formula: formulaOf(mol), atoms: d.NumHeavyAtoms, rings: d.NumRings, svg: mol.get_svg(480, 360) };
  } catch (e) { return { ok: false, why: `RDKit couldn't read it: ${String(e?.message ?? e).slice(0, 120)}` }; }
  finally { try { mol?.delete(); } catch {} }
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'molecule';
/** Saves RDKit's depiction; → its path. */
export function saveDepiction({ dir, name, svg, now = Date.now() }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(name)}-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.svg`);
  fs.writeFileSync(file, svg);
  return file;
}
