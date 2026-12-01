import { describe, expect, it } from 'vitest';
import { parseGroupedMajor } from '../src/index';
import { fundBuy, fundNavText, fundSell, fundUnitsMicro, fundUnitsText, fitTypedCents, groupTypedAmount, groupTypedNumber, groupTypedRate, refaceTypedAmount, plainRate, shownRate, typedRate, parsePriceMicro, parseRate, parseUnits, sellBasisMinor } from '../src/index';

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

/** Each key added to what the field shows, as a person types it: what the field shows after the last key. */
const typeAmount = (keys: string, currency: string, places?: number) => {
  let face = '';
  for (const key of keys) face = groupTypedAmount(face + key, currency, face, places);
  return face;
};
const typeNumber = (keys: string, places?: number) => {
  let face = '';
  for (const key of keys) face = groupTypedNumber(face + key, face, places);
  return face;
};

describe('a dot typed by hand (ruling, 1 Dec 2026): the decimal point where there are cents, ignored where there are none', () => {
  it('in rupiah a dot is the field’s own: "250.000" is two hundred and fifty thousand, never 250', () => {
    expect(typeAmount('250.000', 'IDR')).toBe('250.000');
    expect(parseGroupedMajor(typeAmount('250.000', 'IDR'), 'IDR')).toBe(250_000);
    // A rupiah field that takes cents keeps the comma for them; a dot there is still the field's.
    expect(typeAmount('250.000', 'IDR', 2)).toBe('250.000');
    expect(typeAmount('12500,30', 'IDR', 2)).toBe('12.500,30');
  });

  it('in dollars a dot is the decimal point: "1.5" is 1,50 and "1.500" is 1,50 too', () => {
    expect(typeAmount('1.5', 'USD')).toBe('1,5');
    expect(parseGroupedMajor(typeAmount('1.5', 'USD'), 'USD')).toBe(150);
    expect(typeAmount('1.500', 'USD')).toBe('1,50');
    expect(typeAmount('2400.00', 'USD')).toBe('2.400,00');
    // After the field grouped a figure, a dot typed at its end is still the decimal point.
    expect(typeAmount('1500.25', 'USD')).toBe('1.500,25');
    // A second decimal mark is ignored, a dot or a comma.
    expect(typeAmount('1.5.2', 'USD')).toBe('1,52');
    expect(typeAmount('1,5,2', 'USD')).toBe('1,52');
    expect(typeAmount('1,5.2', 'USD')).toBe('1,52');
  });




});

describe('an amount as it is typed: the field puts the dots in, a comma is the decimal mark', () => {
  it('groups digits as they come', () => {
    expect(typeAmount('5000000', 'IDR')).toBe('5.000.000');
    expect(typeAmount('007', 'IDR')).toBe('7');
    expect(typeAmount('612,48', 'USD')).toBe('612,48');
    // No more cents than the currency has.
    expect(typeAmount('612,489', 'USD')).toBe('612,48');
  });

  it('a dot typed in a whole-unit currency is ignored; in dollars it is the decimal point', () => {
    expect(typeAmount('1.630.000', 'IDR')).toBe('1.630.000');
    expect(typeAmount('612.48', 'USD')).toBe('612,48');
    expect(typeAmount('612.', 'USD')).toBe('612,');
    // A dot after the comma adds nothing.
    expect(typeAmount('612,4.', 'USD')).toBe('612,4');
  });

  it('a whole-unit currency keeps the comma and two digits after it, and they never join the whole (finding 2)', () => {
    expect(typeAmount('250,00', 'IDR')).toBe('250,00');
    expect(parseGroupedMajor(typeAmount('250,00', 'IDR'), 'IDR')).toBe(250);
    // Cents that are not nought are refused when the figure is read: never 25.075.
    expect(typeAmount('250,75', 'IDR')).toBe('250,75');
    expect(() => parseGroupedMajor(typeAmount('250,75', 'IDR'), 'IDR')).toThrow();
    expect(typeAmount('250,755', 'JPY')).toBe('250,75');
  });

  it('a field that takes cents in a whole-unit currency takes two', () => {
    expect(typeAmount('12500,30', 'IDR', 2)).toBe('12.500,30');
    expect(typeAmount('12500,305', 'IDR', 2)).toBe('12.500,30');
  });

  it('never makes a decimal out of a dot when characters were only taken away', () => {
    expect(groupTypedAmount('7.53', 'USD', '7.531')).toBe('753');
    expect(groupTypedAmount('7.31', 'USD', '7.531')).toBe('731');
    expect(groupTypedAmount('7.531,4', 'USD', '7.531,46')).toBe('7.531,4');
    expect(groupTypedAmount('', 'USD', '7')).toBe('');
  });

  it('reads a paste whole, as parseMajor reads it, and refuses one it cannot read', () => {
    expect(groupTypedAmount('1,500.00', 'IDR', '', undefined, true)).toBe('1.500');
    expect(groupTypedAmount('1,500.00', 'USD', '', undefined, true)).toBe('1.500,00');
    expect(groupTypedAmount('1.500,00', 'USD', '', undefined, true)).toBe('1.500,00');
    expect(groupTypedAmount('Rp 1.500.000', 'IDR', '', undefined, true)).toBe('1.500.000');
    expect(groupTypedAmount('50.000,00', 'IDR', '', undefined, true)).toBe('50.000');
    expect(groupTypedAmount('$ 73.06', 'USD', '', undefined, true)).toBe('73,06');
    // Pasted over what was there.
    expect(groupTypedAmount('2400.00', 'USD', '12,50', undefined, true)).toBe('2.400,00');
    // Cents a rupiah cannot hold: refused, the field keeps what it had.
    expect(groupTypedAmount('1.500,75', 'IDR', '12', undefined, true)).toBe('12');
  });

  it('a first key into a field with no previous text is the digit it is, not a figure with cents', () => {
    let face = groupTypedAmount('2', 'USD');
    expect(face).toBe('2');
    for (const key of '00') face = groupTypedAmount(face + key, 'USD', face);
    expect(face).toBe('200');
    expect(groupTypedAmount('1500', 'USD', '')).toBe('1.500');
  });

  it('reads a figure given whole (no previous text) the same way', () => {
    expect(groupTypedAmount('1234.56', 'USD')).toBe('1.234,56');
    expect(groupTypedAmount('20700000', 'IDR')).toBe('20.700.000');
    expect(groupTypedAmount('1234,56', 'USD')).toBe('1.234,56');
    expect(groupTypedAmount('', 'IDR')).toBe('');
  });
});

describe('a price or a count as it is typed', () => {
  it('a price groups as typed, its decimals after a comma (finding 1, as P2-I1 has it since)', () => {
    expect(typeNumber('1843,2715', 6)).toBe('1.843,2715');
    expect(typeNumber('1843,27159999', 6)).toBe('1.843,271599');
    expect(typeNumber('0,5', 6)).toBe('0,5');
    expect(typeNumber('1843000', 6)).toBe('1.843.000');
    expect(parsePriceMicro(typeNumber('1843000', 6), 'IDR')).toBe(1_843_000_000_000);
  });


  it('a pasted price is read whole by parseUnits, or refused (finding 4)', () => {
    expect(groupTypedNumber('1,500.00', '', 6, true)).toBe('');
    expect(groupTypedNumber('1,500.00', '12', 6, true)).toBe('12');
    expect(groupTypedNumber('1.843,27', '', 6, true)).toBe('1.843,27');
    expect(groupTypedNumber('16250.5', '', 6, true)).toBe('16.250,5');
    expect(groupTypedNumber('1.500.000', '', 6, true)).toBe('1.500.000');
  });

  it('a count is whole: a comma takes no digits after it, and nothing joins the whole', () => {
    expect(typeNumber('5000000', 0)).toBe('5.000.000');
    expect(typeNumber('50,5', 0)).toBe('50,');
    expect(typeNumber('50.5', 0)).toBe('505');
  });
});

describe('re-review, 1 Dec 2026: typing is told from pasting by the input event, and prices take a dot as decimals', () => {
  it('a selection replaced by one key is read in the field’s marks, not as a paste: "34" of US$1.234 replaced by 5 is 125', () => {
    expect(groupTypedAmount('1.25', 'USD', '1.234')).toBe('125');
    expect(parseGroupedMajor(groupTypedAmount('1.25', 'USD', '1.234'), 'USD')).toBe(12_500);
    // A whole figure typed over a selection (or filled in) is typed too, the dot rule applied to what came in.
    expect(groupTypedAmount('1000.00', 'USD', '12,50')).toBe('1.000,00');
    expect(groupTypedAmount('80.000', 'IDR', '5')).toBe('80.000');
    // The comma of the selection replaced goes with it, so a new one may come in.
    expect(groupTypedAmount('12.5', 'USD', '12,34')).toBe('12,5');
  });

  it('only a paste is read whole by parseMajor', () => {
    expect(groupTypedAmount('1,500.00', 'IDR', '', undefined, true)).toBe('1.500');
    expect(groupTypedAmount('1,500.00', 'USD', '7', undefined, true)).toBe('1.500,00');
    expect(groupTypedAmount('Rp 1.500.000', 'IDR', '', undefined, true)).toBe('1.500.000');
    expect(groupTypedAmount('1.500,75', 'IDR', '12', undefined, true)).toBe('12');
  });

  it('a price takes a typed dot as its decimal mark where it has decimals, and as the field’s own where it has none', () => {
    const price = (keys: string) => {
      let face = '';
      for (const key of keys) face = groupTypedNumber(face + key, face, 6);
      return face;
    };
    expect(price('100.5')).toBe('100,5');
    expect(price('1843.2715')).toBe('1.843,2715');
    // A price with no decimals (an IDX share, rupiah gold: `places` 0) takes the dot as the field's own.
    const whole = (keys: string) => {
      let face = '';
      for (const key of keys) face = groupTypedNumber(face + key, face, 0);
      return face;
    };
    expect(whole('9.775')).toBe('9.775');
    expect(parsePriceMicro(whole('9.775'), 'IDR')).toBe(parsePriceMicro('9775', 'IDR'));
    expect(whole('1.843.000')).toBe('1.843.000');
    expect(parsePriceMicro(whole('1.843.000'), 'IDR')).toBe(1_843_000_000_000);
    expect(parsePriceMicro(price('1843.2715'), 'IDR')).toBe(parsePriceMicro('1.843,2715', 'IDR'));
    // A count keeps no decimals: its dot is the field's own.
    let count = '';
    for (const key of '5.000') count = groupTypedNumber(count + key, count, 0);
    expect(count).toBe('5.000');
    // A paste is read whole.
    expect(groupTypedNumber('1,500.00', '', 6, true)).toBe('');
    expect(groupTypedNumber('1.843,27', '', 6, true)).toBe('1.843,27');
  });

  it('a typed figure moved to another currency is read in the field’s marks: US$1.500 is 1.500 dinar, not 1,5', () => {
    expect(refaceTypedAmount('1.500', 'KWD')).toBe('1.500');
    expect(parseGroupedMajor(refaceTypedAmount('1.500', 'KWD'), 'KWD')).toBe(1_500_000);
    expect(refaceTypedAmount('250,75', 'USD')).toBe('250,75');
    // Cents a currency without them cannot hold go with the comma: 95,50 in rupiah is 95, never 9.550.
    expect(refaceTypedAmount('95,50', 'IDR')).toBe('95');
    expect(refaceTypedAmount('', 'USD')).toBe('');
  });
});

