// 데모에 실리는 라이브러리와 글꼴의 라이선스 원문을 public/licenses.txt로 모은다. node scripts/make-licenses.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
const packages = ['react', 'react-dom', 'scheduler', 'fflate', 'papaparse', 'xlsx', 'lucide-react', 'pretendard']

const sections = packages.map((name) => {
  const { version, license } = JSON.parse(read(`../node_modules/${name}/package.json`))
  // pretendard 패키지에는 라이선스 파일이 없어 같은 버전의 저장소에서 받은 원문을 쓴다.
  const text = name === 'pretendard' ? read('./pretendard-license.txt') : read(`../node_modules/${name}/LICENSE`)
  return `${'='.repeat(72)}\n${name} ${version} (${license})\n${'='.repeat(72)}\n\n${text}\n`
})
writeFileSync(new URL('../public/licenses.txt', import.meta.url), sections.join('\n\n'))
console.log(`${packages.length}개를 public/licenses.txt에 모았습니다.`)
