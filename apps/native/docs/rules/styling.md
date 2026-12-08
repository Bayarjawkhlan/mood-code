# Native styling

Styles are inline objects with colours from the theme. No Tailwind, NativeWind or `StyleSheet.create`.

## Colours and theme

- `useTheme()` (`src/theme/use-theme.ts`) returns the palette for the colour scheme and the chosen theme. The
  appearance setting overrides the system's scheme in `_layout.tsx`.
- `src/theme/palette.ts` holds every colour, including syntax, terminal and project colours. A new colour is added to
  both palettes and mapped from the desktop's tokens in `src/theme/themes.ts`. The default theme uses these palettes
  as they are; the others are built from `packages/themes`, which `pnpm themes` writes with the desktop's CSS.
- Take colours from the palette, not literals; white on a coloured surface and the camera screen are fine.

## Text and icons

- Text is `Txt` (`src/components/text.tsx`) with a `variant`, `weight` and `tone`.
- The font is DM Sans. A weight is a separate font family from `FONTS`, so don't set `fontWeight` on it. Code uses
  `FONTS.mono`.
- Icons are `Icon` (`src/components/icon.tsx`): each name maps to an SF Symbol and a Material symbol. Add a new one to
  that map.

## Native controls

- Prefer the platform's own: action sheets and alerts, form sheets with grabbers (set in `_layout.tsx`),
  `RefreshControl`, SF Symbols, and `@expo/ui` for menus, pickers and toggles.
- A menu opened from a button is `MenuView` from `@expo/ui/community/menu` (SwiftUI `Menu`, Compose dropdown). Its
  trigger is a plain `View`, not a `Pressable`: on iOS SwiftUI owns the tap. Filter chips are `FilterMenu`.
- Glass surfaces are `Glass`, `GlassCircle` and `GlassCapsule` (`src/components/glass.tsx`), which fall back to a solid
  surface where liquid glass is not available.
- Rounded cards use `borderCurve: 'continuous'`.
- A `Pressable` has an `accessibilityRole`, an `accessibilityLabel` when it is only an icon, and a `hitSlop` when small.

## Safe areas and keyboard

- Use `useSafeAreaInsets()`; there is no `SafeAreaView`.
- `ScreenHeader` floats over the content: pad the content with `useHeaderInset()`.
- Screens with a text field use `KeyboardAvoidingView` (padding on iOS) and `useKeyboardVisible()` to drop the bottom
  inset while the keyboard is up.
- In a form sheet, put the header inside the `ScrollView`: the sheet stretches the scroll view over a sibling above it.
