import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { emptyProgramme } from '../shared/teachingProgramme';
import { defaultProgrammePresentation } from '../shared/programmePresentation';
import type { CurriculumVersion } from '../shared/curriculum';
import { Almacen } from '../server/store';
import { exportProgramme } from '../server/exportProgramme';
import { exportarExamenMoodle, rutaExportadoExamen } from '../server/exportarExamen';
import { AI_DISCLOSURE, AI_KEYWORD, giftComment, markdownFrontMatter, withVisibleNotice } from '../server/aiProvenance';

const curriculum: CurriculumVersion = { id: 'fixture', activatedAt: '2026-12-01', profile: { stage: 'eso', territory: 'Galicia', academicYear: '2026-2027', subject: 'Fixture', course: '1', scope: 'course', model: 'general', qualification: '', moduleCode: '' }, elements: [], sources: [], links: [], completenessReviewed: true };
const dirBin = path.resolve('resources-bin', process.platform === 'win32' ? 'win' : 'linux');
const ai = { aiAssisted: true, visibleNotice: false };

test('text formats carry the marker only when AI took part; the visible notice is opt-in', () => {
  assert.equal(markdownFrontMatter(undefined), '');
  assert.equal(markdownFrontMatter({ aiAssisted: false, visibleNotice: true }), '');
  assert.match(markdownFrontMatter(ai), /^---\ngenerator: "Didavero [^"]+"\nai_generated: true\n/);
  assert.match(giftComment(ai), /^\/\/ .*inteligencia artificial/);
  assert.equal(withVisibleNotice('Body', ai), 'Body');
  assert.match(withVisibleNotice('Body', { aiAssisted: true, visibleNotice: true }), /Body\n\n---\n\n\*Contiene contenido generado/);
  assert.equal(withVisibleNotice('Body', { aiAssisted: false, visibleNotice: true }), 'Body');
});

test('Word, LibreOffice, PDF and Markdown programme exports carry machine-readable AI metadata', { skip: !existsSync(path.join(dirBin, process.platform === 'win32' ? 'pandoc.exe' : 'pandoc')) }, async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-provenance-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const storage = new Almacen(path.join(directory, 'data')); await storage.iniciar();
  const subject = await storage.crearAsignatura({ nombre: 'Provenance fixture' });
  const programme = emptyProgramme(curriculum);
  programme.title = 'Marked programme';
  programme.researchedSections = [{ id: 'section', title: 'Section', description: '', mandatory: false, sourceIds: [], text: 'Generated body.' }];

  const word = await exportProgramme(storage, subject.id, programme, curriculum, 'docx', { dirBin, provenance: ai });
  const docx = await JSZip.loadAsync(word.content);
  const custom = await docx.file('docProps/custom.xml')!.async('string');
  assert.match(custom, /name="AIGenerated"><vt:lpwstr>true</);
  assert.ok(custom.includes(AI_DISCLOSURE));
  assert.match(await docx.file('[Content_Types].xml')!.async('string'), /\/docProps\/custom\.xml/);
  assert.match(await docx.file('_rels/.rels')!.async('string'), /custom-properties/);
  assert.doesNotMatch(await docx.file('word/document.xml')!.async('string'), /Contiene contenido generado/);

  const odt = await JSZip.loadAsync((await exportProgramme(storage, subject.id, programme, curriculum, 'odt', { dirBin, provenance: ai })).content);
  assert.match(await odt.file('meta.xml')!.async('string'), /<meta:user-defined meta:name="AIGenerated">true<\/meta:user-defined>/);
  assert.equal(Object.keys(odt.files)[0], 'mimetype');

  for (const presentation of [undefined, { ...defaultProgrammePresentation(), fontFamily: process.platform === 'linux' ? 'Liberation Sans' : 'Arial' }]) {
    const pdf = (await exportProgramme(storage, subject.id, { ...programme, presentation }, curriculum, 'pdf', { dirBin, provenance: ai })).content.toString('latin1');
    assert.match(pdf, new RegExp(`<pdf:Keywords>[^<]*${AI_KEYWORD}`));
    assert.match(pdf, /dc:description>.*inteligencia artificial/s);
  }

  const markdown = (await exportProgramme(storage, subject.id, programme, curriculum, 'md', { provenance: { aiAssisted: true, visibleNotice: true } })).content.toString('utf8');
  assert.match(markdown, /^---\ngenerator:/);
  assert.match(markdown.trimEnd(), /\*Contiene contenido generado[^*]+\*$/);

  // A programme written entirely by hand is not marked.
  const manual = await JSZip.loadAsync((await exportProgramme(storage, subject.id, programme, curriculum, 'docx', { dirBin, provenance: { aiAssisted: false, visibleNotice: true } })).content);
  assert.doesNotMatch(await manual.file('docProps/custom.xml')?.async('string') ?? '', /AIGenerated/);
  assert.doesNotMatch((await exportProgramme(storage, subject.id, programme, curriculum, 'pdf', { dirBin, provenance: { aiAssisted: false, visibleNotice: false } })).content.toString('latin1'), new RegExp(AI_KEYWORD));
});

test('Moodle GIFT exports start with an ignorable provenance comment', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-gift-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const storage = new Almacen(path.join(directory, 'data')); await storage.iniciar();
  const subject = await storage.crearAsignatura({ nombre: 'GIFT fixture' });
  const exam = { id: 'exam', titulo: 'Synthetic exam', opciones: { documentos: [], fuentesAsignatura: [], tipos: {}, dificultad: 'media', total: 10, duracion: 55 }, estado: 'listo', creado: '', actualizado: '',
    preguntas: [{ id: 'q1', tipo: 'corta', enunciado: 'Synthetic question?', respuestas: ['Answer'], explicacion: '', puntos: 1 }] } as never;
  await fs.mkdir(storage.dirExamen(subject.id, 'exam'), { recursive: true });
  const exported = await exportarExamenMoodle(storage, subject.id, exam);
  const text = await fs.readFile(rutaExportadoExamen(storage, subject.id, 'exam', exported.nombre), 'utf8');
  assert.match(text, /^\/\/ Contiene contenido generado/);
  assert.match(text, /Synthetic question/);
});
