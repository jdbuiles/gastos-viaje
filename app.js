'use strict';

const CATEGORIAS = ['Comida', 'Transporte', 'Hospedaje', 'Buceo', 'Tiquetes', 'Otros'];
const PAGOS = ['Efectivo', 'Tarjeta DA', 'Otros'];

const $ = id => document.getElementById(id);
const leer = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const escribir = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let ajustes = leer('ajustes', { persona: '', url: '', clave: '' });
let enHoja = leer('enHoja', []);   // lo último que devolvió Google Sheets
let viaje = leer('viaje', 'Providencia enero 2027');   // el viaje activo lo decide la hoja
let cola = leer('cola', []);       // cambios que aún no llegan a la hoja
let editando = null;
let sincronizando = false;
let problema = '';
let versionHoja = 0;               // 2: guarda el método de pago · 3: permite cerrar viajes

/* ---------- Formatos ---------- */
const pesos = n => '$' + Math.round(n).toLocaleString('es-CO').replace(/^(\d)(\d{3})$/, '$1.$2');
const hoy = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const comoFecha = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d); };
const fechaLarga = iso => {
  const t = comoFecha(iso).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
  return t[0].toUpperCase() + t.slice(1);
};
const nuevoId = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

/* ---------- Datos ---------- */
/** Lo que se ve = lo que hay en la hoja + los cambios pendientes encima. */
function gastos() {
  const mapa = new Map(enHoja.map(g => [g.id, g]));
  for (const c of cola) {
    if (c.tipo === 'borrar') mapa.delete(c.id);
    else if (c.gasto.viaje === viaje) mapa.set(c.gasto.id, c.gasto);   // lo pendiente de otro viaje no suma aquí
  }
  return [...mapa.values()];
}
function registrar(cambio) {
  cola.push(cambio);
  escribir('cola', cola);
  pintar();
  sincronizar();
}

/** Habla con la hoja. Lanza un error si no hay conexión. */
async function pedir(cambios) {
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), 40000);
  try {
    // Sin encabezados propios: así Google Apps Script acepta el pedido desde otra página.
    const r = await fetch(ajustes.url, { method: 'POST', body: JSON.stringify({ app: 3, clave: ajustes.clave, viaje, cambios }), signal: corte.signal });
    return await r.json();
  } finally { clearTimeout(reloj); }
}
function recibir(datos) {
  versionHoja = datos.version || 0;
  if (datos.viaje && datos.viaje !== viaje) {
    viaje = datos.viaje; escribir('viaje', viaje);
    avisar('Ahora estás en el viaje ' + viaje);
  }
  enHoja = datos.gastos; escribir('enHoja', enHoja);
}

async function sincronizar() {
  if (sincronizando || !ajustes.url) return;
  if (!navigator.onLine) { pintar(); return; }
  sincronizando = true; problema = ''; pintar();
  // Primero se consulta sin enviar nada: una hoja con el código anterior perdería el método de pago.
  const cambios = versionHoja >= 2 ? cola : [];
  const enviados = cambios.length;
  let bien = false;
  try {
    const datos = await pedir(cambios);
    if (!datos.ok) {
      problema = datos.error === 'clave' ? 'La clave no es correcta. Revísala en Ajustes.' : 'La hoja respondió: ' + datos.error;
    } else {
      recibir(datos);
      cola = cola.slice(enviados); escribir('cola', cola);
      if (datos.rechazados?.length) avisar('La hoja no aceptó ' + datos.rechazados.length + ' gasto(s). Regístralos de nuevo.');
      if (versionHoja >= 2) bien = true;
      else problema = 'Falta actualizar el código en Apps Script. Tus gastos quedan guardados en este celular hasta entonces.';
    }
  } catch {
    problema = 'No se pudo conectar con la hoja. Toca para reintentar.';
  } finally {
    sincronizando = false;
    pintar();
  }
  if (bien && cola.length) sincronizar();   // algo se registró mientras se enviaba
}

/* ---------- Pantalla ---------- */
function crear(etiqueta, clase, texto) {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
}
const sumar = lista => lista.reduce((s, g) => s + g.valor, 0);
function agrupar(lista, campo) {
  const m = new Map();
  for (const g of lista) { const k = g[campo] || 'Otros'; m.set(k, [...(m.get(k) || []), g]); }
  return m;
}

function pintar() {
  const lista = gastos(), total = sumar(lista), dias = agrupar(lista, 'fecha');
  $('fechas').textContent = viaje;
  $('total').textContent = pesos(total);
  $('hoy').textContent = pesos(sumar(dias.get(hoy()) || []));
  $('cantidad').textContent = lista.length;
  $('promedio').textContent = pesos(dias.size ? total / dias.size : 0);
  pintarEstado();

  $('seccion-categorias').hidden = !lista.length;
  $('categorias').replaceChildren(...[...agrupar(lista, 'categoria')]
    .map(([nombre, gs]) => [nombre, sumar(gs)]).sort((a, b) => b[1] - a[1])
    .map(([nombre, suma]) => {
      const li = crear('li'), texto = crear('div', 'texto'), pista = crear('div', 'pista'), barra = crear('i');
      texto.append(crear('span', '', nombre), crear('span', 'monto', `${pesos(suma)} · ${Math.round(suma / total * 100)} %`));
      barra.style.width = suma / total * 100 + '%';
      pista.append(barra); li.append(texto, pista);
      return li;
    }));

  if (!lista.length) {
    $('lista').replaceChildren(crear('p', 'vacio', 'Aún no hay gastos en este viaje. Toca Agregar gasto para registrar el primero.'));
    return;
  }
  const pendientes = new Set(cola.filter(c => c.tipo === 'guardar').map(c => c.gasto.id));
  $('lista').replaceChildren(...[...dias].sort((a, b) => b[0].localeCompare(a[0])).map(([fecha, gs]) => {
    const dia = crear('div', 'dia'), titulo = crear('h3', 'dia-titulo'), ul = crear('ul');
    titulo.append(crear('span', '', fechaLarga(fecha)), crear('span', 'monto', pesos(sumar(gs))));
    for (const g of [...gs].reverse()) {
      const li = crear('li'), b = crear('button', 'gasto'), izq = crear('span', '', g.descripcion);
      b.type = 'button';
      izq.append(crear('small', '', [g.categoria, g.pago, g.persona, pendientes.has(g.id) && 'Sin enviar'].filter(Boolean).join(' · ')));
      b.append(izq, crear('span', 'monto', pesos(g.valor)));
      b.onclick = () => abrirGasto(g);
      li.append(b); ul.append(li);
    }
    dia.append(titulo, ul);
    return dia;
  }));
}

function pintarEstado() {
  const n = cola.length, e = $('estado');
  const espera = n === 1 ? '1 cambio guardado en este celular' : `${n} cambios guardados en este celular`;
  let t;
  if (!ajustes.url) t = 'Falta conectar con Google Sheets. Toca para hacerlo.';
  else if (sincronizando) t = 'Actualizando la hoja…';
  else if (problema) t = problema;
  else if (!navigator.onLine) t = n ? `Sin internet. ${espera}; se enviarán al volver la señal.` : 'Sin internet. Puedes seguir registrando gastos.';
  else t = n ? `${espera}. Toca para enviar.` : 'Al día con Google Sheets. Toca para actualizar.';
  e.textContent = t;
  e.classList.toggle('atencion', !sincronizando && (!ajustes.url || !!problema));
}

let relojAviso;
function avisar(texto) {
  $('aviso').textContent = texto;
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => { $('aviso').textContent = ''; }, 4500);
}

/* ---------- Formulario de gasto ---------- */
const soloNumero = t => Number(t.replace(/\D/g, '').slice(0, 11));
function abrirGasto(g) {
  editando = g || null;
  $('titulo-gasto').textContent = g ? 'Editar gasto' : 'Nuevo gasto';
  $('valor').value = g ? pesos(g.valor).slice(1) : '';
  $('descripcion').value = g ? g.descripcion : '';
  $('fecha').value = g ? g.fecha : hoy();
  const elegida = g ? g.categoria : 'Comida';
  document.querySelectorAll('[name=categoria]').forEach(r => { r.checked = r.value === elegida; });
  document.querySelectorAll('[name=pago]').forEach(r => { r.checked = r.value === g?.pago; });
  $('borrar').hidden = !g;
  $('error-gasto').textContent = '';
  $('dlg-gasto').showModal();
  if (!g) $('valor').focus();
}
$('valor').oninput = e => { const n = soloNumero(e.target.value); e.target.value = n ? pesos(n).slice(1) : ''; };
$('form-gasto').onsubmit = e => {
  e.preventDefault();
  const valor = soloNumero($('valor').value), descripcion = $('descripcion').value.trim(), fecha = $('fecha').value;
  const pago = document.querySelector('[name=pago]:checked')?.value;
  const falla = !valor ? ['valor', 'Escribe el valor del gasto.']
    : !descripcion ? ['descripcion', 'Escribe en qué se gastó.']
    : !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ? ['fecha', 'Elige la fecha del gasto.']
    : !pago ? ['pago-0', 'Elige el método de pago.'] : null;
  if (falla) { $('error-gasto').textContent = falla[1]; $(falla[0]).focus(); return; }
  const categoria = document.querySelector('[name=categoria]:checked')?.value || editando?.categoria || 'Otros';
  registrar({ tipo: 'guardar', gasto: {
    id: editando?.id || nuevoId(), viaje: editando?.viaje || viaje, fecha, valor, descripcion, categoria, pago,
    persona: editando ? editando.persona : ajustes.persona
  } });
  $('dlg-gasto').close();
  avisar('Gasto guardado');
};
$('borrar').onclick = () => {
  if (!confirm(`¿Borrar "${editando.descripcion}" por ${pesos(editando.valor)}? También se borra de la hoja.`)) return;
  registrar({ tipo: 'borrar', id: editando.id });
  $('dlg-gasto').close();
  avisar('Gasto borrado');
};

/* ---------- Ajustes ---------- */
function abrirAjustes() {
  for (const k of ['persona', 'url', 'clave']) $(k).value = ajustes[k];
  $('viaje-actual').textContent = viaje;
  $('copiar').hidden = !(ajustes.url && ajustes.clave);
  $('error-ajustes').textContent = '';
  $('dlg-ajustes').showModal();
}
$('url').oninput = e => {
  const [url, clave] = e.target.value.trim().split('#');
  if (clave) { e.target.value = url; $('clave').value = clave; }
};
$('form-ajustes').onsubmit = e => {
  e.preventDefault();
  const url = $('url').value.trim(), clave = $('clave').value.trim();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (url && !local && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    $('error-ajustes').textContent = 'La dirección debe empezar por https://script.google.com/macros/s/ y terminar en /exec.';
    return;
  }
  if (url && !clave) { $('error-ajustes').textContent = 'Falta la clave.'; return; }
  ajustes = { persona: $('persona').value.trim(), url, clave };
  escribir('ajustes', ajustes);
  problema = '';
  $('dlg-ajustes').close();
  pintar(); sincronizar();
};
$('copiar').onclick = async () => {
  try {
    await navigator.clipboard.writeText(ajustes.url + '#' + ajustes.clave);
    $('copiar').textContent = 'Código copiado';
    setTimeout(() => { $('copiar').textContent = 'Copiar código para otro celular'; }, 2500);
  } catch { $('error-ajustes').textContent = 'Este celular no dejó copiar el código.'; }
};

/* ---------- Cerrar viaje ---------- */
const espera = ms => new Promise(r => setTimeout(r, ms));
$('abrir-cerrar').onclick = () => {
  const lista = gastos();
  $('dlg-ajustes').close();
  $('resumen-cierre').textContent = `${viaje} cierra con ${pesos(sumar(lista))} en ${lista.length} ${lista.length === 1 ? 'gasto' : 'gastos'}.`;
  $('nuevo-viaje').value = '';
  $('error-cerrar').textContent = '';
  $('dlg-cerrar').showModal();
};
$('form-cerrar').onsubmit = async e => {
  e.preventDefault();
  const nuevo = $('nuevo-viaje').value.trim(), boton = $('confirmar-cierre');
  const falla = t => { $('error-cerrar').textContent = t; };
  if (boton.disabled) return;
  if (!nuevo) { falla('Escribe el nombre del nuevo viaje.'); $('nuevo-viaje').focus(); return; }
  if (!ajustes.url) return falla('Primero conecta la app con Google Sheets en Ajustes.');
  falla(''); boton.disabled = true; boton.textContent = 'Cerrando viaje…';
  try {
    // Antes de cerrar, todo lo pendiente debe haber llegado a la hoja.
    await sincronizar();
    while (sincronizando) await espera(200);
    if (problema || !navigator.onLine || cola.length) return falla(problema || 'Necesitas internet para cerrar el viaje. Inténtalo cuando tengas señal.');
    if (versionHoja < 3) return falla('Para cerrar viajes, primero actualiza el código en Apps Script.');
    sincronizando = true;
    const datos = await pedir([{ tipo: 'cerrar', viaje, nuevo }]);
    if (!datos.ok) return falla('La hoja respondió: ' + datos.error);
    recibir(datos);
    if (datos.aviso) return falla(datos.aviso);
    $('dlg-cerrar').close();
  } catch {
    falla('No se pudo conectar con la hoja. Inténtalo de nuevo.');
  } finally {
    sincronizando = false;
    boton.disabled = false; boton.textContent = 'Cerrar y empezar el nuevo';
    pintar();
    if (cola.length) sincronizar();
  }
};

/* ---------- Inicio ---------- */
const opciones = (nombre, lista) => lista.map((c, i) => {
  const l = crear('label'), r = crear('input');
  r.type = 'radio'; r.name = nombre; r.id = nombre + '-' + i; r.value = c;
  l.append(r, crear('span', '', c));
  return l;
});
$('opciones').append(...opciones('categoria', CATEGORIAS));
$('opciones-pago').append(...opciones('pago', PAGOS));
document.querySelectorAll('[data-cerrar]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('agregar').onclick = () => abrirGasto();
$('abrir-ajustes').onclick = abrirAjustes;
$('estado').onclick = () => ajustes.url ? sincronizar() : abrirAjustes();
addEventListener('online', sincronizar);
addEventListener('offline', pintar);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { pintar(); sincronizar(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
pintar();
sincronizar();
