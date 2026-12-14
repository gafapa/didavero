import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { htmlToText, officialDocumentPart, readOfficialDocument } from '../server/officialDocuments';

const page = `<html><head><title>x</title><script>alert(1)</script></head><body><nav>Menú</nav>
<h2>Anexo II</h2><p>Tecnolog&iacute;a y Digitalizaci&oacute;n</p><ul><li>Criterio 1.1. Definir problemas&nbsp;tecnol&oacute;gicos.</li></ul>
<table><tr><td>A</td><td>B</td></tr></table>${'<p>Relleno de la norma.</p>'.repeat(20)}</body></html>`;

test('HTML becomes literal plain text without scripts or navigation', () => {
  const text = htmlToText(page);
  assert.match(text, /Tecnología y Digitalización/);
  assert.match(text, /- Criterio 1\.1\. Definir problemas tecnológicos\./);
  assert.match(text, /A \| B \|/);
  assert.doesNotMatch(text, /alert|Menú/);
});

test('only official domains are read, the result is cached and served in parts or around a term', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-official-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  let calls = 0;
  const fetcher = (async () => { calls++; return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }); }) as never;
  await assert.rejects(readOfficialDocument('https://example.com/norma', directory, { fetcher }), /dominios oficiales/);
  await assert.rejects(readOfficialDocument('http://www.boe.es/norma', directory, { fetcher }), /dominios oficiales/);
  const url = 'https://www.boe.es/buscar/act.php?id=BOE-A-2022-4975';
  const document = await readOfficialDocument(url, directory, { fetcher });
  await readOfficialDocument(url, directory, { fetcher });
  assert.equal(calls, 1);
  assert.equal(document.kind, 'html');
  assert.match(officialDocumentPart(document), /Fin del documento/);
  const around = officialDocumentPart(document, { buscar: 'tecnologia y digitalizacion' });
  assert.match(around, /--- desde=0 ---/);
  assert.match(around, /Tecnología y Digitalización/);
  assert.match(officialDocumentPart(document, { buscar: 'inexistente' }), /No aparece/);
  assert.match(officialDocumentPart(document, { desde: 30 }), /^FUENTE: [\s\S]*Caracteres 30–/);
});

test('PDFs are read through the PDF extractor and scanned PDFs are rejected', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-official-pdf-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const fetcher = (async () => new Response(Buffer.from('%PDF-1.7 synthetic'))) as never;
  const document = await readOfficialDocument('https://www.xunta.gal/dog/a.pdf', directory, { fetcher, pdf: async () => [{ pagina: 1, texto: 'Criterio 1.1' }, { pagina: 2, texto: 'Saberes' }] });
  assert.equal(document.kind, 'pdf');
  assert.match(document.text, /\[Página 2\]\nSaberes/);
  await assert.rejects(readOfficialDocument('https://www.xunta.gal/dog/b.pdf', directory, { fetcher, pdf: async () => [{ pagina: 1, texto: ' ' }] }), /escaneada/);
});
