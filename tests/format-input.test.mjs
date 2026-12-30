import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeDecimalInput } from '../src/utils/format.js';

describe('sanitizeDecimalInput — numbers-only input guard', () => {
  it('strips letters and symbols, keeping digits only', () => {
    assert.equal(sanitizeDecimalInput('12abc3'), '123');
    assert.equal(sanitizeDecimalInput('₪ 250'), '250');
    assert.equal(sanitizeDecimalInput('-50'), '50');
    assert.equal(sanitizeDecimalInput('hello'), '');
    assert.equal(sanitizeDecimalInput(''), '');
  });

  it('converts Arabic-Indic/Persian digits and separators to ASCII', () => {
    assert.equal(sanitizeDecimalInput('١٢٣٫٥'), '123.5');
    assert.equal(sanitizeDecimalInput('۱۲۳'), '123');
  });

  it('allows at most one decimal separator and caps fractional digits', () => {
    assert.equal(sanitizeDecimalInput('12..5'), '12.5');
    assert.equal(sanitizeDecimalInput('12.56', { maxDecimals: 1 }), '12.5');
    assert.equal(sanitizeDecimalInput('.5', { maxDecimals: 1 }), '0.5');
    assert.equal(sanitizeDecimalInput('.', { maxDecimals: 1 }), '0.');
    assert.equal(sanitizeDecimalInput('10.5abc', { maxDecimals: 1 }), '10.5');
  });

  it('handles comma decimals and grouped thousands safely', () => {
    assert.equal(sanitizeDecimalInput('12,5', { maxDecimals: 1 }), '12.5');
    assert.equal(sanitizeDecimalInput('1,234.5 ₪', { maxDecimals: 1 }), '1234.5');
    assert.equal(sanitizeDecimalInput('1,234', { maxDecimals: 1 }), '1234');
    assert.equal(sanitizeDecimalInput('1,234,567', { maxDecimals: 1 }), '1234567');
  });

  it('rejects decimals entirely when maxDecimals is 0', () => {
    assert.equal(sanitizeDecimalInput('10.5abc', { maxDecimals: 0 }), '10');
    assert.equal(sanitizeDecimalInput('1234', { maxDecimals: 0 }), '1234');
  });

  it('keeps one decimal for money and up to three for quantities', () => {
    assert.equal(sanitizeDecimalInput('24.75', { maxDecimals: 1 }), '24.7');
    assert.equal(sanitizeDecimalInput('1.2345', { maxDecimals: 3 }), '1.234');
  });
});
