import {
  prepararRevisionMigracionV2, aceptarRevisionMigracionV2
} from './revision-aceptacion-v2.mjs';
import { revisarPropiosLegado, recuperarPropiosLegado } from './contenidos-propios-v2.mjs';
import { prepararRehomologacion, aplicarRehomologacion, revertirRehomologacion } from './rehomologacion-v2.mjs';

/**
 * Reconstruye el informe de una incorporación ya registrada a partir de la
 * fuente histórica asignada y del mapa persistido. No vuelve a importar,
 * no aprueba equivalencias ni escribe en el documento.
 */
export function recuperarDiagnosticoHistorico(estado, propuesta, revision) {
  if (revision?.estado !== 'ya-aplicada') return revision;
  const mapa = estado?.maps?.[estado.active] || {};
  const marcador = mapa.migracionLegado?.resumen || {};
  const lista = v => Array.isArray(v) ? v : [];
  const num = v => Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0;
  const registro=mapa.migracionLegado?.registroHomologacion;
  const pendientes = lista(registro?.pendientes??propuesta?.pendientes);
  const sinUbicar = lista(registro?.sinUbicar??propuesta?.sinUbicar);
  const conflictos = lista(mapa.conflictos);
  const omitidosVacios = lista(registro?.omitidosVacios??propuesta?.omitidosVacios);
  const grupos = Object.entries(mapa.phase2V28?.groups || {})
    .filter(([, g]) => g?.origen === 'pci-anterior' && g?.legacyGroupId != null)
    .map(([slot, g]) => ({
      slot, nombre: String(g.name || slot),
      planesBimestrales: lista(g.plansBimestrales).length,
      asignacionesContenidos: lista(g.contents).length,
      ids: lista(g.contents)
    }));
  const fuenteDisponible = !!registro || !!propuesta && typeof propuesta === 'object';
  const r = registro ? marcador : propuesta?.resumen || marcador;
  return {
    ...revision,
    puedeAceptar: false,
    diagnosticoRecuperado: true,
    fuenteDisponible,
    resumen: {
      ...revision.resumen,
      agrupamientos: grupos.length,
      agrupamientosPropuestos: num(r.agrupamientosMigrados),
      planesBimestrales: grupos.reduce((n, g) => n + g.planesBimestrales, 0),
      contenidosUnicos: new Set(grupos.flatMap(g => g.ids.map(String))).size,
      asignacionesContenidos: grupos.reduce((n,g)=>n+g.asignacionesContenidos,0),
      conflictosAgrupamientos: conflictos.filter(c => c?.tipo === 'agrupamiento').length,
      pendientesContenidos: fuenteDisponible ? num(r.contenidosPendientes ?? pendientes.filter(p => p?.tipo === 'contenido' && !['parcial', 'recuperable'].includes(p?.estado)).length) : num(marcador.contenidosPendientes),
      parcialesConservados: num(r.contenidosParcialesConservados ?? pendientes.filter(p => p?.tipo === 'contenido' && p?.estado === 'parcial').length),
      noTransferibles: num((r.contenidosNoTransferibles ?? 0) + (r.contenidosRecuperables ?? 0)) || pendientes.filter(p => p?.tipo === 'contenido' && p?.estado === 'recuperable').length,
      pendientesMaterias: num(r.materiasPendientes ?? pendientes.filter(p=>p?.tipo==='materia').length),
      pendientesAgrupamientos: num(r.agrupamientosPendientes ?? pendientes.filter(p=>p?.tipo==='agrupamiento').length),
      sinUbicar: fuenteDisponible ? sinUbicar.length : num(marcador.sinUbicar),
      omitidosVacios: fuenteDisponible ? omitidosVacios.length : num(marcador.agrupamientosVaciosOmitidos)
    },
    detalles: {
      gruposAplicables: grupos.map(({ids,...g})=>g),
      pendientes: structuredClone(pendientes),
      sinUbicar: structuredClone(sinUbicar),
      conflictos: structuredClone(conflictos),
      omitidosVacios: structuredClone(omitidosVacios)
    }
  };
}

/** Aviso dentro del constructor existente. No consulta red ni guarda documentos. */
export function montarAvisoAceptacionV2({ host, getState, applyState,
  canEdit = () => true, canRecover = () => false, canRecoverSlot = () => false, onEvent = () => {} }) {
  const doc = host.ownerDocument;
  let propuesta, revision, estado = 'inactivo', busy = false;
  const element = (tag, text, className) => {
    const el = doc.createElement(tag);
    if (text !== undefined) el.textContent = String(text);
    if (className) el.className = className;
    // Los controles deben quedar accesibles entre el encabezado y el dock móvil.
    if (tag === 'button' || tag === 'summary') el.style.scrollMarginBlock = '100px';
    return el;
  };
  host.id = 'v2MigrationNotice';
  host.className = 'card panel';
  host.hidden = true;
  host.style.marginBottom = '8px';
  host.style.padding = '10px 14px';
  host.style.scrollMarginTop = '88px';
  // El histórico puede contener palabras o referencias sin espacios.
  host.style.overflowWrap = 'anywhere';
  host.setAttribute('aria-labelledby', 'v2MigrationTitle');

  function notify() {
    onEvent({ estado, resumen: revision ? structuredClone(revision.resumen) : null });
  }
  function error(message) {
    estado = 'error';
    render(message);
    notify();
  }
  function preparar(resultado) {
    if (busy) return;
    propuesta = structuredClone(resultado);
    try {
      const actual = getState();
      revision = recuperarDiagnosticoHistorico(actual, propuesta,
        prepararRevisionMigracionV2(actual, propuesta));
      estado = revision.estado;
      render();
      notify();
    } catch (e) { error(e.message); }
  }
  function cancelar() {
    if (busy || estado === 'aceptada' || estado === 'ya-aplicada') return;
    estado = 'cancelada';
    render();
    notify();
  }
  function invalidar() {
    // Una importación o cambio de contexto exige recibir otra propuesta explícita.
    propuesta = undefined;
    revision = undefined;
    estado = 'inactivo';
    host.hidden = true;
    host.replaceChildren();
  }
  async function aceptar() {
    if (busy || !revision?.puedeAceptar) return;
    if (!canEdit()) {
      error('La sesión actual no permite incorporar el trabajo anterior. No se aplicó la propuesta.');
      return;
    }
    busy = true;
    host.querySelectorAll('button').forEach(button => { button.disabled = true; });
    try {
      const result = aceptarRevisionMigracionV2(getState(), revision, new Date().toISOString());
      const guardado = result.estado === 'aceptada' ? await applyState(result.estadoV2) : null;
      revision = result.revision;
      estado = result.estado;
      render(guardado?.guardadoRemoto === true
        ? 'La FG asignada se incorporó al PCI y se confirmó su guardado en Supabase. Los conflictos y pendientes siguen disponibles para revisión.'
        : undefined);
      notify();
      return estado === 'aceptada' || estado === 'ya-aplicada';
    } catch (e) { error(e.message); return false; }
    finally { busy = false; }
  }
  function metric(parent, key, title) {
    const block = element('div');
    const value = element('strong', revision.resumen[key] ?? 0);
    value.dataset.migrationCount = key;
    block.append(value, element('div', title, 'help'));
    parent.append(block);
  }
  function detailList(parent, title, items, describe) {
    if (!items.length) return;
    parent.append(element('h3', title));
    const list = element('ul');
    for (const item of items) {
      const line = element('li');
      const { name, reason } = describe(item);
      line.append(element('strong', name));
      if (reason) line.append(element('p', reason, 'help'));
      list.append(line);
    }
    parent.append(list);
  }
  function render(customMessage) {
    host.hidden = false;
    host.dataset.estado = estado;
    host.replaceChildren();
    host.style.padding = '10px 14px';
    const title = element('h2', estado === 'aceptada' || estado === 'ya-aplicada'
      ? 'Trabajo anterior · diagnóstico de incorporación' : 'Incorporar el trabajo anterior a este PCI');
    title.id = 'v2MigrationTitle';
    host.append(title);
    const messages = {
      lista: 'Revisá la propuesta antes de incorporarla. El trabajo anterior se conserva y los espacios que ya tienen trabajo no se reemplazan.',
      actualizada: 'El mapa cambió mientras revisabas la propuesta. Se actualizaron los resultados; revisalos antes de volver a aceptar. Todavía no se incorporó nada.',
      aceptada: 'La copia se incorporó al borrador local. No se guardó en línea. Los conflictos y pendientes continúan disponibles para revisión.',
      cancelada: 'La incorporación fue cancelada. El mapa, los contenidos y los planes permanecen sin cambios.',
      'ya-aplicada': 'Este PCI ya tiene registrada la incorporación del trabajo anterior. No se volverá a aplicar ni se duplicarán sus agrupamientos.',
      'sin-aplicables': 'No hay agrupamientos disponibles para incorporar. Revisá los conflictos y pendientes; no se registró ninguna aceptación.'
    };
    const status = element('p', customMessage || messages[estado] || '', 'help');
    status.id = 'v2MigrationStatus';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    host.append(status);
    if (revision?.diagnosticoRecuperado) {
      host.append(element('p', revision.fuenteDisponible
        ? 'Diagnóstico de la fuente histórica asignada. No es una nueva incorporación ni certifica que las equivalencias ya hayan sido revisadas.'
        : 'Se conserva el resumen del registro anterior. La fuente histórica no está disponible para reconstruir el detalle; no se reemplazó ningún trabajo.', 'help'));
    }
    // Sin trabajo previo no hay operación posible: evitar un panel de 9
    // contadores vacíos y botones que parecen habilitados.
    const tienePendientes = revision && (
      (revision.detalles?.pendientes?.length || 0) > 0 ||
      (revision.detalles?.sinUbicar?.length || 0) > 0 ||
      (revision.detalles?.conflictos?.length || 0) > 0
    );
    if (estado === 'sin-aplicables' && tienePendientes) {
      title.textContent = 'Trabajo anterior pendiente de revisión';
    }
    if (estado === 'sin-aplicables' && revision && !tienePendientes) {
      const omitted = Number(revision.resumen?.omitidosVacios || 0);
      title.textContent = 'Trabajo anterior · sin contenido para incorporar';
      status.textContent = omitted
        ? 'No hay trabajo desarrollado para migrar. Se detectaron '+omitted+' agrupamientos vacíos, que no se incorporan.'
        : 'No hay trabajo anterior disponible para incorporar.';
      const info = element('details');
      info.id = 'v2MigrationDetails';
      info.append(element('summary', 'Ver diagnóstico del trabajo anterior'));
      const count = element('p', omitted+' agrupamientos vacíos omitidos; 0 planes y 0 contenidos para incorporar.', 'help');
      info.append(count);
      const data = revision.detalles || {};
      detailList(info, 'Agrupamientos vacíos omitidos', data.omitidosVacios || [],
        item => ({ name: (item.area || 'Área') + ' · nivel ' + (item.nivel ?? 'sin indicar'),
          reason: (item.planesPlantilla || 0) + ' plantillas sin desarrollo.' }));
      host.append(info);
      return;
    }
    if (estado === 'cancelada') {
      const reopen = element('button', 'Volver a revisar', 'btn soft');
      reopen.id = 'v2MigrationReview';
      reopen.type = 'button';
      reopen.onclick = () => preparar(propuesta);
      host.append(reopen);
      return;
    }
    if (!revision || estado === 'error') return;
    const metrics = element('div');
    metrics.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin:8px 0';
    const applied = estado === 'aceptada' || estado === 'ya-aplicada';
    for (const [key, label] of [
      ['agrupamientos', applied ? 'Agrupamientos incorporados' : 'Agrupamientos por incorporar'],
      ['planesBimestrales', applied ? 'Planes bimestrales conservados' : 'Planes bimestrales por conservar'],
      ['contenidosUnicos', 'Contenidos diferentes'],
      ['conflictosAgrupamientos', 'Agrupamientos con conflicto'],
      ['pendientesContenidos', 'Contenidos pendientes de equivalencia'],
      ['parcialesConservados', 'Partes históricas conservadas (sin cobertura completa)'],
      ['noTransferibles', 'Contenidos conservados sin destino V2'],
      ['pendientesMaterias', 'Materias pendientes de correspondencia'],
      ['pendientesAgrupamientos', 'Agrupamientos pendientes'],
      ['sinUbicar', 'Elementos sin ubicación'],
      ['omitidosVacios', 'Agrupamientos vacíos omitidos']
    ]) metric(metrics, key, label);
    const summary = element('details');
    summary.id = 'v2MigrationSummary';
    summary.append(element('summary', 'Ver resumen de la migración'));
    summary.append(metrics);
    host.append(summary);
    if (revision.social?.propuesta) {
      const labs = option => option === 'B' ? 12 : 10;
      host.append(element('p', revision.social.conflicto
        ? `Se mantiene la opción de ${labs(revision.social.actual)} laboratorios de Sociales. La propuesta de ${labs(revision.social.propuesta)} requiere resolver los conflictos.`
        : `Ciencias Sociales: opción de ${labs(revision.social.efectiva)} laboratorios.`, 'help'));
    }
    const details = element('details');
    details.id = 'v2MigrationDetails';
    details.append(element('summary', 'Ver agrupamientos, conflictos y pendientes'));
    const data = revision.detalles;
    detailList(details, applied ? 'Agrupamientos incorporados' : 'Agrupamientos por incorporar',
      data.gruposAplicables, item => ({ name: item.nombre || 'Agrupamiento anterior',
        reason: `${item.planesBimestrales} planes bimestrales; ${item.asignacionesContenidos} asignaciones de contenidos.` }));
    detailList(details, 'Conflictos que requieren revisión', data.conflictos,
      item => ({ name: item.tipo === 'opcion-social' ? 'Opción de Ciencias Sociales'
        : item.grupo?.name || 'Espacio con trabajo previo', reason: item.motivo }));
    const describe = item => ({
      name: [item.area, item.anio ? 'Año '+item.anio : '', item.slot,
        item.matrixId ? 'ID '+item.matrixId : '', item.estado==='parcial'?'Cobertura parcial (contenido histórico)':item.estado==='recuperable'?'Recuperable':'',
        item.grupoOriginal?.name || item.textoOriginal || item.materia || 'Elemento anterior']
        .filter(Boolean).join(' · '),
      reason: [item.motivo, ...(Array.isArray(item.referenciasSugeridas) ? item.referenciasSugeridas.map(r =>
        'Referencia para revisión: '+[r.id, r.subject, r.text].filter(Boolean).join(' · ')) : [])]
        .filter(Boolean).join(' | ')
    });
    detailList(details, 'Pendientes de revisión', data.pendientes, describe);
    detailList(details, 'Sin ubicación en el mapa', data.sinUbicar, describe);
    detailList(details, 'Agrupamientos vacíos omitidos', data.omitidosVacios,
      item => ({ name: `${item.area} · nivel ${item.nivel ?? 'sin indicar'}`,
        reason: `${item.planesPlantilla || 0} plantillas de planes bimestrales sin desarrollo.` }));
    host.append(details);
    if (tienePendientes) {
      const download = element('button', 'Descargar informe de revisión', 'btn soft small');
      download.type = 'button';
      download.onclick = () => {
        const informe = {
          schema:'pci-diagnostico-historico/1',
          orientacion: revision.orientacion,
          fecha: new Date().toISOString(),
          estado: revision.estado,
          fuenteDisponible: revision.fuenteDisponible !== false,
          resumen: revision.resumen,
          detalles: revision.detalles
        };
        const url = URL.createObjectURL(new Blob([JSON.stringify(informe,null,2)],{type:'application/json'}));
        const a=element('a');a.href=url;a.download='pci-revision-trabajo-anterior.json';
        host.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      host.append(download);
    }
    const rules = element('details');
    rules.append(element('summary', 'Condiciones de incorporación y guardado'));
    rules.append(element('p', 'Dos planes por espacio cuatrimestral y cuatro por espacio anual. La incorporación no valida equivalencias y el guardado remoto debe confirmarse.', 'help'));
    host.append(rules);
    if ((estado === 'aceptada' || estado === 'ya-aplicada') && canRecover() && propuesta?.groups) {
      // Rehomologación posterior: equivalencias aprobadas después de la
      // incorporación. Vista previa explícita, aplicación atómica y reversión.
      let vista = null;
      try { vista = prepararRehomologacion({ estado: getState(), propuesta, slotPermitido: canRecoverSlot }); } catch { vista = null; }
      const registro = Object.entries(getState()?.maps?.[getState()?.active]?.rehomologacionV1?.acciones || {}).filter(([, a]) => !a.revertida);
      if (vista && (vista.operaciones.length || registro.length)) {
        const section = element('details');
        section.id = 'v2Rehomologacion';
        section.append(element('summary', 'Equivalencias aprobadas después de la incorporación · ' + vista.operaciones.length + ' disponibles'));
        section.append(element('p', 'Los equipos curriculares aprobaron nuevas equivalencias para contenidos del PCI anterior. Se agregan sin quitar lo que la escuela cambió y se actualizan los planes que todavía seleccionaban el contenido anterior. Las partes conservadas no acreditan cobertura completa.', 'help'));
        const casillas = (items, texto, prefijo) => items.map(([id, item]) => {
          const label = element('label', undefined, 'row');
          label.style.cssText = 'display:flex;align-items:flex-start;gap:8px;margin:8px 0';
          const box = element('input'); box.type = 'checkbox'; box.value = id; box.dataset[prefijo] = '1';
          label.append(box, element('span', texto(item))); section.append(label); return box;
        });
        const nuevas = casillas(vista.operaciones.map(o => [o.id, o]), o => o.slot + ' · ' + o.etiqueta + (o.planes.length ? ' · ' + o.planes.length + ' plan(es)' : ''), 'rehom');
        detailList(section, 'Sin incorporación automática', vista.observaciones, x => ({ name: x.slot + (x.origen ? ' · ' + x.origen : ''), reason: x.motivo }));
        const ejecutar = async (accion, mensaje) => {
          if (busy || !canEdit() || !canRecover()) return;
          busy = true;
          try { const r = accion(); if (!r) return; const saved = await applyState(r);
            render(mensaje + (saved?.guardadoRemoto === true ? ' Guardado en Supabase.' : ' Confirmá el guardado remoto.')); }
          catch (e) { render('No se aplicó ningún cambio: ' + String(e.message || e)); }
          finally { busy = false; }
        };
        if (nuevas.length) {
          const aplicar = element('button', 'Aplicar equivalencias seleccionadas', 'btn soft');
          aplicar.type = 'button'; aplicar.id = 'v2RehomologacionAplicar';
          aplicar.onclick = () => ejecutar(() => {
            const ids = nuevas.filter(x => x.checked).map(x => x.value);
            if (!ids.length) return null;
            const r = aplicarRehomologacion({ estado: getState(), revision: vista, seleccion: ids, fecha: new Date().toISOString() });
            return r.estadoV2;
          }, 'Equivalencias aplicadas.');
          section.append(aplicar);
        }
        if (registro.length) {
          const previas = casillas(registro, a => 'Revertir · ' + a.slot + ' · ' + a.origen + ' (' + a.fecha.slice(0, 10) + ')', 'revertir');
          const revertir = element('button', 'Revertir operaciones seleccionadas', 'btn soft');
          revertir.type = 'button'; revertir.id = 'v2RehomologacionRevertir';
          revertir.onclick = () => ejecutar(() => {
            const ids = previas.filter(x => x.checked).map(x => x.value);
            if (!ids.length) return null;
            const r = revertirRehomologacion({ estado: getState(), ids, fecha: new Date().toISOString() });
            if (r.rechazadas.length) throw Error(r.rechazadas.map(x => x.motivo).join('; '));
            return r.estadoV2;
          }, 'Operaciones revertidas.');
          section.append(revertir);
        }
        host.append(section);
      }
    }
    if (estado === 'aceptada' || estado === 'ya-aplicada') {
      // El original quedó dentro de grupoOriginal. La recuperación es una
      // acción separada, con selección explícita, y no repite la migración.
      {
        const permitted=canRecover();
        const propios = revisarPropiosLegado(getState(),{slotPermitido:()=>permitted});
        if (propios.available.length || propios.pending.length) {
          const section = element('details');
          section.id = 'v2HistoricalOwnContents';
          section.append(element('summary','Contenidos propios históricos · '+propios.available.length+' disponibles para recuperar'));
          section.append(element('p','Estos textos están conservados en el original. Seleccioná los que corresponden a este espacio; la materia se debe revisar y no se contabilizan como contenidos oficiales. Los textos coincidentes y ubicaciones dudosas quedan pendientes.', 'help'));
          const picks = [];
          for (const item of propios.available) {
            const label = element('label', undefined, 'row');
            label.style.cssText='display:flex;align-items:flex-start;gap:8px;margin:8px 0';
            const box=element('input');box.type='checkbox';box.value=item.id;
            label.append(box,element('span',item.name+' · '+item.row.text));
            picks.push(box);section.append(label);
          }
          detailList(section,'Requieren revisión',propios.pending,item=>({name:item.slot+' · '+item.legacyCustomId,reason:item.motivo}));
          if(picks.length){
            const recover=element('button','Recuperar contenidos propios seleccionados','btn soft');
            recover.type='button';recover.id='v2RecoverHistoricalOwn';
            recover.onclick=async()=>{
              if(busy||!canEdit()||!canRecover())return;
              const ids=picks.filter(x=>x.checked).map(x=>x.value);
              if(!ids.length)return;
              // El callback comprueba el espacio visible y sus permisos sólo
              // tras el clic, nunca al consultar el diagnóstico.
              busy=true;recover.disabled=true;
              try{
                const actual=getState();
                const selected=revisarPropiosLegado(actual).available.filter(x=>ids.includes(x.id));
                if(selected.length!==ids.length||selected.some(x=>!canRecoverSlot(x.slot)))
                  throw Error('Algún contenido o permiso cambió. Volvé a revisar antes de recuperar.');
                const slots=new Set(selected.map(x=>x.slot));
                const result=recuperarPropiosLegado(getState(),{selectedIds:ids,slotPermitido:s=>slots.has(s)});
                if(result.added!==ids.length)throw Error('La revisión cambió; no se recuperaron los contenidos.');
                const saved=await applyState(result.estadoV2);
                const current=getState();
                revision=recuperarDiagnosticoHistorico(current,propuesta,prepararRevisionMigracionV2(current,propuesta));
                render(saved?.guardadoRemoto===true
                  ? result.added+' contenidos propios recuperados y guardados en Supabase. Revisá la materia de cada uno.'
                  : result.added+' contenidos propios recuperados en el borrador. Confirmá el guardado remoto.');
              }catch(e){render('No se confirmó la recuperación: '+String(e.message||e));}
              finally{busy=false;}
            };
            section.append(recover);
          }
          host.append(section);
        }
      }
      const completed = element('button', 'Incorporación ya registrada', 'btn mint');
      completed.id = 'v2MigrationAccept';
      completed.type = 'button';
      completed.disabled = true;
      host.append(completed);
      return;
    }
    const actions = element('div', undefined, 'row');
    actions.style.flexWrap = 'wrap';
    const accept = element('button', 'Incorporar al borrador', 'btn mint');
    accept.type = 'button';
    accept.id = 'v2MigrationAccept';
    accept.disabled = !revision.puedeAceptar || !canEdit();
    accept.onclick = aceptar;
    const cancel = element('button', 'Cancelar', 'btn soft');
    cancel.type = 'button';
    cancel.id = 'v2MigrationCancel';
    cancel.onclick = cancelar;
    actions.append(accept, cancel);
    host.append(actions);
  }
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape' && ['lista', 'actualizada', 'sin-aplicables'].includes(estado)) {
      event.preventDefault();
      cancelar();
    }
  });
  // La asignación institucional ya es explícita. No automatizar si el
  // destino contiene trabajo en conflicto; en ese caso sigue la revisión humana.
  function aceptarAsignacion() {
    if (!revision?.puedeAceptar || revision.detalles?.conflictos?.length) return false;
    return aceptar();
  }
  return { preparar, invalidar, error, aceptar, aceptarAsignacion };
}
