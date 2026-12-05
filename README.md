# Sky Easel

Paint on the TV by reaching out your arms. A phone or laptop camera tracks your body in the browser (MediaPipe Pose); a straight arm paints, a bent elbow lifts the brush. Hold a hand over a paint pot to pick a colour.

Nothing is uploaded: the camera image stays on the device.

## Pages

- `/` Sky Easel: paint with a straight arm.
- `/blocks/` Body Blocks: each person shows up as a live face bubble and two faint hand circles. A test bench for the shared tracking code.
- `/games/bubble-pop/` Bubble Pop: touch bubbles to pop them, swipe fast to slice them. Up to two players, 60-second rounds. Also playable with touch.

## Building blocks

`lib/body-tracker.js` holds the reusable parts: `Camera` (back camera, prefers ultra-wide), `loadPose`, `BodyTracker` (face and hand circles per person, smoothed, with stable ids), `fit` (video to screen mapping) and `drawVideoCircle` (a live video cut-out).

`lib/hand-motion.js` is the touch-and-swipe block: hand speed, direction and trails, and `hit()` tells a slow touch from a fast slice (checking the whole path, so quick swipes never skip over things).

`lib/game-kit.js` holds the game pieces: `Sfx` (sounds made on the fly, no audio files), `Particles`, `Popups` (floating score text) and `Round` (waiting, 3-2-1, play, over).
