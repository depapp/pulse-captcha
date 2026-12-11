'use strict';

// Pure signal logic for the four rounds. No DOM and no SDK, so it can be unit tested.

const CONTEMPT = 2;
const HAPPY = 5;
const NEUTRAL = 6;

/** Round 1: a pulse counts once the SDK reports it as stable a few times in a row. */
class PulseCheck {
    constructor({ needed = 2, min = 40, max = 180 } = {}) {
        Object.assign(this, { needed, min, max, streak: 0, bpm: null });
    }

    feed(reading) {
        const plausible = reading.value >= this.min && reading.value <= this.max;
        this.streak = plausible && reading.stable ? this.streak + 1 : 0;
        if (plausible) this.bpm = reading.value;
        return this.passed;
    }

    get passed() {
        return this.streak >= this.needed;
    }
}

/**
 * Round 2: the player breathes with a pacer. A breath is in time when the gap between
 * two peaks of the chest trace is close to the pacer period. Comparing periods, not
 * phase, keeps this independent of the SDK's processing delay. One off breath is
 * forgiven: the round passes on `needed` in-time breaths out of the last `needed + 1`.
 */
class BreathSync {
    constructor({ periodSec = 6, tolerance = 0.3, needed = 3, halfWindowSec = 1.2, rangeWindowSec = 12 } = {}) {
        Object.assign(this, { periodSec, tolerance, needed, halfWindowSec, rangeWindowSec });
        this.samples = [];
        this.peaks = [];
        this.intervals = [];
        this.lastGapSec = null;
    }

    feed(tSec, value) {
        this.samples.push({ t: tSec, v: value });
        while (this.samples.length && tSec - this.samples[0].t > this.rangeWindowSec) this.samples.shift();
        this.#detectPeak(tSec);
        return this.passed;
    }

    #detectPeak(now) {
        // A sample is a peak once we have seen halfWindowSec of signal after it and
        // nothing in the window around it is higher.
        const candidate = this.samples.findLast((s) => now - s.t >= this.halfWindowSec);
        if (!candidate) return;
        const lastPeak = this.peaks.at(-1);
        if (lastPeak !== undefined && candidate.t - lastPeak <= this.halfWindowSec) return;
        const around = this.samples.filter((s) => Math.abs(s.t - candidate.t) <= this.halfWindowSec);
        if (around.some((s) => s.v > candidate.v)) return;
        const values = this.samples.map((s) => s.v);
        const range = Math.max(...values) - Math.min(...values);
        const dip = candidate.v - Math.min(...around.map((s) => s.v));
        if (range === 0 || dip < 0.15 * range) return;

        if (lastPeak !== undefined) {
            this.lastGapSec = candidate.t - lastPeak;
            const off = Math.abs(this.lastGapSec - this.periodSec) / this.periodSec;
            this.intervals.push(off <= this.tolerance);
        }
        this.peaks.push(candidate.t);
    }

    get matched() {
        return this.intervals.slice(-(this.needed + 1)).filter(Boolean).length;
    }

    get passed() {
        return this.matched >= this.needed;
    }
}

/** Round 3: hold an expression for a moment. The SDK scores expressions from 0 to 100. */
class ExpressionHold {
    constructor(type, { threshold = 50, holdSec = 0.7 } = {}) {
        Object.assign(this, { type, threshold, holdSec, since: null, passed: false, top: null });
    }

    feed(tSec, scores) {
        const score = (scores || []).find((s) => s.type === this.type);
        this.top = (scores || []).reduce((a, b) => (b.confidence > (a?.confidence ?? 0) ? b : a), null)?.type ?? null;
        const on = !!score && score.confidence >= this.threshold;
        if (!on) this.since = null;
        else if (this.since === null) this.since = tSec;
        if (on && tSec - this.since >= this.holdSec) this.passed = true;
        return this.passed;
    }
}

/** Round 4: keep your eyes open for a set time. Any blink fails the attempt. */
class StareDown {
    constructor({ durationSec = 8 } = {}) {
        Object.assign(this, { durationSec, start: null, elapsed: 0, blinked: false });
    }

    feed(tSec, blinkDetected) {
        if (this.start === null) this.start = tSec;
        if (this.blinked) return false;
        this.elapsed = tSec - this.start;
        if (blinkDetected) this.blinked = true;
        return this.passed;
    }

    get passed() {
        return !this.blinked && this.elapsed >= this.durationSec;
    }
}

module.exports = { PulseCheck, BreathSync, ExpressionHold, StareDown, CONTEMPT, HAPPY, NEUTRAL };
