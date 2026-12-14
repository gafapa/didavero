import { withProgrammeDirectory } from './programmeLifecycle';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mapProgrammeReferences, migrateProgramme, programmeReferenceUsage, type ProgrammeMigrationPreview } from '../shared/programmeMigration';
import type { ProgrammeState } from '../shared/teachingProgramme';
import { activeCurriculum } from '../shared/curriculum';
import { emptyProgramme, type CreateProgrammeRequest, type ProgrammeProject, type ProgrammeProjectSummary, type ProgrammePurpose } from '../shared/teachingProgramme';
import { CurriculumError, type CurriculumStore } from './curriculumStore';
import { TeachingProgrammeStore, parseProgramme, parseProgrammePurpose } from './teachingProgrammeStore';
import { writeFileAtomic } from './atomicFiles';
import { ProgrammeResearchStore } from './programmeResearchStore';

export class ProgrammeProjects {
  constructor(private directory: string, private curricula: CurriculumStore) {}
  projectDirectory(id: string) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,79}$/.test(id)) throw new CurriculumError('Identificador de programación no válido.');
    return path.join(this.directory, 'programaciones', id);
  }
  async get(id: string): Promise<ProgrammeProject> {
    try {
      const project = JSON.parse(await fs.readFile(path.join(this.projectDirectory(id), 'project.json'), 'utf8')) as ProgrammeProject;
      if (project.id !== id || typeof project.title !== 'string' || !project.title || typeof project.curriculumVersionId !== 'string' || typeof project.createdAt !== 'string') throw new Error('schema');
      parseProgrammePurpose(project.initialPurpose);
      return project;
    } catch (error) {
      if (error instanceof CurriculumError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new CurriculumError('Programación no encontrada.', 404);
      throw new CurriculumError('No se puede leer la programación. Conserva sus archivos y recupera una copia válida.', 500);
    }
  }
  async store(id: string, purpose: ProgrammePurpose = 'classroom') {
    const project = await this.get(id);
    return new TeachingProgrammeStore(path.join(this.projectDirectory(id), purpose === 'opposition' ? 'opposition.json' : 'state.json'), this.curricula, purpose, project.curriculumVersionId);
  }
  async research(id: string, purpose: ProgrammePurpose = 'classroom', contextFingerprint = '') {
    const project = await this.get(id), store = await this.store(id, purpose);
    const curriculum = await store.curriculum(project.curriculumVersionId);
    return new ProgrammeResearchStore(path.join(this.projectDirectory(id), `research-${purpose}.json`), { curriculumVersionId: curriculum.id, purpose, profile: curriculum.profile, contextFingerprint });
  }
  async list(): Promise<ProgrammeProjectSummary[]> {
    const root = path.join(this.directory, 'programaciones');
    let entries;
    try { entries = await fs.readdir(root, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const projects: ProgrammeProjectSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const project = await this.get(entry.name), state = await (await this.store(project.id, project.initialPurpose)).read();
      const programme = state.draft ?? state.reviewed?.programme;
      projects.push({ ...project, title: programme?.title || project.title, unitCount: programme?.units.length ?? 0,
        totalHours: programme?.totalHours ?? 0, reviewed: !!state.reviewed });
    }
    return projects.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  }
  async moveToTrash(id: string, trashDirectory: string, subjectId: string) {
    const directory = this.projectDirectory(id);
    return withProgrammeDirectory(directory, async () => {
      await this.get(id);
      await fs.mkdir(trashDirectory, { recursive: true });
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fs.rename(directory, path.join(trashDirectory, `${timestamp}-${subjectId}--programacion--${id}`));
    });
  }
  /** Saved files that define the migration; their exact bytes form the confirmation token. */
  private async migrationSnapshot(id: string, targetVersionId: string) {
    const directory = this.projectDirectory(id), project = await this.get(id);
    const files: Record<string, string> = {};
    for (const name of ['project.json', 'state.json', 'opposition.json']) {
      try { files[name] = await fs.readFile(path.join(directory, name), 'utf8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const curricula = await this.curricula.read();
    const from = curricula.versions.find(version => version.id === project.curriculumVersionId), to = curricula.versions.find(version => version.id === targetVersionId);
    if (!from) throw new CurriculumError('No se encuentra la versión de currículo de esta programación.');
    if (!to) throw new CurriculumError('No se encuentra la versión de currículo de destino.', 404);
    if (to.id === from.id) throw new CurriculumError('La programación ya usa esa versión del currículo.');
    const token = createHash('sha256').update(JSON.stringify([targetVersionId, files])).digest('hex');
    const purposes = await Promise.all((['classroom', 'opposition'] as const).map(async purpose => ({ purpose, state: await (await this.store(id, purpose)).read() })));
    return { project, from, to, token, purposes };
  }
  async migrationPreview(id: string, targetVersionId: string): Promise<ProgrammeMigrationPreview> {
    const { from, to, token, purposes } = await this.migrationSnapshot(id, targetVersionId);
    return { fromVersionId: from.id, toVersionId: to.id, token,
      from: { academicYear: from.profile.academicYear, activatedAt: from.activatedAt }, to: { academicYear: to.profile.academicYear, activatedAt: to.activatedAt },
      purposes: purposes.map(({ purpose, state }) => {
        const references = state.draft ? mapProgrammeReferences(from, to, programmeReferenceUsage(state.draft)) : [];
        return { purpose, hasDraft: !!state.draft, reviewed: !!state.reviewed, references, detached: state.draft ? migrateProgramme(state.draft, to, references).detached : [] };
      }) };
  }
  /**
   * Move both purposes' drafts to another curriculum version. The whole previous project goes to the trash first, so the
   * teacher can restore it. Reviewed copies keep their original version; research and unit proposals belong to the old
   * curriculum and are discarded (the revision counter continues, so an old draft never matches a future report).
   */
  async migrate(id: string, targetVersionId: string, token: string, trashDirectory: string, subjectId: string) {
    const directory = this.projectDirectory(id);
    return withProgrammeDirectory(directory, async () => {
      const { project, from, to, token: current, purposes } = await this.migrationSnapshot(id, targetVersionId);
      if (typeof token !== 'string' || token !== current) throw new CurriculumError('La programación ha cambiado desde la vista previa. Vuelve a revisar el cambio de currículo.', 409);
      const staging = path.join(path.dirname(directory), `.migrating-${id}`);
      await fs.rm(staging, { recursive: true, force: true });
      await fs.cp(directory, staging, { recursive: true });
      try {
        for (const { purpose, state } of purposes) {
          const file = purpose === 'opposition' ? 'opposition.json' : 'state.json';
          if (state.draft) {
            const migrated = migrateProgramme(state.draft, to, mapProgrammeReferences(from, to, programmeReferenceUsage(state.draft))).programme;
            const next: ProgrammeState = { ...state, draft: parseProgramme(migrated, to), revision: state.revision + 1 };
            await writeFileAtomic(path.join(staging, file), JSON.stringify(next, null, 2) + '\n');
          }
          const research = new ProgrammeResearchStore(path.join(directory, `research-${purpose}.json`), { curriculumVersionId: from.id, purpose, profile: from.profile, contextFingerprint: '' });
          const previous = await research.read();
          if (previous.result || previous.revision) {
            await writeFileAtomic(path.join(staging, `research-${purpose}.json`), JSON.stringify({ schemaVersion: 1, revision: previous.revision + 1, appliedJobs: previous.appliedJobs }, null, 2) + '\n');
          }
          await fs.rm(path.join(staging, `unit-proposal-${purpose}.json`), { force: true });
        }
        const history = [...(project.curriculumHistory ?? []), { fromVersionId: from.id, toVersionId: to.id, migratedAt: new Date().toISOString() }];
        await writeFileAtomic(path.join(staging, 'project.json'), JSON.stringify({ ...project, curriculumVersionId: to.id, curriculumHistory: history }, null, 2) + '\n');
        await fs.mkdir(trashDirectory, { recursive: true });
        const backup = path.join(trashDirectory, `${new Date().toISOString().replace(/[:.]/g, '-')}-${subjectId}--programacion--${id}`);
        await fs.rename(directory, backup);
        try { await fs.rename(staging, directory); }
        catch (error) { await fs.rename(backup, directory); throw error; }
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
      return this.get(id);
    });
  }
  async create(input: CreateProgrammeRequest) {
    const curriculum = activeCurriculum(await this.curricula.read());
    if (!curriculum) throw new CurriculumError('Activa el currículo antes de crear una programación.');
    if (typeof input?.title !== 'string' || !input.title.trim()) throw new CurriculumError('Escribe un nombre para la programación.');
    const purpose = parseProgrammePurpose(input.purpose), programme = emptyProgramme(curriculum, purpose);
    programme.title = input.title; programme.totalHours = input.totalHours === undefined ? 0 : input.totalHours;
    programme.sections.context = input.context ?? '';
    programme.sections.requirements = input.requirements ?? '';
    programme.sections.selectionRequirements = input.selectionRequirements ?? '';
    const parsed = parseProgramme(programme, curriculum);
    const project: ProgrammeProject = { id: randomUUID(), title: parsed.title, initialPurpose: purpose, curriculumVersionId: curriculum.id, createdAt: new Date().toISOString() };
    const destination = this.projectDirectory(project.id);
    const directory = path.join(path.dirname(destination), `.creating-${project.id}`);
    await fs.mkdir(directory, { recursive: true });
    await writeFileAtomic(path.join(directory, 'project.json'), JSON.stringify(project, null, 2) + '\n');
    await new TeachingProgrammeStore(path.join(directory, purpose === 'opposition' ? 'opposition.json' : 'state.json'), this.curricula, purpose, curriculum.id).save(parsed, 0);
    await withProgrammeDirectory(destination, () => fs.rename(directory, destination), false);
    return project;
  }
}
