# Pulse CAPTCHA

A CAPTCHA that checks you have a pulse. Tick "I'm not a robot" and prove it with your body: the webcam reads your heartbeat, breathing and face through the [Presage SmartSpectra SDK](https://smartspectra.presagetech.com/).

It is a toy. It is not real bot protection and not a medical device.

## The rounds

| Round | Signal | You pass when |
| --- | --- | --- |
| Show a heartbeat | Pulse rate | The SDK reports two stable pulse readings in a row |
| Breathe with the line | Chest breathing trace | Three of the last four breaths match the 6 second pacer |
| Smile on request | Expressions | A clear smile is held for most of a second |
| Don't blink at the terms | Blinking | Eight seconds pass with no blink |

**Accessible mode** runs only the first two rounds. Every instruction is spoken, the breathing pacer is also a tone that rises and falls, and everything works from the keyboard. It needs no reading, typing, mouse or facial movement.

## Setup

Needs Node.js 20 or newer and a webcam. Supported: macOS on Apple silicon, Windows x64, Linux x64 and arm64.

```bash
git clone https://github.com/depapp/pulse-captcha.git
cd pulse-captcha
npm install
cp .env.example .env   # then paste your API key into .env
npm start
```

Get an API key at [physiology.presagetech.com](https://physiology.presagetech.com/auth/register). On macOS, allow camera access for the terminal you start it from.

Sit facing the camera in good light with your face and upper chest in the picture.

## How it uses SmartSpectra

- `main.js` binds the SDK to the window with `bindSmartSpectraIpc`.
- `src/renderer.js` creates the renderer `SmartSpectraSDK`, requests the breathing, cardio and face metric groups, and passes each `metrics` event to the current round. `validationStatus` events become on-screen and spoken hints such as "move back a little".
- `src/signals.js` holds the pass and fail rules for each round as plain classes, tested in `test/` with `npm test`.

## Consent and data handling

- The camera stays off until you agree on the consent screen, and you can stop at any time.
- Video is processed on your computer by the SDK. This app does not save or send frames or readings.
- The SDK contacts Presage to validate the API key. Its diagnostic telemetry is turned off (`enableTelemetry: false`).
- Readings live in memory only and are gone when the check or the window closes.
- No account, no analytics, no AI service.

## Development without a camera

```bash
PULSE_CAPTCHA_VIDEO=file:///path/to/face.mp4 npm start
```

plays a recorded clip instead of the webcam and labels the picture as a recording. `PULSE_CAPTCHA_ROUNDS=pulse,smile` picks which rounds run. On a Linux machine without a GPU, install `mesa-vulkan-drivers`.
