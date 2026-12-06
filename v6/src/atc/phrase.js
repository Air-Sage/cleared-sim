// FAA radiotelephony wording (FAA Order JO 7110.65 / AIM chapter 4-2): how numbers, headings,
// altitudes, frequencies and runways are spoken, plus the Chinese explanation shown under each call.
import { PHONETIC, wrap360 } from '../geo.js';

const DIG = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const DIG_ZH = ['洞', '幺', '两', '三', '四', '五', '六', '拐', '八', '九'];

export const digits = s => String(s).split('').map(c => (c === '.' ? 'point' : DIG[+c] ?? c)).join(' ');
export const digitsZh = s => String(s).split('').map(c => (c === '.' ? '点' : DIG_ZH[+c] ?? c)).join('');

// 120.5 -> "one two zero point five"; 124.25 -> "one two four point two five"
export function freqText(f) { let t = f.toFixed(3).replace(/0+$/, ''); if (t.endsWith('.')) t += '0'; return t; }
export const sayFreq = f => digits(freqText(f));

export function sayHeading(h) { const v = Math.round(wrap360(h)) || 360; return 'heading ' + digits(String(v).padStart(3, '0')); }
export const hdg3 = h => String(Math.round(wrap360(h)) || 360).padStart(3, '0');

// 5000 -> "five thousand"; 12500 -> "one two thousand five hundred"; FL350 -> "flight level three five zero"
export function sayAlt(ft) {
  ft = Math.round(ft / 100) * 100;
  if (ft >= 18000) return 'flight level ' + digits(String(ft / 100));
  const th = Math.floor(ft / 1000), hu = Math.round((ft % 1000) / 100);
  let s = '';
  if (th) s += (th >= 10 ? digits(th) : DIG[th].replace('niner', 'niner')) + ' thousand';
  if (hu) s += (s ? ' ' : '') + DIG[hu] + ' hundred';
  return s || 'zero';
}
export const altText = ft => (ft >= 18000 ? 'FL' + Math.round(ft / 100) : Math.round(ft / 100) * 100 + '');

// "28L" -> "two eight left"
export function sayRwy(id) {
  const m = /^(\d+)([LRC]?)$/.exec(id); if (!m) return id;
  return digits(m[1]) + (m[2] ? ' ' + { L: 'left', R: 'right', C: 'center' }[m[2]] : '');
}
export const rwyZh = id => id.replace('L', ' 左').replace('R', ' 右').replace('C', ' 中');

export function sayWind(dirMag, kt, gust) {
  if (kt < 3) return 'wind calm';
  return 'wind ' + digits(String(Math.round(dirMag / 10) * 10 || 360).padStart(3, '0')) + ' at ' + digits(Math.round(kt)) + (gust > kt + 5 ? ' gusts ' + digits(Math.round(gust)) : '');
}
export const windText = (dirMag, kt, gust) => (kt < 3 ? 'CALM' : String(Math.round(dirMag / 10) * 10 || 360).padStart(3, '0') + '@' + Math.round(kt) + (gust > kt + 5 ? 'G' + Math.round(gust) : ''));

// "LUMEN 217" -> "Lumen two one seven"
export function sayCall(cs) {
  const m = /^(.*?)\s*(\d+)$/.exec(cs); if (!m) return cs;
  return m[1].toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) + ' ' + digits(m[2]);
}
export const phon = ch => PHONETIC[ch.toUpperCase()] || ch;
export const sayLetters = s => s.split('').map(phon).join(' ');
// taxi route ["A", "F1"] -> "Alfa, Foxtrot one"
export function sayTwy(name) {
  const m = /^([A-Z]+)(\d*)$/.exec(name); if (!m) return name.toLowerCase();
  return sayLetters(m[1]) + (m[2] ? ' ' + digits(m[2]) : '');
}
export const altimeter = hpa => (hpa * 0.02953).toFixed(2);
export const sayAltimeter = hpa => 'altimeter ' + digits(altimeter(hpa).replace('.', ''));

// lenient comparison of a typed / spoken readback with the required items
const WORDNUM = { zero: 0, oh: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, tree: 3, four: 4, for: 4, fower: 4, five: 5, fife: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9, niner: 9 };
export function normalizeSpoken(t) {
  let s = ' ' + t.toLowerCase().replace(/[,;!?]/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ').replace(/-/g, ' ') + ' ';
  s = s.replace(/\bpoint\b|\bdecimal\b/g, '.');
  s = s.replace(/\b(zero|one|two|three|tree|four|fower|five|fife|six|seven|eight|nine|niner)\b/g, w => WORDNUM[w]);
  // homophones ("to", "for", "oh", ...) count as digits only between other digits: "one to one" but not "speed to 180"
  for (let k = 0; k < 2; k++) s = s.replace(/(\d) (oh|won|to|too|for|ate) (?=\d)/g, (m, a, w) => a + ' ' + WORDNUM[w] + ' ');
  s = s.replace(/(\d+)\s+thousand\s+(\d)\s+hundred/g, (m, a, b) => a + b + '00');
  s = s.replace(/(\d)\s+thousand/g, (m, a) => a + '000').replace(/(\d)\s+hundred/g, (m, a) => a + '00');
  s = s.replace(/(\d)\s+(?=\d)/g, '$1').replace(/(\d)\s*\.\s*(\d)/g, '$1.$2');
  s = s.replace(/\bleft\b/g, 'L').replace(/\bright\b/g, 'R').replace(/\bcenter\b|\bcentre\b/g, 'C');
  s = s.replace(/\b(\d{1,2})\s+([LRC])\b/g, "$1$2");
  return s.toUpperCase().replace(/\s+/g, ' ');
}
// items: [{k, v, zh}] where v is a string that must appear (after normalising)
export function checkReadback(text, items) {
  const n = normalizeSpoken(text);
  const missing = [];
  for (const it of items) {
    const vals = Array.isArray(it.v) ? it.v : [it.v];
    if (!vals.some(v => n.includes(String(v).toUpperCase()))) missing.push(it);
  }
  return missing;
}
