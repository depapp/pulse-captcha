'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PulseCheck, BreathSync, ExpressionHold, StareDown, CONTEMPT, HAPPY } = require('../src/signals');

test('pulse needs consecutive stable, plausible readings', () => {
    const check = new PulseCheck();
    check.feed({ value: 70, stable: true });
    assert.equal(check.feed({ value: 71, stable: false }), false);
    assert.equal(check.feed({ value: 72, stable: true }), false);
    assert.equal(check.feed({ value: 73, stable: true }), true);
    assert.equal(new PulseCheck({ needed: 1 }).feed({ value: 0, stable: true }), false);
});

function breathe(sync, periodSec, seconds) {
    for (let t = 0; t <= seconds; t += 1 / 15) sync.feed(t, Math.sin((2 * Math.PI * t) / periodSec));
}

test('breathing at the pacer period passes', () => {
    const sync = new BreathSync({ periodSec: 6 });
    breathe(sync, 6.3, 30);
    assert.equal(sync.passed, true);
});

test('breathing twice as fast as the pacer fails', () => {
    const sync = new BreathSync({ periodSec: 6 });
    breathe(sync, 3, 40);
    assert.equal(sync.passed, false);
});

test('one off breath is forgiven, steady fast breathing is not', () => {
    const sync = new BreathSync({ periodSec: 6 });
    let t = 0;
    for (const period of [6, 6, 3, 6, 6]) {
        for (let p = 0; p < period; p += 1 / 15, t += 1 / 15) sync.feed(t, Math.sin((2 * Math.PI * p) / period));
    }
    assert.equal(sync.passed, true);
    const fast = new BreathSync({ periodSec: 6 });
    breathe(fast, 4, 60);
    assert.equal(fast.passed, false);
});

test('a flat signal has no breaths', () => {
    const sync = new BreathSync();
    for (let t = 0; t < 40; t += 0.1) sync.feed(t, 1);
    assert.equal(sync.peaks.length, 0);
});

test('smile must be held', () => {
    const hold = new ExpressionHold(HAPPY);
    hold.feed(0, [{ type: HAPPY, confidence: 90 }]);
    hold.feed(0.5, [{ type: HAPPY, confidence: 20 }]);
    assert.equal(hold.feed(1.2, [{ type: HAPPY, confidence: 90 }]), false);
    assert.equal(hold.feed(2.0, [{ type: HAPPY, confidence: 90 }]), true);
});

test('one blink fails the stare, none passes', () => {
    const blinker = new StareDown({ durationSec: 3 });
    blinker.feed(0, false);
    blinker.feed(1, true);
    assert.equal(blinker.feed(4, false), false);
    const starer = new StareDown({ durationSec: 3 });
    starer.feed(0, false);
    assert.equal(starer.feed(3.1, false), true);
});

test('a tight-lipped smile is reported as contempt, not a pass', () => {
    const hold = new ExpressionHold(HAPPY);
    hold.feed(0, [{ type: CONTEMPT, confidence: 85 }, { type: HAPPY, confidence: 15 }]);
    assert.equal(hold.feed(2, [{ type: CONTEMPT, confidence: 85 }, { type: HAPPY, confidence: 15 }]), false);
    assert.equal(hold.top, CONTEMPT);
});
