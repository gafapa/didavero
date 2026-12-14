import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CurriculumStore } from '../server/curriculumStore';
import { ProgrammeProjects } from '../server/programmeProjects';
import { crearServidor } from '../server/index';
import { Almacen } from '../server/store';
import { activeCurriculum, type CurriculumDraft, type CurriculumElement } from '../shared/curriculum';
import { mapProgrammeReferences, migrateProgramme, programmeReferenceUsage } from '../shared/programmeMigration';
import type { ProgrammeResearchResult } from '../shared/programmeResearch';
import type { TeachingProgramme } from '../shared/teachingProgramme';

const element = (id: string, kind: CurriculumElement['kind'], code: string, text: string, parentId = ''): CurriculumElement =>
  ({ id, kind, code, text, parentId, sourceId: 'source', locator: 'Fixture', excerpt: text, notes: '', reviewed: true });
const base: CurriculumDraft = {
  profile: { stage: 'eso', territory: 'Galicia', academicYear: '2026-2027', subject: 'Synthetic migration subject', course: '1', scope: 'course', model: 'general', qualification: '', moduleCode: '' },
  sources: [{ id: 'source', title: 'Synthetic source', url: 'https://www.boe.es/fictional', origin: 'official', filename: '', publishedOn: '', applicableFrom: '', notes: '', reviewed: true }],
  elements: [
    element('ce1', 'specificCompetence', 'CE1', 'Synthetic competence one'),
    element('ca11', 'assessmentCriterion', '1.1', 'Synthetic criterion kept by id', 'ce1'),
    element('ca12', 'assessmentCriterion', '1.2', 'Synthetic criterion matched by code', 'ce1'),
    element('ca13', 'assessmentCriterion', '1.3', 'Synthetic criterion matched by text', 'ce1'),
    element('ca14', 'assessmentCriterion', '1.4', 'Synthetic criterion removed later', 'ce1'),
    element('block', 'contentBlock', 'A', 'Synthetic block'),
    element('k1', 'knowledge', '', 'Synthetic knowledge', 'block'),
  ], links: [], completenessReviewed: true,
};
// The next year's curriculum was extracted again: some IDs changed, one criterion was renumbered and one removed.
const next: CurriculumDraft = { ...base, profile: { ...base.profile, academicYear: '2027-2028' }, elements: [
  element('ce1', 'specificCompetence', 'CE1', 'Synthetic competence one'),
  element('ca11', 'assessmentCriterion', '1.1', 'Synthetic criterion kept by id, reworded', 'ce1'),
  element('new-ca12', 'assessmentCriterion', '1.2', 'Synthetic criterion matched by code', 'ce1'),
  element('new-ca13', 'assessmentCriterion', '1.5', 'Synthetic criterion matched by text', 'ce1'),
  element('block', 'contentBlock', 'A', 'Synthetic block'),
  element('new-k1', 'knowledge', '', 'Synthetic knowledge', 'block'),
] };
const research: ProgrammeResearchResult = { status: 'ready', summary: 'Synthetic outline', contextSummary: '',
  outline: [{ id: 'plan', title: 'Synthetic section', description: 'Synthetic description', mandatory: true, sourceIds: ['s1'] }],
  requirements: [], sources: [{ id: 's1', title: 'Synthetic research source', url: 'https://www.boe.es/fictional', kind: 'official', publishedOn: '', locator: 'Article 1' }], questions: [] };

async function setup(context: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-migration-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const curricula = new CurriculumStore(directory);
  await curricula.saveDraft(base, 0);
  const from = activeCurriculum(await curricula.activate(1))!;
  const projects = new ProgrammeProjects(directory, curricula);
  const project = await projects.create({ title: 'Synthetic programme', purpose: 'classroom' });
  const store = await projects.store(project.id), state = await store.read();
  const programme: TeachingProgramme = { ...state.draft!, totalHours: 10, units: [{ id: 'u1', title: 'Synthetic unit', hours: 10, period: '', activities: 'Text kept as written', evidence: '',
    criterionIds: ['ca11', 'ca12', 'ca13', 'ca14'], contentIds: ['k1'], referentIds: ['ce1'],
    activityPlan: [{ id: 'a1', title: 'Synthetic activity', hours: 2, description: '', objectives: '', evidence: '', instrument: '', resources: '', referentIds: [], criterionIds: ['ca12', 'ca14'], contentIds: ['k1'] }] }] };
  await store.save(programme, state.revision);
  await (await projects.research(project.id)).accept(research, 0, 'research-job');
  await curricula.saveDraft(next, 2);
  const to = activeCurriculum(await curricula.activate(3))!;
  return { directory, curricula, projects, project, from, to, programme };
}

test('references map by id, then code, then literal text; ambiguous or removed elements are reported as lost', async context => {
  const { from, to, programme } = await setup(context);
  const mappings = mapProgrammeReferences(from, to, programmeReferenceUsage(programme));
  const byId = Object.fromEntries(mappings.map(mapping => [mapping.fromId, mapping]));
  assert.deepEqual([byId.ca11.method, byId.ca11.toId, byId.ca11.textChanged], ['id', 'ca11', true]);
  assert.deepEqual([byId.ca12.method, byId.ca12.toId], ['code', 'new-ca12']);
  assert.deepEqual([byId.ca13.method, byId.ca13.toId], ['text', 'new-ca13']);
  assert.deepEqual([byId.ca14.method, byId.ca14.toId], ['lost', undefined]);
  assert.deepEqual([byId.k1.method, byId.k1.toId], ['text', 'new-k1']);
  assert.match(byId.ca12.usedIn.join(), /Synthetic activity/);
  // Two candidates with the same code are never guessed between.
  const ambiguous = { ...to, elements: [...to.elements, { ...to.elements[2], id: 'duplicate', parentId: '' }] };
  assert.equal(mapProgrammeReferences(from, ambiguous, programmeReferenceUsage(programme)).find(mapping => mapping.fromId === 'ca12')?.toId, 'new-ca12');
  const twice = { ...to, elements: [...to.elements, { ...to.elements[2], id: 'duplicate' }] };
  assert.equal(mapProgrammeReferences(from, twice, programmeReferenceUsage(programme)).find(mapping => mapping.fromId === 'ca12')?.method, 'lost');
  const { programme: migrated } = migrateProgramme(programme, to, mappings);
  assert.deepEqual(migrated.units[0].criterionIds, ['ca11', 'new-ca12', 'new-ca13']);
  assert.deepEqual(migrated.units[0].activityPlan![0].criterionIds, ['new-ca12']);
  assert.equal(migrated.units[0].activities, 'Text kept as written');
});

test('activity references that land outside their unit are detached and listed', async context => {
  const { to, programme } = await setup(context);
  const moved = { ...to, elements: to.elements.map(item => item.id === 'new-ca12' ? { ...item, parentId: 'ce2' } : item).concat(element('ce2', 'specificCompetence', 'CE2', 'Other competence')) };
  const unitOnly = { ...programme, units: [{ ...programme.units[0], criterionIds: ['ca11'], activityPlan: [{ ...programme.units[0].activityPlan![0], criterionIds: ['ca12'] }] }] };
  const { programme: migrated, detached } = migrateProgramme(unitOnly, moved, mapProgrammeReferences({ ...to, elements: base.elements } as never, moved, programmeReferenceUsage(unitOnly)));
  assert.deepEqual(migrated.units[0].activityPlan![0].criterionIds, []);
  assert.match(detached.join(), /Synthetic activity: 1\.2/);
});

test('migration requires the previewed state, keeps reviewed copies and backs up the previous project', async context => {
  const { directory, projects, project, from, to } = await setup(context);
  const preview = await projects.migrationPreview(project.id, to.id);
  assert.equal(preview.purposes.find(item => item.purpose === 'classroom')!.references.filter(item => item.method === 'lost').length, 1);
  await assert.rejects(projects.migrationPreview(project.id, from.id), /ya usa/);
  const trash = path.join(directory, 'trash');
  await assert.rejects(projects.migrate(project.id, to.id, 'stale', trash, 'subject'), { status: 409 });
  // Any saved change after the preview invalidates its token.
  const store = await projects.store(project.id), before = await store.read();
  await store.save({ ...before.draft!, title: 'Edited after preview' }, before.revision);
  await assert.rejects(projects.migrate(project.id, to.id, preview.token, trash, 'subject'), { status: 409 });
  // A reviewed copy made with the old curriculum (written directly: full review needs a complete programme).
  const saved = await store.read(), reviewed = { programme: structuredClone(saved.draft!), reviewedAt: '2026-11-01T00:00:00.000Z' };
  await fs.writeFile(store.filename, JSON.stringify({ ...saved, reviewed }, null, 2));
  const fresh = await projects.migrationPreview(project.id, to.id);
  const migrated = await projects.migrate(project.id, to.id, fresh.token, trash, 'subject');
  assert.equal(migrated.curriculumVersionId, to.id);
  assert.deepEqual(migrated.curriculumHistory?.map(item => [item.fromVersionId, item.toVersionId]), [[from.id, to.id]]);
  const after = await (await projects.store(project.id)).read();
  assert.equal(after.draft!.curriculumVersionId, to.id);
  assert.deepEqual(after.draft!.units[0].criterionIds, ['ca11', 'new-ca12', 'new-ca13']);
  assert.equal(after.draft!.title, 'Edited after preview');
  assert.deepEqual(after.reviewed, reviewed);
  // The old research is discarded but its revision counter continues, so the old draft revision never matches a new report.
  const researchState = await (await projects.research(project.id)).read();
  assert.equal(researchState.result, undefined);
  assert.ok(researchState.revision > after.draft!.researchRevision!);
  const [backup] = await fs.readdir(trash);
  assert.match(backup, new RegExp(`subject--programacion--${project.id}$`));
  assert.equal(JSON.parse(await fs.readFile(path.join(trash, backup, 'project.json'), 'utf8')).curriculumVersionId, from.id);
  assert.deepEqual((await fs.readdir(path.join(directory, 'programaciones'))).filter(name => name.startsWith('.')), []);
  assert.equal((await projects.list()).length, 1);
});

test('HTTP preview and migration; the reviewed copy still exports with its original curriculum', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'didavero-migration-http-')), root = path.join(directory, 'data');
  const server = await crearServidor({ archivoAjustes: path.join(directory, 'settings.json'), carpetaDatosPorDefecto: root, codexUsageReader: async () => ({ windows: [], updatedAt: 0, unavailable: true }) });
  context.after(async () => { await server.cerrar(); await fs.rm(directory, { recursive: true, force: true }); });
  const storage = new Almacen(root); await storage.iniciar();
  const subject = await storage.crearAsignatura({ nombre: 'Synthetic migration HTTP', etapa: 'eso', curso: '1' });
  const curricula = storage.curriculum(subject.id);
  await curricula.saveDraft(base, 0);
  const from = activeCurriculum(await curricula.activate(1))!;
  const collection = `${server.url}/api/asignaturas/${subject.id}/programaciones`;
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text() };
  };
  const project = (await call('POST', collection, { title: 'HTTP programme', purpose: 'classroom' })).body;
  const store = new ProgrammeProjects(storage.dirAsignatura(subject.id), curricula);
  const programmeStore = await store.store(project.id), saved = await programmeStore.read();
  const draft = { ...saved.draft!, units: [{ id: 'u1', title: 'Unit', hours: 1, period: '', activities: '', evidence: '', criterionIds: ['ca12', 'ca14'], contentIds: [] }] };
  await programmeStore.save(draft, saved.revision);
  const current = await programmeStore.read();
  await fs.writeFile(programmeStore.filename, JSON.stringify({ ...current, reviewed: { programme: current.draft, reviewedAt: '2026-11-01T00:00:00.000Z' } }, null, 2));
  assert.equal((await call('GET', `${collection}/${project.id}/migracion`)).status, 400); // still on the active version
  await curricula.saveDraft(next, 2);
  const to = activeCurriculum(await curricula.activate(3))!;
  const preview = await call('GET', `${collection}/${project.id}/migracion`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.toVersionId, to.id);
  assert.equal((await call('POST', `${collection}/${project.id}/migrar`, { versionId: to.id })).status, 400);
  assert.equal((await call('POST', `${collection}/${project.id}/migrar`, { versionId: to.id, token: preview.body.token })).body.curriculumVersionId, to.id);
  const state = (await call('GET', `${collection}/${project.id}`)).body;
  assert.equal(state.curriculum.id, to.id);
  assert.deepEqual(state.state.draft.units[0].criterionIds, ['new-ca12']);
  const reviewed = await call('GET', `${collection}/${project.id}/exportar?format=md&reviewed=true`);
  assert.equal(reviewed.status, 200);
  assert.match(reviewed.body, new RegExp(`Versión del currículo: ${from.id}`));
  assert.match(reviewed.body, /Synthetic criterion removed later/);
  const draftExport = await call('GET', `${collection}/${project.id}/exportar?format=md`);
  assert.match(draftExport.body, new RegExp(`Versión del currículo: ${to.id}`));
});
