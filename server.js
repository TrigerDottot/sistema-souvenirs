const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3012;
const DB_FILE = path.join(__dirname, 'base_datos_souvenirs.json');

// URLs de integración con equipos externos
const URL_EQUIPO1_DEFAULT = 'https://separation-easier-numerous-guidance.trycloudflare.com/DATOS_TRANS';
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
    { num_producto: 'SOUV-004', nombre: 'Playera Polo Náutica Blanca (Talla M)', categoria: 'Ropa', precio: 490.00, stock: 12, stock_minimo: 4 },
    { num_producto: 'SOUV-005', nombre: 'Imán 3D Ruta Caribe Crucero Mouse', categoria: 'Recuerdos', precio: 95.00, stock: 60, stock_minimo: 15 }
  ],
  ventas: [
    {
      folio_venta: 'VTA-SOUV-2026-0001',
      fecha: '2026-12-01T18:15:00.000Z',
      pasajero: 'Jairo Sauceda',
      cabina: 'B-412',
      items: [{ num_producto: 'SOUV-001', nombre: 'Gorra Oficial Crucero Mouse', cantidad: 1, precio_unitario: 350.00, subtotal: 350.00 }],
      total: 350.00,
      metodo_pago: 'Tarjeta a Bordo',
      estado: 'COMPLETADA'
    }
  ],
  comprobantes_e1: [],
  solicitudes_inventario_e4: [],
  tickets_atn: [
    {
      No_Ticket_Seguimiento: 'TK-000532',
      ID_Cliente: '100245',
      NombreArea: 'SOUV',
      DescripcionSituacion: 'Artículo conmemorativo entregado con defecto y cobro duplicado en tienda',
      estado_local: 'PENDIENTE_RESPUESTA',
      fecha_recepcion: '2026-12-02T10:00:00.000Z',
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
// 1. ENDPOINTS INTERNOS POS SOUVENIRS (E12)
// =========================================================================
app.get('/api/souvenirs/productos', (req, res) => {
  const db = leerBD();
  res.json({ modulo: 'E12 - Venta de Souvenirs (SOUV)', total_articulos: db.productos.length, productos: db.productos });
});

app.post('/api/souvenirs/ventas', (req, res) => {
  const { pasajero, cabina, metodo_pago, items } = req.body;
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
    detalleItems.push({ num_producto: prod.num_producto, nombre: prod.nombre, cantidad: cant, precio_unitario: prod.precio, subtotal });
  }

  for (const d of detalleItems) {
    const prod = db.productos.find(p => p.num_producto === d.num_producto);
    prod.stock -= d.cantidad;
  }

  const folio = `VTA-SOUV-2026-${String(db.ventas.length + 1).padStart(4, '0')}`;
  const nuevaVenta = {
    folio_venta: folio,
    fecha: new Date().toISOString(),
    pasajero: String(pasajero),
    cabina: String(cabina).toUpperCase(),
    items: detalleItems,
    total: Number(totalVenta.toFixed(2)),
    metodo_pago: metodo_pago || 'Tarjeta a Bordo',
    estado: 'COMPLETADA'
  };

  db.ventas.unshift(nuevaVenta);
  guardarBD(db);
  res.status(201).json({ mensaje: 'Venta registrada', venta: nuevaVenta });
});

app.get('/api/souvenirs/ventas', (req, res) => {
  const db = leerBD();
  const ingresosTotales = db.ventas.reduce((acc, v) => acc + v.total, 0);
  res.json({ total_operaciones: db.ventas.length, ingresos_totales: Number(ingresosTotales.toFixed(2)), ventas: db.ventas });
});

// =========================================================================
// 2. INTEGRACIÓN CON BANKHILLO (EQUIPO 1 - FOR01 / DATOS_TRANS)
// =========================================================================
app.post('/api/souvenirs/enviar-comprobante-e1', async (req, res) => {
  const { urlDestino, numTarjeta, nomCompleto, CVV, ctaDest, Monto } = req.body;
  const endpoint = (urlDestino && urlDestino.trim()) || URL_EQUIPO1_DEFAULT;

  if (!numTarjeta || !nomCompleto || !CVV || !ctaDest || !Monto) {
    return res.status(400).json({
      aprobado: false,
      estatus: 'DATOS INCOMPLETOS',
      motivo: 'Todos los campos del formulario FOR01 son obligatorios.'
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

    const comprobante = {
      aprobado,
      estatus: aprobado ? 'TRANSACCIÓN APROBADA EXITOSAMENTE' : 'TRANSACCIÓN RECHAZADA POR EL BANCO',
      folio: dataBanco.folio || dataBanco.folioTransaccion || dataBanco.id_transaccion || dataBanco.idTransaccion || `TRX-${Date.now()}`,
      folioComprobante: aprobado ? (folioBanco || `TB001-${Math.floor(100000 + Math.random() * 900000)}`) : null,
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
      estatus: 'ERROR DE CONEXIÓN CON BANKHILLO (E1)',
      folio: `ERR-${Date.now()}`,
      fechaHora,
      titular: payloadBanco.nomCompleto,
      tarjetaEnlazada: tarjetaEnmascarada,
      comercioDestino: payloadBanco.ctaDest,
      monto: payloadBanco.Monto,
      motivo: `No se pudo contactar a ${endpoint}: ${err.message}`
    };
    return res.status(502).json(fallo);
  }
});

// =========================================================================
// 3. INTEGRACIÓN CON INVENTARIO DE BODEGA (EQUIPO 4 - id_area: 5)
// =========================================================================
app.get('/api/souvenirs/e4/salud', async (req, res) => {
  try {
    // Verificamos salud contra /health o /catalogo
    let r = await fetch(`${URL_EQUIPO4_INV}/health`).catch(() => null);
    if (!r || !r.ok) {
      r = await fetch(`${URL_EQUIPO4_INV}/catalogo`);
    }
    const data = await r.json().catch(() => ({ ok: r.ok }));
    return res.status(r.ok ? 200 : 502).json(data);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

app.get('/api/souvenirs/e4/catalogo', async (req, res) => {
  try {
    const r = await fetch(`${URL_EQUIPO4_INV}/catalogo`);
    const data = await r.json();
    return res.status(r.status).json(data);
  } catch (err) {
    return res.status(502).json({ error: 'No se pudo obtener catálogo de E4', detalle: err.message });
  }
});

app.get('/api/souvenirs/e4/solicitudes', async (req, res) => {
  try {
    const r = await fetch(`${URL_EQUIPO4_INV}/solicitudes?id_area=${ID_AREA_SOUVENIRS_E4}`);
    const data = await r.json();
    return res.status(r.status).json(data);
  } catch (err) {
    const db = leerBD();
    return res.status(200).json({ origen: 'cache_local', solicitudes: db.solicitudes_inventario_e4 });
  }
});

app.post('/api/souvenirs/e4/solicitudes-lote', async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Debes incluir al menos un producto.' });
  }

  const enviadas = [];
  const errores = [];

  for (const item of items) {
    const payload = {
      id_area: ID_AREA_SOUVENIRS_E4,
      num_producto: Number(item.num_producto),
      cantidad: Number(item.cantidad)
    };
    try {
      const r = await fetch(`${URL_EQUIPO4_INV}/solicitudes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        enviadas.push({ ...payload, respuesta: data });
      } else {
        errores.push({ ...payload, status: r.status, error: data });
      }
    } catch (err) {
      errores.push({ ...payload, error: err.message });
    }
  }

  if (enviadas.length === 0) {
    return res.status(502).json({ error: 'No se pudo registrar ninguna solicitud en E4', errores });
  }

  const db = leerBD();
  db.solicitudes_inventario_e4.unshift({
    fecha: new Date().toISOString(),
    enviadas,
    errores
  });
  guardarBD(db);

  return res.status(201).json({ mensaje: 'Solicitudes enviadas a Bodega E4', enviadas, errores });
});

app.post('/api/souvenirs/e4/solicitudes/:folio/firma', async (req, res) => {
  const { folio } = req.params;
  const { nombre_firmante, firma_digital } = req.body;

  if (!nombre_firmante || !firma_digital) {
    return res.status(400).json({ error: 'Se requiere nombre_firmante y firma_digital.' });
  }

  try {
    const r = await fetch(`${URL_EQUIPO4_INV}/solicitudes/${encodeURIComponent(folio)}/firma`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre_firmante, firma_digital })
    });
    const data = await r.json().catch(() => ({}));
    return res.status(r.status).json(data);
  } catch (err) {
    return res.status(502).json({ error: 'Error al enviar firma FR004-01 a E4', detalle: err.message });
  }
});

// =========================================================================
// 4. INTEGRACIÓN BIDIRECCIONAL CON ATENCIÓN A CLIENTES (EQUIPO 6 - TICKET_ATN)
// =========================================================================
app.post('/api/v1/souv/ticket-atn', (req, res) => {
  const { No_Ticket_Seguimiento, ID_Cliente, NombreArea, DescripcionSituacion } = req.body;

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
      detail: 'Uno o más campos de la solicitud no cumplen con el esquema del contrato (No_Ticket_Seguimiento, ID_Cliente, NombreArea, DescripcionSituacion).',
      traceId: `SOUV-REQ-${Math.random().toString(16).substring(2, 10).toUpperCase()}`
    });
  }

  const db = leerBD();
  const nuevoTicket = {
    No_Ticket_Seguimiento: No_Ticket_Seguimiento.trim(),
    ID_Cliente: ID_Cliente.trim(),
    NombreArea: NombreArea.trim(),
    DescripcionSituacion: DescripcionSituacion.trim(),
    estado_local: 'PENDIENTE_RESPUESTA',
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
    mensaje: 'Queja registrada correctamente en el área de Souvenirs (Equipo 12)',
    No_Ticket_Seguimiento: nuevoTicket.No_Ticket_Seguimiento,
    ID_Cliente: nuevoTicket.ID_Cliente,
    NombreArea: 'SOUV'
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

    const dataE6 = await respuestaE6.json();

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
    } else {
      db.tickets_atn.unshift({
        No_Ticket_Seguimiento: payloadParaE6.No_Ticket_Seguimiento,
        ID_Cliente: payloadParaE6.ID_Cliente,
        NombreArea: 'SOUV',
        DescripcionSituacion: '(Ticket ingresado manualmente para respuesta)',
        estado_local: respuestaE6.ok ? 'RESPONDIDO_A_E6' : 'ERROR_ENVIO',
        fecha_recepcion: new Date().toISOString(),
        respuesta_souvenirs: registroRespuesta
      });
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
      error: 'No se pudo conectar con https://e6crucero.vercel.app/v1/tickets-atn',
      detalle: err.message
    });
  }
});

app.listen(PORT, () => {
  leerBD();
  console.log(`==================================================================`);
  console.log(`  CRUCERO MOUSE - EQUIPO 12: VENTA DE SOUVENIRS (SOUV)`);
  console.log(`  Servicio Souvenir En Línea: http://localhost:${PORT}`);
  console.log(`  Endpoint Destino E1 (Bankhillo): ${URL_EQUIPO1_DEFAULT}`);
  console.log(`  Endpoint Destino E4 (Inventario): ${URL_EQUIPO4_INV} (id_area: ${ID_AREA_SOUVENIRS_E4})`);
  console.log(`  Endpoint Receptor E6 (Quejas): POST /api/v1/souv/ticket-atn`);
  console.log(`  Endpoint Destino E6 (Respuestas): ${URL_EQUIPO6_ATN}`);
  console.log(`==================================================================`);
});