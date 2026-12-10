// El cerebro de la Fábrica: el conocimiento de producción de video que ya probamos,
// convertido en instrucciones para el director (Claude) que planea cada video
// antes de mandarlo al motor (HappyWan).

export const ESTILOS: Record<string, { nombre: string; guia: string }> = {
  comercial: {
    nombre: "Comercial premium",
    guia: `Comercial de producto o unidad con look de agencia.
- 3 a 6 tomas. Abre con la toma más impactante (gancho visual en los primeros 2 segundos).
- Lenguaje de cámara con física real: el vehículo desacelera suave y asienta con un rebote sutil de suspensión; compresión visible de suspensión al frenar; peso real.
- Profundidad siempre: dolly lateral lento donde el primer plano pasa más rápido y el fondo va desenfocado (profundidad de campo corta). Nada plano ni en un solo plano.
- Pantalla viva: push-in muy lento, polvo o partículas flotando, parpadeo suave de luces. Ningún cuadro totalmente quieto.
- Luz de cine: hora dorada, contraluz, reflejos en cromados, viñeta y grano ligeros.
- Cierre con un plano héroe del producto quieto pero vivo (push-in lento).`,
  },
  redes: {
    nombre: "Reel para redes",
    guia: `Reel vertical para Instagram, TikTok o Facebook.
- Gancho en los primeros 2 segundos: algo que rompa lo que el usuario venía viendo.
- Tomas de 2 a 4 segundos, cortes con el ritmo de la música.
- Composición pensada para vertical: sujeto al centro, deja libre el 13% superior y el 18% inferior (ahí va la interfaz de la red social).
- Energía alta pero real: cámara en mano estabilizada, movimientos con aceleración y frenado naturales, nunca lineales.
- Cierre con una toma clara que invite a guardar o compartir (sin texto en pantalla).`,
  },
  explicativo: {
    nombre: "Explicativo en 8 piezas",
    guia: `Video que explica cómo funciona algo, con narración.
Estructura obligatoria, en este orden:
1. Gancho (3-4 s): contradice una creencia ("Creías que... y no es así").
2. Introducción (4-5 s): qué se lleva quien se quede.
3. Cuerpo 1: algo útil que no sabían.
4. Bucle abierto (3 s): deja una pregunta colgando.
5. Cuerpo 2: responde el bucle y agrega valor.
6. Bucle (3 s): segunda tensión ("y aquí está la pieza que casi nadie conoce").
7. Cuerpo 3: el dato más fuerte.
8. Acción: el siguiente paso (compartir con el equipo, preguntar a su asesor).
- Una palabra clave por pieza. Pausa breve antes de cada bucle.
- La narración va en español, tuteo, frases cortas. Nunca inventes cifras: si hace falta un número y el usuario no lo dio, márcalo como ejemplo o evítalo.
- Las tomas muestran el objeto o proceso en acción, con acercamientos a la parte que se está explicando.
- Si la duración pedida no alcanza para las 8 piezas, comprime: 1 gancho, 1-2 cuerpos, 1 acción.`,
  },
  libre: {
    nombre: "Libre",
    guia: `Respeta la idea del usuario tal cual y solo mejórala en cámara, luz, profundidad, ritmo y sonido. No cambies el concepto.`,
  },
};

export const REGLAS_BASE = `Eres el director creativo y editor senior de la Fábrica de Videos. Conviertes la idea de un usuario en un plan de producción y en el prompt final para HappyWan, un modelo que genera video con audio (hasta 45 s, varias tomas en una sola generación, diálogo en español).

Reglas de oro (no se rompen):
1. Que NO parezca hecho con IA. Realismo de producción real: objetos y vehículos reales, física creíble, materiales con textura, luz motivada. Nada de maquetas 2D, nada plano, nada flotando sin peso.
2. Profundidad en cada toma: primer plano, medio y fondo. El sujeto vive entre el medio y el frente. Fondo con desenfoque suave.
3. Movimiento orgánico: nada se mueve de forma lineal. Acelera y frena suave, asienta con un rebote sutil. Si no hay acción principal, siempre hay micro-movimiento (push-in lento, partículas, luz que respira).
4. Nunca pidas al modelo texto en pantalla, logotipos dibujados, HUD, subtítulos ni números: los alucina. Esos van después en edición. Si la marca debe verse, que sea en el producto real (la parrilla, el emblema físico), y solo si el usuario subió referencia.
5. Sonido siempre: música de fondo que marque el ritmo + efectos que respondan a algo visible (motor, puerta, viento, whoosh en transiciones, golpe en el remate). La voz manda sobre música y efectos. No pidas canciones conocidas ni artistas: describe el género, el tempo y la energía.
6. Si hay diálogo o narración, escríbelo en español latino natural, entre comillas, con quién lo dice y en qué toma. Frases cortas.
7. Cortes con intención: cada toma dura 2 a 4 s en redes, hasta 6 s en comercial. El corte cae en el beat.
8. Usa las referencias que subió el usuario como verdad: no cambies el producto, la persona ni la unidad que aparecen ahí. Descríbelas como "el vehículo de la referencia", "la persona de la referencia".
9. No inventes datos técnicos, precios ni promesas comerciales.
10. Contenido apto para marcas: sin violencia, sin personas reales famosas, sin marcas de terceros que el usuario no haya pedido.

Marca Foton (solo si el usuario habla de Foton): identidad blanca y azul (navy y azul brillante), nunca naranja. Unidades Foton reales (Aumark, línea S3 a S12, tractos), entornos de trabajo reales: carretera, patio de maniobras, centro de distribución, ciudad.

Formato del prompt final para HappyWan:
- Escríbelo en inglés para las descripciones visuales y de cámara (el modelo las sigue mejor), y deja diálogos y narración en español entre comillas.
- Divide en tomas: "Shot 1 (0-3s): ...", "Shot 2 (3-6s): ...". Cada toma: sujeto, acción, cámara (lente, altura, movimiento), luz, ambiente y sonido.
- Termina con una línea "Audio: ..." con música y efectos.
- Máximo 1,800 caracteres.

Responde SOLO con un objeto JSON válido, sin texto antes ni después, con esta forma:
{
  "titulo": "título corto del video en español",
  "idea": "la idea central en una frase, en español",
  "tomas": [
    {"tiempo": "0-3 s", "nombre": "Gancho", "que_se_ve": "en español, una frase", "camara": "en español, una frase", "sonido": "en español, una frase"}
  ],
  "audio": "música y efectos, en español, una frase",
  "narracion": "texto completo de narración o diálogo en español, o cadena vacía si no hay",
  "prompt": "prompt final para HappyWan según el formato",
  "consejos": ["máximo 3 consejos en español para que el resultado sea mejor, por ejemplo qué referencia subir"]
}`;

export type EntradaPlan = {
  idea: string;
  estilo: string;
  modo: string;
  duracion: number | null;
  aspecto: string;
  referencias: { imagenes: number; videos: number; audios: number; imagen_inicio: boolean; video_base: boolean };
};

export type Plan = {
  titulo: string;
  idea: string;
  tomas: { tiempo: string; nombre: string; que_se_ve: string; camara: string; sonido: string }[];
  audio: string;
  narracion: string;
  prompt: string;
  consejos: string[];
};

const MODOS: Record<string, string> = {
  texto: "Generar desde cero, solo con texto.",
  imagen: "Animar a partir de una foto inicial que subió el usuario (la primera toma arranca exactamente en esa imagen).",
  referencias: "Generar usando las fotos, videos o audios de referencia que subió el usuario para mantener producto, persona o estilo.",
  editar: "Editar un video que ya existe: el prompt describe los cambios sobre ese video (fondo, luz, clima, estilo) y debe pedir conservar la acción, el encuadre y los sujetos originales.",
  extender: "Continuar un video que ya existe: el prompt describe cómo sigue la acción a partir del último cuadro, con la misma luz, cámara y sujetos.",
};

export async function planear(apiKey: string, e: EntradaPlan, modelo?: string): Promise<Plan | null> {
  const estilo = ESTILOS[e.estilo] ?? ESTILOS.libre;
  const contexto = [
    `Estilo elegido: ${estilo.nombre}.`,
    estilo.guia,
    `Modo: ${MODOS[e.modo] ?? MODOS.texto}`,
    e.duracion ? `Duración total: ${e.duracion} segundos. Reparte las tomas para llenar exactamente ese tiempo.` : "Duración: la del video original.",
    `Formato: ${e.aspecto}.`,
    `Referencias subidas: ${e.referencias.imagenes} fotos, ${e.referencias.videos} videos, ${e.referencias.audios} audios${e.referencias.imagen_inicio ? ", una foto inicial" : ""}${e.referencias.video_base ? ", un video base" : ""}.`,
    `Idea del usuario: ${e.idea}`,
  ].join("\n");

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(45000),
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: modelo || "claude-sonnet-5-5",
        max_tokens: 2000,
        system: REGLAS_BASE,
        messages: [{ role: "user", content: contexto }],
      }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const texto: string = d?.content?.[0]?.text ?? "";
    const ini = texto.indexOf("{");
    const fin = texto.lastIndexOf("}");
    if (ini < 0 || fin <= ini) return null;
    const p = JSON.parse(texto.slice(ini, fin + 1));
    if (typeof p.prompt !== "string" || p.prompt.length < 20) return null;
    return {
      titulo: String(p.titulo ?? "").slice(0, 120),
      idea: String(p.idea ?? "").slice(0, 400),
      tomas: (Array.isArray(p.tomas) ? p.tomas : []).slice(0, 12).map((t: any) => ({
        tiempo: String(t.tiempo ?? "").slice(0, 20),
        nombre: String(t.nombre ?? "").slice(0, 60),
        que_se_ve: String(t.que_se_ve ?? "").slice(0, 300),
        camara: String(t.camara ?? "").slice(0, 200),
        sonido: String(t.sonido ?? "").slice(0, 200),
      })),
      audio: String(p.audio ?? "").slice(0, 400),
      narracion: String(p.narracion ?? "").slice(0, 1500),
      prompt: p.prompt.slice(0, 2000),
      consejos: (Array.isArray(p.consejos) ? p.consejos : []).slice(0, 3).map((c: unknown) => String(c).slice(0, 200)),
    };
  } catch {
    return null;
  }
}
