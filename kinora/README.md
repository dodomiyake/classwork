# 🎬 Kinora — turn images & ideas into video

Kinora is a small web studio for making short videos:

- **Image → Video:** drop in a photo and it becomes the first frame of an animated clip.
- **Idea → Video:** type an idea. Click **✨ Enhance** and an LLM rewrites it as a detailed cinematic shot description.
- **Camera-motion presets:** Dolly In/Out, Crash Zoom, Pan, Crane Up, Orbit, Handheld and Dramatic Push. Each preset adds motion directions to the prompt for AI models, and drives real camera moves in the local engine.
- **Style presets:** Cinematic, Anime, Commercial, Vintage, Noir and Dreamy.
- **Two engines:**
  - **AI models via [OpenRouter](https://openrouter.ai)**, such as Seedance, Wan, Veo 3.1, Hailuo, Grok Imagine and Runway Gen-4.5. The model list loads live, and the app shows the estimated cost before every paid generation.
  - **Kinora Motion (local):** free and offline. It uses ffmpeg to make camera moves on your image, or an animated title card when there is no image.
- A **gallery** of your generations with reuse, download and delete.

## Run it

Requirements: Node.js 20+ and [ffmpeg](https://ffmpeg.org/download.html) (ffmpeg is only needed for the local engine).

```bash
cd kinora
npm install
cp .env.example .env      # then put your OpenRouter key in .env
npm start                 # → http://localhost:3000
```

Without an `OPENROUTER_API_KEY`, the app still runs with only the free local engine.

> ⚠️ Never commit `.env`: it holds your API key. It is already listed in `.gitignore`.

## How it works

```
public/            Frontend (plain HTML/CSS/JS, no build step)
src/server.js      Express API + job store (data/jobs.json) + background polling
src/presets.js     Camera & style presets (prompt text + ffmpeg motion paths)
src/providers/
  openrouter.js    Video jobs (submit → poll → download) and prompt enhancement
  local.js         ffmpeg zoompan renderer
data/              Uploaded images and finished videos (gitignored)
```

AI video generation is asynchronous:

1. The server submits a job to `POST /api/v1/videos`.
2. It polls the job every 8 seconds.
3. When the job finishes, it downloads the MP4 into `data/outputs/`.
4. The browser polls `/api/jobs/:id` to show progress.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/config` | Which engines are on, plus presets and styles |
| `GET /api/models` | Local engine + live OpenRouter video models with capabilities and pricing |
| `POST /api/enhance` | `{ idea, image?, presetId, styleId }` → `{ prompt }` |
| `POST /api/generate` | `{ prompt, image?, presetId, styleId, model, duration, aspect, resolution?, audio? }` |
| `GET /api/jobs`, `GET/DELETE /api/jobs/:id` | Gallery |

## Troubleshooting

- **`402 … exceeds your available credits`:** your OpenRouter account needs credits; add them at https://openrouter.ai/settings/credits. A key's spending *limit* is separate from the account *balance*: a key can show a $100 limit while the account holds $0. Video models need prepaid credits, and OpenRouter holds each job's estimated maximum cost until the job finishes.
- **Model rejects a duration/aspect:** Kinora snaps to the nearest supported value, but providers change their rules. Try another model or setting.

## Ideas for next steps

- Last-frame support (morph between two images); many models accept `last_frame`.
- "Extend" a finished clip on models that support `task: "extend"`.
- User accounts and per-user galleries (e.g. Supabase).
- Stitch several shots into one story with ffmpeg concat.
