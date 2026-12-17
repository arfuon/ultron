import { NextRequest, NextResponse } from "next/server";
import {
  executePcControl,
  getPcHostAvailability,
} from "@/lib/pc-control-core.mjs";
import type { PcControlSpec } from "@/lib/types";

function isLocalOrLanHost(req: NextRequest): boolean {
  const host = (req.headers.get("host") || "").split(":")[0].toLowerCase().trim();
  if (!host) return false;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  ) {
    return true;
  }
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}

export async function GET(req: NextRequest) {
  const hostStatus = getPcHostAvailability();
  const isLocal = isLocalOrLanHost(req);
  return NextResponse.json({
    available: hostStatus.available && isLocal,
    mode: hostStatus.available && isLocal ? "local_server" : "cloud",
    platform: hostStatus.platform,
    hostname: hostStatus.hostname,
  });
}

export async function POST(req: NextRequest) {
  const hostStatus = getPcHostAvailability();
  if (!hostStatus.available || !isLocalOrLanHost(req)) {
    return NextResponse.json(
      {
        ok: false,
        needsLocalAgent: true,
        message:
          "PC Desktop Control requires running ULTRON locally (`npm run dev`) or starting `npm run pc-agent` on your Windows PC.",
      },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as Partial<PcControlSpec>;
    if (!body?.kind) {
      return NextResponse.json(
        { ok: false, message: "Missing pcControl kind." },
        { status: 400 }
      );
    }
    const result = await executePcControl({
      kind: body.kind,
      target: body.target,
      value: body.value,
      numericValue: body.numericValue,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "PC desktop execution failed";
    return NextResponse.json({ ok: false, message }, { status: 500 });
  }
}
