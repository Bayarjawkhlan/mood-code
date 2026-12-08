# Native animation

Motion uses **Reanimated 4** (worklets on the UI thread), **Gesture Handler 3** and **`expo-haptics`**. The web's Motion and GSAP are not used in this app.

## Rules

- Animate on the UI thread: `useSharedValue`, `useAnimatedStyle`, `withTiming`, `withSpring`, layout animations (`entering`, `exiting`, `LinearTransition`). Never drive an animation from `setState` in a loop or `setInterval`.
- Animate `transform` and `opacity`. Animating `width`, `height`, `top`, margins or padding re-runs layout every frame; use `scale`/`translate` or a layout animation instead.
- With the React Compiler, read and write shared values with `.get()` and `.set()`, not `.value`.
- Derive animated values with `useDerivedValue`; respond to scroll with `useAnimatedScrollHandler`.
- Gestures use `GestureDetector` with `Gesture.Pan()`, `Gesture.Tap()`; keep their callbacks worklets and call JS with `scheduleOnRN` (react-native-worklets) only when needed.
- Pass static colours to animated styles (read them once with `useTheme`), not platform colour objects.
- Something that appears or disappears inside a screen (a search field, a banner, a notice) fades with `appear` and
  `disappear` from `src/lib/motion.ts`, and the content that moves because of it gets `reflow`.
- Durations: 150 ms for press and toggle feedback, 250 ms for elements entering or leaving, 350–400 ms for sheets and screens. Springs for things the finger moved; timing for state changes.

## Reduced motion

Reanimated animations default to `ReduceMotion.System`: with the system setting on, they jump to the end. Keep that default. For custom loops (a pulsing skeleton, an autoplaying carousel) check `useReducedMotion()` and stop them.

## Haptics

- `Haptics.selectionAsync()` for selection changes (tab switch, settings toggle, language or theme choice).
- `Haptics.impactAsync(Light)` for a press that commits something small.
- `Haptics.notificationAsync(Success | Error)` for outcomes (password changed, wrong code).
- Fire haptics on user actions only, once per action, never on screen mount or in lists while scrolling.

## Screen transitions

Use the native stack's transitions (`animation`, `presentation: 'formSheet' | 'modal'`) rather than custom ones; they match each platform and run natively.
