/**
 * Opt-in end-to-end qualification with a real AI engine. It starts its own server on an isolated temporary workspace
 * (never the configured user data) and walks the main flows with fictional context:
 *
 *   1. structured curriculum extraction from official sources, then global review and activation;
 *   2. classroom programme: research, full AI proposal, local checks, exports with AI metadata;
 *   3. opposition programme on the same curriculum: research including the call rules, adoption, format application,
 *      AI proposal and checks;
 *   4. short notes: index proposal, approval, drafting, exports with AI metadata;
 *   5. exam from those notes: generation and exports, including Moodle GIFT.
 *
 * Each step is recorded in a receipt with job results, token usage, timings and the checks that passed or failed. A
 * failing step is recorded and later steps that depend on it are skipped; nothing is retried automatically.
 *
 *   node --import tsx scripts/live-qualification.mts --run-live [--engine=claude] [--model=sonnet] [--output=…]
 *     [--subject="Tecnoloxía e Dixitalización"] [--course=2] [--territory=Galicia] [--steps=curriculum,classroom,opposition,notes,exam]
 *
 * Results describe one run of one model on one profile. They are evidence for review, not certification of content
 * quality, legal applicability or pedagogical adequacy.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { crearServidor } from '../server/index';
import { Almacen } from '../server/store';
import { applyProgrammeResearch, programmeIssues } from '../shared/teachingProgramme';
import { activeCurriculum, curriculumIssues, type CurriculumVersion } from '../shared/curriculum';
import { callRuleFieldsWithValue, presentationForCallRules } from '../shared/programmeCallRules';
import { defaultProgrammePresentation } from '../shared/programmePresentation';
import type { Trabajo } from '../shared/tipos';

if (!process.argv.includes('--run-live')) throw new Error('Pass --run-live to authorize actual model calls.');
const argument = (name: string, fallback: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const engine = argument('engine', 'claude'), model = argument('model', 'sonnet');
const today = new Date().toISOString().slice(0, 10);
const output = path.resolve(argument('output', `output/live-qualification-${today}`));
const steps = new Set(argument('steps', 'curriculum,classroom,opposition,notes,exam').split(','));
const profile = { subject: argument('subject', 'Tecnoloxía e Dixitalización'), course: argument('course', '2'), territory: argument('territory', 'Galicia'), stage: 'eso' };
const jobTimeout = Number(argument('job-minutes', '30')) * 60_000;

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-live-')), root = path.join(directory, 'data');
const storage = new Almacen(root); await storage.iniciar();
const settings = path.join(directory, 'settings.json');
await fs.writeFile(settings, JSON.stringify({ carpetaDatos: root, maxSimultaneos: 2, asistenteCompletado: true, motorPorDefecto: engine, modoMotor: engine, perfil: 'equilibrado' }));
// The app's MCP server (sources, calculator, literal official documents), as the desktop app launches it. Build first.
const mcp = path.resolve('dist', 'mcp-fuentes.cjs');
await fs.access(mcp).catch(() => { throw new Error('Run npm run build first: dist/mcp-fuentes.cjs is missing.'); });
const server = await crearServidor({ archivoAjustes: settings, carpetaDatosPorDefecto: root, dirTrabajos: path.join(directory, 'jobs'), mcpFuentes: { comando: process.execPath, args: [mcp] },
  dirBin: path.resolve('resources-bin', process.platform === 'win32' ? 'win' : 'linux'), codexUsageReader: async () => ({ windows: [], updatedAt: 0, unavailable: true }) });
await fs.mkdir(output, { recursive: true });

interface Check { name: string; ok: boolean; detail?: string }
interface Step { name: string; startedAt: string; finishedAt?: string; seconds?: number; jobs: { id: string; title: string; state: string; result?: string; tokens?: unknown; model?: string; seconds: number }[]; checks: Check[]; error?: string; skipped?: string; notes?: Record<string, unknown> }
const receipt = { startedAt: new Date().toISOString(), engine, model, profile, workspace: directory, steps: [] as Step[], finishedAt: '' };
const persist = () => fs.writeFile(path.join(output, 'receipt.json'), JSON.stringify(receipt, null, 2));
const log = (value: unknown) => console.log(JSON.stringify(value));

async function request<T = any>(method: string, suffix: string, body?: unknown): Promise<T> {
  const response = await fetch(server.url + suffix, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${suffix} → ${response.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : undefined as T;
}
async function download(suffix: string, init?: RequestInit) {
  const response = await fetch(server.url + suffix, init);
  if (!response.ok) throw new Error(`Export ${suffix} → ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Jobs already recorded by any step: a failure in one step must not be blamed on the next. */
const recorded = new Set<string>();
/** Wait until every new job of the subject has finished; record them all and fail on any error. */
async function settle(step: Step, subjectId: string) {
  const started = Date.now(); let lastProgress = 0;
  const seen = recorded;
  while (true) {
    const jobs = (await request<Trabajo[]>('GET', '/api/trabajos')).filter(job => job.asignatura === subjectId && !seen.has(job.id));
    const running = jobs.filter(job => ['en-cola', 'ejecutando'].includes(job.estado));
    if (!running.length) {
      for (const job of jobs.sort((a, b) => a.creado - b.creado)) {
        seen.add(job.id);
        step.jobs.push({ id: job.id, title: job.titulo, state: job.estado, result: job.resultado?.slice(0, 2000), tokens: job.tokens, model: job.eventos?.find(event => event.texto.startsWith('Conectado ('))?.texto,
          seconds: Math.round(((job.fin ?? Date.now()) - job.creado) / 1000) });
        log({ step: step.name, job: job.titulo, state: job.estado, result: job.resultado?.slice(0, 300) });
      }
      await persist();
      const failed = jobs.filter(job => job.estado !== 'ok');
      if (failed.length) throw new Error(`Job failed: ${failed.map(job => `${job.titulo}: ${job.resultado ?? job.estado}`).join(' | ')}`);
      return jobs;
    }
    if (Date.now() - started > jobTimeout) throw new Error(`Jobs exceeded ${jobTimeout / 60000} minutes: ${running.map(job => job.titulo).join(', ')}`);
    if (Date.now() - lastProgress > 60_000) { log({ step: step.name, waiting: running.map(job => `${job.titulo}: ${job.eventos?.at(-1)?.texto?.slice(0, 120) ?? ''}`), elapsedSeconds: Math.round((Date.now() - started) / 1000) }); lastProgress = Date.now(); }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}

const done = new Set<string>();
async function run(name: string, needs: string[], body: (step: Step) => Promise<void>) {
  if (!steps.has(name)) return;
  const step: Step = { name, startedAt: new Date().toISOString(), jobs: [], checks: [] };
  receipt.steps.push(step);
  const missing = needs.filter(need => !done.has(need));
  if (missing.length) { step.skipped = `Depends on failed or skipped steps: ${missing.join(', ')}`; log({ step: name, skipped: step.skipped }); await persist(); return; }
  log({ step: name, started: step.startedAt });
  try { await body(step); if (step.checks.every(check => check.ok)) done.add(name); }
  catch (error) { step.error = String((error as Error).stack ?? error).slice(0, 4000); log({ step: name, error: String(error) }); }
  step.finishedAt = new Date().toISOString(); step.seconds = Math.round((Date.parse(step.finishedAt) - Date.parse(step.startedAt)) / 1000);
  log({ step: name, checks: step.checks.filter(check => !check.ok).map(check => check.name), seconds: step.seconds });
  await persist();
}
const check = (step: Step, name: string, ok: boolean, detail?: unknown) => { step.checks.push({ name, ok, ...(detail === undefined ? {} : { detail: typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 2000) }) }); };

/** Machine-readable AI markers, as written by server/aiProvenance.ts. */
async function markers(format: string, content: Buffer) {
  if (format === 'docx') return /name="AIGenerated"><vt:lpwstr>true/.test(await (await JSZip.loadAsync(content)).file('docProps/custom.xml')?.async('string') ?? '');
  if (format === 'odt') return /meta:name="AIGenerated">true/.test(await (await JSZip.loadAsync(content)).file('meta.xml')!.async('string'));
  if (format === 'pdf') return /<pdf:Keywords>[^<]*ai-generated/.test(content.toString('latin1'));
  if (format === 'zip') { const zip = await JSZip.loadAsync(content); const md = Object.keys(zip.files).find(name => name.endsWith('.md')); return !!md && /^---\ngenerator:/.test(await zip.file(md)!.async('string')); }
  if (format === 'md') return /^---\ngenerator:/.test(content.toString('utf8'));
  if (format === 'gift') return content.toString('utf8').startsWith('// Contiene contenido generado');
  return false;
}

const subject = await storage.crearAsignatura({ nombre: profile.subject, etapa: profile.stage, curso: profile.course, comunidad: profile.territory, idioma: 'Castellano',
  destinatarios: 'Alumnado ficticio de prueba', permisos: { imagenesIA: false, imagenesWeb: false, busquedaImagenes: false, moleculas: false } } as never);
const subjectRoute = `/api/asignaturas/${subject.id}`;
let curriculum: CurriculumVersion | undefined;
const context = 'Contexto ficticio para validación: grupo de 24 estudiantes con ritmos diversos, recursos digitales compartidos y aprendizaje cooperativo. No hay datos personales ni un centro real.';

try {
  await run('curriculum', [], async step => {
    await request('POST', `${subjectRoute}/curriculo/buscar`, {});
    await settle(step, subject.id);
    const state = (await request('GET', `${subjectRoute}/curriculo`)).state;
    const draft = state.draft;
    check(step, 'draft saved', !!draft, state);
    if (!draft) return;
    await fs.writeFile(path.join(output, 'curriculum-draft.json'), JSON.stringify(draft, null, 2));
    const counts = Object.fromEntries(['specificCompetence', 'learningOutcome', 'assessmentCriterion', 'contentBlock', 'knowledge'].map(kind => [kind, draft.elements.filter((element: { kind: string }) => element.kind === kind).length]));
    step.notes = { elements: draft.elements.length, counts, sources: draft.sources.map((source: { title: string; url: string }) => `${source.title} ${source.url}`), sourceNotes: draft.sources.map((source: { notes: string }) => source.notes).filter(Boolean) };
    check(step, 'has assessment criteria', counts.assessmentCriterion > 0, counts);
    check(step, 'has content', counts.knowledge + counts.contentBlock > 0, counts);
    const structural = curriculumIssues(draft, { requireReview: false });
    check(step, 'no structural issues', !structural.length, structural.slice(0, 10).map(issue => issue.message));
    // Fictional teacher review: global confirmation as in the UI. This does not verify legal completeness.
    const activated = await request('POST', `${subjectRoute}/curriculo/activar`, { expectedRevision: state.revision, review: { draft, confirmed: true } });
    curriculum = activeCurriculum(activated);
    check(step, 'activated', !!curriculum);
  });

  async function programme(step: Step, purpose: 'classroom' | 'opposition') {
    const collection = `${subjectRoute}/programaciones`;
    const project = await request('POST', collection, { title: `Validación ${purpose === 'opposition' ? 'oposiciones' : 'aula'}`, purpose });
    const base = `${collection}/${project.id}?purpose=${purpose}`, route = (suffix: string) => `${collection}/${project.id}/${suffix}?purpose=${purpose}`;
    let response = await request('GET', base), draft = response.state.draft;
    draft.totalHours = 70; draft.sections.context = context;
    if (purpose === 'opposition') draft.sections.selectionRequirements = `Oposición al cuerpo de profesorado de enseñanza secundaria, especialidad de Tecnología, en ${profile.territory}. Usa la convocatoria vigente más reciente para esa especialidad.`;
    await request('PUT', base, { programme: draft, expectedRevision: response.state.revision });
    await request('POST', route('investigar'), {});
    await settle(step, subject.id);
    response = await request('GET', base);
    const research = response.research.result;
    await fs.writeFile(path.join(output, `${purpose}-research.json`), JSON.stringify(response.research, null, 2));
    check(step, 'research saved', !!research);
    if (!research) return;
    step.notes = { researchStatus: research.status, outline: research.outline.map((item: { title: string }) => item.title), questions: research.questions,
      officialSources: research.sources.filter((source: { kind: string }) => source.kind === 'official').length,
      excerptChecks: research.sources.map((source: { excerptCheck?: { status: string } }) => source.excerptCheck?.status ?? 'none') };
    check(step, 'outline has sections', research.outline.length >= 3, research.outline.length);
    check(step, 'cites official sources', research.sources.some((source: { kind: string }) => source.kind === 'official'));
    draft = applyProgrammeResearch(response.state.draft, research, response.research.revision);
    if (purpose === 'opposition') {
      step.notes.callRules = research.callRules ?? null;
      check(step, 'call rules researched', !!research.callRules, research.questions);
      if (research.callRules) {
        check(step, 'call identified', !!research.callRules.call);
        check(step, 'call rules have values', callRuleFieldsWithValue(research.callRules).length > 0, research.callRules);
        check(step, 'call rules adopted by the draft', JSON.stringify(draft.callRules) === JSON.stringify(research.callRules));
        draft.presentation = presentationForCallRules(research.callRules, defaultProgrammePresentation());
      }
    }
    const saved = await request('PUT', base, { programme: draft, expectedRevision: response.state.revision });
    await request('POST', route('generar'), { expectedRevision: saved.revision, instructions: 'Redacta una programación operativa y concreta, sin texto de relleno. No inventes la convocatoria ni acuerdos del centro. Mantén explícitas las cuestiones pendientes.' });
    await settle(step, subject.id);
    response = await request('GET', base);
    const generated = response.state.draft;
    await fs.writeFile(path.join(output, `${purpose}-programme.json`), JSON.stringify(response, null, 2));
    const issues = programmeIssues(generated, response.curriculum);
    const hours = generated.units.reduce((sum: number, unit: { hours: number }) => sum + unit.hours, 0);
    Object.assign(step.notes, { units: generated.units.length, activities: generated.units.reduce((count: number, unit: { activityPlan?: unknown[] }) => count + (unit.activityPlan?.length ?? 0), 0), hours, issues });
    check(step, 'units generated', generated.units.length > 0);
    check(step, 'hours add up', Math.abs(hours - generated.totalHours) <= 0.01, { hours, total: generated.totalHours });
    check(step, 'every researched section written', generated.researchedSections.every((section: { text: string }) => section.text.trim().length > 40));
    const criteria = response.curriculum.elements.filter((element: { kind: string }) => element.kind === 'assessmentCriterion').length;
    const covered = new Set(generated.units.flatMap((unit: { criterionIds: string[] }) => unit.criterionIds)).size;
    step.notes.criterionCoverage = `${covered}/${criteria}`;
    check(step, 'criterion coverage at least 80%', criteria > 0 && covered / criteria >= 0.8, `${covered}/${criteria}`);
    if (purpose === 'opposition' && generated.callRules) check(step, 'no call-rule issues after generation', !issues.some((issue: string) => /convocatoria/.test(issue)), issues.filter((issue: string) => /convocatoria/.test(issue)));
    for (const format of ['md', 'docx', 'odt', 'pdf']) {
      try {
        const content = await download(`${route('exportar')}&format=${format}`);
        await fs.writeFile(path.join(output, `${purpose}-programme.${format}`), content);
        check(step, `${format} export carries AI marker`, await markers(format, content));
      } catch (error) {
        // A PDF over the call's page limit is a legitimate outcome to report, not a crash of the harness.
        check(step, `${format} export`, false, String(error));
      }
    }
  }
  await run('classroom', ['curriculum'], step => programme(step, 'classroom'));
  await run('opposition', ['curriculum'], step => programme(step, 'opposition'));

  let documentId = '';
  await run('notes', [], async step => {
    const created = await request('POST', `${subjectRoute}/documentos`, { titulo: 'Sistemas de control: sensores y actuadores', objetivo: 'Explicar qué son los sensores y los actuadores, con ejemplos cotidianos y un pequeño ejercicio.', extension: '2-3 páginas', destinatarios: '' });
    documentId = created.id;
    const docRoute = `${subjectRoute}/documentos/${documentId}`;
    await request('POST', `${docRoute}/flujo/indice`, { profundidad: 1, indicaciones: 'Como máximo tres apartados breves.' });
    await settle(step, subject.id);
    const state = await request('GET', `${docRoute}/flujo`);
    check(step, 'index proposed', !!state.indice?.entradas?.length, state.indice);
    await request('POST', `${docRoute}/flujo/indice/aprobar`);
    const sections = await request<{ archivo: string }[]>('GET', `${docRoute}/secciones`);
    await request('POST', `${docRoute}/flujo/redactar`, { archivos: sections.map(section => section.archivo) });
    await settle(step, subject.id);
    const texts = await Promise.all(sections.map(async section => (await request('GET', `${docRoute}/secciones/${encodeURIComponent(section.archivo)}`)).contenido ?? ''));
    step.notes = { sections: sections.length, words: texts.map(text => String(text).split(/\s+/).filter(Boolean).length) };
    check(step, 'every section drafted', texts.every(text => String(text).split(/\s+/).filter(Boolean).length > 80), step.notes.words);
    for (const formato of ['docx', 'pdf', 'md']) {
      const exported = await request('POST', `${docRoute}/exportar`, { opciones: { formato, portada: false, indice: false, numerar: false, autoevaluacion: false, saltoSeccion: false }, diagramas: {} });
      const content = await fs.readFile(storage.rutaExportado(subject.id, documentId, exported.nombre));
      await fs.writeFile(path.join(output, `notes.${exported.nombre.split('.').pop()}`), content);
      check(step, `${formato} export carries AI marker`, await markers(formato === 'md' ? 'zip' : formato, content));
    }
  });

  await run('exam', ['notes'], async step => {
    const exam = await request('POST', `${subjectRoute}/examenes`, { titulo: 'Control: sensores y actuadores', opciones: { documentos: [{ id: documentId, secciones: [] }], tipos: { test: 3, corta: 2 }, total: 10, dificultad: 'media' } });
    await request('POST', `${subjectRoute}/examenes/${exam.id}/generar`, {});
    await settle(step, subject.id);
    const generated = await request('GET', `${subjectRoute}/examenes/${exam.id}`);
    step.notes = { questions: generated.preguntas.length, types: generated.preguntas.map((question: { tipo: string }) => question.tipo), points: generated.preguntas.reduce((sum: number, question: { puntos: number }) => sum + question.puntos, 0) };
    check(step, 'five questions', generated.preguntas.length === 5, step.notes);
    check(step, 'every question has a solution or answers', generated.preguntas.every((question: { solucion?: string; respuestas?: unknown[]; opciones?: unknown[] }) => !!question.solucion || !!question.respuestas?.length || !!question.opciones?.length));
    const exports = await request<{ nombre: string }[]>('POST', `${subjectRoute}/examenes/${exam.id}/exportar`, { formato: 'pdf' });
    for (const item of exports) {
      const content = await fs.readFile(path.join(storage.dirExamen(subject.id, exam.id), 'exportados', item.nombre)).catch(() => undefined);
      if (content) { await fs.writeFile(path.join(output, `exam-${item.nombre}`), content); check(step, `${item.nombre} carries AI marker`, await markers('pdf', content)); }
    }
    const gift = await request<{ nombre: string }>('POST', `${subjectRoute}/examenes/${exam.id}/moodle`);
    const giftContent = await fs.readFile(path.join(storage.dirExamen(subject.id, exam.id), 'exportados', gift.nombre)).catch(() => Buffer.from(''));
    await fs.writeFile(path.join(output, 'exam.gift'), giftContent);
    check(step, 'GIFT carries AI marker', await markers('gift', giftContent));
  });
} finally {
  receipt.finishedAt = new Date().toISOString(); await persist(); await server.cerrar();
  log({ finished: receipt.finishedAt, output, passed: receipt.steps.filter(step => !step.error && !step.skipped && step.checks.every(check => check.ok)).map(step => step.name) });
}
