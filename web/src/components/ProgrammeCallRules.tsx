import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { CALL_RULE_FIELDS, callRuleFieldsWithValue, presentationForCallRules, type CallRuleField, type ProgrammeCallRules as Rules } from '../../../shared/programmeCallRules';
import { defaultProgrammePresentation } from '../../../shared/programmePresentation';
import type { ProgrammeResearch } from '../../../shared/programmeResearch';
import type { TeachingProgramme } from '../../../shared/teachingProgramme';
import { AreaTexto, Boton, Campo, Entrada, Modal } from './ui';

const NUMERIC: CallRuleField[] = ['maxPages', 'minFontSizePt', 'maxFontSizePt', 'minLineSpacing', 'minMarginsCm', 'minUnits', 'maxUnits', 'defenceMinutes'];
const LISTS = ['fonts', 'requiredSections'] as const;

function display(rules: Rules, field: CallRuleField) {
  const value = rules[field];
  return Array.isArray(value) ? value.join('; ') : String(value);
}

/** Opposition programmes: formal requirements of the specific call, adopted from research and editable. */
export function ProgrammeCallRules({ programme, research, onChange, disabled }: { programme: TeachingProgramme; research?: ProgrammeResearch; onChange: (value: TeachingProgramme) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const rules = programme.callRules, researched = research?.callRules;
  const newer = !!researched && JSON.stringify(researched) !== JSON.stringify(rules);
  const sourceTitle = (id: string) => research?.sources.find(source => source.id === id)?.title ?? id;
  function set(next: Rules | undefined) { onChange({ ...programme, ...(next ? { callRules: next } : { callRules: undefined }) }); }
  /** Editing a value makes it the teacher's: its research citation no longer applies. */
  function update(field: CallRuleField | 'call' | 'other' | 'pageNotes', value: unknown) {
    const current = rules ?? { call: '', sourceIds: {} };
    const sourceIds = { ...current.sourceIds };
    if (field !== 'pageNotes') delete sourceIds[field];
    const next = { ...current, [field]: value, sourceIds } as Rules;
    if (value === undefined) delete (next as unknown as Record<string, unknown>)[field];
    set(next);
  }
  const applyFormat = () => rules && onChange({ ...programme, presentation: presentationForCallRules(rules, programme.presentation ?? defaultProgrammePresentation()) });
  return <section aria-labelledby="call-rules-heading" className="space-y-3 rounded-xl border border-borde p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 id="call-rules-heading" className="font-semibold">Requisitos de la convocatoria</h3>
        <p className="mt-1 text-xs text-texto-3">Cambian según la comunidad, el año y la especialidad. Se comprueban en la lista de aspectos pendientes y al exportar el PDF; no acreditan la admisión por el tribunal.</p></div>
      <Boton tam="sm" icono={<ClipboardCheck className="size-4" />} disabled={disabled} onClick={() => setOpen(true)}>{rules ? 'Editar requisitos' : 'Indicar requisitos'}</Boton>
    </div>
    {rules ? <>
      <p className="text-sm">{rules.call || 'Convocatoria sin identificar'}</p>
      <ul className="space-y-1 text-sm text-texto-2">{callRuleFieldsWithValue(rules).map(field => <li key={field}>{CALL_RULE_FIELDS[field]}: <span className="text-texto">{display(rules, field)}</span> <span className="text-xs text-texto-3">{rules.sourceIds[field]?.length ? `· ${rules.sourceIds[field]!.map(sourceTitle).join('; ')}` : '· indicado por el docente'}</span></li>)}
        {rules.pageNotes && <li>Cómputo de páginas: {rules.pageNotes}</li>}
        {(rules.other ?? []).map(item => <li key={item}>{item}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Boton tam="sm" disabled={disabled} onClick={applyFormat}>Aplicar al formato</Boton>{newer && <Boton tam="sm" variante="fantasma" disabled={disabled} onClick={() => set(structuredClone(researched))}>Usar los de la última investigación</Boton>}</div>
    </> : <p className="text-sm text-texto-2">{researched ? 'La investigación ha encontrado requisitos de la convocatoria.' : 'Investiga la estructura para localizar la convocatoria de tu comunidad o indica sus requisitos a mano.'} {researched && <button className="underline cursor-pointer" disabled={disabled} onClick={() => set(structuredClone(researched))}>Adoptarlos</button>}</p>}
    <Modal abierto={open} onCerrar={() => setOpen(false)} titulo="Requisitos de la convocatoria" ancho="max-w-2xl"><div className="space-y-4 pb-5">
      <p className="text-sm text-texto-2">Indica solo lo que fije expresamente la convocatoria. Un valor que cambies deja de citar la fuente de la investigación y queda como indicado por ti. Deja vacío lo que la convocatoria no limite.</p>
      <Campo etiqueta="Convocatoria" ayuda="Norma, boletín y fecha, comunidad, año y especialidad."><Entrada value={rules?.call ?? ''} maxLength={2000} onChange={event => update('call', event.target.value)} /></Campo>
      <div className="grid gap-3 sm:grid-cols-2">{NUMERIC.map(field => <Campo key={field} etiqueta={CALL_RULE_FIELDS[field]}><Entrada type="number" min={0} step={field === 'minLineSpacing' || field === 'minMarginsCm' || field.endsWith('FontSizePt') ? 0.1 : 1} value={rules?.[field] as number | undefined ?? ''} onChange={event => update(field, event.target.value === '' ? undefined : Number(event.target.value))} /></Campo>)}</div>
      <Campo etiqueta="Cómputo de páginas" ayuda="Qué no cuenta para el límite (portada, índice, anexos…)."><Entrada value={rules?.pageNotes ?? ''} maxLength={2000} onChange={event => update('pageNotes', event.target.value || undefined)} /></Campo>
      {LISTS.map(field => <Campo key={field} etiqueta={CALL_RULE_FIELDS[field]} ayuda="Uno por línea."><AreaTexto rows={field === 'fonts' ? 2 : 4} value={(rules?.[field] ?? []).join('\n')} onChange={event => update(field, event.target.value.split('\n').map(item => item.trim()).filter(Boolean))} /></Campo>)}
      <Campo etiqueta="Otros requisitos formales" ayuda="Uno por línea: formato del archivo, firma, portada… No se comprueban automáticamente."><AreaTexto rows={3} value={(rules?.other ?? []).join('\n')} onChange={event => update('other', event.target.value.split('\n').map(item => item.trim()).filter(Boolean))} /></Campo>
      <div className="flex flex-wrap justify-between gap-2">{rules ? <Boton variante="fantasma" onClick={() => { set(undefined); setOpen(false); }}>Quitar requisitos</Boton> : <span />}<Boton variante="primario" onClick={() => setOpen(false)}>Listo</Boton></div>
      <p className="text-xs text-texto-3">Los cambios quedan en el borrador hasta guardar.</p>
    </div></Modal>
  </section>;
}
