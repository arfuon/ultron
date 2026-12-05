import { NextRequest, NextResponse } from "next/server";
import { createInteractionWithFallback } from "@/lib/gemini";
import { buildTwoWayCallTwiml, getPublicOrigin } from "@/lib/twiml";
import type { VoiceGender } from "@/lib/types";

const HANGUP_RE =
  /^(?:ok\s+)?(?:bye|goodbye|end call|hang up|rakho|rakh do|band karo|bas|that's all|nothing else|thank you|thanks)\b/i;

function twimlResponse(xml: string, status = 200): NextResponse {
  return new NextResponse(xml, {
    status,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest) {
  const gender: VoiceGender =
    req.nextUrl.searchParams.get("voiceGender") === "female"
      ? "female"
      : "male";
  const title = req.nextUrl.searchParams.get("title") || "Reminder Call";

  try {
    const formData = await req.formData();
    const expectedSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const incomingSid = String(formData.get("AccountSid") || "").trim();

    if (expectedSid && incomingSid && incomingSid !== expectedSid) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const speech = String(formData.get("SpeechResult") || "").trim();
    const publicOrigin = getPublicOrigin(req);
    const nextActionUrl = publicOrigin
      ? `${publicOrigin}/api/reminders/call/reply?voiceGender=${gender}&title=${encodeURIComponent(
          title
        )}`
      : null;

    if (!speech) {
      const retryXml = buildTwoWayCallTwiml({
        spokenText:
          gender === "female"
            ? "Boss, aapki awaaz clear nahi aayi."
            : "Boss, aapki awaaz clear nahi aayi.",
        followUpPrompt: "Dubara boliye Boss.",
        gender,
        gatherActionUrl: nextActionUrl,
      });
      return twimlResponse(retryXml);
    }

    if (HANGUP_RE.test(speech)) {
      const byeXml = buildTwoWayCallTwiml({
        spokenText:
          gender === "female"
            ? "Theek hai Boss, main call disconnect kar rahi hoon. Standing by."
            : "Theek hai Boss, main call disconnect kar raha hoon. Standing by.",
        gender,
        hangup: true,
      });
      return twimlResponse(byeXml);
    }

    const genderInstruction =
      gender === "female"
        ? "Speak as a female AI persona using feminine Hindi/Hinglish verbs (kar dungi, bata rahi hoon, note kar liya hai)."
        : "Speak as a male AI persona using masculine Hindi/Hinglish verbs (kar dunga, bata raha hoon, note kar liya hai).";

    const interaction = await createInteractionWithFallback({
      input: `Active reminder phone call topic: "${title}".\nBoss said on phone: "${speech}"`,
      system_instruction: `You are ULTRON speaking on a live 2-way phone call with Boss. Reply concisely in 1 to 2 crisp spoken Hinglish/English sentences (plain text only, no markdown). ${genderInstruction}`,
      fastMode: true,
    });

    const aiReply =
      interaction.output_text?.trim() ||
      (gender === "female"
        ? "Samajh gayi Boss, maine note kar liya hai."
        : "Samajh gaya Boss, maine note kar liya hai.");

    const xml = buildTwoWayCallTwiml({
      spokenText: aiReply,
      followUpPrompt: "Aur kuch batana hai Boss?",
      gender,
      gatherActionUrl: nextActionUrl,
    });

    return twimlResponse(xml);
  } catch {
    const fallbackXml = buildTwoWayCallTwiml({
      spokenText: "Boss, abhi neural link busy hai. Baad me try karein.",
      gender,
      hangup: true,
    });
    return twimlResponse(fallbackXml);
  }
}
