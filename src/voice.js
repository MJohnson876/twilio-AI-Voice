// Writes a reply the way it should be said. Twilio advises words instead of digits and abbreviations, because the
// voice's own handling of them is off by default and adds delay. Only the phone line uses this, not texts or web pages.
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';

function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  const [size, name] = n < 1000 ? [100, 'hundred'] : [1000, 'thousand'];
  const rest = n % size;
  return `${words(Math.floor(n / size))} ${name}${rest ? `${rest < 100 ? ' and' : ''} ${words(rest)}` : ''}`;
}

const ordinal = (n) => words(n).replace(/[a-z]+$/, (last) => ORDINALS[last] ?? `${last.replace(/y$/, 'ie')}th`);

function year(n) {
  const [century, rest] = [Math.floor(n / 100), n % 100];
  if (n >= 2000 && n < 2010) return words(n);
  return `${words(century)} ${rest === 0 ? 'hundred' : rest < 10 ? `oh ${words(rest)}` : words(rest)}`;
}

function number(text) {
  const [whole, part] = text.replaceAll(',', '').split('.');
  if (whole.length > 6) return [...whole].map((d) => ONES[d]).join(' ');
  if (part) return `${words(Number(whole))} point ${[...part].map((d) => ONES[d]).join(' ')}`;
  return /^(19|20)\d\d$/.test(text) ? year(Number(text)) : words(Number(whole));
}

// "7:05 PM" is read as "seven oh five PM".
const clock = (_, hour, minute) => `${words(Number(hour))}${minute === '00' ? '' : ` ${minute < 10 ? 'oh ' : ''}${words(Number(minute))}`}`;

export const forVoice = (text) => text
  .replace(/\b(\d{1,2}):(\d\d)\b/g, clock)
  .replace(/\bSt\.? (?=[A-Z])/g, 'Saint ')
  .replace(/\bMt\.? (?=[A-Z])/g, 'Mount ')
  .replace(/\bJnr\b\.?/g, 'Junior')
  .replace(/\bRd\b\.?/g, 'Road')
  .replace(/\bAve\b\.?/g, 'Avenue')
  .replace(/\s*&\s*/g, ' and ')
  .replace(/\s*%/g, ' percent')
  .replace(/\bSDA\b/g, 'S D A')
  .replace(new RegExp(`\\b(${MONTHS}) (\\d{1,2})\\b(?!,\\d)`, 'g'), (_, month, day) => `${month} ${ordinal(Number(day))}`)
  .replace(/\b(\d{1,3})(st|nd|rd|th)\b/g, (_, n) => ordinal(Number(n)))
  .replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g, number);
