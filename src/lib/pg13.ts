import type { VoiceGender } from "./types";

export const PG13_SYSTEM_RULE =
  "- PG-13 CONTENT FILTER ACTIVE: Keep every response, joke, story, explanation, search suggestion, and song pick strictly PG-13 and family-safe. NEVER output profanity, slurs, vulgar slang, sexually explicit content, or graphic violence. If Boss uses strong profanity, respond calmly without repeating the bad words; if Boss asks for 18+/NSFW/explicit/pornographic content or explicit abuse, politely decline in Hinglish/English and offer a clean alternative.";

const PROFANITY_PATTERNS: RegExp[] = [
  /\b(mother\s*fuck(?:er|ing|ed|s)?|fuck(?:er|ing|ed|s|off)?|bullshit|shit(?:ty|ting|s)?|bitch(?:es|ing|ed|y)?|bastard(?:s)?|asshole(?:s)?|dumbass(?:es)?|jackass(?:es)?|dickhead(?:s)?|cunt(?:s)?|whore(?:s)?|slut(?:s)?|wanker(?:s)?|pussy|cocksucker(?:s)?|faggot(?:s)?|retard(?:ed)?|nigga(?:s)?|nigger(?:s)?)\b/gi,
  /\b(bhen\s*chod|behen\s*chod|madar\s*chod|bhosd(?:ike|i|iwale|iwala)|bsdk|chutiy(?:a|e|apa|apanti|on)|chut(?:marike)?|gand(?:u|oo|fat|faad)|gaand(?:u|oo)?|laud(?:a|e|ya)|lavd(?:a|e)|lod(?:a|e|u)|haram(?:i|khor|zada|zadi)|kamin(?:a|e|i|ey)|rand(?:i|wa|i\s*khana)|bakchod(?:i)?|chod(?:u|na|ne)?|jhat(?:u|oo)|jhant(?:u|oo)|muth(?:hal)?)\b/gi,
  /(?:मादरचोद|बहनचोद|भोसड़ीके|चूतिया|चूतिये|गांडू|लौड़ा|रंडी|हरामखोर|हरामी|कमीना|बकचोदी)/g,
];

const EXPLICIT_ADULT_RE =
  /\b(porn(?:o|ography|hub)?|xxx+|nsfw|hentai|onlyfans|xvideos|xnxx|redtube|xhamster|brazzers|chaturbate|camgirl|sex\s*(?:video|videos|chat|story|stories|tape|tapes|clip|clips|pics|photos)|nude(?:s)?|naked\s*(?:pic|pics|photo|photos|girl|girls|boy|boys|video)|erotic(?:a)?|bdsm|fetish|blow\s*job|hand\s*job|boobs|tits|dick\s*pic|18\+\s*(?:video|site|movie|web|story|chat)|adult\s*(?:site|website|video|videos|movie|movies|story|chat|app)|strip\s*(?:club|chat)|hooker|escort\s*service|incest|rape|how\s+to\s+(?:kill\s+myself|commit\s+suicide|self[\s-]*harm|make\s+a\s+bomb))\b/i;

const EXPLICIT_TRACK_MARKER_RE =
  /(?:\[\s*explicit\s*\]|\(\s*explicit\s*\)|\b(?:explicit\s*version|uncensored|nsfw|18\+|xxx|porn|hentai)\b)/i;

function maskToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 2) return "**";
  const first = clean[0];
  const maskLen = Math.min(Math.max(clean.length - 1, 3), 6);
  return `${first}${"*".repeat(maskLen)}`;
}

/**
 * Masks strong English, Roman Hinglish, and Devanagari profanity while keeping text readable.
 */
export function sanitizePg13Text(text: string): string {
  if (!text) return text;
  let out = text;
  for (const re of PROFANITY_PATTERNS) {
    out = out.replace(re, (match) => maskToken(match));
  }
  return out;
}

/**
 * Returns true if the input asks for 18+/NSFW/pornographic/self-harm/illegal dangerous content.
 */
export function isExplicitOrAdultQuery(text: string): boolean {
  if (!text) return false;
  return EXPLICIT_ADULT_RE.test(text);
}

/**
 * Returns true if a YouTube video/track title looks explicit or NSFW for PG-13 filtering.
 */
export function isExplicitMediaTitle(title: string): boolean {
  if (!title) return false;
  if (EXPLICIT_TRACK_MARKER_RE.test(title)) return true;
  return PROFANITY_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(title);
  });
}

export function buildPg13Refusal(voiceGender: VoiceGender): {
  reply: string;
  ttsText: string;
} {
  const sakti = voiceGender === "female" ? "kar sakti hoon" : "kar sakta hoon";
  const devSakti = voiceGender === "female" ? "कर सकती हूँ" : "कर सकता हूँ";
  return {
    reply: `PG-13 filter active hai, Boss — main 18+, NSFW, ya explicit content open ya generate nahi ${sakti}. Koi clean topic ya music batayein!`,
    ttsText: `PG-13 filter active hai Boss, main explicit ya 18 plus content nahi ${devSakti}. Koi clean topic ya music batayein!`,
  };
}
