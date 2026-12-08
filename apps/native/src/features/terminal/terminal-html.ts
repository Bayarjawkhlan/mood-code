import { fitJs, xtermCss, xtermJs } from '@/features/terminal/xterm-assets.generated'
import type { Palette } from '@/theme/palette'

export type TerminalMessage =
  | { type: 'ready'; cols: number; rows: number }
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }

export function terminalHtml(colors: Palette['terminal'], fontSize: number) {
  const theme = JSON.stringify({ ...colors, selectionBackground: colors.selection })
  return `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>${xtermCss}
html, body { margin: 0; height: 100%; background: ${colors.background}; overflow: hidden; }
#terminal { position: absolute; inset: 6px 4px 0 8px; }
.xterm-viewport { overscroll-behavior: none; }
</style>
</head>
<body>
<div id="terminal"></div>
<script>${xtermJs}</script>
<script>${fitJs}</script>
<script>
(function () {
  var post = function (message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)) };
  var term = new Terminal({
    fontFamily: 'Menlo, monospace',
    fontSize: ${fontSize},
    lineHeight: 1.15,
    cursorBlink: true,
    scrollback: 5000,
    convertEol: false,
    theme: ${theme}
  });
  var fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(document.getElementById('terminal'));
  fit.fit();
  term.onData(function (data) { post({ type: 'input', data: data }) });
  term.onResize(function (size) { post({ type: 'resize', cols: size.cols, rows: size.rows }) });
  var timer = null;
  window.addEventListener('resize', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { fit.fit() }, 80);
  });
  window.moodTerminal = {
    write: function (data) { term.write(data) },
    focus: function () { term.focus() },
    blur: function () { term.blur() },
    fit: function () { fit.fit() }
  };
  post({ type: 'ready', cols: term.cols, rows: term.rows });
})();
</script>
</body>
</html>`
}
