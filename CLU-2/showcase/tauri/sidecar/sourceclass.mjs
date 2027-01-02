// CLU: how much authority a source has, for real-world facts and for fictional universes (docs/research/CANON.md).
//
// Research ranks sources by reliability (research.mjs tiers). Authority is a separate question, and for fiction the
// one that matters: a fan wiki can quote an official book accurately and still not be canon, and a licensed film can
// be official and belong to a different continuity from the books. Each source gets one of nine levels:
//   1 primary official source       (a government, agency, the company itself; for fiction, the rights holder)
//   2 original creator or publisher (the author's own works, the publisher's books and codices)
//   3 official licensed material     (licensed games, films, novels: official, but possibly another continuity)
//   4 official reference or database (an official wiki or database run by the rights holder)
//   5 reputable secondary reference  (encyclopedias, established journalism, scholarship)
//   6 community-maintained reference (fan wikis that cite their sources: useful, never canon by themselves)
//   7 fan interpretation             (forums, discussion, video essays)
//   8 fan fiction and fan-made content
//   9 speculation and unverified claims
// For fiction, a continuity profile says which official material counts in which continuity, and the user chooses
// the continuity (config.canon[universe]); material from another continuity is labelled as such, never mixed in.
// Nothing here decides what is true: it labels where a claim came from, so the answer can say so.

export const LEVELS = {
  1: 'primary official source', 2: 'original creator or publisher', 3: 'official licensed material', 4: 'official reference',
  5: 'reputable secondary reference', 6: 'community-maintained reference', 7: 'fan interpretation', 8: 'fan fiction or fan-made', 9: 'speculation or unverified',
};

const host = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const on = (h, ...ds) => ds.some((d) => h === d || h.endsWith(`.${d}`));

// Fan fiction and discussion sites, whatever the universe.
const FANFIC = ['archiveofourown.org', 'fanfiction.net', 'wattpad.com', 'deviantart.com', 'spacebattles.com', 'sufficientvelocity.com'];
const DISCUSSION = ['reddit.com', 'quora.com', 'forum.', 'boards.', 'bolterandchainsword.com', 'dakkadakka.com', 'youtube.com', 'tiktok.com', 'x.com', 'twitter.com', 'facebook.com', 'tumblr.com'];

/** The continuity profiles: how to recognise the universe, its official hosts, and its continuities. */
export const UNIVERSES = {
  warhammer40k: {
    name: 'Warhammer 40,000',
    asked: /\b(warhammer|40k|wh40k|primarchs?|astartes|space marines?|horus heresy|imperium of man|black library|adeptus|chaos gods?|emperor of mankind)\b/i,
    official: ['games-workshop.com', 'warhammer.com', 'warhammer-community.com', 'blacklibrary.com'],
    licensed: ['warhammer40000.com'], reference: [], community: ['lexicanum.com', 'warhammer40k.fandom.com', '1d4chan.org'],
    continuities: { official: 'Everything Games Workshop publishes (codices, rulebooks, Black Library novels). Its stated view is that accounts can contradict each other in-universe: a claim is sourced to the book it comes from.' },
    note: 'Games Workshop publishes no single canon: sources disagree by design, so each claim should name the book or codex it comes from. Lexicanum cites its sources and is a good pointer to them; the Fandom wiki and 1d4chan are community sites, the latter often joking.',
  },
  starwars: {
    name: 'Star Wars',
    asked: /\b(star wars|jedi|sith|skywalker|mandalorian|wookiee|lightsaber|galactic empire|death star|clone wars|star destroyer)\b/i,
    official: ['starwars.com', 'lucasfilm.com'], licensed: ['disneyplus.com', 'delreybooks.com', 'marvel.com'], reference: ['starwars.com/databank'],
    community: ['starwars.fandom.com'],
    continuities: {
      canon: 'Canon: the films, the series and the works Lucasfilm has published since April 2014.',
      legends: 'Legends: the Expanded Universe from before April 2014 (novels, comics, games), rebranded by Lucasfilm as not canon.',
    },
    default: 'canon',
    note: 'Since April 2014 Lucasfilm splits Star Wars into Canon and Legends. Wookieepedia (starwars.fandom.com) keeps separate Canon and Legends articles and cites them; it is a community reference.',
  },
  tolkien: {
    name: "Tolkien's legendarium",
    asked: /\b(tolkien|middle-earth|silmarillion|hobbit|lord of the rings|gandalf|sauron|morgoth|numenor|valinor|elves of|rings of power)\b/i,
    official: ['tolkienestate.com'], licensed: ['amazon.com/rings-of-power', 'lordoftherings.net', 'middleearth.com'], reference: [],
    community: ['tolkiengateway.net', 'lotr.fandom.com', 'glyphweb.com'],
    continuities: {
      tolkien: "Tolkien's own published works (The Hobbit, The Lord of the Rings and their appendices) first; then Christopher Tolkien's posthumous editions (The Silmarillion, Unfinished Tales, The History of Middle-earth), which record changing drafts.",
      adaptations: "Adaptations (Jackson's films, The Rings of Power, games): licensed, with their own continuity, not Tolkien's text.",
    },
    default: 'tolkien',
    note: "Tolkien revised his legendarium all his life: the posthumous books often give several versions. Say which text a claim comes from. Adaptations change events and are their own continuity.",
  },
  marvel: {
    name: 'Marvel',
    asked: /\b(marvel|avengers|x-men|spider-man|iron man|thanos|mcu|earth-616|wakanda|infinity stones?)\b/i,
    official: ['marvel.com'], licensed: ['disneyplus.com'], reference: ['marvel.com/characters'], community: ['marvel.fandom.com', 'marvelcinematicuniverse.fandom.com'],
    continuities: { comics: 'The mainstream comics (Earth-616), as Marvel publishes them, with its retcons.', mcu: 'The Marvel Cinematic Universe (films and Disney+ series): a separate continuity.' },
    default: 'comics',
    note: 'Marvel has many continuities: the main comics (Earth-616), the MCU, and alternate universes. A retcon replaces earlier material; say which continuity and, where known, which issue or film.',
  },
  dc: {
    name: 'DC',
    asked: /\b(dc comics|batman|superman|wonder woman|justice league|gotham|krypton|dceu|the flash|green lantern)\b/i,
    official: ['dc.com', 'dccomics.com'], licensed: ['max.com', 'hbomax.com'], reference: [], community: ['dc.fandom.com', 'dcextendeduniverse.fandom.com'],
    continuities: { comics: 'The main comics line, with its continuity resets (Crisis, New 52, Rebirth, Dawn of DC).', screen: 'Films and television: their own continuities (the DCEU, the DCU, the Arrowverse).' },
    default: 'comics',
    note: "DC's comics continuity has been reset several times; say which era a claim is from. Films and series are separate continuities.",
  },
};

/** The universe a question is about, or null. */
export function universeOf(text) {
  for (const [id, u] of Object.entries(UNIVERSES)) if (u.asked.test(String(text))) return id;
  return null;
}

/** A source's authority: { level, label, universe?, continuity?, why }. For a fictional universe, its profile decides
 *  official, licensed and community material; otherwise the real-world rules. `reliabilityTier` is research.mjs's. */
export function classify(url, { universe = null, reliabilityTier = 5 } = {}) {
  const h = host(url), u = universe ? UNIVERSES[universe] : null;
  const out = (level, why, extra = {}) => ({ level, label: LEVELS[level], why, ...extra });
  if (!h) return out(9, 'no recognisable source');
  if (FANFIC.some((d) => on(h, d))) return out(8, 'a fan-fiction or fan-art site');
  if (u) {
    if (u.official.some((d) => on(h, d.split('/')[0]))) return out(2, `${u.name}'s rights holder or publisher`, { universe });
    if (u.licensed.some((d) => on(h, d.split('/')[0]))) return out(3, `licensed ${u.name} material: may be its own continuity`, { universe });
    if (u.community.some((d) => on(h, d))) return out(6, `a community wiki about ${u.name}: check the book, film or issue it cites`, { universe });
    if (DISCUSSION.some((d) => (d.endsWith('.') ? h.startsWith(d) : on(h, d)))) return out(7, 'fans discussing it: interpretation, not canon', { universe });
    if (reliabilityTier <= 3) return out(5, 'a secondary source writing about the fiction', { universe });
    return out(9, 'an unknown site: treat as unverified', { universe });
  }
  if (DISCUSSION.some((d) => (d.endsWith('.') ? h.startsWith(d) : on(h, d)))) return out(9, 'discussion or social media: unverified unless it links a source');
  if (reliabilityTier === 1) return out(1, 'an official body or the subject itself');
  if (reliabilityTier === 2) return out(4, 'an official or scholarly reference database');
  if (reliabilityTier === 3) return out(5, 'an encyclopedia or established publication');
  if (reliabilityTier === 4) return out(6, 'a community-maintained reference');
  return out(9, 'an unknown or low-reliability site');
}

/** What an answer about this universe must keep apart, for the model, with the user's chosen continuity. */
export function canonNote(universe, chosen = null) {
  const u = UNIVERSES[universe];
  if (!u) return '';
  const cs = Object.entries(u.continuities);
  const pick = chosen && u.continuities[chosen] ? chosen : u.default ?? cs[0][0];
  return [
    `This is about ${u.name}. ${u.note}`,
    cs.length > 1 ? `The user's continuity: ${u.continuities[pick]} Material from another continuity (${cs.filter(([k]) => k !== pick).map(([, v]) => v.split(':')[0]).join('; ')}) is labelled as such, never mixed in.` : u.continuities[pick],
    'In the answer, label each claim: canon (name the book, film or issue), licensed but another continuity, retconned, disputed (the sources disagree: give both), fanon (a fan consensus with no official source), fan fiction, or speculation. Never present a community wiki, a forum or a fan work as canon, and never cite a source you did not read.',
  ].join('\n');
}

/** A real-world claim's standing, from the sources that support it and contradict it (each { level }). */
export function claimStatus({ support = [], contradict = [], estimate = false, prediction = false, modelOnly = false } = {}) {
  if (modelOnly) return 'model interpretation (no source)';
  if (prediction) return 'prediction';
  if (estimate) return 'estimate';
  const strong = (xs) => xs.filter((s) => s.level <= 5);
  if (strong(contradict).length && strong(support).length) return 'disputed';
  if (strong(support).length >= 2) return 'verified';
  if (strong(support).length === 1) return 'reported (one reliable source)';
  if (support.length) return 'unverified (no reliable source)';
  return 'unsupported';
}

// A continuity chosen in the user's words ("use Star Wars Legends", "switch Marvel to the MCU", "use Tolkien's own
// books"): → { universe, continuity } or null.
const CHOICE = [
  [/\blegends\b/i, 'starwars', 'legends'], [/\b(star wars|disney) canon\b|\bcanon star wars\b/i, 'starwars', 'canon'],
  [/\b(mcu|marvel cinematic|marvel films?|marvel movies?)\b/i, 'marvel', 'mcu'], [/\bmarvel comics?\b|\bearth-616\b/i, 'marvel', 'comics'],
  [/\b(dc (films?|movies?|screen|tv)|dceu|dcu)\b/i, 'dc', 'screen'], [/\bdc comics?\b/i, 'dc', 'comics'],
  [/\b(jackson|rings of power|tolkien (films?|adaptations?|movies?)|adaptations?)\b/i, 'tolkien', 'adaptations'], [/\btolkien'?s? (own )?(books|writings|texts?)\b/i, 'tolkien', 'tolkien'],
];
export function continuityAsked(text) {
  const t = String(text);
  if (!/^(?:please\s+)?(?:use|switch(?:\s+\w+)?\s+to|answer\s+(?:in|from|with)|stick\s+to|go\s+by|follow)\b/i.test(t.trim())) return null;
  for (const [re, universe, continuity] of CHOICE) if (re.test(t)) return { universe, continuity };
  return null;
}

// ---------------------------------------------------------------- evidence classes for dossiers
const PEER = ['doi.org', 'nature.com', 'science.org', 'sciencedirect.com', 'springer.com', 'link.springer.com', 'wiley.com', 'onlinelibrary.wiley.com', 'ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'jstor.org', 'acm.org', 'dl.acm.org', 'ieee.org', 'ieeexplore.ieee.org', 'pnas.org', 'cell.com', 'thelancet.com', 'nejm.org', 'plos.org', 'journals.plos.org'];
const PREPRINT = ['arxiv.org', 'biorxiv.org', 'medrxiv.org', 'ssrn.com', 'openreview.net'];
const NEWS = ['reuters.com', 'apnews.com', 'bbc.co.uk', 'bbc.com', 'nytimes.com', 'theguardian.com', 'washingtonpost.com', 'wsj.com', 'ft.com', 'economist.com', 'bloomberg.com', 'cnn.com', 'npr.org', 'aljazeera.com', 'theverge.com', 'wired.com', 'arstechnica.com', 'techcrunch.com', 'nature.com/news'];
const SECONDARY = ['wikipedia.org', 'britannica.com', 'history.com', 'smithsonianmag.com', 'nationalgeographic.com', 'computerhistory.org', 'stanford.edu', 'plato.stanford.edu'];
/**
 * A dossier source's evidence class. Real world: primary source, official institutional source, peer-reviewed
 * research, preprint (not yet peer-reviewed), reputable secondary source, news report, community discussion,
 * unverified claim, speculation. Fiction (a universe profile): official canon (the rights holder or publisher),
 * official supplementary material, licensed adaptation, community reference (not canon), fan theory or community
 * speculation, fan fiction, unverified; and the text's own flags (Legends, retcon, alternate continuity, non-canon).
 * → { label, canon?, flags? }
 */
export function evidenceClass(url, { tier = 5, universe = null, text = '' } = {}) {
  const h = host(url);
  if (String(url).startsWith('document:')) return { label: 'your document' };
  const flags = [];
  const t = String(text).slice(0, 20000);
  if (/\bLegends\b[^.]{0,60}\b(continuity|non-canon|expanded universe)|\bnon-canon(ical)?\b/i.test(t)) flags.push('non-canon or Legends material mentioned');
  if (/\bretcon(ned|s)?\b/i.test(t)) flags.push('retcon mentioned');
  if (/\balternate (universe|continuity|timeline)|\bwhat if\b|\belseworlds?\b/i.test(t)) flags.push('alternate continuity mentioned');
  if (universe) {
    const c = classify(url, { universe, reliabilityTier: tier });
    const label = { 1: 'official canon (rights holder)', 2: 'official canon (creator or publisher)', 3: 'licensed adaptation (its own continuity)', 4: 'official supplementary material', 5: 'secondary source about the fiction', 6: 'community reference (not canon; check what it cites)', 7: 'fan theory or community speculation', 8: 'fan fiction or fan-made', 9: 'unverified' }[c.level];
    return { label, canon: c.level <= 2 ? 'canon' : c.level === 3 ? 'licensed' : c.level === 4 ? 'supplementary' : c.level <= 6 ? 'reference' : c.level === 8 ? 'fan-made' : 'unverified', ...(flags.length ? { flags } : {}) };
  }
  if (FANFIC.some((d) => on(h, d))) return { label: 'speculation or fan-created' };
  if (PEER.some((d) => on(h, d))) return { label: 'peer-reviewed research' };
  if (PREPRINT.some((d) => on(h, d))) return { label: 'preprint (not yet peer-reviewed)' };
  if (NEWS.some((d) => on(h, d.split('/')[0]))) return { label: 'news report' };
  if (/(^|\.)(gov|mil)(\.[a-z]{2})?$|(^|\.)europa\.eu$|(^|\.)un\.org$|(^|\.)who\.int$|(^|\.)edu$|(^|\.)ac\.[a-z]{2}$/.test(h)) return { label: 'official institutional source' };
  if (SECONDARY.some((d) => on(h, d))) return { label: 'reputable secondary source' };
  if (DISCUSSION.some((d) => (d.endsWith('.') ? h.startsWith(d) : on(h, d))) || /(^|\.)(fandom\.com|stackexchange\.com|stackoverflow\.com|medium\.com|substack\.com)$/.test(h)) return { label: 'community discussion' };
  if (tier === 1) return { label: 'primary source' };
  if (tier <= 3) return { label: 'reputable secondary source' };
  return { label: 'unverified claim' };
}
