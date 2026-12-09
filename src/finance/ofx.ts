// @ts-ignore TS5097
import { parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097
import { parseMoney, type Money } from './money.ts';

export type OfxRow = {
  date: DateOnly; amount: Money; payee: string; memo: string | null; transactionType: string;
  originKey: string | null; exactFitId: string | null; anchored: boolean;
  isCorrection: boolean; correctFitId: string | null; correctAction: string | null;
};
export type OfxStatement = { accountType: 'cash' | 'credit_card'; accountId: string | null; rows: OfxRow[] };

// Values stop at the next tag in SGML as well as at the XML closing tag.
function value(text: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\s*>([^<\\r\\n]*)`, 'i').exec(text);
  return match ? match[1] : null;
}
function clean(text: string | null): string { return (text ?? '').trim(); }
function normalize(text: string | null): string { return clean(text).toUpperCase(); }
function blocks(text: string, tag: string): string[] {
  const re = new RegExp(`<${tag}\\s*>([\\s\\S]*?)(?=</${tag}\\s*>|<${tag}\\s*>|$)`, 'gi');
  return Array.from(text.matchAll(re), match => match[1]);
}
/** Hash callback must return SHA-256 hex of the exact account identifier (UTF-8). */
export async function parseOfx(text: string, defaultCurrency: string, sha256Hex: (text: string) => Promise<string>): Promise<OfxStatement[]> {
  const org = value(text, 'ORG'), fid = value(text, 'FID');
  const statements: OfxStatement[] = [];
  for (const [tag, accountTag, accountType] of [['STMTRS', 'BANKACCTFROM', 'cash'], ['CCSTMTRS', 'CCACCTFROM', 'credit_card']] as const) {
    for (const statement of blocks(text, tag)) {
      const account = blocks(statement, accountTag)[0] ?? '';
      const accountId = value(account, 'ACCTID');
      const bankId = value(account, 'BANKID');
      const issuer = normalize(org) || normalize(fid) || normalize(bankId);
      const hasAccount = Boolean(clean(accountId));
      const hash = issuer && hasAccount ? await sha256Hex(accountId as string) : null;
      if (hash !== null && !/^[a-f0-9]{64}$/i.test(hash)) throw new TypeError('Invalid SHA-256 hash');
      const origin = hash ? `${normalize(org)}|${normalize(fid)}|${normalize(bankId) || 'CC'}|${hash.toLowerCase()}` : null;
      const currency = clean(value(statement, 'CURDEF')) || defaultCurrency;
      const rows = blocks(statement, 'STMTTRN').map(block => {
        // Detect corrections before interpreting amount, type or category.
        const correctFitId = value(block, 'CORRECTFITID'), correctAction = value(block, 'CORRECTACTION');
        const isCorrection = correctFitId !== null || correctAction !== null;
        const exactFitId = value(block, 'FITID');
        const rawDate = clean(value(block, 'DTPOSTED'));
        if (!/^\d{8}/.test(rawDate)) throw new TypeError('Invalid OFX date');
        const date = parseDateOnly(`${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`);
        const rawAmount = clean(value(block, 'TRNAMT')).replace(/^\+/, '');
        return { date, amount: parseMoney(rawAmount, currency, true), payee: clean(value(block, 'NAME')) || clean(value(block, 'PAYEE')), memo: clean(value(block, 'MEMO')) || null, transactionType: clean(value(block, 'TRNTYPE')), originKey: origin, exactFitId, anchored: Boolean(origin && exactFitId !== null && exactFitId.trim()), isCorrection, correctFitId, correctAction };
      });
      statements.push({ accountType, accountId: hasAccount ? accountId : null, rows });
    }
  }
  return statements;
}
