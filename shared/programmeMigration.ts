import type { CurriculumElement, CurriculumVersion } from './curriculum';
import type { TeachingProgramme } from './teachingProgramme';
import { programmeReferenceElements } from './programmeUnits';

/** How one curriculum reference of a programme is carried to another curriculum version. */
export interface ProgrammeReferenceMapping {
  fromId: string; kind: CurriculumElement['kind']; code: string; text: string;
  /** Absent when no unambiguous element exists in the target version. */
  toId?: string; method: 'id' | 'code' | 'text' | 'lost';
  /** The matched target element has different literal text: the teacher should check it. */
  textChanged: boolean; targetCode?: string; targetText?: string;
  /** Units and activities that use the reference, for the preview. */
  usedIn: string[];
}
export interface ProgrammeMigrationPurposePreview {
  purpose: TeachingProgramme['purpose']; hasDraft: boolean; reviewed: boolean;
  references: ProgrammeReferenceMapping[];
  /** Activity references whose remapped element no longer belongs to the unit's branches. */
  detached: string[];
}
export interface ProgrammeMigrationPreview {
  fromVersionId: string; toVersionId: string;
  from: { academicYear: string; activatedAt: string }; to: { academicYear: string; activatedAt: string };
  purposes: ProgrammeMigrationPurposePreview[];
  /** Identifies the exact saved state the teacher saw; the migration is refused if it changed. */
  token: string;
}

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s ]+/g, ' ').replace(/[.;:,\s]+$/, '').trim();

function codePath(element: CurriculumElement, byId: Map<string, CurriculumElement>) {
  const codes: string[] = [], seen = new Set<string>();
  let current = byId.get(element.parentId);
  while (current && !seen.has(current.id)) { seen.add(current.id); codes.unshift(normalized(current.code)); current = byId.get(current.parentId); }
  return codes.join('/');
}

/** Every curriculum element a programme references directly, in units and activities. */
export function programmeReferenceUsage(programme: TeachingProgramme): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  const add = (id: string, where: string) => { const list = usage.get(id) ?? []; if (!list.includes(where)) list.push(where); usage.set(id, list); };
  programme.units.forEach((unit, index) => {
    const label = `Unidad ${index + 1}: ${unit.title}`;
    for (const id of [...(unit.referentIds ?? []), ...unit.criterionIds, ...unit.contentIds]) add(id, label);
    for (const activity of unit.activityPlan ?? []) for (const id of [...activity.referentIds, ...activity.criterionIds, ...activity.contentIds]) add(id, `${label} · ${activity.title}`);
  });
  return usage;
}

/**
 * Match references conservatively: the same element ID (curriculum drafts keep IDs between versions), then a unique
 * element of the same kind with the same code under the same chain of parent codes, then a unique element of the same
 * kind with the same literal text. Anything ambiguous or absent is reported as lost; nothing is guessed by similarity.
 */
export function mapProgrammeReferences(from: CurriculumVersion, to: CurriculumVersion, usage: Map<string, string[]>): ProgrammeReferenceMapping[] {
  const fromById = new Map(from.elements.map(element => [element.id, element])), toById = new Map(to.elements.map(element => [element.id, element]));
  const unique = (candidates: CurriculumElement[]) => candidates.length === 1 ? candidates[0] : undefined;
  return [...usage.entries()].map(([id, usedIn]) => {
    const source = fromById.get(id);
    if (!source) return { fromId: id, kind: 'knowledge' as const, code: '', text: '(referencia desconocida)', method: 'lost' as const, textChanged: false, usedIn };
    const sameKind = to.elements.filter(element => element.kind === source.kind);
    let target: CurriculumElement | undefined, method: ProgrammeReferenceMapping['method'] = 'lost';
    const byId = toById.get(id);
    if (byId && byId.kind === source.kind) { target = byId; method = 'id'; }
    if (!target && source.code.trim()) {
      const code = normalized(source.code), withCode = sameKind.filter(element => normalized(element.code) === code);
      target = unique(withCode.filter(element => codePath(element, toById) === codePath(source, fromById))) ?? unique(withCode);
      if (target) method = 'code';
    }
    if (!target) {
      target = unique(sameKind.filter(element => normalized(element.text) === normalized(source.text)));
      if (target) method = 'text';
    }
    return { fromId: id, kind: source.kind, code: source.code, text: source.text, usedIn,
      ...(target ? { toId: target.id, method, textChanged: normalized(target.text) !== normalized(source.text), targetCode: target.code, targetText: target.text }
        : { method: 'lost' as const, textChanged: false }) };
  });
}

/**
 * Rewrite references to the target version, dropping lost ones; texts, hours and sections are untouched.
 * An activity may only use elements of its unit (or their ancestors). If a remapped element moved to another branch,
 * the activity keeps the rest of its references and the detached ones are listed for the teacher.
 */
export function migrateProgramme(programme: TeachingProgramme, to: CurriculumVersion, mappings: ProgrammeReferenceMapping[]): { programme: TeachingProgramme; detached: string[] } {
  const map = new Map(mappings.map(mapping => [mapping.fromId, mapping.toId]));
  const remap = (ids: string[]) => [...new Set(ids.map(id => map.get(id)).filter((id): id is string => !!id))];
  const detached: string[] = [], byId = new Map(to.elements.map(element => [element.id, element]));
  const units = programme.units.map((unit, index) => {
    const next = { ...structuredClone(unit), criterionIds: remap(unit.criterionIds), contentIds: remap(unit.contentIds),
      ...(unit.referentIds ? { referentIds: remap(unit.referentIds) } : {}) };
    if (!unit.activityPlan) return next;
    const allowed = new Set(programmeReferenceElements(to, next).map(element => element.id));
    const keep = (ids: string[], activity: string) => remap(ids).filter(id => {
      if (allowed.has(id)) return true;
      const element = byId.get(id);
      detached.push(`Unidad ${index + 1} · ${activity}: ${element?.code ? `${element.code} ` : ''}${element?.text ?? id}`);
      return false;
    });
    return { ...next, activityPlan: unit.activityPlan.map(activity => ({ ...structuredClone(activity),
      referentIds: keep(activity.referentIds, activity.title), criterionIds: keep(activity.criterionIds, activity.title), contentIds: keep(activity.contentIds, activity.title) })) };
  });
  return { programme: { ...structuredClone(programme), curriculumVersionId: to.id, units }, detached };
}
