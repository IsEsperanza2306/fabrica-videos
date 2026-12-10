# Fábrica de Videos

Portal propio para generar videos con IA: desde un prompt, desde una foto, con referencias, o mejorando un video existente (editar / alargar). Motor: HappyWan vía la API de fal.

- **Portal:** GitHub Pages (este repo, archivos estáticos).
- **Cerebro:** `supabase/functions/_shared/cerebro.ts` (copiado en cada función). Contiene las reglas de producción (motion orgánico, profundidad, sonido, estructura de 8 piezas, catálogo de estilos) que usa el director (Claude) para planear cada video antes de generarlo.
- **Backend:** Supabase (`hupwqokiuvehouljvppv`): usuarios, créditos, trabajos, almacenamiento privado y edge functions `fv-crear` y `fv-estado`.

## Seguridad: por qué nadie puede usar tu API de fal

1. **Ninguna llave privada está en este repo.** `config.js` solo tiene la URL de Supabase y la llave *publicable*, que está diseñada para ir en el navegador y no permite nada sin las reglas de RLS.
2. **La llave de fal vive solo como secreto de Supabase** (`FAL_KEY`) y solo la leen las edge functions. Además, solo se envía a `https://queue.fal.run/`.
3. **Sin sesión no se genera nada.** Las funciones exigen un usuario con sesión iniciada.
4. **Sin créditos no se genera nada.** Las cuentas nuevas empiezan en 0. Solo un administrador abona créditos, y el cobro se reserva en la base *antes* de llamar a fal (operación atómica).
5. **Topes:** máximo 2 videos en proceso por usuario y tope global de gasto diario (`FV_TOPE_DIARIO_USD`, 15 USD por defecto). `FV_PAUSA=1` apaga la generación al instante.
6. **El navegador no decide el precio.** Las tarifas están en la tabla `fv_tarifas` y las calcula el servidor.
7. **Archivos privados.** Entradas y videos terminados están en buckets privados; fal los lee con URLs firmadas de 2 horas.
8. **Solo tu dominio.** Las funciones rechazan peticiones de otros orígenes (`FV_ORIGENES`).

## Secretos (Supabase → Edge Functions → Secrets)

| Nombre | Obligatorio | Para qué |
|---|---|---|
| `FAL_KEY` | Sí | Generar video con HappyWan |
| `ANTHROPIC_API_KEY` | Sí, para el director | El cerebro que planea tomas, cámara, audio y prompt |
| `FV_MODELO_DIRECTOR` | No | Modelo de Claude del director (`claude-sonnet-5-5` por defecto) |
| `FV_PLANES_DIA` | No | Planes del director por usuario al día (30 por defecto) |
| `FV_TOPE_DIARIO_USD` | No | Tope de gasto diario (15 por defecto) |
| `FV_MAX_ACTIVOS` | No | Videos simultáneos por usuario (2 por defecto) |
| `FV_PAUSA` | No | `1` para pausar la generación |
| `FV_ORIGENES` | No | Dominios permitidos, separados por coma |

## Tarifas

Se editan en la tabla `fv_tarifas` (créditos por segundo y costo en USD por segundo). Por defecto: 480p = 4, 720p = 7, 1080p = 13 créditos por segundo.
