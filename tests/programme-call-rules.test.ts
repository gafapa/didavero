import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callRuleIssues, parseProgrammeCallRules, presentationForCallRules, type ProgrammeCallRules } from '../shared/programmeCallRules';
import { defaultProgrammePresentation, parseProgrammePresentation, programmeWordBudget } from '../shared/programmePresentation';
import { applyProgrammeResearch, emptyProgramme, programmeIssues, programmeMarkdown } from '../shared/teachingProgramme';
import type { ProgrammeResearch } from '../shared/programmeResearch';
import type { CurriculumVersion } from '../shared/curriculum';
import { parseProgrammeResearch } from '../server/programmeResearchStore';
import { parseProgramme } from '../server/teachingProgrammeStore';

const curriculum: CurriculumVersion = { id: 'fixture', activatedAt: '2026-12-01', profile: { stage: 'eso', territory: 'Comunidad Fictional', academicYear: '2026-2027', subject: 'Fixture', course: '1', scope: 'course', model: 'general', qualification: '', moduleCode: '' }, elements: [], sources: [], links: [], completenessReviewed: true };
const rules: ProgrammeCallRules = { call: 'Synthetic call 2027, fictional community, specialty 001', maxPages: 60, pageNotes: 'Excluding cover and annexes',
  minFontSizePt: 12, fonts: ['Arial'], minLineSpacing: 1.5, minMarginsCm: 2, minUnits: 12, maxUnits: 15, requiredSections: ['Evaluación', 'Atención a la diversidad'],
  defenceMinutes: 30, sourceIds: { call: ['s1'], maxPages: ['s1'], minFontSizePt: ['s1'], fonts: ['s1'], minLineSpacing: ['s1'], minMarginsCm: ['s1'], minUnits: ['s1'], maxUnits: ['s1'], requiredSections: ['s1'], defenceMinutes: ['s1'] } };
const researchInput = { status: 'ready', summary: 'Synthetic', contextSummary: '', requirements: [], questions: [],
  outline: [{ id: 'evaluation', title: 'Evaluación', description: 'Synthetic', mandatory: true, sourceIds: ['s1'] }],
  sources: [{ id: 's1', title: 'Synthetic official call', url: 'https://www.boe.es/fictional-call', kind: 'official', publishedOn: '', locator: 'Annex III' }, { id: 'e1', title: 'Example', url: 'https://example.org/x', kind: 'example', publishedOn: '', locator: 'Page 1' }] };

test('call rules are bounded, consistent and cite known sources', () => {
  assert.deepEqual(parseProgrammeCallRules(rules), rules);
  assert.equal(parseProgrammeCallRules({ ...rules, maxUnits: null }).maxUnits, undefined);
  for (const invalid of [{ maxPages: 0 }, { maxPages: 1.5 }, { minFontSizePt: 40 }, { minFontSizePt: 14, maxFontSizePt: 12 }, { minUnits: 20 }, { fonts: 'Arial' }, { sourceIds: { unknown: ['s1'] } }, { sourceIds: { maxPages: ['bad id'] } }]) {
    assert.throws(() => parseProgrammeCallRules({ ...rules, ...invalid }), undefined, JSON.stringify(invalid));
  }
  assert.throws(() => parseProgrammeCallRules(rules, new Set(['other'])), /fuente oficial/);
  // Observed in the 2026-12 live run: the page-count note cites its source too.
  const withNote = { ...rules, pageNotes: 'Sin portada ni anexos', sourceIds: { ...rules.sourceIds, pageNotes: ['s1'] } };
  assert.deepEqual(parseProgrammeCallRules(withNote, new Set(['s1'])).sourceIds.pageNotes, ['s1']);
});

test('researched call rules need an official citation for the call and every value', () => {
  assert.deepEqual(parseProgrammeResearch({ ...researchInput, callRules: rules }).callRules, rules);
  assert.throws(() => parseProgrammeResearch({ ...researchInput, callRules: { ...rules, sourceIds: { ...rules.sourceIds, maxPages: [] } } }), /fuente oficial/);
  assert.throws(() => parseProgrammeResearch({ ...researchInput, callRules: { ...rules, sourceIds: { ...rules.sourceIds, maxPages: ['e1'] } } }), /fuente oficial/);
  assert.throws(() => parseProgrammeResearch({ ...researchInput, callRules: { ...rules, sourceIds: { ...rules.sourceIds, call: undefined } } }), /convocatoria/);
  assert.equal(parseProgrammeResearch(researchInput).callRules, undefined);
});

test('local checks compare format, unit count and required sections with the adopted rules', () => {
  const programme = { units: Array.from({ length: 10 }, () => ({})), researchedSections: [{ title: '3. Evaluación y calificación' }] };
  const issues = callRuleIssues(rules, programme).join('\n');
  assert.match(issues, /aplícalos en Presentación/);
  assert.match(issues, /al menos 12 unidades; hay 10/);
  assert.match(issues, /Falta el apartado que exige la convocatoria: Atención a la diversidad/);
  assert.doesNotMatch(issues, /Falta el apartado .*: Evaluación\./);
  const loose = { ...defaultProgrammePresentation(), fontSizePt: 11, lineSpacing: 1.15, fontFamily: 'Calibri' as const, marginsCm: { top: 1.5, right: 2.5, bottom: 2.5, left: 2.5 } };
  const formatIssues = callRuleIssues(rules, { ...programme, presentation: loose }).join('\n');
  for (const expected of [/60 páginas/, /11 pt .* al menos 12 pt/, /interlineado es 1.15/, /márgenes inferiores a los 2 cm/, /elige Arial/]) assert.match(formatIssues, expected);
  const fixed = presentationForCallRules(rules, loose);
  assert.deepEqual(parseProgrammePresentation(fixed), fixed);
  assert.deepEqual([fixed.fontSizePt, fixed.lineSpacing, fixed.fontFamily, fixed.marginsCm.top, fixed.maxPages, fixed.minUnits], [12, 1.5, 'Arial', 2, 60, 12]);
  assert.deepEqual(callRuleIssues(rules, { units: Array.from({ length: 12 }, () => ({})), presentation: fixed, researchedSections: [{ title: 'Evaluación' }, { title: 'Atención a la diversidad' }] }), []);
  assert.match(callRuleIssues({ ...rules, fonts: ['Verdana'] }, { ...programme, presentation: fixed }).join(), /que la app no ofrece/);
  assert.match(callRuleIssues(rules, { units: Array.from({ length: 16 }, () => ({})), presentation: fixed }).join(), /como máximo 15 unidades/);
});

test('opposition programmes adopt researched rules once, keep teacher corrections and export them', () => {
  const research = { ...parseProgrammeResearch({ ...researchInput, callRules: rules }), researchedAt: '2026-12-01', curriculumVersionId: 'fixture', purpose: 'opposition', profile: curriculum.profile, contextFingerprint: '' } as ProgrammeResearch;
  const opposition = applyProgrammeResearch(emptyProgramme(curriculum, 'opposition'), research, 1);
  assert.deepEqual(opposition.callRules, rules);
  assert.deepEqual(parseProgramme(opposition, curriculum).callRules, rules);
  const classroom = applyProgrammeResearch(emptyProgramme(curriculum, 'classroom'), { ...research, purpose: 'classroom' }, 1);
  assert.equal(classroom.callRules, undefined);
  const corrected = { ...opposition, callRules: { ...rules, maxPages: 55, sourceIds: { ...rules.sourceIds, maxPages: undefined } } };
  assert.equal(applyProgrammeResearch(corrected, research, 2).callRules!.maxPages, 55);
  assert.match(programmeIssues(opposition, curriculum).join('\n'), /al menos 12 unidades/);
  assert.doesNotMatch(programmeIssues(classroom, curriculum).join('\n'), /convocatoria/);
  const markdown = programmeMarkdown(parseProgramme(corrected, curriculum), curriculum);
  assert.match(markdown, /## Requisitos de la convocatoria/);
  assert.match(markdown, /Máximo de páginas: 55 \[indicado por el docente\]/);
  assert.match(markdown, /Tamaño mínimo de letra \(pt\): 12 \[s1\]/);
});

test('a page limit compacts curriculum references and gives the author a word budget', () => {
  const presentation = presentationForCallRules({ call: 'Synthetic call', maxPages: 60, minLineSpacing: 2, sourceIds: {} }, defaultProgrammePresentation());
  assert.equal(presentation.compactReferences, true);
  assert.equal(presentation.maxPages, 60);
  // Calibrated on the 2026-12 live run: Arial 12 pt, double spacing.
  assert.equal(programmeWordBudget(presentation), 15300);
  assert.equal(programmeWordBudget(defaultProgrammePresentation()), undefined);
  assert.equal(presentationForCallRules({ call: 'No limit', sourceIds: {} }, defaultProgrammePresentation()).compactReferences, undefined);
});
