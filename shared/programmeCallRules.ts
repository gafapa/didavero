// Formal requirements of a specific selection call (oposiciones) for the teaching programme.
//
// Rules differ by autonomous community, year and specialty and change with every call, so none are built in. Research
// extracts them from the official call with a source per rule; the teacher adopts and corrects them, and local checks
// compare the programme and its presentation against them. Checks never certify administrative acceptance.
import { PROGRAMME_FONTS, type ProgrammePresentation } from './programmePresentation';

export const CALL_RULE_FIELDS = {
  maxPages: 'Máximo de páginas',
  minFontSizePt: 'Tamaño mínimo de letra (pt)',
  maxFontSizePt: 'Tamaño máximo de letra (pt)',
  fonts: 'Tipos de letra admitidos',
  minLineSpacing: 'Interlineado mínimo',
  minMarginsCm: 'Margen mínimo (cm)',
  minUnits: 'Mínimo de unidades',
  maxUnits: 'Máximo de unidades',
  requiredSections: 'Apartados obligatorios',
  defenceMinutes: 'Tiempo de defensa (minutos)',
} as const;
export type CallRuleField = keyof typeof CALL_RULE_FIELDS;

export interface ProgrammeCallRules {
  /** Call identification: bulletin, order or resolution, community, year and specialty. */
  call: string;
  maxPages?: number; minFontSizePt?: number; maxFontSizePt?: number; fonts?: string[]; minLineSpacing?: number;
  minMarginsCm?: number; minUnits?: number; maxUnits?: number; requiredSections?: string[]; defenceMinutes?: number;
  /** What the page limit excludes (cover, index, annexes…), as the call states it. */
  pageNotes?: string;
  /** Other formal requirements that cannot be checked automatically. */
  other?: string[];
  /** Research source IDs per rule; a rule without sources was entered or changed by the teacher. */
  sourceIds: Partial<Record<CallRuleField | 'call' | 'other' | 'pageNotes', string[]>>;
}

const NUMBERS: Partial<Record<CallRuleField, [number, number, boolean]>> = {
  maxPages: [1, 500, true], minFontSizePt: [6, 24, false], maxFontSizePt: [6, 24, false], minLineSpacing: [1, 3, false],
  minMarginsCm: [0, 5, false], minUnits: [1, 200, true], maxUnits: [1, 200, true], defenceMinutes: [1, 240, true],
};

/** Validate call rules; `knownSourceIds` restricts citations to the research report's official sources. */
export function parseProgrammeCallRules(value: unknown, knownSourceIds?: Set<string>): ProgrammeCallRules {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Requisitos de convocatoria no válidos.');
  const input = value as Record<string, unknown>;
  const text = (value: unknown, max: number) => { if (typeof value !== 'string' || value.length > max) throw new Error('Texto de requisito de convocatoria no válido.'); return value.trim(); };
  const texts = (value: unknown, maxItems: number) => {
    if (!Array.isArray(value) || value.length > maxItems) throw new Error('Lista de requisitos de convocatoria no válida.');
    return value.map(item => text(item, 1000)).filter(Boolean);
  };
  const rules: ProgrammeCallRules = { call: text(input.call ?? '', 2000), sourceIds: {} };
  for (const [field, [min, max, integer]] of Object.entries(NUMBERS) as [CallRuleField, [number, number, boolean]][]) {
    const number = input[field];
    if (number === undefined || number === null) continue;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max || (integer && !Number.isSafeInteger(number))) throw new Error(`${CALL_RULE_FIELDS[field]}: valor no válido.`);
    (rules as unknown as Record<string, number>)[field] = number;
  }
  if (input.fonts !== undefined) rules.fonts = texts(input.fonts, 20);
  if (input.requiredSections !== undefined) rules.requiredSections = texts(input.requiredSections, 60);
  if (input.other !== undefined) rules.other = texts(input.other, 40);
  if (input.pageNotes !== undefined) rules.pageNotes = text(input.pageNotes, 2000);
  if (rules.minFontSizePt !== undefined && rules.maxFontSizePt !== undefined && rules.minFontSizePt > rules.maxFontSizePt) throw new Error('El tamaño mínimo de letra supera el máximo.');
  if (rules.minUnits !== undefined && rules.maxUnits !== undefined && rules.minUnits > rules.maxUnits) throw new Error('El mínimo de unidades supera el máximo.');
  const sources = input.sourceIds ?? {};
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) throw new Error('Fuentes de los requisitos no válidas.');
  for (const [field, ids] of Object.entries(sources as Record<string, unknown>)) {
    if (ids === undefined || ids === null) continue;
    if (!['call', 'other', 'pageNotes'].includes(field) && !Object.hasOwn(CALL_RULE_FIELDS, field)) throw new Error('Fuente asignada a un requisito desconocido.');
    if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,79}$/.test(id))) throw new Error('Fuentes de los requisitos no válidas.');
    if (knownSourceIds && ids.some(id => !knownSourceIds.has(id))) throw new Error('Cada requisito de la convocatoria debe citar una fuente oficial de la investigación.');
    if (ids.length) rules.sourceIds[field as CallRuleField] = [...new Set(ids as string[])];
  }
  return rules;
}

/** Fields with a value; research-supplied rules must cite an official source for each. */
export function callRuleFieldsWithValue(rules: ProgrammeCallRules): CallRuleField[] {
  return (Object.keys(CALL_RULE_FIELDS) as CallRuleField[]).filter(field => {
    const value = rules[field];
    return Array.isArray(value) ? value.length > 0 : value !== undefined;
  });
}

const normalized = (value: string) => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^\s*(?:\d+[.)]?|[ivxlc]+[.)])\s*/, '').replace(/\s+/g, ' ').trim();

/** Local comparison of the programme with adopted call rules. */
export function callRuleIssues(rules: ProgrammeCallRules, programme: { units: unknown[]; presentation?: ProgrammePresentation; researchedSections?: { title: string }[] }): string[] {
  const issues: string[] = [], settings = programme.presentation;
  const needsFormat = [rules.maxPages, rules.minFontSizePt, rules.maxFontSizePt, rules.minLineSpacing, rules.minMarginsCm].some(value => value !== undefined) || !!rules.fonts?.length;
  if (needsFormat && !settings) issues.push('La convocatoria fija requisitos de formato: aplícalos en Presentación para comprobarlos al exportar.');
  if (settings) {
    if (rules.maxPages !== undefined && (!settings.maxPages || settings.maxPages > rules.maxPages)) issues.push(`La convocatoria limita la programación a ${rules.maxPages} páginas: indica ese máximo en Presentación para comprobarlo en el PDF.`);
    if (rules.minFontSizePt !== undefined && settings.fontSizePt < rules.minFontSizePt) issues.push(`La letra es de ${settings.fontSizePt} pt y la convocatoria exige al menos ${rules.minFontSizePt} pt.`);
    if (rules.maxFontSizePt !== undefined && settings.fontSizePt > rules.maxFontSizePt) issues.push(`La letra es de ${settings.fontSizePt} pt y la convocatoria admite como máximo ${rules.maxFontSizePt} pt.`);
    if (rules.minLineSpacing !== undefined && settings.lineSpacing < rules.minLineSpacing) issues.push(`El interlineado es ${settings.lineSpacing} y la convocatoria exige al menos ${rules.minLineSpacing}.`);
    if (rules.minMarginsCm !== undefined && Object.values(settings.marginsCm).some(margin => margin < rules.minMarginsCm!)) issues.push(`Hay márgenes inferiores a los ${rules.minMarginsCm} cm que exige la convocatoria.`);
    if (rules.fonts?.length) {
      const allowed = rules.fonts.map(font => font.toLowerCase());
      if (!allowed.some(font => font === settings.fontFamily.toLowerCase())) {
        const available = PROGRAMME_FONTS.filter(font => allowed.includes(font.toLowerCase()));
        issues.push(available.length ? `La convocatoria admite ${rules.fonts.join(', ')}: elige ${available.join(' o ')} en Presentación.` : `La convocatoria exige ${rules.fonts.join(', ')}, que la app no ofrece: exporta a Word o LibreOffice y cambia la fuente allí.`);
      }
    }
  }
  if (rules.minUnits !== undefined && programme.units.length < rules.minUnits) issues.push(`La convocatoria exige al menos ${rules.minUnits} unidades; hay ${programme.units.length}.`);
  if (rules.maxUnits !== undefined && programme.units.length > rules.maxUnits) issues.push(`La convocatoria admite como máximo ${rules.maxUnits} unidades; hay ${programme.units.length}.`);
  const titles = (programme.researchedSections ?? []).map(section => normalized(section.title));
  for (const required of rules.requiredSections ?? []) {
    const wanted = normalized(required);
    if (wanted && !titles.some(title => title === wanted || title.includes(wanted) || wanted.includes(title) && title.length > 3)) issues.push(`Falta el apartado que exige la convocatoria: ${required}.`);
  }
  return issues;
}

/** Presentation that satisfies the numeric rules, keeping the teacher's other choices. */
export function presentationForCallRules(rules: ProgrammeCallRules, current: ProgrammePresentation): ProgrammePresentation {
  const next = structuredClone(current);
  if (rules.minFontSizePt !== undefined && next.fontSizePt < rules.minFontSizePt) next.fontSizePt = Math.ceil(rules.minFontSizePt * 2) / 2;
  if (rules.maxFontSizePt !== undefined && next.fontSizePt > rules.maxFontSizePt) next.fontSizePt = Math.floor(rules.maxFontSizePt * 2) / 2;
  if (rules.minLineSpacing !== undefined && next.lineSpacing < rules.minLineSpacing) next.lineSpacing = rules.minLineSpacing;
  if (rules.minMarginsCm !== undefined) for (const side of ['top', 'right', 'bottom', 'left'] as const) next.marginsCm[side] = Math.max(next.marginsCm[side], Math.max(0.5, rules.minMarginsCm));
  if (rules.fonts?.length) {
    const available = PROGRAMME_FONTS.find(font => rules.fonts!.some(allowed => allowed.toLowerCase() === font.toLowerCase()));
    if (available) next.fontFamily = available;
  }
  // A page limit needs codes in the units and the curriculum texts once, in an appendix.
  if (rules.maxPages !== undefined) { next.maxPages = next.maxPages ? Math.min(next.maxPages, rules.maxPages) : rules.maxPages; next.compactReferences = true; }
  if (rules.minUnits !== undefined) next.minUnits = Math.max(next.minUnits ?? 0, rules.minUnits);
  return next;
}

/** Markdown appendix listing the adopted rules and their provenance. */
export function callRulesMarkdown(rules: ProgrammeCallRules): string[] {
  const value = (field: CallRuleField) => { const item = rules[field]; return Array.isArray(item) ? item.join('; ') : String(item); };
  const origin = (field: CallRuleField | 'call' | 'other') => rules.sourceIds[field]?.length ? ` [${rules.sourceIds[field]!.join(', ')}]` : ' [indicado por el docente]';
  const lines = ['## Requisitos de la convocatoria', '', `Convocatoria: ${rules.call || 'Sin identificar'}${origin('call')}`, ''];
  for (const field of callRuleFieldsWithValue(rules)) lines.push(`- ${CALL_RULE_FIELDS[field]}: ${value(field)}${origin(field)}`);
  if (rules.pageNotes) lines.push(`- Cómputo de páginas: ${rules.pageNotes}`);
  for (const item of rules.other ?? []) lines.push(`- ${item}${origin('other')}`);
  lines.push('', 'Comprobación local de formato y estructura; no acredita la admisión por el tribunal.', '');
  return lines;
}
