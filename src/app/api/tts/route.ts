import { NextRequest, NextResponse } from "next/server";

// Built-in ElevenLabs premade fallback voices that work on Free Tier keys
// if the configured ELEVENLABS_VOICE_ID is a paid-only Library voice (402).
const FREE_PREMADE_FALLBACK_VOICES = [
  "JBFqnCBsd6RMkjVDRZzb", // George (authoritative British)
  "pNInz6obpgDQGcFmaJgB", // Adam (deep narrator)
];

async function requestElevenLabsStream(
  apiKey: string,
  voiceId: string,
  text: string
): Promise<Response> {
  const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5";
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
    voiceId
  )}/stream?optimize_streaming_latency=4&output_format=mp3_44100_128`;

  return fetch(endpoint, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text,
      model_id: modelId,
      voice_settings: {
        stability: 0.46,
        similarity_boost: 0.78,
        style: 0.35,
        use_speaker_boost: true,
      },
    }),
  });
}

export async function POST(req: NextRequest) {
  try {
    const { text } = (await req.json()) as { text?: string };
    const cleanText = text?.trim();
    if (!cleanText) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    const configuredVoiceId = process.env.ELEVENLABS_VOICE_ID?.trim();

    if (
      !apiKey ||
      !configuredVoiceId ||
      apiKey === "your_elevenlabs_api_key_here" ||
      configuredVoiceId === "your_elevenlabs_voice_id_here"
    ) {
      return NextResponse.json(
        {
          error:
            "ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID is not configured on the server.",
        },
        { status: 503 }
      );
    }

    const candidates = Array.from(
      new Set([configuredVoiceId, ...FREE_PREMADE_FALLBACK_VOICES])
    );

    let lastStatus = 502;
    let lastDetail = "Unknown TTS error";

    for (let i = 0; i < candidates.length; i++) {
      const voiceId = candidates[i];
      const upstream = await requestElevenLabsStream(
        apiKey,
        voiceId,
        cleanText
      );

      if (upstream.ok && upstream.body) {
        return new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "X-Content-Type-Options": "nosniff",
            "X-Ultron-Voice-Fallback": i > 0 ? "true" : "false",
          },
        });
      }

      lastStatus = upstream.status;
      lastDetail = await upstream.text().catch(() => "Unknown TTS error");

      // Only fall back automatically if ElevenLabs rejects a Library voice on Free Tier (402)
      if (upstream.status !== 402) {
        break;
      }
    }

    return NextResponse.json(
      { error: `ElevenLabs error (${lastStatus}): ${lastDetail}` },
      { status: lastStatus >= 400 ? lastStatus : 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "TTS streaming failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
