// CLU 2: who made it, in one place. The About page's "Made by" card, the panel's by-line and anything else that shows
// the creator read this, so the name or the picture changes here and nowhere else.
//   avatar: the picture, a path relative to the panel (the file in panel/assets/). Replace that file (same name) to
//           change it, or point this at another file. Square pixel art: it's drawn without smoothing (pixelated) at
//           every size, keeping its proportions; a transparent background stays transparent.
//   avatar: null shows the placeholder (the name's first letter in a tile) instead of a picture.
// eslint-disable-next-line no-unused-vars
const CREATOR = Object.freeze({
  name: 'Ashtro',
  role: 'Creator of CLU 2',
  avatar: 'assets/ashtro-avatar.png',
  avatarAlt: 'Ashtro, as a Bit-inspired pixel-art avatar',
  // The sizes the panel shows it at (CSS pixels): the About page's card, and a small one for lists and by-lines.
  sizes: Object.freeze({ card: 74, small: 24 }),
  source: 'https://github.com/Ashtro10/Archivum-0x01/tree/main/CLU-2',
});
if (typeof module !== 'undefined') module.exports = { CREATOR };
