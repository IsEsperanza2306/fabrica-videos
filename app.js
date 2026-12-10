// Fábrica de Videos — cliente.
// Este archivo es público: no contiene ni debe contener llaves privadas.
// Solo usa la URL de Supabase y la llave publicable (diseñada para ir en el navegador,
// protegida por RLS). Todo lo que cuesta dinero pasa por las edge functions.

const CFG = window.FV_CONFIG || {};
const DEMO = !CFG.supabaseUrl || !CFG.supabaseKey;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let sb = null;
let usuario = null;
let perfil = { creditos: 0, es_admin: false };
let tarifas = { "480p": 4, "720p": 7, "1080p": 13 };
let sondeo = null;

const estadoCrear = { modo: "texto", aspecto: "9:16", plan: null };
const estadoMejorar = { modo: "editar", segundos: 0, archivo: null };

/* ───────── Utilidades */
const fmtTiempo = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const fmtNum = (n) => new Intl.NumberFormat("es-MX").format(n);
const fmtFecha = (d) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
function msg(el, texto, tipo = "") { el.textContent = texto; el.className = `nota ${tipo}`; }

function duracionVideo(file) {
  return new Promise((ok) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); ok(isFinite(v.duration) ? v.duration : 0); };
    v.onerror = () => ok(0);
    v.src = URL.createObjectURL(file);
  });
}

function pintarArchivo(input) {
  const span = $(`.archivo[data-para="${input.id}"]`);
  if (!span) return;
  if (!span.dataset.original) span.dataset.original = span.textContent;
  const n = input.files.length;
  span.textContent = n === 0 ? span.dataset.original : n === 1 ? input.files[0].name : `${n} archivos`;
  span.classList.toggle("lleno", n > 0);
}

async function subir(file) {
  const MAX = 100 * 1024 * 1024;
  if (file.size > MAX) throw new Error(`${file.name} pesa más de 100 MB.`);
  if (DEMO) return `demo/${file.name}`;
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  const ruta = `${usuario.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from("fv-entradas").upload(ruta, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(`No se pudo subir ${file.name}.`);
  return ruta;
}

async function llamar(nombre, body) {
  if (DEMO) return demoLlamar(nombre, body);
  const { data, error } = await sb.functions.invoke(nombre, { body });
  if (error) {
    let texto = "Algo falló. Intenta de nuevo.";
    try { texto = (await error.context.json()).error || texto; } catch {}
    throw new Error(texto);
  }
  return data;
}

/* ───────── Navegación */
const VISTAS = ["crear", "mejorar", "videos", "creditos", "admin"];
function mostrar() {
  if (!usuario) {
    $("#acceso").hidden = false;
    VISTAS.forEach((v) => ($(`#vista-${v}`).hidden = true));
    $(".pestanas").hidden = true;
    return;
  }
  $("#acceso").hidden = true;
  $(".pestanas").hidden = false;
  let v = location.hash.replace("#", "") || "crear";
  if (!VISTAS.includes(v) || (v === "admin" && !perfil.es_admin)) v = "crear";
  VISTAS.forEach((x) => ($(`#vista-${x}`).hidden = x !== v));
  $$(".pestanas a").forEach((a) => {
    if (a.dataset.tab === v) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (v === "videos") cargarVideos();
  if (v === "creditos") cargarCreditos();
  if (v === "admin") cargarAdmin();
}
window.addEventListener("hashchange", mostrar);

function pintarSaldo() {
  $("#saldo").hidden = !usuario;
  $("#btn-salir").hidden = !usuario;
  $("#saldo").textContent = `${fmtNum(perfil.creditos)} créditos`;
  $("#tab-admin").hidden = !perfil.es_admin;
}

async function cargarPerfil() {
  if (DEMO) { pintarSaldo(); return; }
  const { data } = await sb.from("fv_perfiles").select("creditos, es_admin").eq("id", usuario.id).maybeSingle();
  if (data) perfil = data;
  const { data: t } = await sb.from("fv_tarifas").select("resolucion, creditos_seg");
  if (t?.length) tarifas = Object.fromEntries(t.map((r) => [r.resolucion, r.creditos_seg]));
  pintarSaldo();
  calcularCrear();
  calcularMejorar();
}

/* ───────── Acceso */
let tipoAcceso = "entrar";
$$("[data-acceso]").forEach((b) => b.addEventListener("click", () => {
  tipoAcceso = b.dataset.acceso;
  $$("[data-acceso]").forEach((x) => { x.classList.toggle("activo", x === b); x.setAttribute("aria-selected", x === b); });
  $("#acc-enviar").textContent = tipoAcceso === "entrar" ? "Entrar" : "Crear cuenta";
  $("#acc-pass").autocomplete = tipoAcceso === "entrar" ? "current-password" : "new-password";
  msg($("#acc-msg"), "");
}));

$("#form-acceso").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#acc-email").value.trim();
  const password = $("#acc-pass").value;
  const nota = $("#acc-msg");
  if (!email.includes("@")) return msg(nota, "Escribe un correo válido.", "error");
  if (password.length < 8) return msg(nota, "La contraseña necesita al menos 8 caracteres.", "error");
  if (DEMO) { usuario = { id: "demo", email }; perfil = { creditos: 500, es_admin: true }; pintarSaldo(); mostrar(); return; }
  $("#acc-enviar").disabled = true;
  if (tipoAcceso === "registro") {
    const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    $("#acc-enviar").disabled = false;
    if (error) return msg(nota, error.message.includes("registered") ? "Ese correo ya tiene cuenta. Entra con tu contraseña." : "No se pudo crear la cuenta.", "error");
    if (!data.session) return msg(nota, "Te enviamos un correo para confirmar tu cuenta. Confírmala y después entra.", "ok");
  } else {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $("#acc-enviar").disabled = false;
    if (error) return msg(nota, error.message.includes("confirm") ? "Confirma tu correo antes de entrar." : "Correo o contraseña incorrectos.", "error");
  }
});

$("#btn-salir").addEventListener("click", async () => {
  if (!DEMO) await sb.auth.signOut();
  usuario = null; perfil = { creditos: 0, es_admin: false };
  pintarSaldo(); mostrar();
});

/* ───────── Crear */
function grupo(selector, attr, alCambiar) {
  $$(selector).forEach((b) => b.addEventListener("click", () => {
    $$(selector).forEach((x) => { x.classList.toggle("activo", x === b); x.setAttribute("aria-checked", x === b); });
    alCambiar(b.dataset[attr]);
  }));
}

grupo("[data-modo]", "modo", (m) => {
  estadoCrear.modo = m;
  $$("#vista-crear [data-solo]").forEach((el) => (el.hidden = el.dataset.solo !== m));
  calcularCrear();
});
$$("#vista-crear [data-solo]").forEach((el) => (el.hidden = true));

grupo("[data-aspecto]", "aspecto", (a) => {
  estadoCrear.aspecto = a;
  $("#visor").dataset.aspecto = a;
  $("#visor-formato").textContent = a;
});

const cPrompt = $("#c-prompt");
cPrompt.addEventListener("input", () => { $("#c-contador").textContent = `${cPrompt.value.length} / 2000`; });
$("#c-dur").addEventListener("input", calcularCrear);
$("#c-res").addEventListener("change", calcularCrear);

$$("#vista-crear input[type=file], #vista-mejorar input[type=file]").forEach((inp) => inp.addEventListener("change", async () => {
  pintarArchivo(inp);
  if (inp.id === "c-img-inicio" && inp.files[0]) {
    const img = document.createElement("img");
    img.alt = "Foto inicial";
    img.src = URL.createObjectURL(inp.files[0]);
    $("#visor-dentro").replaceChildren(img);
  }
  if (inp.id === "c-refs-vid") calcularCrear();
}));

async function segundosRefsCrear() {
  const files = estadoCrear.modo === "referencias" ? [...$("#c-refs-vid").files].slice(0, 3) : [];
  return Promise.all(files.map(duracionVideo));
}

async function calcularCrear() {
  const dur = +$("#c-dur").value;
  $("#c-dur-val").textContent = `${dur} s`;
  $("#visor-tiempo").textContent = fmtTiempo(dur);
  const refs = await segundosRefsCrear();
  const entrada = refs.reduce((s, x) => s + Math.min(60, Math.max(5, x)), 0);
  const cr = Math.ceil((dur + entrada) * tarifas[$("#c-res").value]);
  $("#c-costo").textContent = `${fmtNum(cr)} créditos`;
  return cr;
}

$("#c-generar").addEventListener("click", async () => {
  const nota = $("#c-msg");
  const prompt = cPrompt.value.trim();
  if (prompt.length < 3) return msg(nota, "Describe tu video antes de generar.", "error");
  const modo = estadoCrear.modo;
  if (modo === "imagen" && !$("#c-img-inicio").files[0]) return msg(nota, "Sube la foto inicial.", "error");
  if (modo === "referencias" && !$("#c-refs-img").files.length && !$("#c-refs-vid").files.length) return msg(nota, "Sube al menos una foto o video de referencia.", "error");
  const costo = await calcularCrear();
  if (costo > perfil.creditos) return msg(nota, `Este video cuesta ${fmtNum(costo)} créditos y tienes ${fmtNum(perfil.creditos)}. Pide una recarga.`, "error");

  const btn = $("#c-generar");
  btn.disabled = true;
  try {
    msg(nota, "Subiendo tus archivos…");
    const entradas = {};
    const segundos_videos = [];
    if (modo === "imagen") {
      entradas.imagen_inicio = await subir($("#c-img-inicio").files[0]);
      if ($("#c-img-fin").files[0]) entradas.imagen_fin = await subir($("#c-img-fin").files[0]);
    }
    if (modo === "referencias") {
      entradas.imagenes = await Promise.all([...$("#c-refs-img").files].slice(0, 10).map(subir));
      const vids = [...$("#c-refs-vid").files].slice(0, 3);
      entradas.videos = await Promise.all(vids.map(subir));
      segundos_videos.push(...(await Promise.all(vids.map(duracionVideo))));
      entradas.audios = await Promise.all([...$("#c-refs-aud").files].slice(0, 3).map(subir));
    }
    msg(nota, "Enviando al estudio…");
    const r = await llamar("fv-crear", {
      modo, prompt, entradas, segundos_videos,
      resolucion: $("#c-res").value, aspecto: estadoCrear.aspecto,
      duracion: +$("#c-dur").value, audio: $("#c-audio").checked,
      estilo: $("#c-estilo").value,
      plan: estadoCrear.plan ? { ...estadoCrear.plan, prompt: $("#plan-prompt").value.trim() } : null,
      mejorar_prompt: !estadoCrear.plan && $("#c-director").checked,
    });
    msg(nota, "Tu video está en producción. Lo verás en Mis videos.", "ok");
    $("#visor").classList.add("grabando");
    await cargarPerfil();
    iniciarSondeo();
    setTimeout(() => { $("#visor").classList.remove("grabando"); location.hash = "videos"; }, 1400);
    return r;
  } catch (err) {
    msg(nota, err.message, "error");
  } finally {
    btn.disabled = false;
  }
});


/* ───────── Director (el cerebro) */
function referenciasActuales() {
  return {
    imagenes: estadoCrear.modo === "referencias" ? $("#c-refs-img").files.length : 0,
    videos: estadoCrear.modo === "referencias" ? $("#c-refs-vid").files.length : 0,
    audios: estadoCrear.modo === "referencias" ? $("#c-refs-aud").files.length : 0,
    imagen_inicio: estadoCrear.modo === "imagen" && !!$("#c-img-inicio").files[0],
    video_base: false,
  };
}

function pintarPlan(plan) {
  estadoCrear.plan = plan;
  const caja = $("#c-plan");
  if (!plan) {
    caja.hidden = true;
    $("#visor-dentro").replaceChildren(Object.assign(document.createElement("p"), { className: "visor-vacio", textContent: "Tu video aparece aquí" }));
    return;
  }
  caja.hidden = false;
  $("#plan-titulo").textContent = plan.titulo || "Plan del director";
  $("#plan-idea").textContent = plan.idea || "";
  $("#plan-tomas").replaceChildren(...(plan.tomas || []).map((t) => {
    const li = document.createElement("li");
    const a = Object.assign(document.createElement("span"), { className: "t", textContent: t.tiempo });
    const b = Object.assign(document.createElement("span"), { className: "n", textContent: t.nombre });
    const c = Object.assign(document.createElement("span"), { className: "d", textContent: t.que_se_ve });
    const d = Object.assign(document.createElement("span"), { className: "d", textContent: [t.camara, t.sonido].filter(Boolean).join(". ") });
    li.append(a, b, c, d);
    return li;
  }));
  $("#plan-audio").textContent = plan.audio || "";
  $("#plan-narracion").textContent = plan.narracion || "";
  $("#plan-narracion-p").hidden = !plan.narracion;
  $("#plan-prompt").value = plan.prompt || "";
  $("#plan-consejos").replaceChildren(...(plan.consejos || []).map((t) => Object.assign(document.createElement("li"), { textContent: t })));
  // Storyboard dentro del visor
  const sb = document.createElement("div");
  sb.className = "storyboard";
  sb.append(...(plan.tomas || []).map((t) => {
    const d = document.createElement("div");
    d.append(Object.assign(document.createElement("b"), { textContent: t.tiempo }), document.createTextNode(`${t.nombre}: ${t.que_se_ve}`));
    return d;
  }));
  $("#visor-dentro").replaceChildren(sb);
}

$("#c-planear").addEventListener("click", async () => {
  const nota = $("#c-msg");
  const idea = cPrompt.value.trim();
  if (idea.length < 3) return msg(nota, "Escribe tu idea para que el director la planee.", "error");
  const btn = $("#c-planear");
  btn.disabled = true; btn.textContent = "El director está planeando…";
  try {
    const r = await llamar("fv-director", {
      idea, estilo: $("#c-estilo").value, modo: estadoCrear.modo,
      duracion: +$("#c-dur").value, aspecto: estadoCrear.aspecto, referencias: referenciasActuales(),
    });
    pintarPlan(r.plan);
    msg(nota, "Revisa el plan. Puedes ajustar el prompt antes de generar.", "ok");
    $("#c-plan").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    msg(nota, err.message, "error");
  } finally {
    btn.disabled = false; btn.textContent = "Volver a planear";
  }
});
$("#plan-quitar").addEventListener("click", () => { pintarPlan(null); $("#c-planear").textContent = "Ver el plan del director"; });
$("#c-estilo").addEventListener("change", () => { if (estadoCrear.plan) msg($("#c-msg"), "Cambiaste el estilo. Vuelve a planear para actualizar el plan."); });

/* ───────── Mejorar */
grupo("[data-mmodo]", "mmodo", (m) => {
  estadoMejorar.modo = m;
  $$("[data-solo-m]").forEach((el) => (el.hidden = el.dataset.soloM !== m));
  calcularMejorar();
});
$$("[data-solo-m]").forEach((el) => (el.hidden = true));
$("#m-dur").addEventListener("input", calcularMejorar);
$("#m-res").addEventListener("change", calcularMejorar);

$("#m-video").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  estadoMejorar.archivo = f || null;
  if (!f) { estadoMejorar.segundos = 0; calcularMejorar(); return; }
  estadoMejorar.segundos = await duracionVideo(f);
  const v = document.createElement("video");
  v.src = URL.createObjectURL(f); v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
  v.onloadedmetadata = () => {
    const r = v.videoWidth / v.videoHeight;
    const a = r > 1.2 ? "16:9" : r < 0.8 ? "9:16" : "1:1";
    $("#m-visor").dataset.aspecto = a;
    $("#m-formato").textContent = `${v.videoWidth}×${v.videoHeight}`;
  };
  $("#m-visor-dentro").replaceChildren(v);
  $("#m-tiempo").textContent = fmtTiempo(estadoMejorar.segundos);
  calcularMejorar();
});

function calcularMejorar() {
  const dur = +$("#m-dur").value;
  $("#m-dur-val").textContent = `${dur} s`;
  const s = estadoMejorar.segundos;
  if (!estadoMejorar.archivo) { $("#m-costo").textContent = "Sube un video para calcular"; $("#m-generar").disabled = true; return 0; }
  if (s > 45) { $("#m-costo").textContent = "El video debe durar 45 s o menos"; $("#m-generar").disabled = true; return 0; }
  const entrada = Math.min(60, Math.max(5, s));
  const salida = estadoMejorar.modo === "editar" ? Math.max(5, s) : dur;
  const cr = Math.ceil((entrada + salida) * tarifas[$("#m-res").value]);
  $("#m-costo").textContent = `${fmtNum(cr)} créditos`;
  $("#m-generar").disabled = false;
  return cr;
}

$("#m-generar").addEventListener("click", async () => {
  const nota = $("#m-msg");
  const prompt = $("#m-prompt").value.trim();
  if (prompt.length < 3) return msg(nota, "Escribe qué quieres cambiar o cómo debe continuar.", "error");
  const costo = calcularMejorar();
  if (costo > perfil.creditos) return msg(nota, `Esta mejora cuesta ${fmtNum(costo)} créditos y tienes ${fmtNum(perfil.creditos)}.`, "error");
  const btn = $("#m-generar");
  btn.disabled = true;
  try {
    msg(nota, "Subiendo tu video…");
    const video = await subir(estadoMejorar.archivo);
    const imagenes = await Promise.all([...$("#m-refs").files].slice(0, 10).map(subir));
    msg(nota, "Enviando al estudio…");
    await llamar("fv-crear", {
      modo: estadoMejorar.modo, prompt, entradas: { video, imagenes },
      segundos_videos: [estadoMejorar.segundos], resolucion: $("#m-res").value,
      duracion: +$("#m-dur").value, audio: $("#m-audio").checked, estilo: "libre", mejorar_prompt: $("#m-director").checked,
    });
    msg(nota, "Tu video está en producción. Lo verás en Mis videos.", "ok");
    await cargarPerfil();
    iniciarSondeo();
    setTimeout(() => (location.hash = "videos"), 1400);
  } catch (err) {
    msg(nota, err.message, "error");
  } finally {
    btn.disabled = false;
  }
});

/* ───────── Mis videos */
const ETIQUETA = { en_cola: "En cola", procesando: "Generando", finalizando: "Guardando", listo: "Listo", error: "No se generó" };
const MODO = { texto: "Desde texto", imagen: "Desde foto", referencias: "Con referencias", extender: "Alargado", editar: "Editado" };

async function cargarVideos() {
  const gal = $("#galeria");
  let filas = [];
  if (DEMO) filas = demoTrabajos;
  else {
    const { data } = await sb.from("fv_trabajos")
      .select("id, modo, prompt, resolucion, aspecto, duracion, estado, creditos_reservados, creditos_cobrados, salida_path, duracion_salida, error, creado, plan")
      .order("creado", { ascending: false }).limit(60);
    filas = data || [];
  }
  if (!filas.length) {
    const p = document.createElement("p");
    p.className = "galeria-vacia";
    p.textContent = "Aún no tienes videos. Ve a Crear y describe el primero.";
    gal.replaceChildren(p);
    return;
  }
  const rutas = filas.filter((f) => f.estado === "listo" && f.salida_path).map((f) => f.salida_path);
  let firmadas = {};
  if (!DEMO && rutas.length) {
    const { data } = await sb.storage.from("fv-salidas").createSignedUrls(rutas, 3600);
    (data || []).forEach((d) => d.signedUrl && (firmadas[d.path] = d.signedUrl));
  }
  gal.replaceChildren(...filas.map((f) => {
    const n = $("#tpl-video").content.firstElementChild.cloneNode(true);
    const marco = $(".pieza-marco", n);
    marco.dataset.aspecto = f.aspecto || "9:16";
    const url = firmadas[f.salida_path] || f.demo_url;
    if (f.estado === "listo" && url) {
      const v = document.createElement("video");
      v.src = url; v.controls = true; v.playsInline = true; v.preload = "metadata";
      marco.append(v);
      const a = document.createElement("a");
      a.href = url; a.download = `video-${f.id.slice(0, 8)}.mp4`; a.textContent = "Descargar";
      $(".pieza-acciones", n).append(a);
    } else {
      const s = document.createElement("span");
      s.className = `estado ${["en_cola", "procesando", "finalizando"].includes(f.estado) ? "procesando" : f.estado}`;
      s.textContent = ETIQUETA[f.estado] || f.estado;
      marco.append(s);
    }
    $(".pieza-prompt", n).textContent = f.plan?.titulo ? `${f.plan.titulo}. ${f.prompt}` : f.prompt;
    if (f.plan?.tomas?.length) {
      const det = $(".pieza-plan", n);
      det.hidden = false;
      $("ol", det).replaceChildren(...f.plan.tomas.map((t) => Object.assign(document.createElement("li"), { textContent: `${t.tiempo} ${t.nombre}: ${t.que_se_ve}` })));
    }
    const cr = f.creditos_cobrados ?? f.creditos_reservados;
    const partes = [MODO[f.modo], f.resolucion, f.duracion_salida ? `${Math.round(f.duracion_salida)} s` : f.duracion ? `${f.duracion} s` : null, `${fmtNum(cr)} créditos`];
    $(".pieza-meta", n).textContent = partes.filter(Boolean).join(", ");
    if (f.estado === "error") {
      const e = document.createElement("p");
      e.className = "pieza-meta"; e.style.color = "var(--rec)";
      e.textContent = `${f.error || "Falló la generación."} Créditos devueltos.`;
      $(".pieza-info", n).append(e);
    }
    return n;
  }));
  if (filas.some((f) => ["en_cola", "procesando", "finalizando"].includes(f.estado))) iniciarSondeo();
}
$("#v-actualizar").addEventListener("click", async () => { await revisar(); cargarVideos(); });

async function revisar() {
  try { await llamar("fv-estado", {}); } catch {}
  await cargarPerfil();
}
function iniciarSondeo() {
  if (sondeo) return;
  sondeo = setInterval(async () => {
    await revisar();
    if (location.hash === "#videos") await cargarVideos();
    const activos = DEMO ? demoTrabajos.some((t) => t.estado !== "listo") : (await sb.from("fv_trabajos").select("id", { count: "exact", head: true }).in("estado", ["en_cola", "procesando", "finalizando"])).count;
    if (!activos) { clearInterval(sondeo); sondeo = null; }
  }, 10000);
}

/* ───────── Créditos */
async function cargarCreditos() {
  await cargarPerfil();
  $("#cr-saldo").textContent = fmtNum(perfil.creditos);
  const rec = $("#cr-recargar");
  if (CFG.contactoRecarga) { rec.href = CFG.contactoRecarga; rec.hidden = false; } else rec.hidden = true;
  $("#cr-tarifas").replaceChildren(...Object.entries(tarifas).map(([res, c]) => {
    const tr = document.createElement("tr");
    [res, `${c}`, `${fmtNum(c * 10)} créditos`].forEach((t) => { const td = document.createElement("td"); td.textContent = t; tr.append(td); });
    return tr;
  }));
  let movs = [];
  if (DEMO) movs = [{ delta: 500, motivo: "Recarga", creado: new Date() }];
  else ({ data: movs } = await sb.from("fv_movimientos").select("delta, motivo, creado").order("creado", { ascending: false }).limit(40));
  const ul = $("#cr-movs");
  if (!movs?.length) { const li = document.createElement("li"); li.textContent = "Sin movimientos todavía."; ul.replaceChildren(li); return; }
  ul.replaceChildren(...movs.map((m) => {
    const li = document.createElement("li");
    const a = document.createElement("span"); a.textContent = `${m.motivo}, ${fmtFecha(m.creado)}`;
    const b = document.createElement("span"); b.className = m.delta > 0 ? "pos" : "neg"; b.textContent = `${m.delta > 0 ? "+" : ""}${fmtNum(m.delta)}`;
    li.append(a, b); return li;
  }));
}

/* ───────── Administrar */
async function cargarAdmin() {
  let r = { usd_hoy: 0, videos_hoy: 0, usuarios: 1, creditos_en_circulacion: perfil.creditos };
  if (!DEMO) { const { data } = await sb.rpc("fv_admin_resumen"); if (data) r = data; }
  const datos = [
    [`$${Number(r.usd_hoy).toFixed(2)} USD`, "Gasto estimado hoy en el motor"],
    [fmtNum(r.videos_hoy), "Videos pedidos hoy"],
    [fmtNum(r.usuarios), "Usuarios registrados"],
    [fmtNum(r.creditos_en_circulacion), "Créditos sin usar"],
  ];
  $("#ad-resumen").replaceChildren(...datos.map(([v, l]) => {
    const d = document.createElement("div"); const s = document.createElement("strong"); s.textContent = v;
    const sp = document.createElement("span"); sp.textContent = l; d.append(s, sp); return d;
  }));
}
$("#ad-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nota = $("#ad-msg");
  const email = $("#ad-email").value.trim();
  const cr = parseInt($("#ad-creditos").value, 10);
  if (!email || !cr) return msg(nota, "Escribe el correo y los créditos.", "error");
  if (DEMO) return msg(nota, `Abonados ${fmtNum(cr)} créditos a ${email}.`, "ok");
  const { data, error } = await sb.rpc("fv_admin_abonar", { p_email: email, p_creditos: cr });
  if (error) return msg(nota, error.message.includes("NO_ENCONTRADO") ? "Ese correo no tiene cuenta." : "No se pudo abonar.", "error");
  msg(nota, `Abonados ${fmtNum(cr)} créditos. Saldo nuevo: ${fmtNum(data)}.`, "ok");
  $("#ad-form").reset();
  cargarAdmin(); cargarPerfil();
});

/* ───────── Modo demostración */
const demoTrabajos = [
  { id: "demo-0001", modo: "texto", prompt: "Foton Aumark blanca en carretera de montaña al amanecer, toma aérea que baja a la parrilla.", resolucion: "720p", aspecto: "9:16", duracion: 8, estado: "listo", creditos_cobrados: 56, creado: new Date() },
  { id: "demo-0002", modo: "editar", prompt: "Cambia el fondo a una nave industrial limpia y el cielo a atardecer.", resolucion: "1080p", aspecto: "16:9", duracion: null, estado: "procesando", creditos_reservados: 156, creado: new Date() },
];
async function demoLlamar(nombre, body) {
  await new Promise((r) => setTimeout(r, 600));
  if (nombre === "fv-director") {
    return { plan: {
      titulo: "Amanecer en la sierra", idea: "La unidad domina la carretera al amanecer y termina en plano héroe.",
      tomas: [
        { tiempo: "0-2 s", nombre: "Gancho", que_se_ve: "Primer plano de la llanta levantando polvo en la curva", camara: "Lente 35 mm a ras de suelo, paneo rápido que frena", sonido: "Golpe grave y motor" },
        { tiempo: "2-5 s", nombre: "Recorrido", que_se_ve: "La unidad completa avanza entre pinos con luz dorada", camara: "Dron que baja con dolly lateral, fondo desenfocado", sonido: "Música sube, viento" },
        { tiempo: "5-8 s", nombre: "Plano héroe", que_se_ve: "La unidad frena y asienta la suspensión frente al valle", camara: "Push-in muy lento a la parrilla", sonido: "Remate musical y freno de aire" },
      ],
      audio: "Electrónica cinematográfica a 100 BPM, whoosh en cada corte, motor diésel real.",
      narracion: "",
      prompt: "Shot 1 (0-2s): low angle 35mm close-up of the truck's front tire kicking up dust on a mountain curve, fast pan that settles smoothly...",
      consejos: ["Sube una foto de tu unidad real como referencia para que el motor respete el modelo."],
    } };
  }
  if (nombre === "fv-crear") {
    const cr = Math.ceil(((body.modo === "editar" ? 2 * Math.max(5, body.segundos_videos[0] || 0) : body.duracion)) * tarifas[body.resolucion]);
    perfil.creditos -= cr;
    demoTrabajos.unshift({ id: `demo-${Date.now()}`, modo: body.modo, prompt: body.prompt, resolucion: body.resolucion, aspecto: body.aspecto, duracion: body.duracion, estado: "procesando", creditos_reservados: cr, creado: new Date() });
    return { id: "demo" };
  }
  demoTrabajos.forEach((t) => { if (t.estado === "procesando" && Math.random() > 0.5) t.estado = "error", t.error = "Demostración: no se generan videos reales."; });
  return {};
}

/* ───────── Arranque */
async function iniciar() {
  if (CFG.nombre) document.title = CFG.nombre;
  if (DEMO) {
    $("#aviso-demo").hidden = false;
    mostrar();
    calcularCrear();
    return;
  }
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm");
  sb = createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const { data: { session } } = await sb.auth.getSession();
  usuario = session?.user || null;
  sb.auth.onAuthStateChange((_e, s) => {
    const antes = usuario?.id;
    usuario = s?.user || null;
    if (usuario?.id !== antes) { if (usuario) cargarPerfil().then(mostrar); else { pintarSaldo(); mostrar(); } }
  });
  if (usuario) await cargarPerfil();
  mostrar();
  calcularCrear();
  if (usuario) revisar();
}
iniciar();
