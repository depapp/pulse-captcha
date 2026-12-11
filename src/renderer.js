'use strict';

const {
    SmartSpectraSDK, ProcessingStatus, ValidationCode,
    breathingMetrics, cardioMetrics, faceMetrics,
} = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { PulseCheck, BreathSync, ExpressionHold, StareDown, CONTEMPT, HAPPY } = require('./signals');

const params = new URLSearchParams(location.hash.slice(1));
const API_KEY = params.get('key') || '';
const DEV_VIDEO = params.get('video');
const DEV_ROUNDS = params.get('rounds');
const BREATH_PERIOD_SEC = 6;
const $ = (id) => document.getElementById(id);

const VALIDATION_HINTS = {
    [ValidationCode.kNoFaceFound]: 'I cannot see a face. Sit in front of the camera.',
    [ValidationCode.kMultipleFacesFound]: 'One human at a time, please.',
    [ValidationCode.kFaceNotCentered]: 'Move your face to the middle of the picture.',
    [ValidationCode.kTooDark]: 'It is too dark. Turn on a light.',
    [ValidationCode.kTooBright]: 'It is too bright. Move away from the light.',
    [ValidationCode.kChestNotVisible]: 'Lean back so your chest is in the picture.',
    [ValidationCode.kCameraTuning]: 'The camera is adjusting. Hold still.',
    [ValidationCode.kExcessiveMotion]: 'Hold still.',
    [ValidationCode.kFaceTooClose]: 'Move back a little.',
    [ValidationCode.kFaceTooFar]: 'Move a little closer.',
    [ValidationCode.kFaceTooHigh]: 'Move down a little.',
    [ValidationCode.kFaceTooLow]: 'Move up a little.',
};

const TERMS = [
    'TERMS AND CONDITIONS. By keeping your eyes open you agree to keep your eyes open.',
    '1. You confirm you are a carbon-based life form, or at least a convincing one.',
    '2. You will not hold a photograph of a human in front of the camera. We checked. It has no pulse.',
    '3. Blinking during this paragraph voids the warranty on this paragraph.',
    '4. Any resemblance to a real security product is accidental and regrettable.',
    '5. Nobody has ever read this far. If you have, you are probably a robot.',
    '6. Your heartbeat stays on this computer. We do not want it. We have our own.',
].join('<br><br>');

// Each round: label, spoken instruction, and how it turns live metrics into pass/fail.
const ROUNDS = {
    pulse: {
        label: 'Show a heartbeat',
        say: 'Sit still and look at the camera. I am checking that you have a pulse. This takes about twenty seconds.',
        timeoutSec: 75,
        make: () => new PulseCheck(),
        onPulse: (check, reading) => check.feed(reading),
        pass: (check) => `Pulse found: ${Math.round(check.bpm)} beats per minute. A photo would have failed here.`,
        fail: 'I could not find a steady pulse. Hold still in good light and try again.',
    },
    breath: {
        label: 'Breathe with the line',
        say: 'Breathe in as the dot and the tone go up, and out as they come down. Three slow breaths in time will do it, and one off breath is forgiven.',
        timeoutSec: 80,
        make: () => new BreathSync({ periodSec: BREATH_PERIOD_SEC }),
        onBreathSample: (check, t, v) => check.feed(t, v),
        progress: (check) => {
            const gap = check.lastGapSec;
            const note = gap === null || check.intervals.at(-1) ? ''
                : gap < BREATH_PERIOD_SEC ? ' Last breath was too fast, slow down.' : ' Last breath was too slow.';
            return `Breaths in time: ${check.matched} of ${check.needed}.${note}`;
        },
        pass: () => 'Three breaths in time. Bots are bad at this.',
        fail: 'Your breathing did not match the pace. Follow the dot or the tone and try again.',
    },
    smile: {
        label: 'Smile on request',
        say: 'Give the camera a big smile, teeth and all. It does not have to be sincere.',
        timeoutSec: 30,
        make: () => new ExpressionHold(HAPPY),
        onExpression: (check, t, scores) => check.feed(t, scores),
        progress: (check) => (check.top === CONTEMPT
            ? 'That reads as contempt. Fair, but I asked for a smile. Show some teeth.' : ''),
        pass: () => 'Smile detected. Noted in your file.',
        fail: 'No smile detected. Try a bigger one.',
    },
    stare: {
        label: "Don't blink at the terms",
        say: 'Read the terms and conditions for eight seconds without blinking.',
        timeoutSec: 20,
        make: () => new StareDown({ durationSec: 8 }),
        onTick: (check, t) => check.feed(t, false),
        onBlink: (check, t) => check.feed(t, true),
        progress: (check) => `Eyes open: ${Math.min(8, check.elapsed).toFixed(1)} of 8.0 seconds`,
        failed: (check) => check.blinked,
        pass: () => 'Eight seconds without blinking. Suspicious, but you have a pulse, so I will allow it.',
        fail: 'You blinked. Very human of you, but those are the terms.',
    },
};

const state = {
    sdk: null, mode: 'standard', order: [], index: 0, check: null,
    deadline: 0, waiting: false, blinks: 0, lastBlinkTs: 0,
    bpm: null, breathRate: null, lastTraceTs: 0, trace: [], startedAt: 0,
};

const now = () => performance.now() / 1000;
const round = () => ROUNDS[state.order[state.index]];

function speak(text) {
    if (state.mode !== 'accessible' || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

function instruct(text) {
    $('instruction').textContent = text;
    speak(text);
}

// --- Breathing pacer: a moving dot plus a tone that rises on the in-breath. ---
const pacer = { ctx: null, osc: null, gain: null };

function startPacer() {
    $('pacer').hidden = false;
    if (pacer.ctx) return;
    pacer.ctx = new AudioContext();
    pacer.osc = pacer.ctx.createOscillator();
    pacer.gain = pacer.ctx.createGain();
    pacer.gain.gain.value = state.mode === 'accessible' ? 0.12 : 0.04;
    pacer.osc.connect(pacer.gain).connect(pacer.ctx.destination);
    pacer.osc.start();
}

function stopPacer() {
    $('pacer').hidden = true;
    if (!pacer.ctx) return;
    pacer.osc.stop();
    pacer.ctx.close();
    pacer.ctx = null;
}

function drawPacer() {
    if (!pacer.ctx) return;
    const level = (1 - Math.cos((2 * Math.PI * now()) / BREATH_PERIOD_SEC)) / 2; // 0 = out, 1 = in
    const track = $('pacer').clientHeight - 26;
    $('pacer-dot').style.bottom = `${3 + level * track}px`;
    pacer.osc.frequency.value = 180 + level * 160;
}

function drawTrace() {
    const canvas = $('trace');
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (state.trace.length < 2) return;
    const values = state.trace.map((s) => s.v);
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    const t0 = state.trace[0].t;
    const dur = state.trace.at(-1).t - t0 || 1;
    g.strokeStyle = '#1a73e8';
    g.lineWidth = 2;
    g.beginPath();
    state.trace.forEach((s, i) => {
        const x = ((s.t - t0) / dur) * canvas.width;
        const y = canvas.height - 6 - ((s.v - min) / span) * (canvas.height - 12);
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.stroke();
}

// --- Round flow ---
function renderRounds() {
    $('rounds').innerHTML = '';
    state.order.forEach((id, i) => {
        const li = document.createElement('li');
        li.textContent = ROUNDS[id].label;
        li.className = i < state.index ? 'done' : i === state.index ? 'active' : '';
        $('rounds').append(li);
    });
}

function beginRound() {
    const r = round();
    state.check = r.make();
    state.deadline = now() + r.timeoutSec;
    state.waiting = false;
    $('retry').hidden = true;
    renderRounds();
    instruct(r.say);
    if (state.order[state.index] === 'breath') startPacer(); else stopPacer();
    const terms = state.order[state.index] === 'stare';
    $('terms').hidden = !terms;
    if (terms) {
        $('terms-text').innerHTML = TERMS;
        $('terms-text').animate([{ top: '100%' }, { top: '-260%' }], { duration: 20000 });
    }
}

function finishRound(passed) {
    const r = round();
    state.waiting = true;
    stopPacer();
    $('terms').hidden = true;
    if (!passed) {
        instruct(r.fail);
        $('retry').hidden = false;
        $('retry').focus();
        return;
    }
    instruct(r.pass(state.check));
    state.index += 1;
    renderRounds();
    setTimeout(() => (state.index < state.order.length ? beginRound() : succeed()), 2600);
}

function evaluate() {
    if (state.waiting || !state.check) return;
    const r = round();
    if (state.check.passed) finishRound(true);
    else if ((r.failed && r.failed(state.check)) || now() > state.deadline) finishRound(false);
    else if (r.progress) $('hint').textContent = r.progress(state.check);
}

function tick() {
    if (state.sdk) requestAnimationFrame(tick);
    drawPacer();
    if (!state.waiting && state.check && round().onTick) round().onTick(state.check, now());
    evaluate();
}

// --- SDK wiring ---
function handleMetrics(metrics) {
    const r = state.waiting ? {} : round();

    for (const reading of metrics.cardio?.pulseRate ?? []) {
        state.bpm = reading.value;
        $('r-pulse').textContent = reading.value ? Math.round(reading.value) : '--';
        if (r.onPulse) r.onPulse(state.check, reading);
    }
    const rate = metrics.breathing?.rate?.at(-1);
    if (rate?.value) {
        state.breathRate = rate.value;
        $('r-breath').textContent = Math.round(rate.value);
    }
    for (const sample of metrics.breathing?.upperTrace ?? []) {
        const ts = Number(sample.timestamp) / 1e6;
        if (ts <= state.lastTraceTs) continue;
        state.lastTraceTs = ts;
        state.trace.push({ t: ts, v: sample.value });
        if (state.trace.length > 450) state.trace.shift();
        if (r.onBreathSample) r.onBreathSample(state.check, ts, sample.value);
    }
    drawTrace();
    for (const blink of metrics.face?.blinking ?? []) {
        const ts = Number(blink.timestamp) / 1e6;
        if (ts <= state.lastBlinkTs) continue;
        // One blink spans several samples and can flicker, so count it once.
        if (blink.detected && ts - state.lastBlinkTs > 0.4) {
            state.blinks += 1;
            $('r-blinks').textContent = state.blinks;
            if (r.onBlink) r.onBlink(state.check, now());
        }
        if (blink.detected) state.lastBlinkTs = ts;
    }
    for (const expression of metrics.face?.expression ?? []) {
        const happy = (expression.scores ?? []).find((s) => s.type === HAPPY);
        $('r-smile').textContent = happy ? `${Math.round(happy.confidence)}%` : '--';
        if (r.onExpression) r.onExpression(state.check, now(), expression.scores);
    }
    evaluate();
}

async function devVideoStream() {
    const video = document.createElement('video');
    video.src = DEV_VIDEO;
    video.muted = true;
    video.loop = true;
    await video.play();
    $('source-note').hidden = false;
    return video.captureStream();
}

async function start(mode) {
    Object.assign(state, {
        mode, index: 0, blinks: 0, trace: [], lastTraceTs: 0, bpm: null, breathRate: null,
        order: DEV_ROUNDS ? DEV_ROUNDS.split(',')
            : mode === 'accessible' ? ['pulse', 'breath'] : ['pulse', 'breath', 'smile', 'stare'],
        startedAt: now(),
    });
    document.body.classList.toggle('accessible', mode === 'accessible');
    $('consent').hidden = true;
    $('game').hidden = false;
    $('checkbox').classList.add('busy');
    $('stop').focus();

    if (!API_KEY) {
        instruct('No API key found. Put SMARTSPECTRA_API_KEY in the .env file and restart.');
        return;
    }
    const sdk = new SmartSpectraSDK({
        apiKey: API_KEY,
        requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
        enableTelemetry: false,
    });
    state.sdk = sdk;
    sdk.on('streamAvailable', (stream) => {
        $('preview').srcObject = stream;
        $('preview').play().catch(() => {});
    });
    sdk.on('validationStatus', (code) => {
        const hint = VALIDATION_HINTS[code] || '';
        if (code !== ValidationCode.kOk && $('hint').textContent !== hint) speak(hint);
        if (code !== ValidationCode.kOk || !round()?.progress) $('hint').textContent = hint;
    });
    sdk.on('metrics', (buf) => handleMetrics(decodeMetrics(buf)));
    sdk.on('error', (code, message) => {
        instruct(`The SmartSpectra SDK reported a problem: ${message}`);
        state.waiting = true;
    });
    sdk.on('processingStatus', (status) => {
        if (status === ProcessingStatus.kRunning && !state.check) {
            beginRound();
            tick();
        }
    });
    instruct('Starting the camera.');
    if (DEV_VIDEO) {
        const stream = await devVideoStream();
        $('preview').srcObject = stream;
        sdk.useMediaStream(stream);
    }
    await sdk.start();
}

async function shutdown() {
    const sdk = state.sdk;
    state.sdk = null;
    state.check = null;
    stopPacer();
    window.speechSynthesis?.cancel();
    $('checkbox').classList.remove('busy');
    $('challenge').hidden = true;
    $('preview').srcObject = null;
    if (sdk) {
        await sdk.stop().catch(() => {});
        sdk.destroy();
    }
}

async function succeed() {
    const seconds = Math.round(now() - state.startedAt);
    const summary = `Verified human in ${seconds} seconds: ${Math.round(state.bpm)} beats per minute` +
        (state.breathRate ? `, ${Math.round(state.breathRate)} breaths per minute` : '') +
        (state.mode === 'standard' ? `, ${state.blinks} blinks, one smile.` : '.');
    speak(`You passed. ${summary} The camera is now off.`);
    await shutdown();
    $('checkbox').textContent = '✓';
    $('checkbox').setAttribute('aria-checked', 'true');
    $('checkbox').disabled = true;
    $('captcha-label').textContent = 'You are not a robot';
    $('receipt').textContent = `${summary} These numbers were not saved and disappear when you close the window.`;
    $('receipt').hidden = false;
    $('submit').disabled = false;
    $('submit').focus();
}

$('checkbox').addEventListener('click', () => {
    $('challenge').hidden = false;
    $('consent').hidden = false;
    $('game').hidden = true;
    $('start-standard').focus();
});
$('start-standard').addEventListener('click', () => start('standard'));
$('start-accessible').addEventListener('click', () => start('accessible'));
$('decline').addEventListener('click', shutdown);
$('stop').addEventListener('click', shutdown);
$('retry').addEventListener('click', beginRound);
$('submit').addEventListener('click', () => {
    $('submit').textContent = 'Welcome, human';
    $('submit').disabled = true;
});
