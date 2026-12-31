// CLU: compounds by name, so a molecule can be drawn from what people call it ("caffeine") without the model writing
// SMILES itself: a small local model often gets a structure wrong. Structures written out from their standard
// formulas (no stereochemistry: the drawing is 2D); the test checks each parses and its heavy-atom formula.
export const MOLECULES = Object.freeze({
  caffeine: 'CN1C=NC2=C1C(=O)N(C)C(=O)N2C', theobromine: 'CN1C=NC2=C1C(=O)NC(=O)N2C', water: 'O', 'carbon dioxide': 'O=C=O',
  methane: 'C', ethane: 'CC', propane: 'CCC', butane: 'CCCC', ethylene: 'C=C', acetylene: 'C#C', methanol: 'CO', ethanol: 'CCO',
  acetone: 'CC(C)=O', 'acetic acid': 'CC(=O)O', formaldehyde: 'C=O', urea: 'NC(N)=O', ammonia: 'N', benzene: 'C1=CC=CC=C1',
  'hydrogen peroxide': 'OO', oxygen: 'O=O', nitrogen: 'N#N', 'sulfuric acid': 'OS(=O)(=O)O', glucose: 'OCC1OC(O)C(O)C(O)C1O',
  aspirin: 'CC(=O)OC1=CC=CC=C1C(=O)O', paracetamol: 'CC(=O)NC1=CC=C(O)C=C1', ibuprofen: 'CC(C)CC1=CC=C(C=C1)C(C)C(=O)O',
  nicotine: 'CN1CCCC1C2=CN=CC=C2', dopamine: 'NCCC1=CC(O)=C(O)C=C1', serotonin: 'NCCC1=CNC2=C1C=C(O)C=C2',
  adrenaline: 'CNCC(O)C1=CC(O)=C(O)C=C1', 'citric acid': 'OC(=O)CC(O)(CC(=O)O)C(=O)O', vanillin: 'COC1=C(O)C=CC(C=O)=C1',
});
const ALIAS = { acetaminophen: 'paracetamol', epinephrine: 'adrenaline', 'co2': 'carbon dioxide', h2o: 'water', 'ethyl alcohol': 'ethanol', alcohol: 'ethanol', 'vinegar': 'acetic acid', 'dextrose': 'glucose', 'acetylsalicylic acid': 'aspirin' };
/** The structure for a compound's name, or null. */
export function smilesFor(name) {
  const k = String(name ?? '').toLowerCase().replace(/\b(molecule|molecular structure|structure|compound)\b/g, '').replace(/\s+/g, ' ').trim();
  return MOLECULES[ALIAS[k] ?? k] ?? null;
}
