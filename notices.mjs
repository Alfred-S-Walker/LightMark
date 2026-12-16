import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
const read = (file) => readFileSync(file, 'utf8')
const notes = ['LightMark · Third-party notices']
notes.push(read('src/brands/SOURCES.txt'))
for (const [folder, pkg] of Object.entries(JSON.parse(read('package-lock.json')).packages)) {
  if (!folder || pkg.dev) continue
  const name = folder.split('node_modules/').pop()
  const license = readdirSync(folder).find((n) => /^licen[sc]e(\.|$)/i.test(n))
  let text = license
    ? read(folder + '/' + license)
    : read(folder + '/README.md')
        .split('## License')
        .pop()
  if (name === 'jszip') text = text.split('GPL version 3')[0]
  if (name === 'pako')
    text +=
      '\n' +
      read(folder + '/lib/zlib/deflate.js')
        .split('var utils')[0]
        .split('\n')
        .slice(2)
        .join('\n')
  notes.push(name + ' ' + pkg.version + '\n' + text.trim())
}
writeFileSync(
  'THIRD-PARTY-NOTICES.txt',
  notes.join('\n\n----------------------------------------------------------\n\n') + '\n',
)
