const KIND =
  '(?:payments|credits|purchases?|charges|debits|fees|interest(?: charges?)?|adjustments|refunds|returns|transactions?|activity|redemptions|withdrawals|deposits|checks|cash advances|balance transfers)';
const PART = `(?:(?:new|other|standard|total|account) )*${KIND}(?: (?:charged|details?|summary|history|calculation))?`;
const TITLE = new RegExp(`^(?:${PART}(?:(?:,? and |, )${PART})*(?: for this period)?|(?:\\d{4} )?totals year-to-date)$`, 'i');
const SUMMARY =
  /^(?:(?:previous|new|opening|closing|beginning|ending|statement|outstanding) balance|balance (?:brought |carried )?forward|(?:total )?(?:minimum )?(?:amount|payment)(?: amount)? due(?: date)?)$/i;
const SHOE_SHOP = 'NEW BALANCE';

const plain = (text: string) =>
  text.replace(/ ?[-–]? ?\(?(?:continued|cont\.?|cont'd)\)?$/i, '').replace(/ ?& ?| ?\/ ?/g, ' and ').replace(/ ?:$/, '');

const isTitle = (text: string) => TITLE.test(plain(text));
export const isSummary = (text: string) =>
  (SUMMARY.test(plain(text)) && text !== SHOE_SHOP) || (/^total /i.test(text) && isTitle(text));
