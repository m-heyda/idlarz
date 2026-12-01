import test from 'node:test';
import assert from 'node:assert/strict';
import { MERCHANT_CUSTOM_MAX, amountText, useUiStore } from '../../src/stores/uiStore';
import { parseAmount } from '../../src/utils/formatters';

// IDL-401: the slider writes the amount as text; 12 characters cut a 1.5T amount (13 digits) to a tenth.

test('the merchant amount text keeps trillion-scale amounts whole', () => {
	for (const n of [999_999_999_999, 1_500_000_000_000, 123_456_789_012_345, 4e20]) {
		useUiStore.getState().setMerchantCustom(amountText(n));
		const kept = useUiStore.getState().merchantCustom;
		assert.equal(parseAmount(kept), n, `${n} -> "${kept}"`);
	}
	assert.ok(MERCHANT_CUSTOM_MAX >= 22);
});

test('amountText is plain digits, never an exponent, and empty for nothing', () => {
	assert.equal(amountText(1_500_000_000_000.7), '1500000000000');
	assert.equal(/e/i.test(amountText(3e21)), false);
	assert.equal(amountText(0), '');
	assert.equal(amountText(NaN), '');
});
