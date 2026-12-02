import "server-only";
import { parseExtract, type Skill } from "./skills";

// Lightcast Open Skills (free tier): names the skills in a text, so "LMS" in a resume and
// "learning platforms" in a posting count as the same skill. Off until LIGHTCAST_CLIENT_ID and
// LIGHTCAST_CLIENT_SECRET are set in Vercel; then Resume match sends the posting and the resume
// text to Lightcast when the user scores (the privacy policy names this). Any failure returns
// null and the score uses the posting's own words with the built-in synonyms instead.
//
// Written from Lightcast's public docs as remembered on 2026-12-02: the cloud sandbox this was
// built in can't reach lightcast.io, so the first real call happens on a Vercel preview.

const TOKEN_URL = "https://auth.emsicloud.com/connect/token";
const EXTRACT_URL = "https://emsiservices.com/skills/versions/latest/extract";
const TIMEOUT_MS = 8000;
const MAX_TEXT = 12000;
const MIN_CONFIDENCE = 0.6;

let cached: { token: string; expires: number } | null = null;

export function lightcastConfigured(): boolean {
  return Boolean(process.env.LIGHTCAST_CLIENT_ID && process.env.LIGHTCAST_CLIENT_SECRET);
}

async function token(): Promise<string | null> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.LIGHTCAST_CLIENT_ID ?? "",
      client_secret: process.env.LIGHTCAST_CLIENT_SECRET ?? "",
      grant_type: "client_credentials",
      scope: "emsi_open",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    console.error(`Lightcast: token request failed (${res.status})`);
    return null;
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) return null;
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

// The skills Lightcast finds in a text, most confident first. null when it isn't set up or fails.
export async function extractSkills(text: string): Promise<Skill[] | null> {
  if (!lightcastConfigured()) return null;
  try {
    const bearer = await token();
    if (!bearer) return null;
    const res = await fetch(EXTRACT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, MAX_TEXT), confidenceThreshold: MIN_CONFIDENCE }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`Lightcast: skills extract failed (${res.status})`);
      return null;
    }
    return parseExtract(await res.json());
  } catch (err) {
    console.error("Lightcast: skills extract failed", err);
    return null;
  }
}
