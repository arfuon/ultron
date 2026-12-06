import { fetchWebsiteSnippet } from "./live-web";
import type { GroundingSource } from "./types";

export const TECHNOWIZ_OFFICIAL_URL = "https://technowiz.dev/";
export const TECHNOWIZ_STORE_URL = "https://technowiz.pythonanywhere.com/";

interface CachedBusinessContext {
  fetchedAt: number;
  contextText: string;
  sources: GroundingSource[];
}

const CACHE_TTL_MS = 20 * 60 * 1000;
let cachedBusiness: CachedBusinessContext | null = null;

const TECHNOWIZ_INTENT_RE =
  /\b(technowiz|business|company|startup|agency|clients?|leads?|sales?|revenue|reach|growth|grow|brand|marketing|reel|reels|instagram|insta|youtube|yt|shorts|store|marketplace|template|templates|website|web ?app|app|portfolio|proposal|pitch|deck|client ui|ui\/ux|ux|ui|design|wireframe|prototype|landing page)\b/i;

export function needsTechnoWizContext(text: string): boolean {
  return TECHNOWIZ_INTENT_RE.test(text);
}

/**
 * Fetches live details from Boss's official company site (technowiz.dev)
 * and digital marketplace (technowiz.pythonanywhere.com), with a short TTL cache
 * so ULTRON stays grounded in real TechnoWiz services and store products.
 */
export async function fetchTechnoWizContext(): Promise<{
  contextText: string;
  sources: GroundingSource[];
}> {
  if (cachedBusiness && Date.now() - cachedBusiness.fetchedAt < CACHE_TTL_MS) {
    return {
      contextText: cachedBusiness.contextText,
      sources: cachedBusiness.sources,
    };
  }

  const [officialSite, storeSite] = await Promise.all([
    fetchWebsiteSnippet(TECHNOWIZ_OFFICIAL_URL).catch(() => null),
    fetchWebsiteSnippet(TECHNOWIZ_STORE_URL).catch(() => null),
  ]);

  const sources: GroundingSource[] = [];
  const blocks: string[] = [
    "BOSS'S BUSINESS IDENTITY (TechnoWiz - Aryan Srivastava, Lucknow UP):",
    `- Official Agency Website: ${TECHNOWIZ_OFFICIAL_URL} (Custom Software, Business Websites, Web Apps, Mobile Apps, UI/UX Design for startups, SMBs & creators).`,
    `- Digital Marketplace (TechnoWiz Store): ${TECHNOWIZ_STORE_URL} (Ready-to-deploy website templates/themes, mobile app solutions, practical business software tools for quick & affordable digital launch).`,
  ];

  if (officialSite) {
    blocks.push(
      `LIVE SNAPSHOT FROM ${officialSite.url} (${officialSite.title}):\n${officialSite.excerpt.slice(0, 1500)}`
    );
    sources.push({
      title: `TechnoWiz Official: ${officialSite.title}`,
      url: officialSite.url,
    });
  } else {
    sources.push({
      title: "TechnoWiz Official Website",
      url: TECHNOWIZ_OFFICIAL_URL,
    });
  }

  if (storeSite) {
    blocks.push(
      `LIVE SNAPSHOT FROM ${storeSite.url} (${storeSite.title}):\n${storeSite.excerpt.slice(0, 1500)}`
    );
    sources.push({
      title: `TechnoWiz Digital Store: ${storeSite.title}`,
      url: storeSite.url,
    });
  } else {
    sources.push({
      title: "TechnoWiz Digital Marketplace",
      url: TECHNOWIZ_STORE_URL,
    });
  }

  const contextText = blocks.join("\n\n");
  cachedBusiness = {
    fetchedAt: Date.now(),
    contextText,
    sources,
  };

  return { contextText, sources };
}
