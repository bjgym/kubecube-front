import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

// Restrict the check to literal UI copy. Identifiers, API data, examples and
// typed values may contain Chinese in either language.
const messages = JSON.parse(readFileSync('src/shell/i18n/locales/messages.en.json', 'utf8'))
const messageFunctions = new Set(['msg', 'currentMessage', 'sessionMessage'])
const problems = []
for (const name of readdirSync('src', { recursive: true })) {
  if (!/\.tsx?$/.test(name) || /\.test\.|^api[\\/]mock[\\/]/.test(name)) continue
  const source = readFileSync(join('src', name), 'utf8')
  if (!/\p{Script=Han}/u.test(source) && !source.includes('msg(')) continue
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest)
  function check(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && messageFunctions.has(node.expression.text)) {
      const key = node.arguments[0]
      if (key && ts.isStringLiteralLike(key) && !Object.hasOwn(messages, key.text)) problems.push(name + ' · ' + key.text)
    }
    const literal = ts.isJsxText(node) ? node : ts.isJsxAttribute(node) && node.initializer
    if (literal && (ts.isJsxText(literal) || ts.isStringLiteral(literal)) && /\p{Script=Han}/u.test(literal.text)) {
      problems.push(name + ' · ' + literal.text.trim())
    }
    ts.forEachChild(node, check)
  }
  check(file)
}

if (problems.length) {
  console.error('Missing English translations or untranslated JSX')
  for (const problem of problems) console.error(problem)
  process.exitCode = 1
} else {
  console.log('check-i18n: ok')
}
