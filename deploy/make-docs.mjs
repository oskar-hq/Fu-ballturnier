// Bettet deploy/install-host.sh in DEPLOY.md ein, damit beides synchron bleibt: node deploy/make-docs.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const installer = readFileSync(new URL('./install-host.sh', import.meta.url), 'utf8').trimEnd();
if (installer.includes('TURNIER_EOF')) throw new Error('Installer darf TURNIER_EOF nicht enthalten');
const tpl = readFileSync(new URL('./DEPLOY.vorlage.md', import.meta.url), 'utf8');
writeFileSync(new URL('../DEPLOY.md', import.meta.url), tpl.replace('@@INSTALLER@@', () => installer));
console.log('DEPLOY.md geschrieben');
