import {parsePciRoute, pciRouteHref} from '../pci-router.mjs';
import {filteredHistoricForPci} from '../vinculos-historicos.mjs';
import {loadMatrixContents} from '../integracion-curricular/catalogos.js';
import {crearClienteEscuela, permisosSesion} from './datos-escuela.mjs';
import {identidadPci, leerBorrador, guardarBorrador, borradorSincronizadoCon, resguardarBorrador, claveBorrador} from './documentos.mjs';
import {montarEscuela} from './escuela.mjs';
import {cargarAplicacionV2} from './cargador.mjs';
import {crearColaGuardadoV2} from './persistencia-cola.mjs';

const $ = id => document.getElementById(id);
const mostrar = (id, visible) => { if ($(id)) $(id).hidden = !visible; };
const estado = texto => { if ($('status')) $('status').textContent = texto; };

function solicitarIngreso(mensaje) {
  mostrar('app', false);
  mostrar('authRequired', true);
  mostrar('fatal', false);
  if ($('authHelp')) $('authHelp').textContent = mensaje;
  estado('Ingresá con la clave de tu escuela para continuar.');
}

function informarError(error) {
  mostrar('app', false);
  mostrar('authRequired', false);
  if (!$('fatal')) {
    const main = document.createElement('main');
    main.className = 'card';
    main.style.cssText = 'max-width:760px;margin:32px auto;padding:24px;font-family:system-ui';
    const title = document.createElement('h1');
    title.textContent = 'No se pudo abrir este PCI';
    const detail = document.createElement('p');
    detail.textContent = error.message || String(error);
    const back = document.createElement('a');
    back.href = pciRouteHref(location.href, {schoolId:parsePciRoute(location.href).schoolId});
    back.textContent = 'Volver a mi escuela';
    main.append(title, detail, back);
    document.body.replaceChildren(main);
    return;
  }
  $('fatal').textContent = error.message || String(error);
  mostrar('fatal', true);
  estado('No se pudo abrir el PCI. El trabajo conservado no se modificó.');
}

function descargarJson(nombre, contenido) {
  const url = URL.createObjectURL(new Blob([contenido], {type:'application/json'}));
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Recuperación explícita tras un conflicto. Nada se descarta: el borrador
 * local queda en su resguardo y la versión del servidor sigue en el historial
 * de Supabase (pci_collaboration.unit_history). La persona puede descargar
 * ambas y, si tiene permiso de edición, volver a aplicar sus cambios como una
 * revisión nueva sobre la vigente.
 */
function ofrecerRecuperacion({clave, contexto, copiaServidor}) {
  const destino = document.getElementById('pciV2ContextNotice');
  const contenido = localStorage.getItem(clave);
  if (!destino || contenido === null) return;
  const sello = Date.now();
  const crear = (texto, accion, clase = '') => {
    const boton = document.createElement('button');
    boton.type = 'button';
    // Clases existentes del motor V2 (las mismas de «Reintentar guardado»): sin estilos nuevos.
    boton.className = ('btn soft small pci-v2-resguardo ' + clase).trim();
    boton.textContent = texto;
    boton.onclick = accion;
    return boton;
  };
  const acciones = document.createElement('p');
  acciones.className = 'pci-v2-resguardo-acciones';
  acciones.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px';
  acciones.append(crear('Descargar mis cambios no confirmados', () =>
    descargarJson('pci-' + contexto.pci.pci_id + '-mis-cambios-' + sello + '.json', contenido)));
  if (copiaServidor) acciones.append(crear('Descargar lo guardado en línea', () =>
    descargarJson('pci-' + contexto.pci.pci_id + '-servidor-' + sello + '.json', JSON.stringify(copiaServidor))));
  if (contexto.permissions?.puedeEditar && typeof window.PCIAplicacionV2?.aplicarConfirmado === 'function') {
    acciones.append(crear('Recuperar mis cambios en este PCI', async () => {
      if (!window.confirm('Se aplicarán tus cambios no confirmados como una versión nueva. ' +
        'La versión actual del servidor queda en el historial y podés descargarla antes de continuar. ¿Continuar?')) return;
      try {
        const registro = JSON.parse(contenido);
        const { guardadoRemoto } = await window.PCIAplicacionV2.aplicarConfirmado(registro.v2);
        // Solo se informa éxito cuando el servidor confirmó la nueva revisión.
        if (!guardadoRemoto) throw new Error('el servidor no confirmó el guardado (otra persona guardó antes o no hay conexión)');
        acciones.replaceChildren('Tus cambios se guardaron sobre lo vigente. El resguardo local se conserva.');
      } catch (error) {
        acciones.append(document.createElement('br'), 'No se pudieron aplicar: ' + (error.message || error) +
          '. Tus cambios siguen resguardados.');
      }
    }, 'pci-v2-resguardo-recuperar'));
  }
  destino.append(acciones);
}

/**
 * Resguardos de cambios en conflicto guardados en el servidor. Se ofrecen en el
 * mismo aviso y con las mismas clases que el resguardo local: descargar o,
 * con permiso de edición, recuperar como una versión nueva. Nada se borra.
 * Si el servicio todavía no ofrece resguardos (versión anterior), no se muestra nada.
 */
async function ofrecerResguardosServidor({cliente, contexto, lista}) {
  const destino = document.getElementById('pciV2ContextNotice');
  if (!destino || typeof cliente.listarResguardosConflicto !== 'function' || lista === null) return;
  const POR_PAGINA = 5;
  if (lista === undefined) {
    try { lista = await cliente.listarResguardosConflicto(contexto, {cursor: 0, limit: POR_PAGINA}); } catch { return; }
  }
  if (!lista?.total) return;
  const bloque = document.createElement('p');
  bloque.className = 'pci-v2-resguardo-acciones pci-v2-resguardo-servidor';
  bloque.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center';
  bloque.append('Cambios no confirmados resguardados en el servidor (' + lista.total + '):');
  const crear = (texto, accion, clase, id) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = ('btn soft small pci-v2-resguardo ' + clase).trim();
    if (id) boton.dataset.resguardo = id;
    boton.textContent = texto;
    boton.onclick = accion;
    return boton;
  };
  const agregar = r => {
    const fecha = new Date(r.fecha).toLocaleString('es-AR');
    bloque.insertBefore(crear('Descargar resguardo del ' + fecha, async () => {
      try {
        const doc = await cliente.obtenerResguardoConflicto(contexto, r.backup_id);
        descargarJson('pci-' + contexto.pci.pci_id + '-resguardo-' + r.backup_id + '.json', JSON.stringify(doc.document));
      } catch (error) { bloque.append(document.createElement('br'), 'No se pudo descargar: ' + (error.message || error)); }
    }, 'pci-v2-resguardo-servidor-descargar', r.backup_id), mas);
    if (contexto.permissions?.puedeEditar && typeof window.PCIAplicacionV2?.aplicarConfirmado === 'function') {
      bloque.insertBefore(crear('Recuperar resguardo del ' + fecha, async () => {
        if (!window.confirm('Se aplicarán los cambios resguardados como una revisión nueva. ' +
          'La versión actual queda en el historial del servidor. ¿Continuar?')) return;
        try {
          const doc = await cliente.obtenerResguardoConflicto(contexto, r.backup_id);
          const { guardadoRemoto } = await window.PCIAplicacionV2.aplicarConfirmado(doc.document.v2);
          // Solo se informa éxito cuando el servidor confirmó la nueva revisión.
          if (!guardadoRemoto) throw new Error('el servidor no confirmó el guardado (otra persona guardó antes o no hay conexión)');
          bloque.replaceChildren('Resguardo recuperado como una revisión nueva. El resguardo se conserva en el servidor.');
        } catch (error) {
          bloque.append(document.createElement('br'), 'No se pudo recuperar: ' + (error.message || error) + '. El resguardo sigue en el servidor.');
        }
      }, 'pci-v2-resguardo-servidor-recuperar', r.backup_id), mas);
    }
  };
  // «Mostrar más»: páginas siguientes sin perder referencias (la lista completa está en el servidor).
  const mas = crear('Mostrar más resguardos', async () => {
     if (mas.disabled || siguiente === null) return;
     mas.disabled = true;
     try {
      const pagina = await cliente.listarResguardosConflicto(contexto, {cursor: siguiente, limit: POR_PAGINA});
      pagina.resguardos.forEach(agregar);
      siguiente = pagina.siguiente;
      mas.hidden = siguiente === null;
    } catch (error) { bloque.append(document.createElement('br'), 'No se pudo cargar más: ' + (error.message || error)); }
    finally { mas.disabled = false; }
   }, 'pci-v2-resguardo-servidor-mas');
  let siguiente = lista.siguiente;
  bloque.append(mas);
  lista.resguardos.forEach(agregar);
  mas.hidden = siguiente === null;
  destino.append(bloque);
}

/** El contexto sólo se crea después de verificar la sesión y el alcance escolar. */
async function iniciar() {
  const cliente = crearClienteEscuela();
  estado('Verificando el ingreso a la escuela…');
  let session;
  try { session = await cliente.validarSesion(); }
  catch (error) {
    if (error.status === 401 || error.code === 'SIN_SESION' || error.code === 'SESION_REQUERIDA') {
      solicitarIngreso('Ingresá con el código institucional y tus datos habituales.');
      return;
    }
    throw error;
  }
  if (!session) { solicitarIngreso('Ingresá con el código institucional y tus datos habituales.'); return; }
  const route = parsePciRoute(location.href);
  const escuelas = await cliente.listarEscuelas();
  const elegida = route.schoolId
    ? escuelas.find(s => Number(s.school_id ?? s.id) === route.schoolId)
    : escuelas[0];
  if (!elegida) throw Error('La escuela solicitada no pertenece al alcance de esta sesión.');
  const school = {...elegida, id:Number(elegida.school_id ?? elegida.id)};
  const permissions = permisosSesion(session);
  const contexto = {school, session, permissions, remotoDisponible:false};
  if (!route.schoolId) history.replaceState(null, '', pciRouteHref(location.href, {schoolId:school.id}));

  estado('Cargando los PCI de la escuela…');
  const pcis = await cliente.listarPcis(school.id);
  let vinculos;
  try { vinculos = await cliente.obtenerVinculos(school.id); }
  catch (error) {
    // Sin la asignación verificada no se ofrece incorporar el histórico.
    // La lectura del PCI y los borradores propios siguen estando disponibles.
    if (error.status === 401 || error.status === 403) throw error;
    vinculos = {exists:false, document:null, rows:[], error:error.message};
  }
  if (!route.pciId) {
    try {
      contexto.release = await cliente.obtenerEstadoActualizacion(school.id);
    } catch (error) {
      // Compatibilidad con la Edge anterior: no afecta la lectura o edicion.
      // La autorizacion de altas, cuando esta activa, siempre se verifica en servidor.
      contexto.release = null;
      if (error.status === 401 || error.status === 403) throw error;
    }
    montarEscuela({contexto, escuelas, pcis, vinculos, cliente});
    mostrar('authRequired', false);
    mostrar('fatal', false);
    mostrar('app', true);
    estado(vinculos.error
      ? 'Escuela abierta. No se pudo consultar la asignación del trabajo anterior.'
      : 'Seleccioná un PCI de tu escuela para continuar.');
    return;
  }
  if (!pcis.some(p => p.pci_id === route.pciId))
    throw Error('El PCI solicitado no pertenece a la escuela seleccionada.');
  const pci = await cliente.obtenerPci(school.id, route.pciId);
  if (Number(pci.school_id) !== school.id || pci.pci_id !== route.pciId)
    throw Error('La identidad del PCI recibido no coincide con la escuela solicitada.');
  contexto.pci = pci;
  identidadPci(contexto);
  contexto.permissions = {
    ...permissions,
    puedeEditar:permissions.puedeEditar && ['borrador','en_revision'].includes(pci.status),
  };

  let unidad = {exists:false, revision:0, document:null};
  try {
    unidad = await cliente.obtenerUnidad(contexto);
    contexto.remotoDisponible = true;
  } catch (error) {
    if (error.code !== 'CONTRATO_V2_NO_DISPONIBLE') throw error;
    contexto.avisoPersistencia = 'Borrador local. El servicio de la escuela todavía no admite el guardado de este formato V2.';
  }
  let borrador = leerBorrador(contexto);
  const copiaServidor = unidad.exists && unidad.document ? unidad.document : null;
  if (borrador && unidad.exists && Number(borrador.revisionRemota) !== Number(unidad.revision)) {
    // Nunca bloquear el PCI: el servidor es la versión vigente. Si el borrador
    // ya estaba confirmado no aporta nada; si tenía cambios sin subir, se
    // resguarda completo (sin borrarse) y se avisa para descargarlo o compararlo.
    const conCambiosPropios = !borradorSincronizadoCon(borrador, unidad);
    let clave;
    // Si el navegador no permite copiar (almacenamiento lleno), el borrador
    // queda donde estaba, intacto, y se ofrece igual su descarga.
    try { clave = resguardarBorrador(contexto); }
    catch { clave = claveBorrador(contexto); }
    if (conCambiosPropios) {
      // También se sube al servidor como resguardo separado (ver más abajo).
      contexto.borradorEnConflicto = borrador.v2;
      contexto.avisoPersistencia = 'Otra persona guardó cambios más recientes. Se abrió lo guardado en línea y ' +
        'tus cambios no confirmados quedaron resguardados en este navegador. Podés descargarlos para compararlos.';
      contexto.resguardoPendiente = clave;
    }
    borrador = null;
  }
  // Mismo punto de partida que el servidor pero con cambios sin subir
  // (corte de red, cierre del navegador): se abren y se suben al terminar de cargar.
  const cambiosPendientes = Boolean(borrador && contexto.remotoDisponible &&
    borrador.sincronizado !== true && !borradorSincronizadoCon(borrador, unidad));
  const estadoInicial = borrador?.v2 ?? unidad.document?.v2 ?? null;
  contexto.revisionRemota = Number(unidad.revision) || 0;

  let fuenteLegado = null;
  if (!vinculos.error && pci.legacy_state && pci.model !== 'ba15') {
    const linked = filteredHistoricForPci(pci.legacy_state, vinculos.document, pci);
    const origenCompatible = pci.model === 'tecnica' || pci.legacy_state.profile !== 'tecnica' || linked.legacyMode === 'seleccion-explicita';
    if (origenCompatible && Object.values(linked.state?.areas || {}).some(a => a.groups?.length)) {
      fuenteLegado = linked.state;
      // Una asignación explícita de FG es la autorización institucional para
      // incorporar el histórico al PCI. Sólo se automatiza con origen completo,
      // conexión remota y sin un desarrollo anterior que pueda sobrescribirse.
      contexto.incorporarFgAsignada = pci.model === 'comun' && vinculos.exists === true &&
        linked.legacyMode === 'seleccion-explicita' && !linked.missing?.length &&
        contexto.remotoDisponible && !unidad.exists && estadoInicial === null;
    }
    if (linked.missing?.length)
      contexto.avisoHistorico = 'Algunos agrupamientos asignados no están en el resguardo histórico de este PCI. Revisá sus vínculos desde la escuela.';
  } else if (vinculos.error) {
    contexto.avisoHistorico = 'No se pudo comprobar la asignación del trabajo anterior. Su incorporación queda pendiente de esa consulta.';
  }
  const matrixRows = fuenteLegado
    ? await loadMatrixContents({base:new URL('data', location.href).href})
    : [];
  estado('Abriendo el constructor y el desarrollo curricular…');
  // Prioridad: preservar siempre el trabajo local y consolidar escrituras
  // remotas sin perder revisiones. Un corte de red no bloquea futuros reintentos;
  // un conflicto 409 sí exige conciliación explícita.
  // Resguardo en servidor de cambios en conflicto: copia separada del PCI que
  // no pisa la versión vigente y se recupera desde cualquier computadora.
  // Una sesión conserva un único resguardo y lo actualiza con revisión esperada.
  const resguardarEnServidor = (() => {
    let id = null, revision = 0, ultimo = null, cadena = Promise.resolve();
    const informar = (texto, error = false) => {
      const aviso = document.getElementById('pciV2DraftStatus');
      if (!aviso) return;
      aviso.textContent = texto;
      if (error) aviso.dataset.error = 'true'; else delete aviso.dataset.error;
    };
    return estado => {
      if (!contexto.permissions?.puedeEditar || !contexto.remotoDisponible ||
        typeof cliente.guardarResguardoConflicto !== 'function') return Promise.resolve(false);
      ultimo = estado;
      cadena = cadena.then(async () => {
        if (!ultimo) return true;
        const pendiente = ultimo; ultimo = null;
        id ??= globalThis.crypto.randomUUID();
        const r = await cliente.guardarResguardoConflicto(contexto, pendiente,
          {backup_id: id, expected_revision: revision, base_revision: contexto.revisionRemota});
        id = r.backup_id || id;
         revision = r.revision;
         contexto.resguardoServidor = id;
         if (r.indexado === false && r.localizable !== true) {
           informar('El documento está resguardado en el servidor, pero aún no se confirmó su acceso desde otra computadora. Conservá también la copia local.', true);
           return false;
         }
        informar('Otra persona guardó antes. Tus cambios quedaron resguardados en el servidor, sin pisar lo vigente. ' +
          'Podés recuperarlos desde cualquier computadora.');
        return true;
      }).catch(error => {
        informar('No se pudo resguardar en el servidor: ' + (error.message || error) +
          '. Tus cambios siguen en este navegador; descargalos antes de cerrarlo.', true);
        return false;
      });
      return cadena;
    };
  })();
  const cola=crearColaGuardadoV2({
    alConflicto: estado => resguardarEnServidor(estado),
    revisionInicial:contexto.revisionRemota,
    remotoDisponible:contexto.remotoDisponible,
    guardarLocal:(snapshot,revision,sincronizado)=>guardarBorrador(contexto,snapshot,{
      revisionRemota:revision,sincronizado
    }),
    guardarRemoto:(snapshot,revision)=>cliente.guardarUnidad(contexto,snapshot,{
      expected_revision:revision
    }),
    onRevision:revision=>{contexto.revisionRemota=revision}
  });
  const alGuardarBorrador=cola.guardar;
  // Resguardos de conflictos guardados en el servidor (desde otra computadora o sesión).
  let previos = null;
  try {
    previos = typeof cliente.listarResguardosConflicto === 'function'
      ? await cliente.listarResguardosConflicto(contexto, {cursor: 0, limit: 5}) : null;
    if (previos?.total && !contexto.avisoPersistencia)
      contexto.avisoPersistencia = 'Hay cambios no confirmados de este PCI resguardados en el servidor. ' +
        'Podés descargarlos o recuperarlos como una revisión nueva.';
  } catch { /* Servicio sin resguardos (versión anterior): no se muestra nada. */ }
  await cargarAplicacionV2({
    contexto, estadoInicial, vista:route.view, fuenteLegado, matrixRows,
    alGuardarBorrador,
  });
  if (contexto.resguardoPendiente)
    ofrecerRecuperacion({clave:contexto.resguardoPendiente, contexto, copiaServidor});
  // Solo se vuelve a consultar si en esta apertura se subió un resguardo nuevo.
  if (contexto.borradorEnConflicto && await resguardarEnServidor(contexto.borradorEnConflicto)) previos = undefined;
  await ofrecerResguardosServidor({cliente, contexto, lista: previos});
  if (cambiosPendientes && contexto.permissions.puedeEditar && window.PCIAplicacionV2?.snapshot) {
    const aviso = document.getElementById('pciV2DraftStatus');
    if (aviso) aviso.textContent = 'Subiendo cambios pendientes de una sesión anterior…';
    try {
      await alGuardarBorrador(window.PCIAplicacionV2.snapshot());
      if (aviso) aviso.textContent = 'Cambios pendientes guardados en Supabase · versión confirmada';
    } catch (error) {
      // El borrador local se conserva intacto; el próximo cambio reintenta.
      if (aviso) {
        aviso.textContent = 'Tus cambios pendientes siguen solo en este navegador: ' + (error.message || error);
        aviso.dataset.error = 'true';
      }
    }
  }
}

void iniciar().catch(error => {
  if (error.status === 401) solicitarIngreso('La sesión venció. Ingresá nuevamente con los datos de tu escuela.');
  else informarError(error);
});
