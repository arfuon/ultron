import { NextRequest, NextResponse } from "next/server";
import {
  createInteractionWithFallback,
  safeParseJsonFromText,
} from "@/lib/gemini";
import type { MeetingActionItem, MemoryItem } from "@/lib/types";

interface StructuredMeetingSummary {
  title: string;
  summary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItem[];
}

const MEETING_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    keyDecisions: {
      type: "array",
      items: { type: "string" },
    },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          owner: { type: "string" },
          due: { type: "string" },
        },
        required: ["task"],
      },
    },
  },
  required: ["title", "summary", "keyDecisions", "actionItems"],
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      transcript?: string;
      titleHint?: string;
      memories?: MemoryItem[];
    };

    const transcript = body.transcript?.trim();
    if (!transcript) {
      return NextResponse.json(
        { error: "Meeting transcript is empty" },
        { status: 400 }
      );
    }

    const memories = Array.isArray(body.memories) ? body.memories : [];
    const memoryContext = memories
      .slice(0, 12)
      .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
      .join("\n");

    const interaction = await createInteractionWithFallback({
      input: `Title hint: ${body.titleHint || "None"}\n\nKnown Boss context:\n${
        memoryContext || "None"
      }\n\nMeeting Transcript:\n${transcript}`,
      system_instruction:
        "You are ULTRON summarizing a live meeting/call transcript for Boss. Produce a sharp executive summary, clear key decisions, and concrete action items (with owner and due date if mentioned). Handle English and Hinglish seamlessly.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: MEETING_SCHEMA,
      },
    });

    const parsed = safeParseJsonFromText<StructuredMeetingSummary>(
      interaction.output_text
    );

    if (!parsed) {
      return NextResponse.json({
        title: body.titleHint || "Meeting Briefing",
        summary: interaction.output_text || "Summary generated.",
        keyDecisions: [],
        actionItems: [],
      });
    }

    return NextResponse.json(parsed);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to summarize meeting";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
