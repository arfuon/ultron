import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { prepareSpeechTarget } from "@/lib/hinglish-tts";
import { sanitizePg13Text } from "@/lib/pg13";
import type { VoiceGender } from "@/lib/types";

const VOICE_PRESETS: Record<
  VoiceGender,
  {
    edgeHinglish: string[];
    edgeEnglish: string[];
    geminiVoice: string;
    geminiStyle: string;
    elevenLabs: string[];
  }
> = {
  male: {
    edgeHinglish: ["hi-IN-MadhurNeural", "en-IN-PrabhatNeural"],
    edgeEnglish: ["en-US-ChristopherNeural", "en-US-AndrewNeural"],
    geminiVoice: "Orus",
    geminiStyle:
      "Deep, confident, authoritative male AI assistant speaking natural English and Hinglish.",
    elevenLabs: ["JBFqnCBsd6RMkjVDRZzb", "onwK4e9ZLuTAKqWW03F9"],
  },
  female: {
    edgeHinglish: ["hi-IN-SwaraNeural", "en-IN-NeerjaNeural"],
    edgeEnglish: ["en-US-EmmaMultilingualNeural", "en-US-AriaNeural"],
    geminiVoice: "en-in-concierge-3",
    geminiStyle:
      "Confident, warm executive female AI assistant speaking natural English and Hinglish.",
    elevenLabs: ["EXAVITQu4vr4xnSDxMaL", "cgSgspJ2msm6clMCkdW9"],
  },
};

function escapeXmlForSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Streams 100% lifetime-free, non-robotic Microsoft Neural MP3 audio
 * in either strong Male or natural Female voice for Hinglish & English.
 */
async function streamEdgeMultilingualTts(
  speechText: string,
  mode: "hinglish" | "english",
  voiceGender: VoiceGender
): Promise<Response | null> {
  const configured = process.env.EDGE_TTS_VOICE?.trim();
  const preset = VOICE_PRESETS[voiceGender];
  const presetVoices =
    mode === "hinglish" ? preset.edgeHinglish : preset.edgeEnglish;
  const edgeVoices = configured
    ? Array.from(new Set([...presetVoices, configured]))
    : presetVoices;

  for (const voice of edgeVoices) {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: 4500,
      synthesisTimeoutMs: 12000,
    });

    try {
      await tts.setMetadata(
        voice,
        OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3
      );
      const { audioStream } = tts.toStream(escapeXmlForSsml(speechText));
      const iterator = audioStream[Symbol.asyncIterator]();

      let firstChunk: Uint8Array | null = null;
      while (!firstChunk) {
        const next = await iterator.next();
        if (next.done) break;
        if (next.value && (next.value as Buffer).length > 0) {
          firstChunk = new Uint8Array(next.value as Buffer);
        }
      }

      if (!firstChunk) {
        tts.close();
        continue;
      }

      const bodyStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(firstChunk!);
        },
        async pull(controller) {
          try {
            const next = await iterator.next();
            if (next.done) {
              tts.close();
              controller.close();
              return;
            }
            if (next.value && (next.value as Buffer).length > 0) {
              controller.enqueue(new Uint8Array(next.value as Buffer));
            }
          } catch (err) {
            tts.close();
            controller.error(err);
          }
        },
        async cancel() {
          tts.close();
          if (typeof iterator.return === "function") {
            await iterator.return().catch(() => {});
          }
        },
      });

      return new Response(bodyStream, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
          "X-Ultron-Tts-Provider": `edge:${voice}`,
        },
      });
    } catch {
      tts.close();
    }
  }

  return null;
}

interface AudioStreamDeltaEvent {
  event_type?: string;
  delta?: {
    type?: string;
    data?: string;
    mime_type?: string;
  };
}

async function streamGeminiTtsPcm(
  text: string,
  voiceGender: VoiceGender
): Promise<Response | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    return null;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: "v1beta" },
  });
  const preset = VOICE_PRESETS[voiceGender];
  const voice = preset.geminiVoice;

  for (const model of ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]) {
    try {
      const eventStream = (await ai.interactions.create(
        {
          model,
          input: [
            {
              type: "user_input",
              content: [
                {
                  type: "text",
                  text,
                  annotations: [
                    {
                      type: "speech_metadata",
                      style: preset.geminiStyle,
                    },
                  ],
                },
              ],
            },
          ],
          response_format: {
            type: "audio",
            mime_type: "audio/l16",
            sample_rate: 24000,
          },
          generation_config: {
            speech_config: [{ voice }],
          },
          stream: true,
        },
        { retries: { strategy: "none" } }
      )) as AsyncIterable<AudioStreamDeltaEvent>;

      const iterator = eventStream[Symbol.asyncIterator]();

      let firstChunk: Uint8Array | null = null;
      while (!firstChunk) {
        const next = await iterator.next();
        if (next.done) break;
        const ev = next.value;
        if (
          ev.event_type === "step.delta" &&
          ev.delta?.type === "audio" &&
          ev.delta.data
        ) {
          firstChunk = new Uint8Array(Buffer.from(ev.delta.data, "base64"));
        }
      }

      if (!firstChunk) continue;

      const bodyStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(firstChunk!);
        },
        async pull(controller) {
          try {
            while (true) {
              const next = await iterator.next();
              if (next.done) {
                controller.close();
                return;
              }
              const ev = next.value;
              if (
                ev.event_type === "step.delta" &&
                ev.delta?.type === "audio" &&
                ev.delta.data
              ) {
                controller.enqueue(
                  new Uint8Array(Buffer.from(ev.delta.data, "base64"))
                );
                return;
              }
            }
          } catch (err) {
            controller.error(err);
          }
        },
        async cancel() {
          if (typeof iterator.return === "function") {
            await iterator.return().catch(() => {});
          }
        },
      });

      return new Response(bodyStream, {
        status: 200,
        headers: {
          "Content-Type": "audio/l16; rate=24000",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
          "X-Ultron-Tts-Provider": `gemini:${voice}`,
        },
      });
    } catch {
      // Try next Gemini TTS model
    }
  }

  return null;
}

async function requestElevenLabsStream(
  apiKey: string,
  voiceId: string,
  text: string
): Promise<Response> {
  const modelId =
    process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5";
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

async function tryElevenLabs(
  text: string,
  voiceGender: VoiceGender
): Promise<Response | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const configuredVoiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (
    !apiKey ||
    apiKey === "your_elevenlabs_api_key_here"
  ) {
    return null;
  }

  const validConfigured =
    configuredVoiceId &&
    configuredVoiceId !== "your_elevenlabs_voice_id_here"
      ? [configuredVoiceId]
      : [];

  const candidates = Array.from(
    new Set([...VOICE_PRESETS[voiceGender].elevenLabs, ...validConfigured])
  );

  for (let i = 0; i < candidates.length; i++) {
    const upstream = await requestElevenLabsStream(apiKey, candidates[i], text);
    if (upstream.ok && upstream.body) {
      return new Response(upstream.body, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
          "X-Ultron-Tts-Provider": "elevenlabs",
        },
      });
    }
    if (upstream.status !== 402) break;
  }

  return null;
}

export async function POST(req: NextRequest) {
  try {
    const { text, ttsText, voiceGender: rawGender, pg13Mode } = (await req.json()) as {
      text?: string;
      ttsText?: string;
      voiceGender?: VoiceGender;
      pg13Mode?: boolean;
    };
    const rawCleanText = text?.trim();
    if (!rawCleanText) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    const pg13 = pg13Mode !== false;
    const cleanText = pg13 ? sanitizePg13Text(rawCleanText) : rawCleanText;
    const safeTtsText =
      pg13 && ttsText ? sanitizePg13Text(ttsText) : ttsText;
    const voiceGender: VoiceGender = rawGender === "female" ? "female" : "male";
    const { mode, speechText } = prepareSpeechTarget(cleanText, safeTtsText);
    const provider = (process.env.TTS_PROVIDER?.trim() || "edge").toLowerCase();

    if (provider === "elevenlabs") {
      const elResp = await tryElevenLabs(cleanText, voiceGender);
      if (elResp) return elResp;
    }

    if (provider === "gemini") {
      const geminiResp = await streamGeminiTtsPcm(speechText, voiceGender);
      if (geminiResp) return geminiResp;
    }

    const edgeResp = await streamEdgeMultilingualTts(
      speechText,
      mode,
      voiceGender
    );
    if (edgeResp) return edgeResp;

    if (provider !== "gemini") {
      const geminiResp = await streamGeminiTtsPcm(speechText, voiceGender);
      if (geminiResp) return geminiResp;
    }

    if (provider !== "elevenlabs") {
      const elResp = await tryElevenLabs(cleanText, voiceGender);
      if (elResp) return elResp;
    }

    return NextResponse.json(
      { error: "No TTS provider succeeded right now." },
      { status: 503 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "TTS synthesis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
