// Mood Code sends the file's text on stdin and takes the formatted text from stdout.
// Exit with a code other than 0 and Mood Code leaves the file alone and shows stderr.
let text = ''
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk

const lines = text.split('\n').map((line) => line.trimEnd())
process.stdout.write(`${lines.join('\n').trimEnd()}\n`)
