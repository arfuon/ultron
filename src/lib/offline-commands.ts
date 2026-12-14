import type { DeviceActionSpec } from "./types";

export interface NetworkQualityStatus {
  offline: boolean;
  weak: boolean;
  effectiveType?: string;
}

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

export function getNetworkQuality(): NetworkQualityStatus {
  if (typeof navigator === "undefined") {
    return { offline: false, weak: false };
  }
  if (navigator.onLine === false) {
    return { offline: true, weak: true };
  }
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (!conn) {
    return { offline: false, weak: false };
  }
  const eff = (conn.effectiveType || "").toLowerCase();
  const isSlowType = eff === "slow-2g" || eff === "2g";
  const highRtt = typeof conn.rtt === "number" && conn.rtt >= 900;
  const lowDownlink =
    typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink <= 0.35;
  return {
    offline: false,
    weak: isSlowType || highRtt || lowDownlink,
    ...(eff ? { effectiveType: eff } : {}),
  };
}

function extractSimHint(text: string): string {
  const lower = text.toLowerCase();
  if (
    /\b(sim\s*1|sim1|sim\s*one|first\s*sim|1st\s*sim|pehla\s*sim|pehli\s*sim|sim\s*pehla|sim\s*pehli)\b/i.test(
      lower
    )
  ) {
    return "sim 1";
  }
  if (
    /\b(sim\s*2|sim2|sim\s*two|second\s*sim|2nd\s*sim|dusra\s*sim|dusri\s*sim|doosra\s*sim|doosri\s*sim|sim\s*dusra|sim\s*dusri)\b/i.test(
      lower
    )
  ) {
    return "sim 2";
  }
  const carrierMatch = lower.match(/\b(jio|airtel|vodafone|bsnl|mtnl|idea)\b/i);
  if (carrierMatch) return carrierMatch[1].toLowerCase();
  return "";
}

/**
 * Local offline command fallback for essential phone actions when network is offline
 * or times out on weak mobile signal. Only invoked on offline/failed network paths.
 */
export function tryBuildOfflineDeviceCommand(
  rawText: string
): { action: DeviceActionSpec; reply: string } | null {
  const text = rawText.trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // 1. Riding mode toggle (including common STT mishearings like writing/reading mode)
  if (
    /\b(riding\s*mode|ride\s*mode|bike\s*mode|writing\s*mode|reading\s*mode|ryding\s*mode|riding\s*mod|riding\s*more|turn\s+(?:on|off)\s+riding|riding\s+(?:on|off|band|deactivate|activate|start|stop|chalu|khatam|hata|hatao))\b/i.test(
      lower
    )
  ) {
    const deactivate = /\b(off|stop|band|deactivate|disable|khatam|hata|hatao|exit|close|rok|roko)\b/i.test(
      lower
    );
    return {
      action: {
        actionType: "riding_mode",
        targetName: deactivate ? "Riding Mode OFF" : "Riding Mode ON",
        ridingModeAction: deactivate ? "deactivate" : "activate",
      },
      reply: deactivate
        ? "Offline fallback: Riding Mode band kar diya, Boss."
        : "Offline fallback: Riding Mode ON kar diya, Boss.",
    };
  }

  // 2. Media transport control
  let mediaCmd: "next" | "previous" | "pause" | "play" | null = null;
  if (
    /\b(next\s*(?:song|track|gaana|mix)?|agla\s*(?:song|gaana|track|mix)?|skip\s*(?:song|track|this)?|dusra\s*(?:song|gaana))\b/i.test(
      lower
    )
  ) {
    mediaCmd = "next";
  } else if (/\b(previous\s*(?:song|track|gaana)?|pichla\s*(?:song|gaana))\b/i.test(lower)) {
    mediaCmd = "previous";
  } else if (/\b(pause|stop)\s*(?:music|song|gaana|video)?\b/i.test(lower)) {
    mediaCmd = "pause";
  } else if (/\b(resume|unpause)\s*(?:music|song|gaana|video)?\b/i.test(lower)) {
    mediaCmd = "play";
  }
  if (mediaCmd) {
    return {
      action: {
        actionType: "media_control",
        targetName: `Media ${mediaCmd}`,
        mediaCommand: mediaCmd,
        query: mediaCmd,
      },
      reply: `Offline fallback: playback ${mediaCmd} kar diya, Boss!`,
    };
  }

  // 3. Phone call (supports recent call log + rejects non-name fillers)
  if (
    !/\b(alarm|reminder|meeting|calendar|utha|wake|cancel|rehne)\b/i.test(lower) &&
    /\b(call|dial|phone\s*lagao|phone\s*karo|redial|callback)\b/i.test(lower)
  ) {
    const simHint = extractSimHint(text);
    const wantsRecent =
      /\b(recent|last\s*(?:call|number|person|dialed|missed|received)|pichl[aei]\s*(?:call|number)?|dubara\s*(?:call)?|doobara\s*(?:call)?|wapas\s*(?:call)?|call\s*back|callback|redial|missed\s*call)\b/i.test(
        lower
      );
    if (wantsRecent) {
      return {
        action: {
          actionType: "call_contact",
          targetName: "Recent Call",
          contactQuery: "__RECENT_CALL__",
          query: lower,
          ...(simHint ? { simHint } : {}),
        },
        reply: "Recent call history check karke call laga rahi hoon, Boss!",
      };
    }
    const cleaned = text
      .replace(
        /\b(?:from|via|using|through|se)?\s*(?:sim\s*[12one two]+|(?:first|1st|second|2nd|pehla|pehli|dusra|dusri|doosra|doosri)\s*sim)\s*(?:se|from|via)?\b/gi,
        " "
      )
      .replace(
        /\b(?:jio|airtel|vodafone|bsnl|mtnl|idea|vi)\s*(?:sim)?\s*(?:se|from|via)\b/gi,
        " "
      )
      .replace(
        /\b(ultron|hey|boss|please|pls|plz|bhai|yaar|call|another|person|second|dusre|dusri|ko|se|mein|mai|me|pe|par|kisi|koi|somebody|someone|dial|phone|lagao|laga|karo|kro|kardo|krdo|kar|do|de|and|then|aur|phir|merge|the|conference|on|sim\s*1|sim\s*2|sim1|sim2)\b/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length >= 2) {
      return {
        action: {
          actionType: "call_contact",
          targetName: cleaned,
          contactQuery: cleaned,
          query: cleaned,
          ...(simHint ? { simHint } : {}),
        },
        reply: `${cleaned} ko call laga rahi hoon, Boss!`,
      };
    }
  }

  // 4. Open installed app (only when there isn't a URL / web search request)
  if (
    /\b(open|khol|kholo|kholke|launch|start)\b/i.test(lower) &&
    !/\b(play|song|music|gaana|search|website|playlist|feed|history)\b/i.test(lower) &&
    !lower.includes(".")
  ) {
    let appQuery = lower
      .replace(
        /\b(open|the|app|please|pls|plz|hey|ok|okay|haan|ha|ji|zara|ek|baar|karo|kro|kardo|krdo|kar|do|kholo|khol|kholke|launch|start|bhai|yaar|boss|ultron)\b/g,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
    if (appQuery === "what's app" || appQuery === "whats app" || appQuery === "what app") {
      appQuery = "whatsapp";
    }
    if (appQuery.length >= 2) {
      return {
        action: {
          actionType: "open_app",
          targetName: appQuery,
          appHint: appQuery,
        },
        reply: `${appQuery} open kar rahi hoon, Boss!`,
      };
    }
  }

  return null;
}
