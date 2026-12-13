// Baut das Frontend nach dist/: gebündeltes JS + CSS mit Hash im Namen, Schriften, index.html.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const out = 'dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const result = await build({
  entryPoints: ['src/web/main.tsx'],
  bundle: true,
  minify: true,
  sourcemap: false,
  format: 'esm',
  target: ['es2022', 'safari15'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  write: false,
  logLevel: 'warning',
});
const js = result.outputFiles[0].contents;
const css = readFileSync('src/web/styles.css');
const h = (b) => createHash('sha256').update(b).digest('hex').slice(0, 10);
const jsName = `app.${h(js)}.js`;
const cssName = `app.${h(css)}.css`;
writeFileSync(`${out}/${jsName}`, js);
writeFileSync(`${out}/${cssName}`, css);
cpSync('src/web/public', out, { recursive: true });

writeFileSync(`${out}/index.html`, `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="description" content="Turnierplaner: Spielplan, Live-Ergebnisse, Tabellen und Endrunde">
<title>Turnier</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/${cssName}">
</head>
<body>
<div id="app"></div>
<noscript>Bitte JavaScript aktivieren.</noscript>
<script type="module" src="/${jsName}"></script>
</body>
</html>
`);
console.log(`Gebaut: ${jsName} (${(js.length / 1024).toFixed(0)} kB), ${cssName}`);
