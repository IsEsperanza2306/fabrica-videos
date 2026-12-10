// fv-director: el cerebro planea el video (tomas, cámara, audio, narración y prompt final)
// antes de gastar en generación. Solo para usuarios con sesión y créditos, con límite diario.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { ESTILOS, planear } from "./cerebro.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const ORIGENES = (Deno.env.get("FV_ORIGENES") ?? "https://isesperanza2306.github.io").split(",").map((s) => s.trim()).filter(Boolean);
const PLANES_DIA = Number(Deno.env.get("FV_PLANES_DIA") ?? "30");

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
  if (req.method !== "POST") return json(req, { error: "Método no permitido" }, 405);
  if (ORIGENES.length && !ORIGENES.includes(req.headers.get("origin") ?? "")) return json(req, { error: "Origen no permitido" }, 403);

  const sbUser = createClient(SB_URL, SB_ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: { user } } = await sbUser.auth.getUser();
  if (!user) return json(req, { error: "Inicia sesión para usar al director." }, 401);
  if (!ANTHROPIC_KEY) return json(req, { error: "El director todavía no está conectado." }, 503);

  const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });
  const { data: perfil } = await admin.from("fv_perfiles").select("creditos, es_admin").eq("id", user.id).single();
  if (!perfil || (!perfil.es_admin && perfil.creditos <= 0)) {
    return json(req, { error: "Necesitas créditos para usar al director. Pide una recarga." }, 402);
  }
  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await admin.from("fv_planes").select("id", { count: "exact", head: true }).eq("usuario", user.id).gte("creado", desde);
  if (!perfil.es_admin && (count ?? 0) >= PLANES_DIA) {
    return json(req, { error: `Llegaste al límite de ${PLANES_DIA} planes por día.` }, 429);
  }

  let b: any;
  try { b = await req.json(); } catch { return json(req, { error: "Solicitud inválida." }, 400); }
  const idea = String(b.idea ?? "").trim();
  if (idea.length < 3 || idea.length > 2000) return json(req, { error: "Describe tu video en 3 a 2,000 caracteres." }, 400);
  const estilo = ESTILOS[b.estilo] ? b.estilo : "libre";
  const modo = ["texto", "imagen", "referencias", "editar", "extender"].includes(b.modo) ? b.modo : "texto";
  const dur = Math.round(Number(b.duracion));
  const duracion = modo === "editar" ? null : (dur >= 2 && dur <= 45 ? dur : 8);
  const n = (x: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(x) || 0)));
  const r = b.referencias ?? {};

  await admin.from("fv_planes").insert({ usuario: user.id });
  const plan = await planear(ANTHROPIC_KEY, {
    idea, estilo, modo, duracion,
    aspecto: ["9:16", "16:9", "1:1"].includes(b.aspecto) ? b.aspecto : "9:16",
    referencias: { imagenes: n(r.imagenes, 10), videos: n(r.videos, 3), audios: n(r.audios, 3), imagen_inicio: !!r.imagen_inicio, video_base: !!r.video_base },
  }, Deno.env.get("FV_MODELO_DIRECTOR") ?? undefined);
  if (!plan) return json(req, { error: "El director no pudo armar el plan. Intenta de nuevo." }, 502);
  return json(req, { plan, estilo });
});
