# Native conventions

## Naming and functions

- Files are kebab-case, components PascalCase, named exports. Route files use `export default`, as Expo Router needs.
- Components and helpers are `function` declarations (the desktop uses arrow functions; keep each app's style).
- Props that take callbacks are `onX`; a local handler is named for what it does (`chooseProject`, `confirmForget`).
- Import app code through `@/`. Images are loaded with a relative `require`.

## Component order

1. Theme, safe area insets and route params.
2. Store selectors: one per value, never the whole store.
3. Refs and local state.
4. Effects, only to sync with something outside React.
5. Derived values and handlers.
6. Early returns.
7. JSX.

## Data and errors

- Talk to the desktop with `request()` from `@/connection/session`, or a function in `@/connection/sync`.
- Show a failed action with `Alert.alert` and `errorMessage(error)`.
- Change a store through the functions its file exports; a plain field with none is set with `setState`.
- Hide what the desktop can't do with `useCapability`.

## Platform

- Check the platform with `process.env.EXPO_OS`, or `Platform.select` for a value. There are no `.ios` or `.android`
  files.
- Long lists use `FlatList`, with memoized rows when rows are costly.
- A choice known before the tap is a native menu ([styling](styling.md#native-controls)). A list fetched on the tap, or
  a confirmation, is `showActions` from `@/lib/action-sheet`: an action sheet on iOS, an alert on Android.

## Text

The app is in English and German: every user-visible string follows [translations](i18n.md).
