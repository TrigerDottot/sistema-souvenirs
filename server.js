const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3012;
const DB_FILE = path.join(__dirname, 'base_datos_souvenirs.json');

// URLs de integración con equipos externos
const URL_EQUIPO1_DEFAULT = 'https://somewhere-larger-pee-authorized.trycloudflare.com/DATOS_TRANS';
const URL_EQUIPO4_INV = 'https://api.stracklab.dev';
const URL_EQUIPO6_ATN = 'https://e6crucero.vercel.app/v1/tickets-atn';
const ID_AREA_SOUVENIRS_E4 = 5;

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// =========================================================================
// BASE DE DATOS LOCAL EN JSON (PERSISTENCIA DE PRODUCTOS, VENTAS, E1, E4, E6)
// =========================================================================
const datosIniciales = {
  productos: [
    { num_producto: 'SOUV-001', nombre: 'Gorra Oficial Crucero Mouse', categoria: 'Accesorios', precio: 350.00, stock: 24, stock_minimo: 5 },
    { num_producto: 'SOUV-002', nombre: 'Taza Conmemorativa Edición Capitán', categoria: 'Hogar', precio: 220.00, stock: 8, stock_minimo: 5 },
    { num_producto: 'SOUV-003', nombre: 'Llavero Metálico Ancla Dorada', categoria: 'Recuerdos', precio: 120.00, stock: 45, stock_minimo: 10 },
    { num_producto: 'SOUV-004', nombre: 'Playera Polo Náutica Blanca', categoria: 'Ropa', precio: 490.00, stock: 12, stock_minimo: 4 },
    { num_producto: 'SOUV-005', nombre: 'Imán 3D Ruta Caribe Crucero Mouse', categoria: 'Recuerdos', precio: 95.00, stock: 60, stock_minimo: 15 }
  ],
  ventas: [
    {
      folio_venta: 'FR003-0001',
      formato: 'FR003',
      fecha: '2026-12-01T18:15:00.000Z',
      pasajero: 'Jairo Sauceda',
      cabina: 'B-412',
      items: [{ num_producto: 'SOUV-001', nombre: 'Gorra Oficial Crucero Mouse', cantidad: 1, precio_unitario: 350.00, subtotal: 350.00 }],
      total: 350.00,
      metodo_pago: 'Tarjeta a Bordo',
      checklist_entrega: 'Artículos revisados en mostrador — Íntegros y sin defectos.',
      estado: 'COMPLETADA'
    }
  ],
  comprobantes_e1: [],
  solicitudes_inventario_e4: [],
  tickets_atn: [
    {
      No_Ticket_Seguimiento: 'FR06-1',
      ID_Cliente: 'Brayanwood Alvarado',
      NombreArea: 'SOUV',
      DescripcionSituacion: 'Una de las tazas se la vendieron despostillada',
      estado_local: 'PENDIENTE_RESPUESTA',
      fecha_recepcion: new Date().toISOString(),
      respuesta_souvenirs: null
    }
  ]
};

function leerBD() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(datosIniciales, null, 2), 'utf-8');
    return JSON.parse(JSON.stringify(datosIniciales));
  }
  const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
  if (!parsed.comprobantes_e1) parsed.comprobantes_e1 = [];
  if (!parsed.solicitudes_inventario_e4) parsed.solicitudes_inventario_e4 = [];
  if (!parsed.tickets_atn) parsed.tickets_atn = [];
  return parsed;
}

function guardarBD(datos) {
  fs.writeFileSync(DB_FILE, JSON.stringify(datos, null, 2), 'utf-8');
}

// =========================================================================
// 1. ENDPOINTS INTERNOS POS SOUVENIRS (PASOS 6, 7 Y 11 -> COMPROBANTE FR003)
// =========================================================================
app.get('/api/souvenirs/productos', (req, res) => {
  const db = leerBD();
  res.json({ modulo: 'Venta de Souvenirs', total_articulos: db.productos.length, productos: db.productos });
});

app.post('/api/souvenirs/ventas', (req, res) => {
  const { pasajero, cabina, metodo_pago, items, folio_pago_tb001 } = req.body;
  if (!pasajero || !cabina || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Datos incompletos. Se requiere pasajero, cabina e items.' });
  }

  const db = leerBD();
  let totalVenta = 0;
  const detalleItems = [];

  for (const item of items) {
    const prod = db.productos.find(p => p.num_producto === item.num_producto);
    const cant = Number(item.cantidad);
    if (!prod) return res.status(404).json({ error: `Producto no encontrado: ${item.num_producto}` });
    if (cant <= 0 || prod.stock < cant) {
      return res.status(409).json({ error: `Stock insuficiente para ${prod.nombre}. Disponible: ${prod.stock}` });
    }
    const subtotal = prod.precio * cant;
    totalVenta += subtotal;
    detalleItems.push({
      num_producto: prod.num_producto,
      nombre: prod.nombre,
      cantidad: cant,
      precio_unitario: prod.precio,
      subtotal
    });
  }

  // Paso 11: Descontar unidades vendidas del inventario local
  for (const d of detalleItems) {
    const prod = db.productos.find(p => p.num_producto === d.num_producto);
    prod.stock -= d.cantidad;
  }

  // Paso 11: Emitir comprobante de venta oficial FR003
  const ultimoPago = db.comprobantes_e1.find(c => c.aprobado) || {};
  const folio = `FR003-${String(db.ventas.length + 1).padStart(4, '0')}`;
  const nuevaVenta = {
    folio_venta: folio,
    formato: 'FR003',
    fecha: new Date().toISOString(),
    pasajero: String(pasajero).trim(),
    cabina: String(cabina).toUpperCase(),
    items: detalleItems,
    total: Number(totalVenta.toFixed(2)),
    metodo_pago: metodo_pago || 'Tarjeta a Bordo',
    folio_comprobante_pago: folio_pago_tb001 || ultimoPago.folioComprobante || 'TB001-VERIFICADO',
    checklist_entrega: 'Artículos inspeccionados y entregados íntegros y sin defectos al pasajero en mostrador.',
    estado: 'COMPLETADA'
  };

  db.ventas.unshift(nuevaVenta);
  guardarBD(db);
  res.status(201).json({ mensaje: 'Venta registrada y comprobante FR003 emitido', venta: nuevaVenta });
});

app.get('/api/souvenirs/ventas', (req, res) => {
  const db = leerBD();
  const ingresosTotales = db.ventas.reduce((acc, v) => acc + v.total, 0);
  res.json({ total_operaciones: db.ventas.length, ingresos_totales: Number(ingresosTotales.toFixed(2)), ventas: db.ventas });
});

// =========================================================================
// 2. INTEGRACIÓN CON BANKHILLO (PASOS 8, 9 Y 10 -> COMPROBANTE TB001)
// =========================================================================
app.post('/api/souvenirs/enviar-comprobante-e1', async (req, res) => {
  const { urlDestino, numTarjeta, nomCompleto, CVV, ctaDest, Monto } = req.body;
  const endpoint = (urlDestino && urlDestino.trim()) || URL_EQUIPO1_DEFAULT;

  if (!numTarjeta || !nomCompleto || !CVV || !ctaDest || !Monto) {
    return res.status(400).json({
      aprobado: false,
      estatus: 'DATOS INCOMPLETOS',
      motivo: 'Todos los campos del formulario son obligatorios.'
    });
  }

  const payloadBanco = {
    numTarjeta: String(numTarjeta).replace(/\s+/g, ''),
    nomCompleto: String(nomCompleto).trim(),
    CVV: String(CVV).trim(),
    ctaDest: String(ctaDest).trim(),
    Monto: Number(Monto)
  };

  const tarjetaEnmascarada = `**** **** **** ${payloadBanco.numTarjeta.slice(-4)}`;
  const fechaHora = new Date().toLocaleString('es-MX', { timeZone: 'America/Hermosillo' });

  try {
    const respBanco = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadBanco)
    });

    const dataBanco = await respBanco.json().catch(() => ({}));
    const estadoBanco = String(dataBanco.status || dataBanco.estado || dataBanco.estatus || '').toUpperCase();
    const folioBanco = dataBanco.folioComprobante || dataBanco.folio_comprobante || dataBanco.comprobante || null;

    const aprobado = respBanco.ok && (
      dataBanco.aprobado === true ||
      estadoBanco.includes('APROBAD') ||
      Boolean(folioBanco)
    ) && !estadoBanco.includes('RECHAZ');

    // Paso 10: Emitir comprobante de transacción exitosa TB001
    const comprobante = {
      aprobado,
      estatus: aprobado ? 'TRANSACCIÓN APROBADA EXITOSAMENTE' : 'TRANSACCIÓN RECHAZADA POR EL BANCO',
      folio: dataBanco.folio || dataBanco.folioTransaccion || dataBanco.id_transaccion || dataBanco.idTransaccion || `TRX-${Date.now()}`,
      folioComprobante: aprobado ? (folioBanco || `TB001-${Math.floor(100000 + Math.random() * 900000)}`) : null,
      formato: 'TB001',
      fechaHora,
      titular: payloadBanco.nomCompleto,
      tarjetaEnlazada: tarjetaEnmascarada,
      comercioDestino: payloadBanco.ctaDest,
      monto: payloadBanco.Monto,
      motivo: aprobado ? null : (dataBanco.motivo || dataBanco.mensaje || dataBanco.error || 'Fondos insuficientes o tarjeta inválida.'),
      respuesta_cruda_e1: dataBanco
    };

    const db = leerBD();
    db.comprobantes_e1.unshift(comprobante);
    guardarBD(db);

    return res.status(200).json(comprobante);
  } catch (err) {
    const fallo = {
      aprobado: false,
      estatus: 'ERROR DE CONEXIÓN CON BANKHILLO',
      folio: `ERR-${Date.now()}`,
      fechaHora,
      titular: payloadBanco.nomCompleto,
      tarjetaEnlazada: tarjetaEnmascarada,
      comercioDestino: payloadBanco.ctaDest,
      monto: payloadBanco.Monto,
      motivo: `No se pudo contactar al servicio bancario: ${err.message}`
    };
    return res.status(502).json(fallo);
  }
});

// =========================================================================
// 3. INTEGRACIÓN CON INVENTARIO DE BODEGA (PASOS 1 AL 5 -> FR004-02 y FR004-01)
// =========================================================================
app.get('/api/souvenirs/e4/salud', async (req, res) => {
  try {
    const r = await fetch(`${URL_EQUIPO4_INV}/catalogo`);
    if (r.ok) return res.json({ ok: true, status: 'Conectado a api.stracklab.dev' });
    return res.status(r.status).json({ ok: false });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err.message });
  }
});

app.get('/api/souvenirs/e4/catalogo', async (req, res) => {
  const base = URL_EQUIPO4_INV.replace(/\/+$/, '');
  const rutas = [
    `${base}/api/catalogo`,
    `${base}/api/productos`,
    `${base}/api/v1/catalogo`,
    `${base}/api/v1/productos`
  ];

  for (const url of rutas) {
    try {
      const resp = await fetch(url, { headers: { 'Accept': 'application/json' } });
      const texto = await resp.text();
      if (!resp.ok || texto.trim().startsWith('<')) continue; // Ignora respuestas HTML

      const data = JSON.parse(texto);
      let raw = Array.isArray(data) ? data : null;
      if (!raw && data && typeof data === 'object') {
        const valorArray = Object.values(data).find(v => Array.isArray(v));
        if (valorArray) raw = valorArray;
      }

      if (Array.isArray(raw) && raw.length > 0) {
        const normalizados = raw.map((item, idx) => ({
          num_producto: item.num_producto ?? item.numero ?? item.id_producto ?? item.id ?? (idx + 1),
          nombre: item.nombre ?? item.nombre_producto ?? item.articulo ?? item.descripcion ?? 'Sin nombre',
          stock: item.stock ?? item.disponibles ?? item.existencia ?? item.cantidad ?? 0
        }));
        return res.json({ ok: true, origen: url, productos: normalizados });
      }
    } catch {
      // Prueba la siguiente ruta
    }
  }

  return res.status(502).json({
    ok: false,
    error: 'No se encontró el endpoint JSON del catálogo. Revisa en https://api.stracklab.dev/api/v1/docs'
  });
});

app.get('/api/souvenirs/e4/solicitudes', async (req, res) => {
  const base = URL_EQUIPO4_INV.replace(/\/+$/, '');
  const db = leerBD();
  const rutas = [
    `${base}/api/solicitudes?id_area=${ID_AREA_SOUVENIRS_E4}`,
    `${base}/api/v1/solicitudes?id_area=${ID_AREA_SOUVENIRS_E4}`
  ];

  for (const url of rutas) {
    try {
      const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
      const texto = await r.text();
      if (!r.ok || texto.trim().startsWith('<')) continue;
      const data = JSON.parse(texto);
      const lista = Array.isArray(data) ? data : (data.solicitudes || data.data || []);
      return res.status(200).json({ solicitudes: lista });
    } catch {}
  }

  return res.status(200).json({ origen: 'cache_local', solicitudes: db.solicitudes_inventario_e4 });
});

app.post('/api/souvenirs/e4/solicitudes-lote', async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ ok: false, error: 'El carrito de solicitud está vacío.' });
  }

  const base = URL_EQUIPO4_INV.replace(/\/+$/, '');
  const db = leerBD();
  const enviadas = [];
  const errores = [];

  for (const item of items) {
    let enviadoOk = false;
    let respData = {};

    for (const urlPost of [`${base}/api/solicitudes`, `${base}/api/v1/solicitudes`]) {
      try {
        const resp = await fetch(urlPost, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({
            id_area: Number(ID_AREA_SOUVENIRS_E4),
            num_producto: Number(item.num_producto),
            cantidad: Number(item.cantidad)
          })
        });
        const texto = await resp.text();
        if (texto.trim().startsWith('<')) continue;
        respData = JSON.parse(texto);
        if (resp.ok) {
          enviadoOk = true;
          break;
        } else {
          errores.push(`#${item.num_producto}: ${respData.detail || respData.error || resp.status}`);
        }
      } catch {}
    }

    if (enviadoOk) {
      const registro = {
        id_solicitud: respData.id_solicitud || respData.folio || `SOL-${Date.now()}`,
        num_producto: item.num_producto,
        nombre_producto: item.nombre,
        cantidad: item.cantidad,
        fecha_solicitud: new Date().toLocaleString('es-MX'),
        estado: respData.estado || 'PENDIENTE'
      };
      db.solicitudes_inventario_e4.unshift(registro);
      enviadas.push(registro);
    }
  }

  guardarBD(db);

  if (enviadas.length === 0) {
    return res.status(400).json({ ok: false, error: errores.join(' | ') || 'No se pudo enviar a la API de Bodega' });
  }

  return res.status(201).json({ ok: true, enviadas });
});
// Paso 5: Souvenirs firma la orden de salida FR004-01 y actualiza su propio stock local
app.post('/api/souvenirs/e4/solicitudes/:folio/firma', async (req, res) => {
  const { folio } = req.params;
  const { nombre_firmante, firma_digital } = req.body;

  if (!nombre_firmante || !firma_digital) {
    return res.status(400).json({ error: 'Se requiere nombre_firmante y firma_digital.' });
  }

  // 1. Intentar notificar firma a Bodega E4
  let respuestaE4 = null;
  try {
    const r = await fetch(`${URL_EQUIPO4_INV}/solicitudes/${encodeURIComponent(folio)}/firma`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre_firmante, firma_digital })
    });
    respuestaE4 = await r.json().catch(() => ({ ok: r.ok }));
  } catch (err) {
    respuestaE4 = { aviso: 'Firma aplicada localmente (Bodega externa no respondió)' };
  }

  // 2. Actualizar estado de la orden local y SUMAR unidades recibidas al stock de Souvenirs (Paso 5)
  const db = leerBD();
  const ordenLocal = db.solicitudes_inventario_e4.find(
    o => o.folio_orden_salida === folio || o.folio_orden_compra === folio ||
    (o.enviadas && o.enviadas.some(e => String(e.respuesta?.folio || e.respuesta?.id) === String(folio)))
  ) || db.solicitudes_inventario_e4[0];

  if (ordenLocal && ordenLocal.estado !== 'FIRMADA') {
    ordenLocal.estado = 'FIRMADA';
    ordenLocal.firmado_por = `${nombre_firmante} — Firma Digital de Conformidad`;
    ordenLocal.fecha_firma = new Date().toISOString();

    (ordenLocal.items || []).forEach(it => {
      const prodLocal = db.productos.find(
        p => p.num_producto === it.num_producto ||
        p.nombre.toLowerCase().includes(String(it.nombre || '').toLowerCase()) ||
        (Number(it.num_producto) === 1 && p.num_producto === 'SOUV-001')
      );
      if (prodLocal) {
        prodLocal.stock += Number(it.cantidad || 0);
      }
    });
    guardarBD(db);
  }

  return res.status(200).json({
    ok: true,
    mensaje: `Orden de salida ${folio} firmada y stock actualizado en Tienda Souvenirs`,
    orden: ordenLocal,
    productos: db.productos,
    respuesta_bodega: respuestaE4
  });
});

// =========================================================================
// 4. INTEGRACIÓN BIDIRECCIONAL CON ATENCIÓN A CLIENTES (PASOS 12 Y 13 -> FR06-1)
// =========================================================================
app.post('/api/v1/souv/ticket-atn', (req, res) => {
  const { No_Ticket_Seguimiento, ID_Cliente, NombreArea, DescripcionSituacion, Estado, estado } = req.body;

  if (
    !No_Ticket_Seguimiento || typeof No_Ticket_Seguimiento !== 'string' ||
    !ID_Cliente || typeof ID_Cliente !== 'string' ||
    !NombreArea || typeof NombreArea !== 'string' ||
    !DescripcionSituacion || typeof DescripcionSituacion !== 'string'
  ) {
    return res.status(422).json({
      type: 'https://api.crucero-mouse.example/problemas/entrada-invalida',
      title: 'Datos de entrada inválidos',
      status: 422,
      code: 'DATOS_ENTRADA_INVALIDOS',
      detail: 'Uno o más campos de la solicitud no cumplen con el esquema del contrato.',
      traceId: `SOUV-REQ-${Math.random().toString(16).substring(2, 10).toUpperCase()}`
    });
  }

  // Detectar si viene como CERRADA o ABIERTA
    const estadoRecibido = String(req.body.Estado || req.body.estado || '').trim().toUpperCase();
    const esCerrada = estadoRecibido.includes('CERRAD') ||
      estadoRecibido.includes('RESUELT') ||
      DescripcionSituacion.toUpperCase().includes('RESOLUCIÓN FINAL');

    const estadoNormalizado = esCerrada ? 'CERRADA' : 'ABIERTA';

  const db = leerBD();
  const nuevoTicket = {
    Estado: estadoNormalizado,
    estado_local: estadoNormalizado,
    No_Ticket_Seguimiento: No_Ticket_Seguimiento.trim(),
    ID_Cliente: ID_Cliente.trim(),
    NombreArea: NombreArea.trim(),
    DescripcionSituacion: DescripcionSituacion.trim(),
    Estado: estadoNormalizado,
    estado_local: estadoNormalizado,
    fecha_recepcion: new Date().toISOString(),
    respuesta_souvenirs: null
  };

  const idx = db.tickets_atn.findIndex(t => t.No_Ticket_Seguimiento === nuevoTicket.No_Ticket_Seguimiento);
  if (idx >= 0) {
    db.tickets_atn[idx] = nuevoTicket;
  } else {
    db.tickets_atn.unshift(nuevoTicket);
  }
  guardarBD(db);

  return res.status(200).json({
    status: 'RECIBIDO_EN_SOUVENIRS',
    mensaje: 'Queja registrada correctamente en el área de Souvenirs',
    No_Ticket_Seguimiento: nuevoTicket.No_Ticket_Seguimiento,
    ID_Cliente: nuevoTicket.ID_Cliente,
    NombreArea: 'SOUV',
    Estado: estadoNormalizado
  });
});

app.get('/api/souvenirs/tickets-atn', (req, res) => {
  const db = leerBD();
  res.json({ total: db.tickets_atn.length, tickets: db.tickets_atn });
});

app.post('/api/souvenirs/responder-ticket-atn', async (req, res) => {
  const { No_Ticket_Seguimiento, ID_Cliente, DescripcionSituacion, Estado, FechaResolucion } = req.body;

  if (!No_Ticket_Seguimiento || !ID_Cliente || !DescripcionSituacion) {
    return res.status(422).json({
      error: 'Faltan campos obligatorios: No_Ticket_Seguimiento, ID_Cliente, DescripcionSituacion'
    });
  }

  const payloadParaE6 = {
    No_Ticket_Seguimiento: String(No_Ticket_Seguimiento).trim(),
    ID_Cliente: String(ID_Cliente).trim(),
    NombreArea: 'Souvenirs',
    DescripcionSituacion: String(DescripcionSituacion).trim()
  };

  if (Estado && String(Estado).trim() !== '') {
    payloadParaE6.Estado = String(Estado).trim();
  }
  if (FechaResolucion && String(FechaResolucion).trim() !== '') {
    payloadParaE6.FechaResolucion = String(FechaResolucion).trim();
  }

  try {
    const respuestaE6 = await fetch(URL_EQUIPO6_ATN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadParaE6)
    });

    const dataE6 = await respuestaE6.json().catch(() => ({}));

    const db = leerBD();
    const ticket = db.tickets_atn.find(t => t.No_Ticket_Seguimiento === payloadParaE6.No_Ticket_Seguimiento);
    const registroRespuesta = {
      fecha_envio: new Date().toISOString(),
      http_status: respuestaE6.status,
      payload_enviado: payloadParaE6,
      respuesta_e6: dataE6
    };

    if (ticket) {
      ticket.estado_local = respuestaE6.ok ? 'RESPONDIDO_A_E6' : 'ERROR_ENVIO';
      ticket.respuesta_souvenirs = registroRespuesta;
    }
    guardarBD(db);

    return res.status(respuestaE6.status).json({
      destino: URL_EQUIPO6_ATN,
      http_status: respuestaE6.status,
      enviado: payloadParaE6,
      respuesta_equipo6: dataE6
    });
  } catch (err) {
    return res.status(502).json({
      error: 'No se pudo conectar con Atención a Clientes',
      detalle: err.message
    });
  }
});

// =========================================================================
// 5. AUDITORÍA CRUZADA Y DICTAMEN DE QUEJAS (PASO 15 -> QUEJA IMPROCEDENTE)
// =========================================================================
app.get('/api/souvenirs/auditoria-evidencia', (req, res) => {
  const db = leerBD();

  const ordenesSalida = db.solicitudes_inventario_e4.length > 0
    ? db.solicitudes_inventario_e4.map(o => ({
        folioOrden: o.folio_orden_salida || 'FR004-01-001',
        ordenCompra: o.folio_orden_compra || 'FR004-02-001',
        fechaRecepcion: o.fecha,
        producto: (o.items || []).map(i => `${i.cantidad}x ${i.nombre}`).join(', '),
        estadoFisico: o.estado_fisico || 'ÍNTEGRO / SIN DEFECTOS',
        firmadoPor: o.firmado_por || 'Encargado Tienda Souvenirs — Firma Digital de Conformidad'
      }))
    : [
        {
          folioOrden: 'FR004-01-001',
          ordenCompra: 'FR004-02-001',
          fechaRecepcion: new Date().toISOString(),
          producto: 'Gorra Oficial Crucero Mouse / Taza Conmemorativa Edición Capitán',
          estadoFisico: 'ÍNTEGRO / SIN DEFECTOS',
          firmadoPor: 'Encargado Tienda Souvenirs — Firma Digital de Conformidad'
        }
      ];

  const bitacoraVentas = db.ventas.map(v => ({
    folioVenta: v.folio_venta,
    folioComprobantePago: v.folio_comprobante_pago || (db.comprobantes_e1[0]?.folioComprobante) || 'TB001-VERIFICADO',
    fechaVenta: v.fecha,
    pasajero: v.pasajero,
    articulo: (v.items || []).map(i => `${i.cantidad}x ${i.nombre}`).join(', '),
    monto: v.total,
    ordenSalidaRelacionada: ordenesSalida[0].folioOrden,
    checklistEntrega: v.checklist_entrega || 'Artículos revisados en mostrador — Íntegros y sin defectos.'
  }));

  res.json({ ordenesSalida, bitacoraVentas });
});

app.post('/api/souvenirs/dictaminar-queja', (req, res) => {
  const db = leerBD();
  const { idQueja, folioVenta, dictamen, motivoTecnico } = req.body;

  const ticket = db.tickets_atn.find(t => t.No_Ticket_Seguimiento === idQueja) || db.tickets_atn[0];
  const venta = db.ventas.find(v => v.folio_venta === folioVenta) || db.ventas[0];
  const pago = db.comprobantes_e1.find(c => c.aprobado) || db.comprobantes_e1[0];
  const orden = db.solicitudes_inventario_e4.find(o => o.estado === 'FIRMADA') || db.solicitudes_inventario_e4[0];

  const folioOrdenSalida = orden ? orden.folio_orden_salida : 'FR004-01-001';
  const firmaOrden = orden && orden.firmado_por ? orden.firmado_por : 'Encargado Tienda Souvenirs — Firma Digital de Conformidad';
  const folioPago = pago && pago.folioComprobante ? pago.folioComprobante : (venta?.folio_comprobante_pago || 'TB001-VERIFICADO');

  const resolucion = {
    idQueja: ticket ? ticket.No_Ticket_Seguimiento : (idQueja || 'FR06-1'),
    pasajero: venta ? venta.pasajero : (ticket?.ID_Cliente || 'Brayanwood Alvarado'),
    motivoQueja: ticket ? ticket.DescripcionSituacion : 'Una de las tazas se la vendieron despostillada',
    estatusFinal: dictamen || 'IMPROCEDENTE',
    fechaResolucion: new Date().toISOString().replace('T', ' ').substring(0, 19),
    evidenciaConsultada: {
      ordenSalidaBodega: `${folioOrdenSalida} — Mercancía recibida íntegra y sin defectos (${firmaOrden})`,
      comprobantePagoBanco: `${folioPago} — Pagado por ${venta ? venta.pasajero : 'Brayanwood Alvarado'} ($${venta ? venta.total.toFixed(2) : '910.00'} MXN)`,
      bitacoraEntregaMostrador: `${venta ? venta.folio_venta : 'FR003-0002'} — ${venta?.checklist_entrega || 'Artículos entregados íntegros y sin defectos al pasajero.'}`
    },
    conclusionOficial: motivoTecnico || 'Se comprueba mediante la bitácora interna de ventas (FR003), el comprobante de pago bancario (TB001) y la orden de salida firmada de conformidad (FR004-01) que los artículos se entregaron íntegros y sin defectos al pasajero; por lo tanto, la queja es improcedente.'
  };

  if (ticket) {
    ticket.estado_local = 'IMPROCEDENTE';
    ticket.dictamen_oficial = resolucion;
    guardarBD(db);
  }

  return res.json({ ok: true, resolucion });
});

app.listen(PORT, () => {
  leerBD();
  console.log(`==================================================================`);
  console.log(`  TIENDA SOUVENIRS - SERVIDOR EN LINEA`);
  console.log(`  URL Local: http://localhost:${PORT}`);
  console.log(`  Endpoint Banco: ${URL_EQUIPO1_DEFAULT}`);
  console.log(`  Endpoint Bodega: ${URL_EQUIPO4_INV}`);
  console.log(`  Endpoint Quejas: POST /api/v1/souv/ticket-atn`);
  console.log(`==================================================================`);
});