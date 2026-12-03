import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { quickReadTool } from '../src/server/quick-mcp.server.ts'
import { quickProofHeader, quickReadTargetName } from '../src/server/quick-gateway.server.ts'

const destination = process.argv[2]
if (!destination) throw new Error('Provide a private output directory.')
const outDir = resolve(destination)
await mkdir(outDir, { recursive: true, mode: 0o700 })
const entry = Object.fromEntries(Object.entries({
  'interceptor': '../src/aws/quick-read-interceptor.ts',
  'target': '../src/aws/quick-read-target.ts',
  'case-adapter': '../../../services/supervisor/src/case-adapter.ts',
}).map(([name, path]) => [name, fileURLToPath(new URL(path, import.meta.url))]))

await build({
  configFile: false, publicDir: false, ssr: { noExternal: ['jose'] },
  build: {
    ssr: true, outDir, emptyOutDir: false, target: 'node24', minify: false,
    rolldownOptions: { input: entry, output: { entryFileNames: '[name].mjs', chunkFileNames: 'chunks/[name]-[hash].mjs' } },
  },
})

const { name, description, inputSchema: { type, properties, required } } = quickReadTool
await writeFile(resolve(outDir, 'target-schema.json'), JSON.stringify({
  name: quickReadTargetName, metadataConfiguration: { allowedRequestHeaders: [quickProofHeader] },
  toolSchema: [{ name, description, inputSchema: { type, properties, required } }],
}, null, 2) + '\n', { mode: 0o600 })
