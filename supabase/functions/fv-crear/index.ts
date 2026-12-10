// fv-crear: valida, cobra créditos y manda el trabajo a fal.
// Las llaves (FAL_KEY, ANTHROPIC_API_KEY, service role) viven SOLO aquí, como secretos de Supabase.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FAL_KEY = Deno.env.get("FAL_KEY") ?? "";
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const ORIGENES = (Deno.env.get("FV_ORIGENES") ?? "https://isesperanza2306.github.io").split(",").map((s) => s.trim()).filter(Boolean);
const TOPE_USD = Number(Deno.env.get("FV_TOPE_DIARIO_USD") ?? "15");
const MAX_ACTIVOS = Number(Deno.env.get("FV_MAX_ACTIVOS") ?? "2");
const PAUSA = Deno.env.get("FV_PAUSA") === "1";

const ENDPOINTS: Record<string, string> = {
  texto: "alibaba/happy-wan/text-to-video",
  imagen: "alibaba/happy-wan/image-to-video",
  referencias: "alibaba/happy-wan/reference-to-video",
  extender: "alibaba/happy-wan/extend-video",
  editar: "alibaba/happy-wan/edit-video",
};
const ASPECTOS = ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"];

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  const ok = ORIGENES.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : (ORIGENES[0] ?? "null"),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

const MENSAJES: Record<string, [number, string]> = {
  SALDO_INSUFICIENTE: [402, "No tienes créditos suficientes para este video. Pide una recarga."],
  DEMASIADOS_ACTIVOS: [429, "Ya tienes videos en proceso. Espera a que terminen para crear otro."],
  TOPE_DIARIO: [503, "El portal llegó a su límite de generación de hoy. Intenta mañana."],
  SIN_PERFIL: [403, "Tu cuenta no está activa."],
};

async function director(prompt: string, modo: string): Promise<string> {
  if (!ANTHROPIC_KEY) return prompt;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { "x-api-key": ANTHROPIC_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: Deno.env.get("FV_MODELO_DIRECTOR") ?? "claude-haiku-5-5",
        max_tokens: 700,
        system:
          "Eres director de fotografía y editor senior. Reescribe la idea del usuario como un prompt de video para un modelo de generación (HappyWan). " +
          "Describe sujeto, acción, cámara (lente, movimiento, altura), luz, ambiente, ritmo y sonido. Si hay varias tomas, sepáralas con 'Toma 1:', 'Toma 2:'. " +
          "Busca realismo de comercial premium, con profundidad, nada plano ni con aspecto de IA. Conserva marcas, modelos y textos que el usuario nombre. " +
          "Si hay diálogo, mantenlo en el idioma del usuario. Responde solo con el prompt, sin comentarios, máximo 900 caracteres.",
        messages: [{ role: "user", content: `Modo: ${modo}\nIdea: ${prompt}` }],
      }),
    });
    if (!r.ok) return prompt;
    const d = await r.json();
    const t = (d?.content?.[0]?.text ?? "").trim();
    return t.length >= 10 ? t.slice(0, 4000) : prompt;
  } catch {
    return prompt;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Método no permitido" }, 405);
  if (ORIGENES.length && !ORIGENES.includes(req.headers.get("origin") ?? "")) {
    return json(req, { error: "Origen no permitido" }, 403);
  }

  // 1. Sesión obligatoria
  const auth = req.headers.get("Authorization") ?? "";
  const sbUser = createClient(SB_URL, SB_ANON, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await sbUser.auth.getUser();
  if (!user) return json(req, { error: "Inicia sesión para generar videos." }, 401);

  if (PAUSA) return json(req, { error: "La generación está en pausa por mantenimiento." }, 503);
  if (!FAL_KEY) return json(req, { error: "El motor de video todavía no está conectado." }, 503);

  // 2. Validación estricta
  let b: any;
  try { b = await req.json(); } catch { return json(req, { error: "Solicitud inválida." }, 400); }
  const modo = String(b.modo ?? "");
  if (!ENDPOINTS[modo]) return json(req, { error: "Modo no válido." }, 400);
  const prompt = String(b.prompt ?? "").trim();
  if (prompt.length < 3 || prompt.length > 2000) return json(req, { error: "Describe tu video en 3 a 2,000 caracteres." }, 400);
  const resolucion = String(b.resolucion ?? "720p");
  const aspecto = ASPECTOS.includes(b.aspecto) ? b.aspecto : "9:16";
  const audio = b.audio !== false;
  let duracion: number | null = Math.round(Number(b.duracion ?? 5));
  if (modo === "editar") duracion = null;
  else if (!(duracion >= 2 && duracion <= 45)) return json(req, { error: "La duración va de 2 a 45 segundos." }, 400);

  const e = b.entradas ?? {};
  const propio = (p: unknown) => typeof p === "string" && p.startsWith(`${user.id}/`) && !p.includes("..") && p.length < 300;
  const lista = (x: unknown, max: number) => (Array.isArray(x) ? x : []).slice(0, max).filter(propio) as string[];
  const entradas = {
    imagen_inicio: propio(e.imagen_inicio) ? e.imagen_inicio : null,
    imagen_fin: propio(e.imagen_fin) ? e.imagen_fin : null,
    imagenes: lista(e.imagenes, 10),
    videos: lista(e.videos, 3),
    audios: lista(e.audios, 3),
    video: propio(e.video) ? e.video : null,
  };
  if (modo === "imagen" && !entradas.imagen_inicio) return json(req, { error: "Sube la imagen inicial." }, 400);
  if (modo === "referencias" && !entradas.imagenes.length && !entradas.videos.length) return json(req, { error: "Sube al menos una referencia." }, 400);
  if ((modo === "extender" || modo === "editar") && !entradas.video) return json(req, { error: "Sube el video que quieres mejorar." }, 400);

  // Segundos de video de entrada (se cobran igual que la salida). Mínimo 5 s por video.
  const segVideos = Array.isArray(b.segundos_videos) ? b.segundos_videos : [];
  const videosEntrada = [...(entradas.video ? [entradas.video] : []), ...entradas.videos];
  const segundosEntrada = videosEntrada.reduce((s, _v, i) => s + Math.min(60, Math.max(5, Number(segVideos[i]) || 0)), 0);
  const segundosSalida = modo === "editar" ? Math.max(5, Number(segVideos[0]) || 0) : duracion!;

  // 3. Precio desde la base (el navegador no decide el precio)
  const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });
  const { data: tarifa } = await admin.from("fv_tarifas").select("*").eq("resolucion", resolucion).single();
  if (!tarifa) return json(req, { error: "Resolución no válida." }, 400);
  const segundosCobrables = segundosSalida + segundosEntrada;
  const creditos = Math.ceil(segundosCobrables * tarifa.creditos_seg);
  const costoUsd = +(segundosCobrables * Number(tarifa.usd_seg)).toFixed(4);

  // 4. Reserva atómica de créditos + tope diario
  const { data: trabajoId, error: errRes } = await admin.rpc("fv_reservar", {
    p_usuario: user.id, p_creditos: creditos, p_costo_usd: costoUsd,
    p_tope_usd: TOPE_USD, p_max_activos: MAX_ACTIVOS,
    p_datos: { modo, prompt, resolucion, aspecto, duracion, audio, entradas, segundos_entrada: segundosEntrada, fal_endpoint: ENDPOINTS[modo] },
  });
  if (errRes) {
    const k = Object.keys(MENSAJES).find((m) => errRes.message?.includes(m));
    const [st, msg] = k ? MENSAJES[k] : [500, "No se pudo crear el video."];
    return json(req, { error: msg }, st);
  }

  const fallar = async (msg: string) => {
    await admin.rpc("fv_liquidar", { p_trabajo: trabajoId, p_estado: "error", p_creditos_finales: 0, p_costo_usd: 0, p_salida: null, p_duracion: null, p_error: msg });
    return json(req, { error: msg + " Te devolvimos tus créditos." }, 502);
  };

  try {
    // 5. URLs firmadas de corta vida para que fal lea los archivos privados
    const firmar = async (p: string | null) => {
      if (!p) return null;
      const { data } = await admin.storage.from("fv-entradas").createSignedUrl(p, 7200);
      return data?.signedUrl ?? null;
    };
    const firmarLista = async (ps: string[]) => (await Promise.all(ps.map(firmar))).filter(Boolean) as string[];

    const promptFinal = b.mejorar_prompt ? await director(prompt, modo) : prompt;
    const input: Record<string, unknown> = { prompt: promptFinal, resolution: resolucion, audio, enable_safety_checker: true };
    if (["texto", "imagen", "referencias"].includes(modo)) input.aspect_ratio = aspecto;
    if (duracion) input.duration = duracion;
    if (modo === "imagen") {
      input.start_image_url = await firmar(entradas.imagen_inicio);
      if (entradas.imagen_fin) input.end_image_url = await firmar(entradas.imagen_fin);
    }
    if (["referencias", "extender", "editar"].includes(modo)) {
      if (entradas.imagenes.length) input.reference_image_urls = await firmarLista(entradas.imagenes);
      if (entradas.videos.length) input.reference_video_urls = await firmarLista(entradas.videos);
      if (entradas.audios.length) input.reference_audio_urls = await firmarLista(entradas.audios);
    }
    if (modo === "extender" || modo === "editar") input.video_url = await firmar(entradas.video);

    const r = await fetch(`https://queue.fal.run/${ENDPOINTS[modo]}`, {
      method: "POST",
      headers: { Authorization: `Key ${FAL_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) return await fallar("El motor de video rechazó la solicitud.");
    const q = await r.json();
    if (!q.request_id) return await fallar("El motor de video no aceptó el trabajo.");

    await admin.from("fv_trabajos").update({
      estado: "procesando", prompt_final: promptFinal, fal_request_id: q.request_id,
      fal_status_url: q.status_url, fal_response_url: q.response_url, actualizado: new Date().toISOString(),
    }).eq("id", trabajoId);

    return json(req, { id: trabajoId, creditos_reservados: creditos });
  } catch (_err) {
    return await fallar("No se pudo contactar al motor de video.");
  }
});
