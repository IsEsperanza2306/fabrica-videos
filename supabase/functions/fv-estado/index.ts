// fv-estado: revisa en fal los videos en proceso del usuario, guarda el resultado
// en almacenamiento privado y cobra lo real. Nunca expone la llave de fal.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FAL_KEY = Deno.env.get("FAL_KEY") ?? "";
const ORIGENES = (Deno.env.get("FV_ORIGENES") ?? "https://isesperanza2306.github.io").split(",").map((s) => s.trim()).filter(Boolean);

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGENES.includes(origin) ? origin : (ORIGENES[0] ?? "null"),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (ORIGENES.length && !ORIGENES.includes(req.headers.get("origin") ?? "")) {
    return json(req, { error: "Origen no permitido" }, 403);
  }
  const sbUser = createClient(SB_URL, SB_ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await sbUser.auth.getUser();
  if (!user) return json(req, { error: "Inicia sesión." }, 401);

  const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });
  const { data: activos } = await admin.from("fv_trabajos")
    .select("id, estado, fal_status_url, fal_response_url, segundos_entrada, resolucion, modo, duracion, actualizado, creado, fal_request_id")
    .eq("usuario", user.id).in("estado", ["en_cola", "procesando", "finalizando"])
    .order("creado", { ascending: true }).limit(4);

  const liquidar = (id: string, estado: string, creditos: number, usd: number, salida: string | null, dur: number | null, err: string | null) =>
    admin.rpc("fv_liquidar", { p_trabajo: id, p_estado: estado, p_creditos_finales: creditos, p_costo_usd: usd, p_salida: salida, p_duracion: dur, p_error: err });

  const ahora = Date.now();
  const resultados: Record<string, string> = {};

  for (const t of activos ?? []) {
    const edadMin = (ahora - new Date(t.actualizado).getTime()) / 60000;
    try {
      // Trabajo que nunca llegó a fal (caída al enviar): se devuelve
      if (!t.fal_request_id) {
        if (edadMin > 10) await liquidar(t.id, "error", 0, 0, null, null, "El trabajo no llegó al motor.");
        continue;
      }
      // Otro proceso lo está guardando; si se quedó colgado, se reintenta
      if (t.estado === "finalizando" && edadMin < 5) continue;
      if (!FAL_KEY) continue;
      // La llave solo viaja a la cola oficial de fal
      const esFal = (u: string | null) => !!u && u.startsWith("https://queue.fal.run/");
      if (!esFal(t.fal_status_url) || !esFal(t.fal_response_url)) {
        await liquidar(t.id, "error", 0, 0, null, null, "Respuesta inválida del motor.");
        continue;
      }

      const st = await fetch(`${t.fal_status_url}`, { headers: { Authorization: `Key ${FAL_KEY}` }, signal: AbortSignal.timeout(15000) });
      if (!st.ok) continue;
      const s = await st.json();
      if (s.status !== "COMPLETED") { resultados[t.id] = s.status; continue; }
      if (s.error) { await liquidar(t.id, "error", 0, 0, null, null, "El motor no pudo generar este video."); continue; }

      // Reclamar el trabajo para que solo un proceso lo guarde
      const { data: claim } = await admin.from("fv_trabajos")
        .update({ estado: "finalizando", actualizado: new Date().toISOString() })
        .eq("id", t.id).in("estado", ["procesando", "en_cola", "finalizando"]).select("id");
      if (!claim?.length) continue;

      const rr = await fetch(`${t.fal_response_url}`, { headers: { Authorization: `Key ${FAL_KEY}` }, signal: AbortSignal.timeout(20000) });
      if (!rr.ok) { await admin.from("fv_trabajos").update({ estado: "procesando" }).eq("id", t.id); continue; }
      const out = await rr.json();
      const url = out?.video?.url;
      if (!url) { await liquidar(t.id, "error", 0, 0, null, null, "El motor no devolvió video."); continue; }

      // Copiar el video a almacenamiento privado (las URLs de fal caducan)
      const vid = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!vid.ok || !vid.body) { await admin.from("fv_trabajos").update({ estado: "procesando" }).eq("id", t.id); continue; }
      const ruta = `${user.id}/${t.id}.mp4`;
      const up = await fetch(`${SB_URL}/storage/v1/object/fv-salidas/${ruta}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${SB_SERVICE}`, apikey: SB_SERVICE, "Content-Type": "video/mp4", "x-upsert": "true" },
        body: vid.body,
        // @ts-ignore: streaming upload
        duplex: "half",
      });
      if (!up.ok) { await admin.from("fv_trabajos").update({ estado: "procesando" }).eq("id", t.id); continue; }

      // Cobro real según la duración entregada
      const { data: tarifa } = await admin.from("fv_tarifas").select("*").eq("resolucion", t.resolucion).single();
      const durSalida = Number(out?.video?.duration ?? out?.duration ?? 0) || null;
      let cobrables = Number(t.segundos_entrada);
      cobrables += t.modo === "editar" ? (durSalida ?? Number(t.segundos_entrada)) : (durSalida ?? Number(t.duracion ?? 0));
      const creditos = Math.ceil(cobrables * tarifa.creditos_seg);
      const usd = +(cobrables * Number(tarifa.usd_seg)).toFixed(4);
      await liquidar(t.id, "listo", creditos, usd, ruta, durSalida, null);
      resultados[t.id] = "listo";
    } catch (_e) {
      // Se reintenta en la siguiente consulta
    }
  }
  return json(req, { revisados: (activos ?? []).length, resultados });
});
