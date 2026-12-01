import { describe, expect, it } from 'vitest';
import { fundBuy, fundNavText, fundSell, fundUnitsMicro, fundUnitsText, fitTypedCents, groupTypedAmount, groupTypedNumber, groupTypedRate, plainRate, shownRate, typedRate, parsePriceMicro, parseRate, parseUnits, sellBasisMinor } from '../src/index';

const NAV = parsePriceMicro('1.843,2715', 'IDR');

describe('a fund bought or sold by amount', () => {
  it('keeps a NAV’s four decimals exactly', () => {
    expect(NAV).toBe(1_843_271_500);
    expect(fundNavText(NAV, 'IDR')).toBe('1.843,2715');
  });

  it('comes to amount ÷ NAV, to four decimal places, a half rounded up', () => {
    expect(fundUnitsMicro(1_000_000, NAV)).toBe(542_513_700);
    expect(fundUnitsText(fundUnitsMicro(1_000_000, NAV))).toBe('542,5137');
    expect(fundUnitsText(fundUnitsMicro(500_000, NAV))).toBe('271,2568');
    // Always a whole ten-thousandth of a unit in the millionths units are stored in.
    expect(fundUnitsMicro(123_457, NAV) % 100).toBe(0);
    // 1 ÷ 0,00016 is 6.250 exactly; 1 ÷ 3 is 0,3333; 2 ÷ 3 is 0,6667 (the half and above go up).
    expect(fundUnitsMicro(1, parsePriceMicro('3', 'IDR'))).toBe(333_300);
    expect(fundUnitsMicro(2, parsePriceMicro('3', 'IDR'))).toBe(666_700);
    expect(fundUnitsMicro(1, parsePriceMicro('20.000', 'IDR'))).toBe(100);
    expect(fundUnitsMicro(1, parsePriceMicro('20.001', 'IDR'))).toBe(0);
  });

  it('a buy needs an amount and a NAV, and charges no fee', () => {
    expect(fundBuy({ amountMinor: 1_000_000, priceMicro: NAV })).toEqual({ unitsMicro: 542_513_700, grossMinor: 1_000_000 });
    expect(fundBuy({ amountMinor: null, priceMicro: NAV })).toBeNull();
    expect(fundBuy({ amountMinor: 0, priceMicro: NAV })).toBeNull();
    expect(fundBuy({ amountMinor: 1_000_000, priceMicro: null })).toBeNull();
  });

  it('All sells every unit exactly, worth the units at the NAV to the rupiah', () => {
    const held = parseUnits('1.356,2481');
    const sell = fundSell({ amountMinor: null, all: true, priceMicro: NAV, heldMicro: held });
    expect(sell).toEqual({ unitsMicro: held, grossMinor: 2_499_933, tooMany: false });
    expect(held - sell!.unitsMicro).toBe(0);
  });

  it('a typed amount sells its units, and one worth more than is held is refused', () => {
    const held = parseUnits('1.356,2481');
    expect(fundSell({ amountMinor: 500_000, all: false, priceMicro: NAV, heldMicro: held })).toEqual({ unitsMicro: 271_256_800, grossMinor: 500_000, tooMany: false });
    expect(fundSell({ amountMinor: 2_500_000, all: false, priceMicro: NAV, heldMicro: held })?.tooMany).toBe(true);
    expect(fundSell({ amountMinor: null, all: false, priceMicro: NAV, heldMicro: held })).toBeNull();
    expect(fundSell({ amountMinor: 500_000, all: false, priceMicro: NAV, heldMicro: 0 })).toBeNull();
  });

  it('the gain on units sold is against their average cost', () => {
    const held = parseUnits('1.356,2481');
    const position = { unitsMicro: held, costMinor: 2_450_000, realizedMinor: 0, incomeMinor: 0, byYear: {} };
    const sell = fundSell({ amountMinor: 500_000, all: false, priceMicro: NAV, heldMicro: held })!;
    // 271,2568 of 1.356,2481 cost 2.450.000 × 271,2568 ÷ 1.356,2481 = 490.013,…
    expect(sellBasisMinor(position, sell.unitsMicro)).toBe(490_013);
  });
});

describe('what else a fund’s sheet needs', () => {
  it('writes units with four decimals at least', () => {
    expect(fundUnitsText(10_000_000)).toBe('10,0000');
    expect(fundUnitsText(1_356_248_100)).toBe('1.356,2481');
    expect(fundUnitsText(1_500_000_000_000)).toBe('1.500.000,0000');
  });

  it('groups a money amount as it is typed', () => {
    expect(groupTypedAmount('1000000', 'IDR')).toBe('1.000.000');
    expect(groupTypedAmount('1.000.0005', 'IDR')).toBe('10.000.005');
    expect(groupTypedAmount('Rp 2,5', 'IDR')).toBe('25');
    expect(groupTypedAmount('', 'IDR')).toBe('');
    expect(groupTypedAmount('007', 'IDR')).toBe('7');
    expect(groupTypedAmount('1234,567', 'USD')).toBe('1.234,56');
    expect(groupTypedAmount('1234,', 'USD')).toBe('1.234,');
  });

  it('drops zero cents pasted into a currency without cents, and keeps them in one with cents', () => {
    expect(groupTypedAmount('50.000,00', 'IDR')).toBe('50.000');
    expect(groupTypedAmount('50.000,0', 'IDR')).toBe('50.000');
    expect(groupTypedAmount('50000,00', 'IDR')).toBe('50.000');
    // An English thousands comma is three digits, not zero cents: still fifty thousand.
    expect(groupTypedAmount('50,000', 'IDR')).toBe('50.000');
    expect(groupTypedAmount('50.000,00', 'USD')).toBe('50.000,00');
    expect(groupTypedAmount('50.000,5', 'USD')).toBe('50.000,5');
  });

  it('reads a typed dot as the decimal mark in a currency with cents, unless three digits follow it', () => {
    // An English keypad offers only a dot: typed one key at a time, the dot turns into the comma at once.
    expect(groupTypedAmount('612.', 'USD')).toBe('612,');
    expect(groupTypedAmount('612,4', 'USD')).toBe('612,4');
    expect(groupTypedAmount('612,48', 'USD')).toBe('612,48');
    // Pasted whole.
    expect(groupTypedAmount('612.48', 'USD')).toBe('612,48');
    expect(groupTypedAmount('612.4', 'USD')).toBe('612,4');
    expect(groupTypedAmount('4321.7', 'USD')).toBe('4.321,7');
    expect(groupTypedAmount('4.321.7', 'USD')).toBe('4.321,7');
    expect(groupTypedAmount('4,321.75', 'USD')).toBe('4.321,75');
    expect(groupTypedAmount('$ 73.06', 'USD')).toBe('73,06');
    // Three digits after a dot are a thousands group, as the field writes them.
    expect(groupTypedAmount('4.321', 'USD')).toBe('4.321');
    expect(groupTypedAmount('4.3217', 'USD')).toBe('43.217');
    expect(groupTypedAmount('4.321.', 'USD')).toBe('4.321,');
    // No more cents than the currency has.
    expect(groupTypedAmount('612,489', 'USD')).toBe('612,48');
    // A dot typed after the comma adds nothing.
    expect(groupTypedAmount('612,4.', 'USD')).toBe('612,4');
    // A three-decimal currency: three digits after a dot still group.
    expect(groupTypedAmount('5.25', 'KWD')).toBe('5,25');
    expect(groupTypedAmount('5.250', 'KWD')).toBe('5.250');
    // A currency without cents is as it was: a dot only groups.
    expect(groupTypedAmount('612.48', 'IDR')).toBe('61.248');
    expect(groupTypedAmount('612.', 'IDR')).toBe('612');
  });

  it('cuts the cents a figure cannot keep in the currency its field moved to', () => {
    // To a currency without cents: the whole units stay as typed, the cents go.
    expect(fitTypedCents('612,48', 'IDR')).toBe('612');
    expect(fitTypedCents('4.321,7', 'IDR')).toBe('4.321');
    expect(fitTypedCents('612,', 'IDR')).toBe('612');
    expect(fitTypedCents('612.48', 'IDR')).toBe('612');
    expect(fitTypedCents('-612,48', 'IDR')).toBe('-612');
    // A thousands group is not cents.
    expect(fitTypedCents('4.321', 'IDR')).toBe('4.321');
    expect(fitTypedCents('4321', 'IDR')).toBe('4321');
    // To one with cents: as typed, cut to its cents.
    expect(fitTypedCents('4.321', 'USD')).toBe('4.321');
    expect(fitTypedCents('5,125', 'USD')).toBe('5,12');
    expect(fitTypedCents('5,125', 'KWD')).toBe('5,125');
    expect(fitTypedCents('', 'IDR')).toBe('');
    // A sum still being typed is the field's to work out.
    expect(fitTypedCents('85+15,5', 'IDR')).toBe('85+15,5');
  });

  it('never makes a decimal out of a dot when characters were only taken away', () => {
    // The last 1 of "7.531" deleted: 753, not 7,53.
    expect(groupTypedAmount('7.53', 'USD', '7.531')).toBe('753');
    expect(groupTypedAmount('17.531.46', 'USD', '17.531.462')).toBe('1.753.146');
    // A digit taken from the middle.
    expect(groupTypedAmount('7.31', 'USD', '7.531')).toBe('731');
    // Cents deleted keep their comma.
    expect(groupTypedAmount('7.531,4', 'USD', '7.531,46')).toBe('7.531,4');
    // Typing more is not deleting: the dot just typed is still the decimal mark.
    expect(groupTypedAmount('753.', 'USD', '753')).toBe('753,');
    expect(groupTypedAmount('7.53', 'USD', '7.5')).toBe('7,53');
  });

  it('takes more or fewer decimals than the currency has when the field asks for them', () => {
    // The one rupiah amount that takes cents (a charge of 12.500,30).
    expect(groupTypedAmount('12500,30', 'IDR', undefined, 2)).toBe('12.500,30');
    expect(groupTypedAmount('12500.3', 'IDR', undefined, 2)).toBe('12.500,3');
    expect(groupTypedAmount('12.500', 'IDR', undefined, 2)).toBe('12.500');
    expect(groupTypedAmount('12500,305', 'IDR', undefined, 2)).toBe('12.500,30');
    // Without the override the rupiah still takes none.
    expect(groupTypedAmount('12500,30', 'IDR')).toBe('1.250.030');
  });
});

describe('a figure with decimals of its own, as it is typed', () => {
  it('groups the whole part and keeps every decimal after a comma', () => {
    expect(groupTypedNumber('16250')).toBe('16.250');
    expect(groupTypedNumber('16250,5')).toBe('16.250,5');
    expect(groupTypedNumber('16.250,5')).toBe('16.250,5');
    expect(groupTypedNumber('0,0000613')).toBe('0,0000613');
    expect(groupTypedNumber(',5')).toBe('0,5');
    expect(groupTypedNumber('007')).toBe('7');
    expect(groupTypedNumber('')).toBe('');
    expect(groupTypedNumber('5000000')).toBe('5.000.000');
  });

  it('reads a dot just typed as the decimal mark, and the dots it grouped with as thousands', () => {
    expect(groupTypedNumber('16.', '16')).toBe('16,');
    expect(groupTypedNumber('16.250.', '16.250')).toBe('16.250,');
    // A digit typed after a grouped figure: its dots stay thousands, though one dot with four digits after it would be a decimal pasted.
    expect(groupTypedNumber('16.2505', '16.250')).toBe('162.505');
    expect(groupTypedNumber('1.6250', '1.625')).toBe('16.250');
    // A digit typed in the middle.
    expect(groupTypedNumber('16.2950', '16.250')).toBe('162.950');
    // Characters taken away never make a decimal of a dot.
    expect(groupTypedNumber('16.50', '16.250')).toBe('1.650');
    // A dot typed after the comma adds nothing.
    expect(groupTypedNumber('16,5.', '16,5')).toBe('16,5');
  });

  it('reads a figure pasted or given whole as parseUnits does: one dot not followed by three digits is the decimal mark', () => {
    expect(groupTypedNumber('16250.5')).toBe('16.250,5');
    expect(groupTypedNumber('16250.5', '')).toBe('16.250,5');
    expect(groupTypedNumber('16.250')).toBe('16.250');
    expect(groupTypedNumber('1.000.000')).toBe('1.000.000');
    expect(groupTypedNumber('0.0000613')).toBe('0,0000613');
    expect(groupTypedNumber('.', '16.250')).toBe('0,');
  });

  it('keeps no more decimals than it is given, and none for a count', () => {
    expect(groupTypedNumber('1843,2715999', undefined, 6)).toBe('1.843,271599');
    expect(groupTypedNumber('5000000', undefined, 0)).toBe('5.000.000');
    expect(groupTypedNumber('5000,5', undefined, 0)).toBe('5.000');
    expect(groupTypedNumber('50.', '50', 0)).toBe('50');
    expect(groupTypedNumber('1.000.0005', '1.000.000', 0)).toBe('10.000.005');
  });

  it('gives a rate that parseRate reads back exactly once its marks are made plain', () => {
    const plain = (face: string) => face.replace(/\./g, '').replace(',', '.');
    expect(parseRate(plain(groupTypedNumber('16250')))).toBe(16250);
    expect(parseRate(plain(groupTypedNumber('16250,5')))).toBe(16250.5);
    expect(parseRate(plain(groupTypedNumber('0.0000613')))).toBe(0.0000613);
  });
});

describe('groupTypedRate', () => {
  it('groups the whole part as typed and keeps the decimals a rate has, written with a comma', () => {
    expect(groupTypedRate('16250')).toBe('16.250');
    expect(groupTypedRate('16.250,5')).toBe('16.250,5');
    expect(groupTypedRate('16250.5')).toBe('16.250,5');
    expect(groupTypedRate('1.')).toBe('1,');
    expect(groupTypedRate('1,0856')).toBe('1,0856');
    expect(groupTypedRate('0,0000571')).toBe('0,0000571');
  });
  it('a dot before three digits groups, as in an amount; deleting never turns one into the decimal', () => {
    expect(groupTypedRate('1.234')).toBe('1.234');
    expect(groupTypedRate('1.23', '1.234')).toBe('123');
  });
  it('is kept plain, so every rate reader reads the same rate, and shown grouped', async () => {
    const { parseRate } = await import('../src/index');
    for (const [typed, rate] of [['16250', 16250], ['16250.5', 16250.5], ['1.0856', 1.0856], ['15800,25', 15800.25]] as const) {
      expect(parseRate(plainRate(groupTypedRate(typed)))).toBe(rate);
    }
    expect(shownRate('16250.5')).toBe('16.250,5');
    expect(shownRate('16250')).toBe('16.250');
    expect(shownRate('')).toBe('');
  });
  it('one keystroke after another: 1, 16, … 16250, then a dot and a 5', () => {
    let plain = '';
    for (const key of '16250.5') plain = typedRate(shownRate(plain) + key, plain);
    expect(plain).toBe('16250.5');
    expect(shownRate(plain)).toBe('16.250,5');
    // Deleting the 5 and the decimal mark gives back the whole figure.
    plain = typedRate('16.250,', plain);
    plain = typedRate('16.250', plain);
    expect(plain).toBe('16250');
  });
});
