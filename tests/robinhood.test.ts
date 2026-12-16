import { describe, expect, it } from 'vitest';
import { dupKey, markDuplicates, type ImportPlan } from '../server/importer';
import { isRobinhoodCsv, markPossibleDuplicates, parseRobinhoodCsv } from '../server/robinhood';

const HEADER = '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"';
const line = (date: string, symbol: string, code: string, quantity = '', price = '', amount = '', description = symbol) =>
  [date, date, date, symbol, description, code, quantity, price, amount].map((v) => `"${v}"`).join(',');
/** Newest first, with a disclaimer at the end, as Robinhood writes it. */
const report = (...lines: string[]) => [HEADER, ...lines, '"","","","","","","","","","The data provided is for informational purposes only."'].join('\n');

const DIVIDEND = line('5/14/2025', 'AAPL', 'CDIV', '', '', '$2.50', 'Cash Div: R/D 2025-05-12');
const REINVESTED = line('5/15/2025', 'AAPL', 'Buy', '0.0125', '$200.00', '($2.50)', 'Apple\nCUSIP: 037833100\nDividend Reinvestment');

/** Marks the plan against activities already saved in the Robinhood account. */
function against(plan: ImportPlan, saved: ImportPlan['rows']) {
  markDuplicates(plan, saved.map((r) => dupKey('rh', r)), () => 'rh');
  markPossibleDuplicates(plan, saved);
  return plan.rows.map((r) => r.status);
}

describe('Robinhood report', () => {
  it('is told apart from other CSV files', () => {
    expect(isRobinhoodCsv(`﻿${report(DIVIDEND)}`)).toBe(true);
    expect(isRobinhoodCsv('Date,Type,Symbol,Quantity,Price\n2025-01-02,BUY,AAPL,1,1')).toBe(false);
  });

  it('gives a reinvested dividend the shares it bought, oldest first', () => {
    expect(parseRobinhoodCsv(report(REINVESTED, DIVIDEND)).rows).toMatchObject([
      { type: 'DIVIDEND', symbol: 'AAPL', date: '2025-05-14', quantity: 0.0125, unitPrice: 200 },
      { type: 'BUY', symbol: 'AAPL', date: '2025-05-15', quantity: 0.0125, unitPrice: 200, comment: 'Reinvested dividend' }
    ]);
  });

  it('keeps a cash dividend and an unrelated buy apart', () => {
    const { rows } = parseRobinhoodCsv(report(line('5/15/2025', 'AAPL', 'Buy', '1', '$200.00', '($200.00)'), DIVIDEND));
    expect(rows).toMatchObject([
      { type: 'DIVIDEND', quantity: 1, unitPrice: 2.5 },
      { type: 'BUY', quantity: 1, unitPrice: 200, comment: null }
    ]);
  });

  it('uses the exact amount paid, and the sale fee hidden in the proceeds', () => {
    const { rows } = parseRobinhoodCsv(report(line('3/4/2025', 'BRK.B', 'Sell', '10', '$425.00', '$4,249.90'), line('3/3/2025', 'BRK.B', 'Buy', '3', '$33.33', '($100.00)')));
    expect(rows[0]).toMatchObject({ symbol: 'BRK-B', type: 'BUY', quantity: 3 });
    expect(rows[0].quantity * rows[0].unitPrice).toBeCloseTo(100, 10);
    expect(rows[1]).toMatchObject({ type: 'SELL', unitPrice: 425, fee: 0.1 });
  });

  it('reads interest and fees, and leaves out transfers and splits', () => {
    const plan = parseRobinhoodCsv(
      report(
        line('2/5/2025', '', 'INT', '', '', '$0.64', 'Interest Payment'),
        line('2/4/2025', 'NIO', 'AFEE', '', '', '($0.55)'),
        line('2/3/2025', '', 'ACH', '', '', '$500.00', 'ACH Deposit'),
        line('2/2/2025', 'NFLX', 'SPL', '45')
      )
    );
    expect(plan.rows).toMatchObject([
      { type: 'FEE', symbol: 'NIO', fee: 0.55 },
      { type: 'INTEREST', symbol: null, dataSource: null, unitPrice: 0.64 }
    ]);
    expect(plan.warnings).toHaveLength(2);
  });

  it('names what it cannot import instead of guessing', () => {
    const plan = parseRobinhoodCsv(report(line('5/24/2022', 'ZNGA', 'MRGS', '12S', '', '', 'Zynga')));
    expect(plan.rows).toEqual([]);
    expect(plan.warnings.join()).toContain('2022-05-24 ZNGA Zynga (MRGS)');
  });
});

describe('importing overlapping Robinhood reports', () => {
  it('skips everything already saved', () => {
    const file = report(REINVESTED, DIVIDEND);
    expect(against(parseRobinhoodCsv(file), parseRobinhoodCsv(file).rows)).toEqual(['duplicate', 'duplicate']);
  });

  it('adds only the buy when the dividend came in an earlier report', () => {
    expect(against(parseRobinhoodCsv(report(REINVESTED, DIVIDEND)), parseRobinhoodCsv(report(DIVIDEND)).rows)).toEqual(['possible', 'new']);
  });

  const buy = (date: string, quantity = '5.123456', amount = '($1,000.00)') => line(date, 'VOO', 'Buy', quantity, '$195.18', amount);
  const typed = (changes: object, ...lines: string[]) => parseRobinhoodCsv(report(...lines)).rows.map((r) => ({ ...r, ...changes }));

  it('questions a trade typed with rounded numbers or another date, but not a second equal one', () => {
    const file = () => parseRobinhoodCsv(report(buy('3/3/2025'), buy('3/3/2025')));
    expect(against(file(), typed({ unitPrice: 195 }, buy('3/3/2025')))).toEqual(['possible', 'new']);
    expect(against(file(), typed({ quantity: 5.12 }, buy('3/3/2025')))).toEqual(['possible', 'new']);
    expect(against(file(), typed({ date: '2025-03-05' }, buy('3/3/2025')))).toEqual(['possible', 'new']);
  });

  it('questions both entries made with the Reinvested checkbox, which share one date', () => {
    const saved = typed({ date: '2025-05-14' }, REINVESTED, DIVIDEND);
    expect(against(parseRobinhoodCsv(report(REINVESTED, DIVIDEND)), saved)).toEqual(['duplicate', 'possible']);
  });

  it('keeps trades of another size or week, and regular purchases next to saved ones', () => {
    expect(against(parseRobinhoodCsv(report(buy('3/3/2025', '6', '($1,170.00)'))), typed({}, buy('3/3/2025')))).toEqual(['new']);
    expect(against(parseRobinhoodCsv(report(buy('3/12/2025'))), typed({}, buy('3/3/2025')))).toEqual(['new']);
    expect(against(parseRobinhoodCsv(report(buy('3/5/2025'), buy('3/4/2025'), buy('3/3/2025'))), typed({}, buy('3/4/2025'), buy('3/3/2025')))).toEqual(['duplicate', 'duplicate', 'new']);
  });

  it('matches the same day before a nearby one', () => {
    expect(against(parseRobinhoodCsv(report(buy('3/4/2025'), buy('3/3/2025'))), typed({ unitPrice: 195 }, buy('3/4/2025')))).toEqual(['new', 'possible']);
  });
});
