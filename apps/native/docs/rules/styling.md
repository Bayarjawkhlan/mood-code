# Native styling

Styles are inline objects with colours from the theme. No Tailwind, NativeWind or `StyleSheet.create`.

## Colours and theme

- `useTheme()` (`src/theme/use-theme.ts`) returns the palette for the colour scheme and the chosen theme. The
  appearance setting overrides the system's scheme in `_layout.tsx`.
- `src/theme/palette.ts` holds every colour, including syntax, terminal and project colours. A new colour is added to
  both palettes and mapped from the desktop's tokens in `src/theme/themes.ts`. Every theme family, Mood (the default)
  included, is built from `packages/themes`, which `pnpm themes` writes with the desktop's CSS; `PALETTES` only
  backs a family that has no variant for a scheme.
- The identity aliases `rail`, `panel`, `raise`, `line`, `line2`, `fg2`, `signal`, `ok`, `warn` and `bad` are derived
  like the desktop's `globals.css`. Corners are `RADIUS` (3) and borders `HAIRLINE` from `src/theme/identity.ts`;
  only true circles stay round.
- Take colours from the palette, not literals; white on a coloured surface and the camera screen are fine.

## Text and icons

- Text is `Txt` (`src/components/text.tsx`) with a `variant`, `weight` and `tone`.
- The interface font is IBM Plex Sans and code, numbers, paths and labels are IBM Plex Mono. A weight is a separate
  font family from `FONTS`, so don't set `fontWeight` on it. Code uses `FONTS.mono`; `variant='label'` is the small
  uppercase mono label.
- A thread or run status is `StatusRing` (`src/components/status-ring.tsx`), not a spinner or a dot. Buttons are
  `Button` (`src/components/button.tsx`): primary is ink, secondary outlined.
- Icons are `Icon` (`src/components/icon.tsx`): each name maps to an SF Symbol and a Material symbol. Add a new one to
  that map.

## Native controls

- Prefer the platform's own: action sheets and alerts, form sheets with grabbers (set in `_layout.tsx`),
  `RefreshControl`, SF Symbols, and `@expo/ui` for menus, pickers and toggles.
- A menu opened from a button is `MenuView` from `@expo/ui/community/menu` (SwiftUI `Menu`, Compose dropdown). Its
  trigger is a plain `View`, not a `Pressable`: on iOS SwiftUI owns the tap. Filter chips are `FilterMenu`.
- Glass surfaces are `Glass`, `GlassCircle` and `GlassCapsule` (`src/components/glass.tsx`), which fall back to a solid
  surface where liquid glass is not available.
- A `Pressable` has an `accessibilityRole`, an `accessibilityLabel` when it is only an icon, and a `hitSlop` when small.

## Safe areas and keyboard

- Use `useSafeAreaInsets()`; there is no `SafeAreaView`.
- `ScreenHeader` floats over the content: pad the content with `useHeaderInset()`.
- Screens with a text field use `KeyboardAvoidingView` (padding on iOS) and `useKeyboardVisible()` to drop the bottom
  inset while the keyboard is up.
- In a form sheet, put the header inside the `ScrollView`: the sheet stretches the scroll view over a sibling above it.
