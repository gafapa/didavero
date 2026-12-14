import { useEffect, useState } from 'react';
import { CURRICULUM_KINDS } from '../../../shared/curriculum';
import { PROGRAMME_PURPOSES } from '../../../shared/teachingProgramme';
import type { ProgrammeMigrationPreview, ProgrammeReferenceMapping } from '../../../shared/programmeMigration';
import { api } from '../lib/api';
import { Boton } from './ui';

const METHODS: Record<ProgrammeReferenceMapping['method'], string> = {
  id: 'Se conserva', code: 'Reasignada por código', text: 'Reasignada por texto literal', lost: 'Se pierde',
};

/** Preview and confirm moving a programme's drafts to another curriculum version. */
export function ProgrammeMigration({ subjectId, projectId, versionId, onDone, onCancel }: { subjectId: string; projectId: string; versionId: string; onDone: () => void; onCancel: () => void }) {
  const [preview, setPreview] = useState<ProgrammeMigrationPreview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.programmeMigrationPreview(subjectId, projectId, versionId).then(setPreview).catch(failure => setError((failure as Error).message));
  }, [subjectId, projectId, versionId]);
  if (!preview) return <p role={error ? 'alert' : 'status'} className={`pb-5 text-sm ${error ? 'text-error' : 'text-texto-2'}`}>{error || 'Comparando las versiones del currículo…'}</p>;
  const date = (value: string) => new Date(value).toLocaleDateString('es');
  const all = preview.purposes.flatMap(purpose => purpose.references);
  const lost = all.filter(item => item.method === 'lost').length, changed = all.filter(item => item.textChanged).length;
  return <div className="space-y-4 pb-5">
    <p className="text-sm text-texto-2">De la versión activada el {date(preview.from.activatedAt)} ({preview.from.academicYear}) a la activada el {date(preview.to.activatedAt)} ({preview.to.academicYear}).</p>
    <ul className="list-disc space-y-1 pl-5 text-sm text-texto-2">
      <li>Los borradores de las dos modalidades pasan a la nueva versión. Textos, horas, unidades y actividades no cambian; solo sus referencias curriculares.</li>
      <li>Las copias revisadas conservan la versión con la que se revisaron y se pueden seguir descargando.</li>
      <li>La investigación de la estructura y las propuestas de IA pendientes se descartan, porque se hicieron con el currículo anterior. Vuelve a investigar antes de pedir otra propuesta.</li>
      <li>Antes del cambio se guarda una copia completa de la programación en la papelera.</li>
    </ul>
    {preview.purposes.map(purpose => <section key={purpose.purpose} aria-labelledby={`migration-${purpose.purpose}`} className="rounded-xl border border-borde p-4">
      <h3 id={`migration-${purpose.purpose}`} className="font-medium">{PROGRAMME_PURPOSES[purpose.purpose]}</h3>
      {!purpose.hasDraft ? <p className="mt-1 text-sm text-texto-2">Sin borrador: no hay nada que cambiar.</p> : !purpose.references.length ? <p className="mt-1 text-sm text-texto-2">El borrador todavía no usa elementos del currículo.</p> : <>
        <p className="mt-1 text-sm text-texto-2 tabular-nums">{(['id', 'code', 'text', 'lost'] as const).map(method => `${purpose.references.filter(item => item.method === method).length} ${METHODS[method].toLowerCase()}`).join(' · ')}</p>
        <ul className="mt-3 space-y-2 text-sm">{purpose.references.filter(item => item.method !== 'id' || item.textChanged).map(item => <li key={item.fromId} className={item.method === 'lost' ? 'text-error' : 'text-texto-2'}>
          <span className="font-medium">{METHODS[item.method]}{item.textChanged ? ', con texto distinto' : ''}:</span> {CURRICULUM_KINDS[item.kind]} {item.code} — {item.text}
          {item.targetText && item.textChanged && <span className="block pl-4">Nuevo texto: {item.targetCode} — {item.targetText}</span>}
          <span className="block pl-4 text-xs text-texto-3">{item.usedIn.join('; ')}</span>
        </li>)}</ul>
        {!!purpose.detached.length && <div className="mt-3 text-sm text-aviso"><p>Estas actividades pierden una referencia porque el elemento ya no pertenece a su unidad:</p><ul className="list-disc pl-5">{purpose.detached.map(item => <li key={item}>{item}</li>)}</ul></div>}
      </>}
    </section>)}
    {(lost > 0 || changed > 0) && <p className="text-sm text-aviso">{lost ? `${lost} ${lost === 1 ? 'referencia se perderá' : 'referencias se perderán'}. ` : ''}{changed ? `${changed} ${changed === 1 ? 'referencia cambia' : 'referencias cambian'} de texto. ` : ''}Revisa las unidades después del cambio; la lista de aspectos pendientes mostrará la cobertura nueva.</p>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
    <div className="flex justify-end gap-2"><Boton disabled={busy} onClick={onCancel}>Cancelar</Boton><Boton variante="primario" cargando={busy} onClick={() => {
      setBusy(true); setError('');
      api.migrateProgramme(subjectId, projectId, preview.toVersionId, preview.token).then(onDone).catch(failure => setError((failure as Error).message)).finally(() => setBusy(false));
    }}>Cambiar de currículo</Boton></div>
  </div>;
}
