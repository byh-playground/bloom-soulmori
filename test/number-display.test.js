import test from 'node:test';
import assert from 'node:assert/strict';
import { integerText, formatStat } from '../src/ui/numbers.js';

test('integer UI hides float noise without hiding small, real changes', () => {
    const shield = 5.2 + 8.3 / 2 + 9.3 / 2;
    const damage = 28 - shield;
    assert.equal(damage, 13.999999999999998);
    assert.equal(integerText(-damage, { small: true }), '−14');
    assert.equal(formatStat('shield', shield), '+14');
    assert.equal(formatStat('crit', 0.044), '+4%p');
    assert.equal(formatStat('crit', 0.002), '+1%p 미만');
    assert.equal(integerText(-0.15, { small: true }), '−1 미만');
    assert.equal(integerText(-0, { signed: true }), '0');
});
